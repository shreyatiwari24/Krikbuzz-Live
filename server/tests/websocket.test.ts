import http from "node:http";
import WebSocket from "ws";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { closeSharedRedis, getRedisBundle, matchChannel } from "../src/lib/redis.js";
import { attachRealtimeServer } from "../src/services/realtime.js";
import { simulateDelivery } from "../src/services/simulator.js";
import type { BallDTO, RealtimeEvent } from "../src/types/domain.js";
import { cleanupTestMatch, createTestMatch } from "./helpers/testSetup.js";

function openWs(url: string): Promise<{
  ws: WebSocket;
  balls: Array<{ type: "ball"; seq: number; ball: BallDTO }>;
  syncs: Array<{ type: "sync"; lastSeq: number; replayedCount: number }>;
  waitForBallCount: (count: number, timeoutMs?: number) => Promise<void>;
}> {
  const ws = new WebSocket(url);
  const balls: Array<{ type: "ball"; seq: number; ball: BallDTO }> = [];
  const syncs: Array<{ type: "sync"; lastSeq: number; replayedCount: number }> = [];
  const waiters: Array<() => void> = [];

  ws.on("message", (raw) => {
    const msg = JSON.parse(String(raw)) as { type: string; seq?: number; ball?: BallDTO; lastSeq?: number; replayedCount?: number };
    if (msg.type === "ball" && typeof msg.seq === "number" && msg.ball) {
      balls.push({ type: "ball", seq: msg.seq, ball: msg.ball });
    } else if (msg.type === "sync") {
      syncs.push({
        type: "sync",
        lastSeq: msg.lastSeq ?? 0,
        replayedCount: msg.replayedCount ?? 0
      });
    }
    for (const check of [...waiters]) check();
  });

  const waitForBallCount = (count: number, timeoutMs = 5000) =>
    new Promise<void>((resolve, reject) => {
      if (balls.length >= count) return resolve();
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for ${count} balls; got ${balls.length} (${balls.map((b) => b.seq).join(",")})`));
      }, timeoutMs);
      const check = () => {
        if (balls.length >= count) {
          clearTimeout(timer);
          const idx = waiters.indexOf(check);
          if (idx >= 0) waiters.splice(idx, 1);
          resolve();
        }
      };
      waiters.push(check);
    });

  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve({ ws, balls, syncs, waitForBallCount }));
    ws.once("error", reject);
  });
}

async function startTestServer() {
  const app = createApp();
  const server = http.createServer(app);
  const realtime = attachRealtimeServer(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    port,
    wsBase: `ws://127.0.0.1:${port}`,
    realtime,
    close: async () => {
      await realtime.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
}

describe("Real-time WebSocket replay, ordering, race prevention, and Redis fan-out", () => {
  const createdMatchIds: string[] = [];

  afterAll(async () => {
    for (const id of createdMatchIds) await cleanupTestMatch(id);
    await closeSharedRedis();
    await prisma.$disconnect();
  });

  it("replays missed balls in ascending order and transitions cleanly to live without duplicates", async () => {
    const srv = await startTestServer();
    const matchId = await createTestMatch();
    createdMatchIds.push(matchId);

    try {
      // Create initial 4 balls before client connects with since=1
      for (let i = 0; i < 4; i++) {
        await simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 1 }, { skipAsyncCommentary: true });
      }

      const client = await openWs(`${srv.wsBase}/ws?matchId=${matchId}&since=1`);
      await client.waitForBallCount(3); // Should receive seq 2, 3, 4
      expect(client.balls.map((b) => b.seq)).toEqual([2, 3, 4]);

      // Simulate live deliveries 5 and 6
      await simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 4 }, { skipAsyncCommentary: true });
      await simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 6 }, { skipAsyncCommentary: true });
      await client.waitForBallCount(5);
      expect(client.balls.map((b) => b.seq)).toEqual([2, 3, 4, 5, 6]);

      // Disconnect, create balls 7 & 8 while offline, reconnect with since=6
      client.ws.close();
      await simulateDelivery(matchId, { extraType: "WIDE" }, { skipAsyncCommentary: true });
      await simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 2 }, { skipAsyncCommentary: true });

      const reconnected = await openWs(`${srv.wsBase}/ws?matchId=${matchId}&since=6`);
      await reconnected.waitForBallCount(2);
      expect(reconnected.balls.map((b) => b.seq)).toEqual([7, 8]);

      // Ball 9 live arrives right after replay
      await simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 0 }, { skipAsyncCommentary: true });
      await reconnected.waitForBallCount(3);
      expect(reconnected.balls.map((b) => b.seq)).toEqual([7, 8, 9]);

      reconnected.ws.close();
    } finally {
      await srv.close();
    }
  });

  it("prevents replay/live race conditions and deduplicates overlapping Redis broadcasts", async () => {
    const srv = await startTestServer();
    const matchId = await createTestMatch();
    createdMatchIds.push(matchId);

    try {
      for (let i = 0; i < 5; i++) {
        await simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 1 }, { skipAsyncCommentary: true });
      }

      // Connect client AND simultaneously spam live simulations while replay runs
      const clientPromise = openWs(`${srv.wsBase}/ws?matchId=${matchId}&since=0`);
      const liveWrites = Promise.all([
        simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 2 }, { skipAsyncCommentary: true }),
        simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 3 }, { skipAsyncCommentary: true }),
        simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 4 }, { skipAsyncCommentary: true }),
        simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 6 }, { skipAsyncCommentary: true })
      ]);

      const [client, writeResults] = await Promise.all([clientPromise, liveWrites]);
      await client.waitForBallCount(9);

      // Republish duplicate of seq 9 via Redis — must be deduplicated
      const last = writeResults.sort((a, b) => a.ball.seq - b.ball.seq)[writeResults.length - 1]!;
      const { pub } = getRedisBundle();
      const dupEvent: RealtimeEvent = {
        type: "ball",
        matchId,
        seq: last.ball.seq,
        ball: last.ball,
        match: last.match
      };
      await pub.publish(matchChannel(matchId), JSON.stringify(dupEvent));
      await new Promise((r) => setTimeout(r, 150));

      expect(client.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      client.ws.close();
    } finally {
      await srv.close();
    }
  });

  it("fans out across multiple independent server instances via Redis pub/sub", async () => {
    const srvA = await startTestServer();
    const srvB = await startTestServer();
    const matchId = await createTestMatch();
    createdMatchIds.push(matchId);

    try {
      const clientA = await openWs(`${srvA.wsBase}/ws?matchId=${matchId}&since=0`);
      const clientB = await openWs(`${srvB.wsBase}/ws?matchId=${matchId}&since=0`);

      await simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 4 }, { skipAsyncCommentary: true });
      await simulateDelivery(matchId, { extraType: "NONE", runsOffBat: 6 }, { skipAsyncCommentary: true });

      await Promise.all([clientA.waitForBallCount(2), clientB.waitForBallCount(2)]);
      expect(clientA.balls.map((b) => b.seq)).toEqual([1, 2]);
      expect(clientB.balls.map((b) => b.seq)).toEqual([1, 2]);

      clientA.ws.close();
      clientB.ws.close();
    } finally {
      await srvA.close();
      await srvB.close();
    }
  });
});

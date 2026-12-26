import type { Server as HttpServer } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { getCorsOrigins } from "../config/env.js";
import { createRedisBundle, matchChannel, type RedisBundle } from "../lib/redis.js";
import { logger } from "../lib/logger.js";
import { prisma } from "../lib/prisma.js";
import { getBallsSince, getMatchSummary } from "./matchService.js";
import type { BallDTO, RealtimeEvent, ServerWsMessage } from "../types/domain.js";

const PG_INT4_MAX = 2_147_483_647;
const SAFE_MATCH_ID_RE = /^[a-zA-Z0-9._-]{1,128}$/;
const MAX_WS_CONNECTIONS_PER_IP = 100;

type BallEvent = Extract<RealtimeEvent, { type: "ball" }>;

interface SubscribedClient {
  ws: WebSocket;
  matchId: string;
  since: number;
  lastSentSeq: number;
  replaying: boolean;
  liveBallBuffer: BallEvent[];
  pendingEvents: RealtimeEvent[];
  pendingBySeq: Map<number, BallEvent>;
  catchingUp: boolean;
  catchUpTimer: NodeJS.Timeout | null;
  isAlive: boolean;
  latestMatchSummary: BallEvent["match"] | null;
}

export interface RealtimeServerHandle {
  wss: WebSocketServer;
  redis: RedisBundle;
  close: () => Promise<void>;
  getClientCount: (matchId?: string) => number;
}

function safeSend(ws: WebSocket, payload: ServerWsMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachRealtimeServer(
  httpServer: HttpServer,
  redisUrl?: string
): RealtimeServerHandle {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const redis = createRedisBundle(redisUrl);
  const rooms = new Map<string, Set<SubscribedClient>>();
  const connectionsByIp = new Map<string, number>();
  const allowedOrigins = getCorsOrigins();
  const allowAllOrigins = allowedOrigins.includes("*");
  const subscribedChannels = new Set<string>();

  async function ensureChannelSubscribed(matchId: string): Promise<void> {
    const channel = matchChannel(matchId);
    if (subscribedChannels.has(channel)) return;
    subscribedChannels.add(channel);
    try {
      await redis.sub.subscribe(channel);
    } catch (err) {
      subscribedChannels.delete(channel);
      throw err;
    }
  }

  async function maybeUnsubscribeChannel(matchId: string): Promise<void> {
    const room = rooms.get(matchId);
    if (room && room.size > 0) return;
    rooms.delete(matchId);
    const channel = matchChannel(matchId);
    if (!subscribedChannels.has(channel)) return;
    subscribedChannels.delete(channel);
    await redis.sub.unsubscribe(channel).catch(() => undefined);
  }

  function flushContiguousPending(client: SubscribedClient): void {
    while (client.pendingBySeq.has(client.lastSentSeq + 1)) {
      const next = client.pendingBySeq.get(client.lastSentSeq + 1)!;
      client.pendingBySeq.delete(next.seq);
      safeSend(client.ws, next);
      client.lastSentSeq = next.seq;
    }
  }

  function scheduleGapCatchUp(client: SubscribedClient): void {
    if (client.catchingUp || client.catchUpTimer || client.ws.readyState !== WebSocket.OPEN) {
      return;
    }

    client.catchUpTimer = setTimeout(async () => {
      client.catchUpTimer = null;
      if (client.ws.readyState !== WebSocket.OPEN || client.replaying) return;
      client.catchingUp = true;
      try {
        const missed = await getBallsSince(client.matchId, client.lastSentSeq);
        if (client.ws.readyState !== WebSocket.OPEN) return;

        // Fetch fresh match summary so caught-up balls have accurate match snapshot
        const fallbackMatch =
          client.latestMatchSummary ?? (await getMatchSummary(client.matchId).catch(() => null));

        for (const ball of missed) {
          if (ball.seq <= client.lastSentSeq) continue;
          const buffered = client.pendingBySeq.get(ball.seq);
          if (buffered) {
            client.pendingBySeq.delete(ball.seq);
            safeSend(client.ws, buffered);
          } else if (fallbackMatch) {
            safeSend(client.ws, {
              type: "ball",
              matchId: client.matchId,
              seq: ball.seq,
              ball,
              match: fallbackMatch
            });
          }
          client.lastSentSeq = ball.seq;
        }

        // Clean stale entries and flush anything newly contiguous
        for (const seq of Array.from(client.pendingBySeq.keys())) {
          if (seq <= client.lastSentSeq) {
            client.pendingBySeq.delete(seq);
          }
        }
        flushContiguousPending(client);

        // If a brand-new gap appeared during catch-up, retry once more
        if (client.pendingBySeq.size > 0) {
          scheduleGapCatchUp(client);
        }
      } catch (err) {
        logger.warn("WebSocket gap catch-up failed", {
          matchId: client.matchId,
          error: err instanceof Error ? err.message : String(err)
        });
      } finally {
        client.catchingUp = false;
      }
    }, 25);
  }

  function deliverBallEvent(client: SubscribedClient, event: BallEvent): void {
    client.latestMatchSummary = event.match;

    if (client.replaying) {
      client.liveBallBuffer.push(event);
      return;
    }

    if (event.seq <= client.lastSentSeq) {
      // Deduplicate: already delivered during replay or previous live message
      return;
    }

    if (event.seq === client.lastSentSeq + 1) {
      safeSend(client.ws, event);
      client.lastSentSeq = event.seq;
      flushContiguousPending(client);
      return;
    }

    // Out-of-order / potential missing sequence detected: buffer and catch up from PostgreSQL
    client.pendingBySeq.set(event.seq, event);
    scheduleGapCatchUp(client);
  }

  function deliverNonBallEvent(client: SubscribedClient, event: RealtimeEvent): void {
    if (client.replaying) {
      client.pendingEvents.push(event);
      return;
    }
    safeSend(client.ws, event);
  }

  redis.sub.on("message", (channel, rawMessage) => {
    const prefix = "krikbuzz:match:";
    if (!channel.startsWith(prefix)) return;
    const matchId = channel.slice(prefix.length);
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;

    let event: RealtimeEvent;
    try {
      event = JSON.parse(rawMessage) as RealtimeEvent;
    } catch {
      logger.warn("Ignoring malformed Redis pub/sub message", { channel });
      return;
    }

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (event.type === "ball") {
        deliverBallEvent(client, event);
      } else {
        deliverNonBallEvent(client, event);
      }
    }
  });

  // Resubscribe to all active rooms after Redis reconnect
  redis.sub.on("ready", () => {
    for (const channel of subscribedChannels) {
      redis.sub.subscribe(channel).catch(() => undefined);
    }
  });

  httpServer.on("upgrade", (req, socket, head) => {
    try {
      const host = req.headers.host ?? "localhost";
      const url = new URL(req.url ?? "/", `http://${host}`);
      if (url.pathname !== "/ws") {
        socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
        socket.destroy();
        return;
      }

      const origin = req.headers.origin;
      if (origin && !allowAllOrigins && !allowedOrigins.includes(origin)) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }

      const remoteIp =
        (typeof req.headers["x-forwarded-for"] === "string"
          ? req.headers["x-forwarded-for"].split(",")[0]?.trim()
          : undefined) ??
        req.socket.remoteAddress ??
        "unknown";
      const ipCount = connectionsByIp.get(remoteIp) ?? 0;
      if (ipCount >= MAX_WS_CONNECTIONS_PER_IP) {
        socket.write("HTTP/1.1 429 Too Many Requests\r\n\r\n");
        socket.destroy();
        return;
      }
      connectionsByIp.set(remoteIp, ipCount + 1);
      let released = false;
      const releaseIp = () => {
        if (released) return;
        released = true;
        const next = (connectionsByIp.get(remoteIp) ?? 1) - 1;
        if (next <= 0) connectionsByIp.delete(remoteIp);
        else connectionsByIp.set(remoteIp, next);
      };

      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.on("close", releaseIp);
        ws.on("error", releaseIp);
        wss.emit("connection", ws, req, url);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on("connection", async (ws: WebSocket, _req: unknown, url?: URL) => {
    const parsedUrl = url ?? new URL("http://localhost/ws");
    const matchId = parsedUrl.searchParams.get("matchId")?.trim() ?? "";
    const sinceRaw = parsedUrl.searchParams.get("since") ?? "0";

    if (!matchId || !SAFE_MATCH_ID_RE.test(matchId)) {
      safeSend(ws, { type: "error", message: "Valid query parameter 'matchId' is required." });
      ws.close(1008, "invalid matchId");
      return;
    }

    if (!/^\d+$/.test(sinceRaw)) {
      safeSend(ws, {
        type: "error",
        message: "Query parameter 'since' must be a non-negative integer."
      });
      ws.close(1008, "invalid since");
      return;
    }

    const since = Number(sinceRaw);
    if (!Number.isSafeInteger(since) || since > PG_INT4_MAX) {
      safeSend(ws, {
        type: "error",
        message: "Query parameter 'since' is out of valid range."
      });
      ws.close(1008, "invalid since");
      return;
    }

    ws.on("message", () => {
      safeSend(ws, { type: "error", message: "Client messages are not accepted on this stream." });
      ws.close(1008, "inbound messages disallowed");
    });

    try {
      const matchExists = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true }
      });
      if (!matchExists) {
        safeSend(ws, { type: "error", message: `Match '${matchId}' not found.` });
        ws.close(1008, "match not found");
        return;
      }

      if (ws.readyState !== WebSocket.OPEN) return;

      const client: SubscribedClient = {
        ws,
        matchId,
        since,
        lastSentSeq: since,
        replaying: true,
        liveBallBuffer: [],
        pendingEvents: [],
        pendingBySeq: new Map(),
        catchingUp: false,
        catchUpTimer: null,
        isAlive: true,
        latestMatchSummary: null
      };

      // Subscribe BEFORE querying PostgreSQL so live broadcasts arriving during replay are buffered
      await ensureChannelSubscribed(matchId);

      let room = rooms.get(matchId);
      if (!room) {
        room = new Set();
        rooms.set(matchId, room);
      }
      room.add(client);

      ws.on("pong", () => {
        client.isAlive = true;
      });

      ws.on("close", () => {
        if (client.catchUpTimer) {
          clearTimeout(client.catchUpTimer);
          client.catchUpTimer = null;
        }
        const currentRoom = rooms.get(matchId);
        currentRoom?.delete(client);
        void maybeUnsubscribeChannel(matchId);
      });

      ws.on("error", () => {
        ws.terminate();
      });

      safeSend(ws, { type: "connected", matchId, since });

      // Authoritative replay from PostgreSQL in ascending sequence order
      const [missedBalls, matchSnapshot] = await Promise.all([
        getBallsSince(matchId, since, 5000),
        getMatchSummary(matchId)
      ]);

      if (ws.readyState !== WebSocket.OPEN) return;

      client.latestMatchSummary = matchSnapshot;
      let replayedCount = 0;

      for (const ball of missedBalls as BallDTO[]) {
        if (ball.seq <= client.lastSentSeq) continue;
        safeSend(ws, {
          type: "ball",
          matchId,
          seq: ball.seq,
          ball,
          match: matchSnapshot
        });
        client.lastSentSeq = ball.seq;
        replayedCount += 1;
      }

      // Synchronous transition from replay mode to live mode — zero gap window
      client.replaying = false;

      if (client.liveBallBuffer.length > 0) {
        const sortedLive = client.liveBallBuffer.sort((a, b) => a.seq - b.seq);
        client.liveBallBuffer = [];
        for (const bufferedEvent of sortedLive) {
          deliverBallEvent(client, bufferedEvent);
        }
      }

      safeSend(ws, {
        type: "sync",
        matchId,
        since,
        lastSeq: client.lastSentSeq,
        replayedCount
      });

      if (client.pendingEvents.length > 0) {
        const queued = client.pendingEvents;
        client.pendingEvents = [];
        for (const event of queued) {
          safeSend(ws, event);
        }
      }
    } catch (err) {
      logger.error("WebSocket connection initialization failed", {
        matchId,
        error: err instanceof Error ? err.message : String(err)
      });
      safeSend(ws, { type: "error", message: "Failed to initialize match stream." });
      ws.close(1011, "internal error");
    }
  });

  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room) {
        if (!client.isAlive) {
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        client.ws.ping();
      }
    }
  }, 25_000);
  heartbeat.unref();

  return {
    wss,
    redis,
    getClientCount(matchId?: string) {
      if (matchId) return rooms.get(matchId)?.size ?? 0;
      let total = 0;
      for (const room of rooms.values()) total += room.size;
      return total;
    },
    async close() {
      clearInterval(heartbeat);
      for (const room of rooms.values()) {
        for (const client of room) {
          if (client.catchUpTimer) clearTimeout(client.catchUpTimer);
          client.ws.close(1001, "server shutting down");
        }
      }
      rooms.clear();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await redis.close();
    }
  };
}

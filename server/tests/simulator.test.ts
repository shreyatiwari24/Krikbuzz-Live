import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { closeSharedRedis, getRedisBundle, simulatorLockKey } from "../src/lib/redis.js";
import { startMatchSimulator } from "../src/services/simulator.js";
import { cleanupTestMatch, createTestMatch } from "./helpers/testSetup.js";

describe("Simulator coordination across multiple backend instances", () => {
  const createdMatchIds: string[] = [];

  afterAll(async () => {
    const { cmd } = getRedisBundle();
    for (const id of createdMatchIds) {
      await cmd.del(simulatorLockKey(id)).catch(() => undefined);
      await cleanupTestMatch(id);
    }
    await closeSharedRedis();
    await prisma.$disconnect();
  });

  it("elects a single Redis leader so two instances never run duplicate simulators", async () => {
    const matchId = await createTestMatch({ maxOvers: 5, maxWickets: 10 });
    createdMatchIds.push(matchId);

    const simA = startMatchSimulator(matchId, 300);
    const simB = startMatchSimulator(matchId, 300);

    try {
      await new Promise((r) => setTimeout(r, 1300));
      const leaders = [simA.isLeader(), simB.isLeader()].filter(Boolean).length;
      expect(leaders).toBe(1);

      const balls = await prisma.ball.findMany({
        where: { matchId },
        orderBy: { seq: "asc" }
      });

      // With a single leader ticking at 300ms starting at 500ms, over 1300ms we expect 2-4 strictly contiguous balls (never doubled)
      expect(balls.length).toBeGreaterThanOrEqual(2);
      expect(balls.length).toBeLessThanOrEqual(4);
      expect(balls.map((b) => b.seq)).toEqual(balls.map((_, idx) => idx + 1));
    } finally {
      await Promise.all([simA.stop(), simB.stop()]);
    }
  });
});

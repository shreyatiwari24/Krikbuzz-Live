import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { closeSharedRedis } from "../src/lib/redis.js";
import { simulateDelivery } from "../src/services/simulator.js";
import {
  cleanupTestMatch,
  cleanupTestUsers,
  createTestMatch,
  createTestUser
} from "./helpers/testSetup.js";

describe("Predictions, locking, duplicates, extras, and leaderboard", () => {
  const app = createApp();
  const createdMatchIds: string[] = [];
  const createdUserIds: string[] = [];

  afterAll(async () => {
    for (const id of createdMatchIds) await cleanupTestMatch(id);
    await cleanupTestUsers(createdUserIds);
    await closeSharedRedis();
    await prisma.$disconnect();
  });

  it("enforces uniqueness, locks on first ball (even a wide), includes extras in scoring, and ranks leaderboard", async () => {
    const matchId = await createTestMatch({ maxOvers: 3, maxWickets: 10 });
    createdMatchIds.push(matchId);

    const uExact = await createTestUser({ name: "Exact Fan" });
    const uAdjacent = await createTestUser({ name: "Adjacent Fan" });
    const uMiss = await createTestUser({ name: "Miss Fan" });
    createdUserIds.push(uExact.user.id, uAdjacent.user.id, uMiss.user.id);

    // Three users predict innings 1, over 1 before it starts
    // Actual over 1 runs will be: 2 wides (2) + 1 no-ball with 4 (5) + 6 legal dots (0) = 7 runs => bucket "6-10"
    const p1 = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${uExact.token}`)
      .send({ innings: 1, over: 1, bucket: "6-10" });
    expect(p1.status).toBe(201);

    // Duplicate prediction rejected with 409
    const dup = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${uExact.token}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(dup.status).toBe(409);

    const p2 = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${uAdjacent.token}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(p2.status).toBe(201);

    const p3 = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${uMiss.token}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    expect(p3.status).toBe(201);

    // Invalid bucket rejected
    const invalidBucket = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${uMiss.token}`)
      .send({ innings: 1, over: 2, bucket: "100+" });
    expect(invalidBucket.status).toBe(400);

    // First delivery is a WIDE — must still lock over 1!
    await simulateDelivery(matchId, { extraType: "WIDE" }, { skipAsyncCommentary: true });

    const lateUser = await createTestUser({ name: "Late Fan" });
    createdUserIds.push(lateUser.user.id);
    const lockedRes = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${lateUser.token}`)
      .send({ innings: 1, over: 1, bucket: "6-10" });
    expect(lockedRes.status).toBe(409);
    expect(lockedRes.body.code).toBe("OVER_LOCKED");

    // Over 2 is still unlocked during over 1
    const over2Pred = await request(app)
      .post(`/api/matches/${matchId}/predictions`)
      .set("Authorization", `Bearer ${uMiss.token}`)
      .send({ innings: 1, over: 2, bucket: "0-5" });
    expect(over2Pred.status).toBe(201);

    // Add one more wide (total 2) + no-ball + 4 (total 7) + 6 legal dot balls (total 7)
    await simulateDelivery(matchId, { extraType: "WIDE" }, { skipAsyncCommentary: true });
    await simulateDelivery(
      matchId,
      { extraType: "NO_BALL", runsOffBat: 4 },
      { skipAsyncCommentary: true }
    );
    for (let i = 0; i < 6; i++) {
      await simulateDelivery(
        matchId,
        { extraType: "NONE", runsOffBat: 0 },
        { skipAsyncCommentary: true }
      );
    }

    // Over 1 is complete: 7 runs (all from extras + no-ball bat!) -> "6-10"
    const lbRes = await request(app).get(`/api/matches/${matchId}/leaderboard`);
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.leaderboard).toHaveLength(3);
    expect(lbRes.body.leaderboard[0]).toMatchObject({
      rank: 1,
      userId: uExact.user.id,
      totalPoints: 10,
      exactHits: 1,
      adjacentHits: 0
    });
    expect(lbRes.body.leaderboard[1].totalPoints).toBe(3);

    // Score over 2 with 12 runs ("11+") -> uMiss predicted "0-5" => distance 2 => +0 pts (total still 3)
    for (let i = 0; i < 6; i++) {
      await simulateDelivery(
        matchId,
        { extraType: "NONE", runsOffBat: 2 },
        { skipAsyncCommentary: true }
      );
    }

    const uMissPreds = await request(app)
      .get(`/api/matches/${matchId}/predictions/me`)
      .set("Authorization", `Bearer ${uMiss.token}`);
    expect(uMissPreds.status).toBe(200);
    const over2Result = uMissPreds.body.predictions.find((p: { over: number }) => p.over === 2);
    expect(over2Result).toMatchObject({
      status: "SCORED",
      actualRuns: 12,
      actualBucket: "11+",
      points: 0
    });
  });
});

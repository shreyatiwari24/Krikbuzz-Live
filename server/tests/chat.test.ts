import request from "supertest";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { closeSharedRedis } from "../src/lib/redis.js";
import { setAIProviderForTesting } from "../src/services/ai.js";
import {
  cleanupTestMatch,
  cleanupTestUsers,
  createTestMatch,
  createTestUser
} from "./helpers/testSetup.js";

describe("Fan chat moderation and rate limiting", () => {
  const app = createApp();
  const createdMatchIds: string[] = [];
  const createdUserIds: string[] = [];

  afterEach(() => {
    setAIProviderForTesting(null);
  });

  afterAll(async () => {
    for (const id of createdMatchIds) await cleanupTestMatch(id);
    await cleanupTestUsers(createdUserIds);
    await closeSharedRedis();
    await prisma.$disconnect();
  });

  it("requires authentication and rejects abusive content with 422", async () => {
    const matchId = await createTestMatch();
    createdMatchIds.push(matchId);

    const fan = await createTestUser();
    createdUserIds.push(fan.user.id);

    const unauth = await request(app).post(`/api/matches/${matchId}/chat`).send({ text: "Hi!" });
    expect(unauth.status).toBe(401);

    // Deterministic abuse rejected with 422 and never persisted
    const abusive = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ text: "you are a fucking idiot" });
    expect(abusive.status).toBe(422);

    const countAfterReject = await prisma.chatMessage.count({ where: { matchId } });
    expect(countAfterReject).toBe(0);

    // Mock Gemini moderation rejecting a subtle abusive message
    setAIProviderForTesting({
      isConfigured: () => true,
      generate: async () =>
        JSON.stringify({
          allowed: false,
          reason: "Targeted harassment detected.",
          category: "harassment"
        })
    });

    const aiRejected = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ text: "Everyone knows you are completely worthless" });
    expect(aiRejected.status).toBe(422);
    expect(await prisma.chatMessage.count({ where: { matchId } })).toBe(0);
  });

  it("fails closed (503) when AI moderation fails or times out without persisting", async () => {
    const matchId = await createTestMatch();
    createdMatchIds.push(matchId);

    const fan = await createTestUser();
    createdUserIds.push(fan.user.id);

    setAIProviderForTesting({
      isConfigured: () => true,
      generate: async () => {
        throw new Error("Simulated Gemini 429 / timeout");
      }
    });

    const res = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ text: "Great bowling spell!" });
    expect(res.status).toBe(503);
    expect(await prisma.chatMessage.count({ where: { matchId } })).toBe(0);

    // Also fail closed on malformed non-JSON AI output
    setAIProviderForTesting({
      isConfigured: () => true,
      generate: async () => "not-valid-json"
    });
    const badJson = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ text: "Nice shot!" });
    expect(badJson.status).toBe(503);
    expect(await prisma.chatMessage.count({ where: { matchId } })).toBe(0);
  });

  it("allows up to 5 approved messages per 10 seconds and returns 429 on the 6th", async () => {
    const matchId = await createTestMatch();
    createdMatchIds.push(matchId);

    const fan = await createTestUser();
    createdUserIds.push(fan.user.id);

    setAIProviderForTesting({
      isConfigured: () => true,
      generate: async () =>
        JSON.stringify({ allowed: true, reason: "Clean cricket banter", category: "clean" })
    });

    for (let i = 1; i <= 5; i++) {
      const ok = await request(app)
        .post(`/api/matches/${matchId}/chat`)
        .set("Authorization", `Bearer ${fan.token}`)
        .send({ text: `Cheer #${i} for a big over!` });
      expect(ok.status).toBe(201);
      expect(ok.body.message.moderationSource).toBe("GEMINI");
    }

    const sixth = await request(app)
      .post(`/api/matches/${matchId}/chat`)
      .set("Authorization", `Bearer ${fan.token}`)
      .send({ text: "Cheer #6 too fast!" });
    expect(sixth.status).toBe(429);
    expect(sixth.headers["retry-after"]).toBeDefined();

    expect(await prisma.chatMessage.count({ where: { matchId } })).toBe(5);
  });
});

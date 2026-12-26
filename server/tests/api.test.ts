import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { closeSharedRedis } from "../src/lib/redis.js";
import { ensureDemoMatch } from "../src/services/matchService.js";
import { cleanupTestMatch, createTestMatch } from "./helpers/testSetup.js";

describe("Exact API contract", () => {
  const app = createApp();
  const createdMatchIds: string[] = [];

  afterAll(async () => {
    for (const id of createdMatchIds) await cleanupTestMatch(id);
    await closeSharedRedis();
    await prisma.$disconnect();
  });

  it("exposes GET /api/health returning exactly {status:'ok'}", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("ensures demo match exists and serves required read routes", async () => {
    const demo = await ensureDemoMatch();
    expect(demo.id).toBe("demo");

    const matchesRes = await request(app).get("/api/matches");
    expect(matchesRes.status).toBe(200);
    expect(Array.isArray(matchesRes.body.matches)).toBe(true);
    expect(matchesRes.body.matches.some((m: { id: string }) => m.id === "demo")).toBe(true);

    const matchId = await createTestMatch();
    createdMatchIds.push(matchId);

    const ballsRes = await request(app).get(`/api/matches/${matchId}/balls?since=0`);
    expect(ballsRes.status).toBe(200);
    expect(ballsRes.body).toEqual({ balls: [] });

    const invalidSince = await request(app).get(`/api/matches/${matchId}/balls?since=-1`);
    expect(invalidSince.status).toBe(400);

    const lbRes = await request(app).get(`/api/matches/${matchId}/leaderboard`);
    expect(lbRes.status).toBe(200);
    expect(lbRes.body).toEqual({ leaderboard: [] });

    const notFound = await request(app).get("/api/matches/does-not-exist/balls?since=0");
    expect(notFound.status).toBe(404);
  });
});

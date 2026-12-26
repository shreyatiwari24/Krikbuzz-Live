import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { prisma } from "../src/lib/prisma.js";
import { closeSharedRedis } from "../src/lib/redis.js";
import {
  cleanupTestMatch,
  cleanupTestUsers,
  createTestMatch,
  createTestUser,
  uniqueId
} from "./helpers/testSetup.js";

describe("Authentication and role enforcement", () => {
  const app = createApp();
  const createdUserIds: string[] = [];
  const createdMatchIds: string[] = [];

  afterAll(async () => {
    for (const id of createdMatchIds) await cleanupTestMatch(id);
    await cleanupTestUsers(createdUserIds);
    await closeSharedRedis();
    await prisma.$disconnect();
  });

  it("signs up a new user as FAN even if client sends role: ADMIN", async () => {
    const email = `${uniqueId("fan")}@test.local`;
    const res = await request(app).post("/api/auth/signup").send({
      email,
      password: "Password123!",
      name: "Sneaky Fan",
      role: "ADMIN"
    });

    expect(res.status).toBe(201);
    expect(res.body.token).toBeTypeOf("string");
    expect(res.body.user.email).toBe(email.toLowerCase());
    expect(res.body.user.role).toBe("FAN");
    expect(res.body.user.passwordHash).toBeUndefined();
    createdUserIds.push(res.body.user.id);

    // Duplicate email rejected
    const dup = await request(app).post("/api/auth/signup").send({
      email,
      password: "Password123!",
      name: "Duplicate"
    });
    expect(dup.status).toBe(409);
  });

  it("validates signup inputs and login credentials", async () => {
    const badSignup = await request(app).post("/api/auth/signup").send({
      email: "not-an-email",
      password: "short",
      name: "A"
    });
    expect(badSignup.status).toBe(400);

    const { user, password } = await createTestUser();
    createdUserIds.push(user.id);

    const wrongPw = await request(app).post("/api/auth/login").send({
      email: user.email,
      password: "WrongPassword!"
    });
    expect(wrongPw.status).toBe(401);

    const goodLogin = await request(app).post("/api/auth/login").send({
      email: user.email,
      password
    });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.body.token).toBeTypeOf("string");
    expect(goodLogin.body.user.id).toBe(user.id);
    expect(goodLogin.body.user.role).toBe("FAN");
  });

  it("restricts POST /api/matches/:id/simulate strictly to ADMIN users", async () => {
    const matchId = await createTestMatch();
    createdMatchIds.push(matchId);

    const fan = await createTestUser({ role: "FAN" });
    const admin = await createTestUser({ role: "ADMIN" });
    createdUserIds.push(fan.user.id, admin.user.id);

    const unauth = await request(app).post(`/api/matches/${matchId}/simulate`).send({});
    expect(unauth.status).toBe(401);

    const asFan = await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set("Authorization", `Bearer ${fan.token}`)
      .send({});
    expect(asFan.status).toBe(403);

    const asAdmin = await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ extraType: "NONE", runsOffBat: 4 });
    expect(asAdmin.status).toBe(201);
    expect(asAdmin.body.ball.seq).toBe(1);
    expect(asAdmin.body.ball.runsOffBat).toBe(4);
  });
});

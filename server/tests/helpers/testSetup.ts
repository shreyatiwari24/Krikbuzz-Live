import bcrypt from "bcryptjs";
import { randomUUID } from "node:crypto";
import { prisma } from "../../src/lib/prisma.js";
import { chatRateLimitKey, getRedisBundle } from "../../src/lib/redis.js";
import { signToken } from "../../src/middleware/auth.js";
import type { PublicUser } from "../../src/types/domain.js";

export function uniqueId(prefix: string): string {
  return `${prefix}-${Date.now()}-${randomUUID().slice(0, 8)}`;
}

export async function createTestMatch(options?: {
  id?: string;
  maxOvers?: number;
  maxWickets?: number;
  teamA?: string;
  teamB?: string;
  isAlwaysLive?: boolean;
}): Promise<string> {
  const id = options?.id ?? uniqueId("match");
  const teamA = options?.teamA ?? "Alpha XI";
  const teamB = options?.teamB ?? "Beta XI";

  await prisma.match.create({
    data: {
      id,
      title: `Test Match ${id}`,
      teamA,
      teamB,
      status: "LIVE",
      phase: "IN_PROGRESS",
      maxOvers: options?.maxOvers ?? 5,
      maxWickets: options?.maxWickets ?? 10,
      cycleNumber: 1,
      currentInnings: 1,
      lastSeq: 0,
      isAlwaysLive: options?.isAlwaysLive ?? false
    }
  });

  await prisma.innings.create({
    data: {
      matchId: id,
      cycleNumber: 1,
      inningsNumber: 1,
      battingTeam: teamA,
      bowlingTeam: teamB,
      status: "LIVE"
    }
  });

  return id;
}

export async function cleanupTestMatch(matchId: string): Promise<void> {
  await prisma.match.deleteMany({ where: { id: matchId } });
}

export async function createTestUser(options?: {
  email?: string;
  name?: string;
  password?: string;
  role?: "FAN" | "ADMIN";
}): Promise<{ user: PublicUser; token: string; password: string }> {
  const email = (options?.email ?? `${uniqueId("user")}@test.local`).toLowerCase();
  const password = options?.password ?? "StrongPass123!";
  const name = options?.name ?? "Test Fan";
  const role = options?.role ?? "FAN";
  const passwordHash = await bcrypt.hash(password, 10);

  const user = await prisma.user.create({
    data: { email, passwordHash, name, role },
    select: { id: true, email: true, name: true, role: true }
  });

  return { user, token: signToken(user), password };
}

export async function cleanupTestUsers(userIds: string[]): Promise<void> {
  if (userIds.length === 0) return;
  const { cmd } = getRedisBundle();
  await Promise.all(userIds.map((id) => cmd.del(chatRateLimitKey(id)).catch(() => undefined)));
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

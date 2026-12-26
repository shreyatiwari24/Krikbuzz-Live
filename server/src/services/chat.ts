import { randomUUID } from "node:crypto";
import { chatRateLimitKey, getRedisBundle, matchChannel } from "../lib/redis.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../middleware/error.js";
import { moderateChatMessage } from "./ai.js";
import type { ChatMessageDTO, PublicUser, RealtimeEvent } from "../types/domain.js";

export const CHAT_RATE_LIMIT_MAX = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

// Atomic Redis sliding-window rate limiter.
// Returns [allowed (1|0), count, retryAfterMs]
const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local maxCount = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - windowMs)
local current = redis.call('ZCARD', key)

if current >= maxCount then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryAfter = windowMs
  if oldest and #oldest >= 2 then
    retryAfter = math.max(100, math.ceil((tonumber(oldest[2]) + windowMs) - now))
  end
  return {0, current, retryAfter}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, windowMs + 1000)
return {1, current + 1, 0}
`;

export async function checkChatRateLimit(userId: string): Promise<{
  allowed: boolean;
  count: number;
  retryAfterMs: number;
}> {
  const { cmd } = getRedisBundle();
  const key = chatRateLimitKey(userId);
  const now = Date.now();
  const member = `${now}-${randomUUID()}`;

  const result = (await cmd.eval(
    SLIDING_WINDOW_LUA,
    1,
    key,
    String(now),
    String(CHAT_RATE_LIMIT_WINDOW_MS),
    String(CHAT_RATE_LIMIT_MAX),
    member
  )) as [number, number, number];

  return {
    allowed: Number(result[0]) === 1,
    count: Number(result[1]),
    retryAfterMs: Number(result[2])
  };
}

export async function postChatMessage(
  matchId: string,
  user: PublicUser,
  rawText: string
): Promise<{ message: ChatMessageDTO; moderationWarning?: string }> {
  const text = rawText.trim();
  if (!text) {
    throw new AppError(400, "Message text cannot be empty", "INVALID_MESSAGE");
  }
  if (text.length > 400) {
    throw new AppError(400, "Message text must be 400 characters or fewer", "INVALID_MESSAGE");
  }

  const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  const limit = await checkChatRateLimit(user.id);
  if (!limit.allowed) {
    throw new AppError(
      429,
      `Rate limit exceeded: max ${CHAT_RATE_LIMIT_MAX} messages per ${CHAT_RATE_LIMIT_WINDOW_MS / 1000} seconds.`,
      "RATE_LIMITED",
      { retryAfterMs: limit.retryAfterMs }
    );
  }

  // Moderate BEFORE persisting or broadcasting
  const moderation = await moderateChatMessage(text);

  if (moderation.status === "unavailable") {
    // Fail closed: never persist or broadcast unchecked messages
    throw new AppError(503, moderation.reason, "MODERATION_UNAVAILABLE");
  }

  if (moderation.status === "rejected") {
    throw new AppError(422, moderation.reason, "MODERATION_REJECTED", {
      category: moderation.category,
      moderationSource: moderation.source
    });
  }

  const saved = await prisma.chatMessage.create({
    data: {
      matchId,
      userId: user.id,
      text,
      moderationSource: moderation.source
    }
  });

  const dto: ChatMessageDTO = {
    id: saved.id,
    matchId: saved.matchId,
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    text: saved.text,
    moderationSource: saved.moderationSource,
    createdAt: saved.createdAt.toISOString()
  };

  const event: RealtimeEvent = {
    type: "chat",
    matchId,
    message: dto
  };

  const { pub } = getRedisBundle();
  await pub.publish(matchChannel(matchId), JSON.stringify(event));

  return {
    message: dto,
    moderationWarning:
      moderation.source === "FALLBACK_LOCAL"
        ? "Checked by deterministic local moderation fallback."
        : undefined
  };
}

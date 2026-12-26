import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { getRedisBundle } from "../lib/redis.js";
import { AppError } from "./error.js";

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

export function createRateLimiter(options: {
  namespace: string;
  maxRequests: number;
  windowMs: number;
  keyGenerator?: (req: Parameters<RequestHandler>[0]) => string;
  message?: string;
}): RequestHandler {
  return async (req, res, next) => {
    try {
      const { cmd } = getRedisBundle();
      const identifier = options.keyGenerator
        ? options.keyGenerator(req)
        : (req.ip ?? req.socket.remoteAddress ?? "unknown");
      const key = `krikbuzz:rl:${options.namespace}:${identifier}`;
      const now = Date.now();
      const member = `${now}-${randomUUID()}`;

      const result = (await cmd.eval(
        SLIDING_WINDOW_LUA,
        1,
        key,
        String(now),
        String(options.windowMs),
        String(options.maxRequests),
        member
      )) as [number, number, number];

      if (Number(result[0]) !== 1) {
        const retryAfterMs = Number(result[2]);
        res.setHeader("Retry-After", String(Math.ceil(retryAfterMs / 1000)));
        next(
          new AppError(
            429,
            options.message ?? "Too many requests. Please try again later.",
            "RATE_LIMITED",
            { retryAfterMs }
          )
        );
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

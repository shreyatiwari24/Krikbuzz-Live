import { Redis } from "ioredis";
import { env } from "../config/env.js";
import { logger } from "./logger.js";

function createRedisClient(label: string, url = env.REDIS_URL): Redis {
  const client = new Redis(url, {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    retryStrategy: (times) => Math.min(times * 200, 3000)
  });

  client.on("error", (err) => {
    logger.warn(`Redis ${label} error`, { error: err.message });
  });

  client.on("ready", () => {
    logger.info(`Redis ${label} ready`);
  });

  return client;
}

export interface RedisBundle {
  cmd: Redis;
  pub: Redis;
  sub: Redis;
  close: () => Promise<void>;
}

export function createRedisBundle(url = env.REDIS_URL): RedisBundle {
  const cmd = createRedisClient("cmd", url);
  const pub = createRedisClient("pub", url);
  const sub = createRedisClient("sub", url);

  return {
    cmd,
    pub,
    sub,
    async close() {
      await Promise.allSettled([cmd.quit(), pub.quit(), sub.quit()]);
    }
  };
}

let sharedBundle: RedisBundle | null = null;

export function getRedisBundle(): RedisBundle {
  if (!sharedBundle) {
    sharedBundle = createRedisBundle();
  }
  return sharedBundle;
}

export async function closeSharedRedis(): Promise<void> {
  if (sharedBundle) {
    const bundle = sharedBundle;
    sharedBundle = null;
    await bundle.close();
  }
}

export function matchChannel(matchId: string): string {
  return `krikbuzz:match:${matchId}`;
}

export function simulatorLockKey(matchId: string): string {
  return `krikbuzz:sim:leader:${matchId}`;
}

export function chatRateLimitKey(userId: string): string {
  return `krikbuzz:ratelimit:chat:${userId}`;
}

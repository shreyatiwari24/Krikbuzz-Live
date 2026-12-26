import http from "node:http";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { closeSharedRedis, getRedisBundle } from "./lib/redis.js";
import { DEMO_MATCH_ID } from "./services/cricket.js";
import { ensureDemoMatch } from "./services/matchService.js";
import { attachRealtimeServer } from "./services/realtime.js";
import { startMatchSimulator } from "./services/simulator.js";

async function bootstrap(): Promise<void> {
  const app = createApp();
  const httpServer = http.createServer(app);

  // Verify database & ensure always-live demo match exists with preserved history/seq
  await prisma.$connect();
  const demoMatch = await ensureDemoMatch();
  logger.info("Database ready; demo match verified", {
    matchId: demoMatch.id,
    cycleNumber: demoMatch.cycleNumber,
    lastSeq: demoMatch.lastSeq
  });

  // Warm shared Redis connection
  getRedisBundle();

  // Attach native `ws` server on /ws backed by Redis pub/sub
  const realtime = attachRealtimeServer(httpServer);

  // Start Redis leader-locked live simulator (saves AI quota when no viewer is connected)
  const simulator = env.SIMULATOR_ENABLED
    ? startMatchSimulator(DEMO_MATCH_ID, env.SIMULATOR_INTERVAL_MS, (id) =>
        realtime.getClientCount(id)
      )
    : null;

  httpServer.listen(env.PORT, () => {
    logger.info("Krikbuzz Live server listening", {
      port: env.PORT,
      wsPath: "/ws",
      simulatorEnabled: env.SIMULATOR_ENABLED,
      simulatorIntervalMs: env.SIMULATOR_INTERVAL_MS,
      aiMode: env.GEMINI_API_KEY ? "GEMINI" : "FALLBACK"
    });
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("Shutting down gracefully", { signal });

    if (simulator) await simulator.stop();
    await realtime.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await closeSharedRedis();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

bootstrap().catch((err) => {
  logger.error("Fatal startup error", {
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined
  });
  process.exit(1);
});

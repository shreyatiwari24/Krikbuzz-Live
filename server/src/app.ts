import cors from "cors";
import express from "express";
import helmet from "helmet";
import { getCorsOrigins } from "./config/env.js";
import { AppError, errorHandler, notFoundHandler } from "./middleware/error.js";
import { authRouter } from "./routes/auth.js";
import { healthRouter } from "./routes/health.js";
import { matchesRouter } from "./routes/matches.js";

export function createApp(): express.Express {
  const app = express();
  const allowedOrigins = getCorsOrigins();
  const allowAll = allowedOrigins.includes("*");

  app.set("trust proxy", 1);
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (allowAll || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new AppError(403, "Origin not allowed by CORS", "CORS_FORBIDDEN"));
      },
      // Never combine wildcard origin with credentials
      credentials: !allowAll,
      allowedHeaders: ["Content-Type", "Authorization"],
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
    })
  );
  app.use(express.json({ limit: "64kb" }));

  app.use("/api/health", healthRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/matches", matchesRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load server/.env first, falling back to repo root .env without overriding process.env
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const booleanFromEnv = (defaultValue: boolean) =>
  z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined || val === "") return defaultValue;
      return val.toLowerCase() === "true" || val === "1";
    });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required")
    .default("postgresql://krikbuzz:krikbuzz@localhost:5432/krikbuzz?schema=public"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required").default("redis://localhost:6379"),
  JWT_SECRET: z
    .string()
    .min(16, "JWT_SECRET must be at least 16 characters")
    .default("dev-insecure-jwt-secret-change-me-in-production"),
  JWT_EXPIRES_IN: z.string().default("7d"),
  SIMULATOR_ENABLED: booleanFromEnv(true),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(200).max(60000).default(3000),
  DEFAULT_MATCH_MAX_OVERS: z.coerce.number().int().min(1).max(50).default(5),
  GEMINI_API_KEY: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  GEMINI_MODEL: z.string().default("gemini-3.5-flash-lite"),
  AI_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),
  AI_COMMENTARY_ONLY_WITH_VIEWERS: booleanFromEnv(true),
  AI_COMMENTARY_KEY_EVENTS_ONLY: booleanFromEnv(false),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(8).optional(),
  ADMIN_NAME: z.string().min(1).optional()
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

if (env.NODE_ENV === "production") {
  if (env.JWT_SECRET === "dev-insecure-jwt-secret-change-me-in-production") {
    throw new Error("JWT_SECRET must be explicitly configured in production");
  }
  if (env.JWT_SECRET.length < 32) {
    throw new Error("JWT_SECRET must be at least 32 characters in production");
  }
}

export function getCorsOrigins(): string[] {
  return env.CORS_ORIGIN.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { AppError } from "../middleware/error.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { answerMatchQuestion, isAIConfigured } from "../services/ai.js";
import { postChatMessage } from "../services/chat.js";
import {
  getBallsSince,
  getMatchSummary,
  getRecentChatMessages,
  listMatches
} from "../services/matchService.js";
import { getLeaderboard, getUserPredictions, placePrediction } from "../services/predictions.js";
import { simulateDelivery } from "../services/simulator.js";
import { PREDICTION_BUCKETS } from "../types/domain.js";

const predictionSchema = z.object({
  innings: z.coerce.number().int().min(1).max(2),
  over: z.coerce.number().int().min(1).max(50),
  bucket: z.enum(PREDICTION_BUCKETS)
});

const chatSchema = z.object({
  text: z.string().trim().min(1, "Message text is required").max(400)
});

const askSchema = z.object({
  question: z.string().trim().min(2, "Question is required").max(500)
});

const simulateBodySchema = z
  .object({
    extraType: z.enum(["NONE", "WIDE", "NO_BALL", "BYE", "LEG_BYE"]).optional(),
    runsOffBat: z.number().int().min(0).max(6).optional(),
    extras: z.number().int().min(0).max(6).optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.string().max(40).nullable().optional(),
    batterName: z.string().max(60).optional(),
    bowlerName: z.string().max(60).optional()
  })
  .optional();

const PG_INT4_MAX = 2_147_483_647;
const SAFE_MATCH_ID_RE = /^[a-zA-Z0-9._-]{1,128}$/;

const askRateLimiter = createRateLimiter({
  namespace: "match-ask",
  maxRequests: 20,
  windowMs: 60_000,
  message: "Too many questions right now. Please wait a moment and try again."
});

export const matchesRouter = Router();

matchesRouter.param("id", (_req, _res, next, id: string) => {
  if (!SAFE_MATCH_ID_RE.test(id)) {
    next(new AppError(400, "Invalid match identifier", "INVALID_MATCH_ID"));
    return;
  }
  next();
});

matchesRouter.get("/", async (_req, res, next) => {
  try {
    const matches = await listMatches();
    res.json({
      matches,
      aiMode: isAIConfigured() ? "GEMINI" : "FALLBACK"
    });
  } catch (err) {
    next(err);
  }
});

matchesRouter.get("/:id", async (req, res, next) => {
  try {
    const match = await getMatchSummary(req.params.id!);
    res.json({ match });
  } catch (err) {
    next(err);
  }
});

matchesRouter.get("/:id/balls", async (req, res, next) => {
  try {
    const sinceParam = req.query.since;
    let since = 0;
    if (sinceParam !== undefined && sinceParam !== "") {
      if (typeof sinceParam !== "string" || !/^\d+$/.test(sinceParam)) {
        throw new AppError(400, "Query parameter 'since' must be a non-negative integer", "INVALID_SINCE");
      }
      const parsedSince = Number(sinceParam);
      if (!Number.isSafeInteger(parsedSince) || parsedSince > PG_INT4_MAX) {
        throw new AppError(400, "Query parameter 'since' is out of valid range", "INVALID_SINCE");
      }
      since = parsedSince;
    }

    const balls = await getBallsSince(req.params.id!, since);
    res.json({ balls });
  } catch (err) {
    next(err);
  }
});

matchesRouter.post("/:id/predictions", requireAuth, async (req, res, next) => {
  try {
    const parsed = predictionSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "Invalid prediction payload",
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const prediction = await placePrediction(req.params.id!, req.user!.id, parsed.data);
    res.status(201).json({ prediction });
  } catch (err) {
    next(err);
  }
});

matchesRouter.get("/:id/predictions/me", requireAuth, async (req, res, next) => {
  try {
    const predictions = await getUserPredictions(req.params.id!, req.user!.id);
    res.json({ predictions });
  } catch (err) {
    next(err);
  }
});

matchesRouter.get("/:id/leaderboard", async (req, res, next) => {
  try {
    const leaderboard = await getLeaderboard(req.params.id!);
    res.json({ leaderboard });
  } catch (err) {
    next(err);
  }
});

matchesRouter.get("/:id/chat", async (req, res, next) => {
  try {
    const messages = await getRecentChatMessages(req.params.id!);
    res.json({ messages });
  } catch (err) {
    next(err);
  }
});

matchesRouter.post("/:id/chat", requireAuth, async (req, res, next) => {
  try {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "Invalid chat message",
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const result = await postChatMessage(req.params.id!, req.user!, parsed.data.text);
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof AppError && err.code === "RATE_LIMITED") {
      const retryAfterMs =
        typeof err.details === "object" &&
        err.details !== null &&
        "retryAfterMs" in err.details &&
        typeof err.details.retryAfterMs === "number"
          ? err.details.retryAfterMs
          : 10000;
      res.setHeader("Retry-After", String(Math.ceil(retryAfterMs / 1000)));
    }
    next(err);
  }
});

matchesRouter.post("/:id/ask", askRateLimiter, async (req, res, next) => {
  try {
    const parsed = askSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "Invalid question",
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const result = await answerMatchQuestion(req.params.id!, parsed.data.question);
    if (!result) {
      throw new AppError(404, `Match '${req.params.id}' not found`, "MATCH_NOT_FOUND");
    }

    res.json(result);
  } catch (err) {
    next(err);
  }
});

matchesRouter.post(
  "/:id/simulate",
  requireAuth,
  requireRole("ADMIN"),
  async (req, res, next) => {
    try {
      const parsed = simulateBodySchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(
          400,
          "Invalid simulate payload",
          "VALIDATION_ERROR",
          parsed.error.flatten().fieldErrors
        );
      }

      const result = await simulateDelivery(req.params.id!, parsed.data);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  }
);

import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../middleware/error.js";
import { scorePrediction } from "./cricket.js";
import type {
  LeaderboardEntryDTO,
  PredictionBucket,
  PredictionDTO
} from "../types/domain.js";

function toPredictionDTO(row: {
  id: string;
  matchId: string;
  userId: string;
  cycleNumber: number;
  innings: number;
  over: number;
  bucket: string;
  status: "PENDING" | "SCORED" | "VOID";
  actualRuns: number | null;
  actualBucket: string | null;
  points: number;
  createdAt: Date;
  scoredAt: Date | null;
}): PredictionDTO {
  return {
    id: row.id,
    matchId: row.matchId,
    userId: row.userId,
    cycleNumber: row.cycleNumber,
    innings: row.innings,
    over: row.over,
    bucket: row.bucket as PredictionBucket,
    status: row.status,
    actualRuns: row.actualRuns,
    actualBucket: row.actualBucket as PredictionBucket | null,
    points: row.points,
    createdAt: row.createdAt.toISOString(),
    scoredAt: row.scoredAt ? row.scoredAt.toISOString() : null
  };
}

export async function placePrediction(
  matchId: string,
  userId: string,
  input: { innings: number; over: number; bucket: PredictionBucket }
): Promise<PredictionDTO> {
  try {
    return await prisma.$transaction(async (tx) => {
      // Lock the match row so prediction locking races cleanly with ball generation
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
      }

      const match = await tx.match.findUniqueOrThrow({ where: { id: matchId } });

      if (input.innings !== 1 && input.innings !== 2) {
        throw new AppError(400, "Innings must be 1 or 2", "INVALID_INNINGS");
      }
      if (input.over < 1 || input.over > match.maxOvers) {
        throw new AppError(
          400,
          `Over must be between 1 and ${match.maxOvers}`,
          "INVALID_OVER"
        );
      }

      if (match.phase === "CYCLE_COMPLETE") {
        throw new AppError(
          409,
          "Current match cycle just finished; wait for the next cycle to begin before predicting.",
          "OVER_LOCKED"
        );
      }

      if (input.innings < match.currentInnings) {
        throw new AppError(
          409,
          `Innings ${input.innings} is already completed and locked.`,
          "OVER_LOCKED"
        );
      }

      // Lock as soon as ANY delivery (legal or illegal) has been bowled in that over
      const existingBallInOver = await tx.ball.findFirst({
        where: {
          matchId,
          cycleNumber: match.cycleNumber,
          innings: input.innings,
          over: input.over
        },
        select: { id: true }
      });

      if (existingBallInOver) {
        throw new AppError(
          409,
          `Predictions for innings ${input.innings}, over ${input.over} are locked because the over has already started.`,
          "OVER_LOCKED"
        );
      }

      if (input.innings === match.currentInnings) {
        const currentInnings = await tx.innings.findUnique({
          where: {
            matchId_cycleNumber_inningsNumber: {
              matchId,
              cycleNumber: match.cycleNumber,
              inningsNumber: match.currentInnings
            }
          },
          select: { legalBalls: true }
        });
        const completedOvers = Math.floor((currentInnings?.legalBalls ?? 0) / 6);
        if (input.over <= completedOvers) {
          throw new AppError(
            409,
            `Predictions for innings ${input.innings}, over ${input.over} are locked.`,
            "OVER_LOCKED"
          );
        }
      }

      const duplicate = await tx.prediction.findUnique({
        where: {
          matchId_cycleNumber_innings_over_userId: {
            matchId,
            cycleNumber: match.cycleNumber,
            innings: input.innings,
            over: input.over,
            userId
          }
        },
        select: { id: true }
      });

      if (duplicate) {
        throw new AppError(
          409,
          `You have already submitted a prediction for innings ${input.innings}, over ${input.over}.`,
          "DUPLICATE_PREDICTION"
        );
      }

      const created = await tx.prediction.create({
        data: {
          matchId,
          userId,
          cycleNumber: match.cycleNumber,
          innings: input.innings,
          over: input.over,
          bucket: input.bucket,
          status: "PENDING"
        }
      });

      return toPredictionDTO(created);
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw new AppError(
        409,
        "You have already submitted a prediction for this innings and over.",
        "DUPLICATE_PREDICTION"
      );
    }
    throw err;
  }
}

export async function scoreOverPredictionsTx(
  tx: Prisma.TransactionClient,
  matchId: string,
  cycleNumber: number,
  innings: number,
  over: number
): Promise<number> {
  const pending = await tx.prediction.findMany({
    where: {
      matchId,
      cycleNumber,
      innings,
      over,
      status: "PENDING"
    }
  });

  if (pending.length === 0) return 0;

  // Sum totalRuns across ALL deliveries in this over (legal + wides + no-balls + byes + leg-byes)
  const aggregate = await tx.ball.aggregate({
    where: {
      matchId,
      cycleNumber,
      innings,
      over
    },
    _sum: { totalRuns: true }
  });

  const actualRuns = aggregate._sum.totalRuns ?? 0;
  const now = new Date();

  for (const pred of pending) {
    const result = scorePrediction(pred.bucket as PredictionBucket, actualRuns);

    await tx.prediction.update({
      where: { id: pred.id },
      data: {
        status: "SCORED",
        actualRuns,
        actualBucket: result.actualBucket,
        points: result.points,
        scoredAt: now
      }
    });

    await tx.leaderboardEntry.upsert({
      where: {
        matchId_userId: {
          matchId,
          userId: pred.userId
        }
      },
      create: {
        matchId,
        userId: pred.userId,
        totalPoints: result.points,
        exactHits: result.outcome === "EXACT" ? 1 : 0,
        adjacentHits: result.outcome === "ADJACENT" ? 1 : 0,
        scoredCount: 1
      },
      update: {
        totalPoints: { increment: result.points },
        exactHits: result.outcome === "EXACT" ? { increment: 1 } : undefined,
        adjacentHits: result.outcome === "ADJACENT" ? { increment: 1 } : undefined,
        scoredCount: { increment: 1 }
      }
    });
  }

  return pending.length;
}

export async function voidUnplayedOversTx(
  tx: Prisma.TransactionClient,
  matchId: string,
  cycleNumber: number,
  innings: number,
  completedOver: number
): Promise<void> {
  await tx.prediction.updateMany({
    where: {
      matchId,
      cycleNumber,
      innings,
      over: { gt: completedOver },
      status: "PENDING"
    },
    data: {
      status: "VOID",
      points: 0,
      scoredAt: new Date()
    }
  });
}

export async function getLeaderboard(matchId: string, limit = 50): Promise<LeaderboardEntryDTO[]> {
  const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  const entries = await prisma.leaderboardEntry.findMany({
    where: { matchId },
    include: { user: { select: { name: true } } },
    orderBy: [{ totalPoints: "desc" }, { exactHits: "desc" }, { updatedAt: "asc" }],
    take: limit
  });

  return entries.map((entry, idx) => ({
    rank: idx + 1,
    userId: entry.userId,
    name: entry.user.name,
    totalPoints: entry.totalPoints,
    exactHits: entry.exactHits,
    adjacentHits: entry.adjacentHits,
    scoredCount: entry.scoredCount
  }));
}

export async function getUserPredictions(
  matchId: string,
  userId: string
): Promise<PredictionDTO[]> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true, cycleNumber: true }
  });
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  const rows = await prisma.prediction.findMany({
    where: { matchId, userId },
    orderBy: [{ cycleNumber: "desc" }, { innings: "desc" }, { over: "desc" }],
    take: 30
  });

  return rows.map(toPredictionDTO);
}

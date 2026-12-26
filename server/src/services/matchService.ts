import type { Ball, Innings, Match } from "@prisma/client";
import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../middleware/error.js";
import { calculateRunRate, DEMO_MATCH_ID, formatOvers } from "./cricket.js";
import type {
  BallDTO,
  ChatMessageDTO,
  InningsSummaryDTO,
  MatchSummaryDTO
} from "../types/domain.js";

export function toBallDTO(ball: Ball): BallDTO {
  return {
    id: ball.id,
    matchId: ball.matchId,
    seq: ball.seq,
    cycleNumber: ball.cycleNumber,
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    displayBall: ball.displayBall,
    batterName: ball.batterName,
    bowlerName: ball.bowlerName,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRuns: ball.totalRuns,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    scoreAfter: ball.scoreAfter,
    wicketsAfter: ball.wicketsAfter,
    legalBallsAfter: ball.legalBallsAfter,
    oversAfter: ball.oversAfter,
    runRateAfter: ball.runRateAfter,
    summary: ball.summary,
    commentary: ball.commentary,
    commentarySource: ball.commentarySource,
    commentaryGeneratedAt: ball.commentaryGeneratedAt ? ball.commentaryGeneratedAt.toISOString() : null,
    createdAt: ball.createdAt.toISOString()
  };
}

export function buildMatchSummary(
  match: Match,
  cycleInnings: Innings[],
  startedOversInCurrentInnings: Set<number> = new Set()
): MatchSummaryDTO {
  const sortedInnings = [...cycleInnings].sort((a, b) => a.inningsNumber - b.inningsNumber);
  const inningsDTOs: InningsSummaryDTO[] = sortedInnings.map((inn) => ({
    cycleNumber: inn.cycleNumber,
    inningsNumber: inn.inningsNumber,
    battingTeam: inn.battingTeam,
    bowlingTeam: inn.bowlingTeam,
    runs: inn.runs,
    wickets: inn.wickets,
    legalBalls: inn.legalBalls,
    totalBalls: inn.totalBalls,
    overs: formatOvers(inn.legalBalls),
    runRate: calculateRunRate(inn.runs, inn.legalBalls),
    extras: inn.extras,
    wides: inn.wides,
    noBalls: inn.noBalls,
    fours: inn.fours,
    sixes: inn.sixes,
    status: inn.status
  }));

  const active =
    sortedInnings.find((inn) => inn.inningsNumber === match.currentInnings) ??
    sortedInnings[sortedInnings.length - 1];

  const legalBalls = active?.legalBalls ?? 0;
  const runs = active?.runs ?? 0;
  const currentOver = Math.min(match.maxOvers, Math.floor(legalBalls / 6) + 1);
  const currentOverStarted =
    legalBalls % 6 > 0 || startedOversInCurrentInnings.has(currentOver) || (active?.totalBalls ?? 0) > 0 && currentOver === 1;

  const maxStartedOver = Math.max(
    legalBalls > 0 ? Math.floor((legalBalls - 1) / 6) + 1 : 0,
    ...Array.from(startedOversInCurrentInnings)
  );
  // If currentOver has had any delivery (even an illegal ball before any legal ball), it's locked.
  const actualCurrentOverStarted =
    maxStartedOver >= currentOver || legalBalls % 6 > 0;
  const nextOpenOver = Math.max(1, maxStartedOver + 1);

  let requiredRuns: number | null = null;
  let requiredRunRate: number | null = null;
  if (match.currentInnings === 2 && match.target !== null && match.phase !== "CYCLE_COMPLETE") {
    requiredRuns = Math.max(0, match.target - runs);
    const ballsRemaining = Math.max(0, match.maxOvers * 6 - legalBalls);
    requiredRunRate =
      ballsRemaining > 0 && requiredRuns > 0
        ? Number(((requiredRuns / ballsRemaining) * 6).toFixed(2))
        : 0;
  }

  // Silence unused variable warning intentionally while keeping clear fallback
  void currentOverStarted;

  return {
    id: match.id,
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    status: match.status,
    phase: match.phase,
    maxOvers: match.maxOvers,
    maxWickets: match.maxWickets,
    cycleNumber: match.cycleNumber,
    currentInnings: match.currentInnings,
    lastSeq: match.lastSeq,
    target: match.target,
    resultSummary: match.resultSummary,
    isAlwaysLive: match.isAlwaysLive,
    score: {
      battingTeam: active?.battingTeam ?? match.teamA,
      bowlingTeam: active?.bowlingTeam ?? match.teamB,
      runs,
      wickets: active?.wickets ?? 0,
      overs: formatOvers(legalBalls),
      legalBalls,
      runRate: calculateRunRate(runs, legalBalls),
      extras: active?.extras ?? 0,
      wides: active?.wides ?? 0,
      noBalls: active?.noBalls ?? 0,
      fours: active?.fours ?? 0,
      sixes: active?.sixes ?? 0,
      currentOver,
      nextOpenOver,
      currentOverStarted: actualCurrentOverStarted,
      requiredRuns,
      requiredRunRate
    },
    innings: inningsDTOs,
    updatedAt: match.updatedAt.toISOString()
  };
}

export async function ensureDemoMatch(): Promise<Match> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.match.findUnique({ where: { id: DEMO_MATCH_ID } });
    if (existing) {
      const existingInnings = await tx.innings.findUnique({
        where: {
          matchId_cycleNumber_inningsNumber: {
            matchId: existing.id,
            cycleNumber: existing.cycleNumber,
            inningsNumber: existing.currentInnings
          }
        }
      });
      if (!existingInnings) {
        await tx.innings.create({
          data: {
            matchId: existing.id,
            cycleNumber: existing.cycleNumber,
            inningsNumber: 1,
            battingTeam: existing.teamA,
            bowlingTeam: existing.teamB,
            status: "LIVE"
          }
        });
      }
      return existing;
    }

    const match = await tx.match.create({
      data: {
        id: DEMO_MATCH_ID,
        title: "Krikbuzz Live Demo: Mumbai Titans vs Bengaluru Royals",
        teamA: "Mumbai Titans",
        teamB: "Bengaluru Royals",
        status: "LIVE",
        phase: "IN_PROGRESS",
        maxOvers: env.DEFAULT_MATCH_MAX_OVERS,
        maxWickets: 10,
        cycleNumber: 1,
        currentInnings: 1,
        lastSeq: 0,
        isAlwaysLive: true
      }
    });

    await tx.innings.create({
      data: {
        matchId: match.id,
        cycleNumber: 1,
        inningsNumber: 1,
        battingTeam: match.teamA,
        bowlingTeam: match.teamB,
        status: "LIVE"
      }
    });

    return match;
  });
}

export async function getMatchSummary(matchId: string): Promise<MatchSummaryDTO> {
  const match = await prisma.match.findUnique({ where: { id: matchId } });
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  const [cycleInnings, startedOverRows] = await Promise.all([
    prisma.innings.findMany({
      where: { matchId: match.id, cycleNumber: match.cycleNumber },
      orderBy: { inningsNumber: "asc" }
    }),
    prisma.ball.findMany({
      where: {
        matchId: match.id,
        cycleNumber: match.cycleNumber,
        innings: match.currentInnings
      },
      select: { over: true },
      distinct: ["over"]
    })
  ]);

  const startedOvers = new Set(startedOverRows.map((row) => row.over));
  return buildMatchSummary(match, cycleInnings, startedOvers);
}

export async function listMatches(): Promise<MatchSummaryDTO[]> {
  const matches = await prisma.match.findMany({
    orderBy: [{ isAlwaysLive: "desc" }, { createdAt: "asc" }]
  });

  return Promise.all(matches.map((match) => getMatchSummary(match.id)));
}

export async function getBallsSince(matchId: string, sinceSeq: number, limit = 1000): Promise<BallDTO[]> {
  const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: sinceSeq }
    },
    orderBy: { seq: "asc" },
    take: limit
  });

  return balls.map(toBallDTO);
}

export async function getRecentChatMessages(matchId: string, limit = 50): Promise<ChatMessageDTO[]> {
  const match = await prisma.match.findUnique({ where: { id: matchId }, select: { id: true } });
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
  }

  const messages = await prisma.chatMessage.findMany({
    where: { matchId },
    include: { user: { select: { name: true, role: true } } },
    orderBy: { createdAt: "desc" },
    take: limit
  });

  return messages.reverse().map((msg) => ({
    id: msg.id,
    matchId: msg.matchId,
    userId: msg.userId,
    userName: msg.user.name,
    userRole: msg.user.role,
    text: msg.text,
    moderationSource: msg.moderationSource,
    createdAt: msg.createdAt.toISOString()
  }));
}

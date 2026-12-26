import { randomUUID } from "node:crypto";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { prisma } from "../lib/prisma.js";
import { getRedisBundle, matchChannel, simulatorLockKey } from "../lib/redis.js";
import { AppError } from "../middleware/error.js";
import { generateCommentaryForBall, buildDeterministicCommentary } from "./ai.js";
import {
  applyDeliveryToState,
  computeResultSummary,
  DEMO_MATCH_ID,
  isInningsComplete
} from "./cricket.js";
import { buildMatchSummary, toBallDTO } from "./matchService.js";
import { getLeaderboard, scoreOverPredictionsTx, voidUnplayedOversTx } from "./predictions.js";
import type {
  BallDTO,
  DeliveryOutcomeInput,
  MatchSummaryDTO,
  RealtimeEvent
} from "../types/domain.js";

export interface SimulateDeliveryResult {
  ball: BallDTO;
  match: MatchSummaryDTO;
  overCompleted: boolean;
  inningsCompleted: boolean;
  matchCompleted: boolean;
  scoredPredictionsCount: number;
}

function isKeyDelivery(ball: BallDTO): boolean {
  return (
    ball.isWicket ||
    ball.runsOffBat === 4 ||
    ball.runsOffBat === 6 ||
    ball.extraType !== "NONE" ||
    (ball.isLegal && ball.legalBallsAfter > 0 && ball.legalBallsAfter % 6 === 0)
  );
}

function scheduleAsyncCommentary(
  ball: BallDTO,
  battingTeam: string,
  bowlingTeam: string,
  options?: { forceFallback?: boolean }
): void {
  setImmediate(() => {
    void (async () => {
      try {
        const useFallbackOnly =
          options?.forceFallback ||
          (env.AI_COMMENTARY_KEY_EVENTS_ONLY && !isKeyDelivery(ball));
        const result = useFallbackOnly
          ? {
              commentary: buildDeterministicCommentary(ball, battingTeam, bowlingTeam),
              source: "FALLBACK" as const
            }
          : await generateCommentaryForBall(ball, battingTeam, bowlingTeam);
        const generatedAt = new Date();

        await prisma.ball.update({
          where: { id: ball.id },
          data: {
            commentary: result.commentary,
            commentarySource: result.source,
            commentaryGeneratedAt: generatedAt
          }
        });

        const event: RealtimeEvent = {
          type: "commentary",
          matchId: ball.matchId,
          seq: ball.seq,
          commentary: result.commentary,
          commentarySource: result.source,
          commentaryGeneratedAt: generatedAt.toISOString()
        };

        const { pub } = getRedisBundle();
        await pub.publish(matchChannel(ball.matchId), JSON.stringify(event));
      } catch (err) {
        logger.warn("Async commentary persistence/publish failed", {
          matchId: ball.matchId,
          seq: ball.seq,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    })();
  });
}

export async function simulateDelivery(
  matchId: string,
  input?: DeliveryOutcomeInput,
  options?: { skipAsyncCommentary?: boolean; forceFallbackCommentary?: boolean; rng?: () => number }
): Promise<SimulateDeliveryResult> {
  const txResult = await prisma.$transaction(async (tx) => {
    // Serialize all sequence generation and state transitions per match
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE
    `;
    if (locked.length === 0) {
      throw new AppError(404, `Match '${matchId}' not found`, "MATCH_NOT_FOUND");
    }

    let match = await tx.match.findUniqueOrThrow({ where: { id: matchId } });

    // If the previous delivery completed the match cycle, loop cleanly into a new cycle
    // while strictly preserving history and incrementing lastSeq monotonically.
    if (match.phase === "CYCLE_COMPLETE" || match.status === "COMPLETED") {
      const nextCycle = match.cycleNumber + 1;
      const firstBatter = nextCycle % 2 === 1 ? match.teamA : match.teamB;
      const firstBowler = nextCycle % 2 === 1 ? match.teamB : match.teamA;

      match = await tx.match.update({
        where: { id: matchId },
        data: {
          cycleNumber: nextCycle,
          currentInnings: 1,
          status: "LIVE",
          phase: "IN_PROGRESS",
          target: null,
          resultSummary: null
        }
      });

      await tx.innings.create({
        data: {
          matchId,
          cycleNumber: nextCycle,
          inningsNumber: 1,
          battingTeam: firstBatter,
          bowlingTeam: firstBowler,
          status: "LIVE"
        }
      });
    }

    let activeInnings = await tx.innings.findUnique({
      where: {
        matchId_cycleNumber_inningsNumber: {
          matchId,
          cycleNumber: match.cycleNumber,
          inningsNumber: match.currentInnings
        }
      }
    });

    if (!activeInnings) {
      activeInnings = await tx.innings.create({
        data: {
          matchId,
          cycleNumber: match.cycleNumber,
          inningsNumber: match.currentInnings,
          battingTeam: match.currentInnings === 1 ? match.teamA : match.teamB,
          bowlingTeam: match.currentInnings === 1 ? match.teamB : match.teamA,
          status: "LIVE"
        }
      });
    }

    const computed = applyDeliveryToState(
      {
        battingTeam: activeInnings.battingTeam,
        bowlingTeam: activeInnings.bowlingTeam,
        runs: activeInnings.runs,
        wickets: activeInnings.wickets,
        legalBalls: activeInnings.legalBalls,
        maxOvers: match.maxOvers,
        maxWickets: match.maxWickets
      },
      input,
      options?.rng
    );

    const nextSeq = match.lastSeq + 1;

    const createdBall = await tx.ball.create({
      data: {
        matchId,
        inningsId: activeInnings.id,
        seq: nextSeq,
        cycleNumber: match.cycleNumber,
        innings: match.currentInnings,
        over: computed.over,
        ballInOver: computed.ballInOver,
        displayBall: computed.displayBall,
        batterName: computed.batterName,
        bowlerName: computed.bowlerName,
        runsOffBat: computed.runsOffBat,
        extras: computed.extras,
        extraType: computed.extraType,
        totalRuns: computed.totalRuns,
        isLegal: computed.isLegal,
        isWicket: computed.isWicket,
        wicketType: computed.wicketType,
        scoreAfter: computed.scoreAfter,
        wicketsAfter: computed.wicketsAfter,
        legalBallsAfter: computed.legalBallsAfter,
        oversAfter: computed.oversAfter,
        runRateAfter: computed.runRateAfter,
        summary: computed.summary
      }
    });

    const updatedInnings = await tx.innings.update({
      where: { id: activeInnings.id },
      data: {
        runs: computed.scoreAfter,
        wickets: computed.wicketsAfter,
        legalBalls: computed.legalBallsAfter,
        totalBalls: { increment: 1 },
        extras: { increment: computed.extras },
        wides: computed.extraType === "WIDE" ? { increment: 1 } : undefined,
        noBalls: computed.extraType === "NO_BALL" ? { increment: 1 } : undefined,
        fours: computed.runsOffBat === 4 ? { increment: 1 } : undefined,
        sixes: computed.runsOffBat === 6 ? { increment: 1 } : undefined
      }
    });

    const overCompleted =
      computed.isLegal && computed.legalBallsAfter > 0 && computed.legalBallsAfter % 6 === 0;

    const inningsCompleted = isInningsComplete(
      computed.legalBallsAfter,
      computed.wicketsAfter,
      computed.scoreAfter,
      match.maxOvers,
      match.maxWickets,
      match.currentInnings === 2 ? match.target : null
    );

    let scoredPredictionsCount = 0;
    if (overCompleted || inningsCompleted) {
      scoredPredictionsCount += await scoreOverPredictionsTx(
        tx,
        matchId,
        match.cycleNumber,
        match.currentInnings,
        computed.over
      );
    }

    let matchCompleted = false;
    let updatedMatch = await tx.match.update({
      where: { id: matchId },
      data: { lastSeq: nextSeq }
    });

    if (inningsCompleted) {
      await tx.innings.update({
        where: { id: updatedInnings.id },
        data: { status: "COMPLETED", completedAt: new Date() }
      });

      // Void predictions placed for overs that will never be bowled (e.g., early all-out or chase completed)
      await voidUnplayedOversTx(
        tx,
        matchId,
        match.cycleNumber,
        match.currentInnings,
        computed.over
      );

      if (match.currentInnings === 1) {
        const target = updatedInnings.runs + 1;
        updatedMatch = await tx.match.update({
          where: { id: matchId },
          data: {
            currentInnings: 2,
            target,
            phase: "IN_PROGRESS",
            status: "LIVE"
          }
        });

        await tx.innings.create({
          data: {
            matchId,
            cycleNumber: match.cycleNumber,
            inningsNumber: 2,
            battingTeam: updatedInnings.bowlingTeam,
            bowlingTeam: updatedInnings.battingTeam,
            status: "LIVE"
          }
        });
      } else {
        matchCompleted = true;
        const innings1 = await tx.innings.findUnique({
          where: {
            matchId_cycleNumber_inningsNumber: {
              matchId,
              cycleNumber: match.cycleNumber,
              inningsNumber: 1
            }
          }
        });
        const resultSummary = computeResultSummary(
          innings1?.battingTeam ?? match.teamA,
          updatedInnings.battingTeam,
          innings1?.runs ?? 0,
          updatedInnings.runs,
          updatedInnings.wickets,
          match.maxWickets
        );

        updatedMatch = await tx.match.update({
          where: { id: matchId },
          data: {
            phase: "CYCLE_COMPLETE",
            status: match.isAlwaysLive ? "LIVE" : "COMPLETED",
            resultSummary
          }
        });
      }
    }

    const [cycleInnings, startedOverRows] = await Promise.all([
      tx.innings.findMany({
        where: { matchId, cycleNumber: updatedMatch.cycleNumber },
        orderBy: { inningsNumber: "asc" }
      }),
      tx.ball.findMany({
        where: {
          matchId,
          cycleNumber: updatedMatch.cycleNumber,
          innings: updatedMatch.currentInnings
        },
        select: { over: true },
        distinct: ["over"]
      })
    ]);

    const matchSummary = buildMatchSummary(
      updatedMatch,
      cycleInnings,
      new Set(startedOverRows.map((row) => row.over))
    );

    return {
      ball: toBallDTO(createdBall),
      match: matchSummary,
      battingTeam: activeInnings.battingTeam,
      bowlingTeam: activeInnings.bowlingTeam,
      overCompleted,
      inningsCompleted,
      matchCompleted,
      scoredPredictionsCount
    };
  });

  // Publish AFTER transaction commits so PostgreSQL is always authoritative
  const { pub } = getRedisBundle();
  const ballEvent: RealtimeEvent = {
    type: "ball",
    matchId,
    seq: txResult.ball.seq,
    ball: txResult.ball,
    match: txResult.match
  };
  await pub.publish(matchChannel(matchId), JSON.stringify(ballEvent));

  if (txResult.scoredPredictionsCount > 0) {
    const leaderboard = await getLeaderboard(matchId);
    const lbEvent: RealtimeEvent = {
      type: "leaderboard",
      matchId,
      leaderboard
    };
    await pub.publish(matchChannel(matchId), JSON.stringify(lbEvent));
  }

  // Trigger AI commentary asynchronously so latency never delays scoring or WS delivery
  if (!options?.skipAsyncCommentary) {
    scheduleAsyncCommentary(txResult.ball, txResult.battingTeam, txResult.bowlingTeam, {
      forceFallback: options?.forceFallbackCommentary
    });
  }

  return {
    ball: txResult.ball,
    match: txResult.match,
    overCompleted: txResult.overCompleted,
    inningsCompleted: txResult.inningsCompleted,
    matchCompleted: txResult.matchCompleted,
    scoredPredictionsCount: txResult.scoredPredictionsCount
  };
}

// ── Redis Leader-Locked Continuous Simulator ────────────────────────────────

const RENEW_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("pexpire", KEYS[1], ARGV[2])
else
  return 0
end
`;

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

export interface SimulatorController {
  stop: () => Promise<void>;
  isLeader: () => boolean;
}

export function startMatchSimulator(
  matchId = DEMO_MATCH_ID,
  intervalMs = env.SIMULATOR_INTERVAL_MS,
  getViewerCount?: (matchId: string) => number
): SimulatorController {
  const lockKey = simulatorLockKey(matchId);
  const lockToken = `${process.pid}-${randomUUID()}`;
  const lockTtlMs = Math.max(10_000, intervalMs * 3);

  let stopped = false;
  let leader = false;
  let timer: NodeJS.Timeout | null = null;
  let ticking = false;

  async function acquireOrRenewLock(): Promise<boolean> {
    const { cmd } = getRedisBundle();
    if (leader) {
      const renewed = await cmd.eval(RENEW_LOCK_LUA, 1, lockKey, lockToken, String(lockTtlMs));
      leader = Number(renewed) === 1;
      return leader;
    }

    const acquired = await cmd.set(lockKey, lockToken, "PX", lockTtlMs, "NX");
    leader = acquired === "OK";
    if (leader) {
      logger.info("Acquired simulator leader lock", { matchId, intervalMs });
    }
    return leader;
  }

  async function tick(): Promise<void> {
    if (stopped || ticking) return;
    ticking = true;
    try {
      const hasLock = await acquireOrRenewLock();
      if (hasLock && !stopped) {
        const viewers = getViewerCount ? getViewerCount(matchId) : 1;
        const forceFallbackCommentary = env.AI_COMMENTARY_ONLY_WITH_VIEWERS && viewers === 0;
        const res = await simulateDelivery(matchId, undefined, { forceFallbackCommentary });
        logger.debug("Simulated delivery", {
          matchId,
          seq: res.ball.seq,
          innings: res.ball.innings,
          displayBall: res.ball.displayBall,
          summary: res.ball.summary
        });
      }
    } catch (err) {
      logger.warn("Simulator tick failed", {
        matchId,
        error: err instanceof Error ? err.message : String(err)
      });
    } finally {
      ticking = false;
      if (!stopped) {
        timer = setTimeout(() => {
          void tick();
        }, intervalMs);
        timer.unref();
      }
    }
  }

  timer = setTimeout(() => {
    void tick();
  }, 500);
  timer.unref();

  return {
    isLeader: () => leader,
    async stop() {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (leader) {
        const { cmd } = getRedisBundle();
        await cmd.eval(RELEASE_LOCK_LUA, 1, lockKey, lockToken).catch(() => undefined);
        leader = false;
        logger.info("Released simulator leader lock", { matchId });
      }
    }
  };
}

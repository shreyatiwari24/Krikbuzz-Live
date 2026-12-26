import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { closeSharedRedis } from "../src/lib/redis.js";
import {
  applyDeliveryToState,
  bucketForRuns,
  calculateRunRate,
  formatOvers,
  scorePrediction
} from "../src/services/cricket.js";
import { getMatchSummary } from "../src/services/matchService.js";
import { simulateDelivery } from "../src/services/simulator.js";
import { cleanupTestMatch, createTestMatch } from "./helpers/testSetup.js";

describe("Cricket scoring engine and persistent sequence ordering", () => {
  const createdMatchIds: string[] = [];

  afterAll(async () => {
    for (const id of createdMatchIds) await cleanupTestMatch(id);
    await closeSharedRedis();
    await prisma.$disconnect();
  });

  it("handles legal deliveries, wides, no-balls, overs, and run rate accurately", () => {
    expect(formatOvers(0)).toBe("0.0");
    expect(formatOvers(5)).toBe("0.5");
    expect(formatOvers(6)).toBe("1.0");
    expect(formatOvers(13)).toBe("2.1");
    expect(calculateRunRate(12, 6)).toBe(12);
    expect(calculateRunRate(9, 3)).toBe(18);
    expect(calculateRunRate(10, 0)).toBe(0);

    expect(bucketForRuns(0)).toBe("0-5");
    expect(bucketForRuns(5)).toBe("0-5");
    expect(bucketForRuns(6)).toBe("6-10");
    expect(bucketForRuns(10)).toBe("6-10");
    expect(bucketForRuns(11)).toBe("11+");

    expect(scorePrediction("0-5", 4).points).toBe(10);
    expect(scorePrediction("0-5", 7).points).toBe(3);
    expect(scorePrediction("0-5", 14).points).toBe(0);

    const wide = applyDeliveryToState(
      {
        battingTeam: "Alpha XI",
        bowlingTeam: "Beta XI",
        runs: 4,
        wickets: 0,
        legalBalls: 2,
        maxOvers: 5,
        maxWickets: 10
      },
      { extraType: "WIDE" }
    );
    expect(wide.isLegal).toBe(false);
    expect(wide.legalBallsAfter).toBe(2);
    expect(wide.oversAfter).toBe("0.2");
    expect(wide.totalRuns).toBe(1);
    expect(wide.scoreAfter).toBe(5);

    const nb = applyDeliveryToState(
      {
        battingTeam: "Alpha XI",
        bowlingTeam: "Beta XI",
        runs: 5,
        wickets: 0,
        legalBalls: 2,
        maxOvers: 5,
        maxWickets: 10
      },
      { extraType: "NO_BALL", runsOffBat: 4 }
    );
    expect(nb.isLegal).toBe(false);
    expect(nb.legalBallsAfter).toBe(2);
    expect(nb.extras).toBe(1);
    expect(nb.totalRuns).toBe(5);
    expect(nb.scoreAfter).toBe(10);
  });

  it("persists strictly increasing seq across wides, no-balls, innings transitions, and match looping", async () => {
    const matchId = await createTestMatch({ maxOvers: 1, maxWickets: 2, isAlwaysLive: true });
    createdMatchIds.push(matchId);

    // Ball 1: Wide (illegal, does not consume legal ball)
    const b1 = await simulateDelivery(
      matchId,
      { extraType: "WIDE" },
      { skipAsyncCommentary: true }
    );
    expect(b1.ball.seq).toBe(1);
    expect(b1.ball.isLegal).toBe(false);
    expect(b1.match.score.overs).toBe("0.0");
    expect(b1.match.score.runs).toBe(1);
    expect(b1.match.score.wides).toBe(1);

    // Ball 2: No-ball + 2 (illegal)
    const b2 = await simulateDelivery(
      matchId,
      { extraType: "NO_BALL", runsOffBat: 2 },
      { skipAsyncCommentary: true }
    );
    expect(b2.ball.seq).toBe(2);
    expect(b2.ball.isLegal).toBe(false);
    expect(b2.match.score.overs).toBe("0.0");
    expect(b2.match.score.runs).toBe(4);
    expect(b2.match.score.noBalls).toBe(1);

    // 6 legal balls complete innings 1 (maxOvers = 1)
    let lastRes = b2;
    for (let i = 0; i < 6; i++) {
      lastRes = await simulateDelivery(
        matchId,
        { extraType: "NONE", runsOffBat: 1, isWicket: false },
        { skipAsyncCommentary: true }
      );
    }
    expect(lastRes.overCompleted).toBe(true);
    expect(lastRes.inningsCompleted).toBe(true);
    expect(lastRes.match.currentInnings).toBe(2);
    expect(lastRes.match.target).toBe(11); // 4 extras/bat + 6 singles = 10 -> target 11
    expect(lastRes.ball.seq).toBe(8);

    // Innings 2: 2 consecutive wickets ends innings 2 (maxWickets = 2) -> CYCLE_COMPLETE
    await simulateDelivery(
      matchId,
      { extraType: "NONE", runsOffBat: 0, isWicket: true, wicketType: "BOWLED" },
      { skipAsyncCommentary: true }
    );
    const ended = await simulateDelivery(
      matchId,
      { extraType: "NONE", runsOffBat: 0, isWicket: true, wicketType: "CAUGHT" },
      { skipAsyncCommentary: true }
    );
    expect(ended.matchCompleted).toBe(true);
    expect(ended.match.phase).toBe("CYCLE_COMPLETE");
    expect(ended.match.resultSummary).toContain("won by 10 runs");
    expect(ended.ball.seq).toBe(10);

    // Next delivery loops into cycle 2 while keeping seq strictly increasing (11)
    const looped = await simulateDelivery(
      matchId,
      { extraType: "NONE", runsOffBat: 6 },
      { skipAsyncCommentary: true }
    );
    expect(looped.ball.seq).toBe(11);
    expect(looped.match.cycleNumber).toBe(2);
    expect(looped.match.currentInnings).toBe(1);
    expect(looped.match.score.runs).toBe(6);

    const summary = await getMatchSummary(matchId);
    expect(summary.lastSeq).toBe(11);

    const allBalls = await prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: "asc" }
    });
    expect(allBalls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("assigns strictly contiguous seq under concurrent simulateDelivery calls", async () => {
    const matchId = await createTestMatch({ maxOvers: 5, maxWickets: 10 });
    createdMatchIds.push(matchId);

    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        simulateDelivery(
          matchId,
          { extraType: "NONE", runsOffBat: 1 },
          { skipAsyncCommentary: true }
        )
      )
    );
    const seqs = results.map((r) => r.ball.seq).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

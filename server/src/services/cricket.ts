import type { ExtraType } from "@prisma/client";
import {
  PREDICTION_BUCKETS,
  type DeliveryOutcomeInput,
  type PredictionBucket
} from "../types/domain.js";

export const DEMO_MATCH_ID = "demo";

export const TEAM_SQUADS: Record<string, { batters: string[]; bowlers: string[] }> = {
  "Mumbai Titans": {
    batters: [
      "R. Sharma",
      "I. Kishan",
      "S. Yadav",
      "T. Varma",
      "H. Pandya",
      "T. David",
      "N. Dhir",
      "P. Chawla",
      "J. Bumrah",
      "G. Coetzee",
      "A. Madhwal"
    ],
    bowlers: ["J. Bumrah", "H. Pandya", "G. Coetzee", "P. Chawla", "A. Madhwal"]
  },
  "Bengaluru Royals": {
    batters: [
      "V. Kohli",
      "F. du Plessis",
      "R. Patidar",
      "G. Maxwell",
      "C. Green",
      "D. Karthik",
      "M. Lomror",
      "K. Sharma",
      "M. Siraj",
      "Y. Dayal",
      "L. Ferguson"
    ],
    bowlers: ["M. Siraj", "L. Ferguson", "Y. Dayal", "G. Maxwell", "K. Sharma"]
  }
};

const WICKET_TYPES = ["CAUGHT", "BOWLED", "LBW", "RUN_OUT", "STUMPED"] as const;

export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, legalBalls);
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs / legalBalls) * 6).toFixed(2));
}

export function isLegalExtra(extraType: ExtraType): boolean {
  return extraType !== "WIDE" && extraType !== "NO_BALL";
}

export function bucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function scorePrediction(predicted: PredictionBucket, actualRuns: number): {
  actualBucket: PredictionBucket;
  points: number;
  outcome: "EXACT" | "ADJACENT" | "MISS";
} {
  const actualBucket = bucketForRuns(actualRuns);
  const predictedIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  const distance = Math.abs(predictedIdx - actualIdx);
  if (distance === 0) return { actualBucket, points: 10, outcome: "EXACT" };
  if (distance === 1) return { actualBucket, points: 3, outcome: "ADJACENT" };
  return { actualBucket, points: 0, outcome: "MISS" };
}

export interface ComputedDelivery {
  over: number;
  ballInOver: number;
  displayBall: string;
  batterName: string;
  bowlerName: string;
  runsOffBat: number;
  extras: number;
  extraType: ExtraType;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  scoreAfter: number;
  wicketsAfter: number;
  legalBallsAfter: number;
  oversAfter: string;
  runRateAfter: number;
  summary: string;
}

export interface InningsStateForBall {
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  maxOvers: number;
  maxWickets: number;
}

export function pickPlayers(
  battingTeam: string,
  bowlingTeam: string,
  wickets: number,
  legalBallsBefore: number
): { batterName: string; bowlerName: string } {
  const fallbackBatters = ["Batter 1", "Batter 2", "Batter 3", "Batter 4", "Batter 5", "Batter 6"];
  const fallbackBowlers = ["Bowler 1", "Bowler 2", "Bowler 3", "Bowler 4", "Bowler 5"];
  const batters = TEAM_SQUADS[battingTeam]?.batters ?? fallbackBatters;
  const bowlers = TEAM_SQUADS[bowlingTeam]?.bowlers ?? fallbackBowlers;
  const overIndex = Math.floor(legalBallsBefore / 6);
  const batterIdx = Math.min(wickets + (legalBallsBefore % 2), batters.length - 1);
  const bowlerIdx = overIndex % bowlers.length;
  return {
    batterName: batters[batterIdx] ?? "Batter",
    bowlerName: bowlers[bowlerIdx] ?? "Bowler"
  };
}

export function generateRandomDelivery(rng: () => number = Math.random): Required<
  Pick<DeliveryOutcomeInput, "extraType" | "runsOffBat" | "extras" | "isWicket" | "wicketType">
> {
  const roll = rng();

  // Weighted realistic T5/T20 delivery distribution
  if (roll < 0.06) {
    return { extraType: "WIDE", runsOffBat: 0, extras: 1, isWicket: false, wicketType: null };
  }
  if (roll < 0.095) {
    const batRunsRoll = rng();
    const runsOffBat = batRunsRoll < 0.5 ? 0 : batRunsRoll < 0.78 ? 1 : batRunsRoll < 0.92 ? 4 : 6;
    return { extraType: "NO_BALL", runsOffBat, extras: 1, isWicket: false, wicketType: null };
  }
  if (roll < 0.165) {
    const wicketType = WICKET_TYPES[Math.floor(rng() * WICKET_TYPES.length)] ?? "CAUGHT";
    return { extraType: "NONE", runsOffBat: 0, extras: 0, isWicket: true, wicketType };
  }
  if (roll < 0.42) {
    return { extraType: "NONE", runsOffBat: 0, extras: 0, isWicket: false, wicketType: null };
  }
  if (roll < 0.70) {
    return { extraType: "NONE", runsOffBat: 1, extras: 0, isWicket: false, wicketType: null };
  }
  if (roll < 0.81) {
    return { extraType: "NONE", runsOffBat: 2, extras: 0, isWicket: false, wicketType: null };
  }
  if (roll < 0.83) {
    return { extraType: "NONE", runsOffBat: 3, extras: 0, isWicket: false, wicketType: null };
  }
  if (roll < 0.94) {
    return { extraType: "NONE", runsOffBat: 4, extras: 0, isWicket: false, wicketType: null };
  }
  return { extraType: "NONE", runsOffBat: 6, extras: 0, isWicket: false, wicketType: null };
}

export function applyDeliveryToState(
  state: InningsStateForBall,
  input?: DeliveryOutcomeInput,
  rng: () => number = Math.random
): ComputedDelivery {
  const generated = generateRandomDelivery(rng);
  const extraType: ExtraType = input?.extraType ?? generated.extraType;
  const isLegal = isLegalExtra(extraType);

  let runsOffBat = input?.runsOffBat ?? generated.runsOffBat;
  let extras = input?.extras ?? generated.extras;
  const isWicket = input?.isWicket ?? (input?.extraType !== undefined ? false : generated.isWicket);
  const wicketType = isWicket ? (input?.wicketType ?? generated.wicketType ?? "CAUGHT") : null;

  // Enforce official cricket extra invariants regardless of caller overrides
  if (extraType === "WIDE") {
    runsOffBat = 0;
    extras = Math.max(1, extras);
  }
  if (extraType === "NO_BALL") {
    extras = Math.max(1, extras);
  }
  if (extraType === "BYE" || extraType === "LEG_BYE") {
    runsOffBat = 0;
    extras = Math.max(1, extras);
  }
  if (extraType === "NONE") {
    extras = 0;
  }

  const totalRuns = runsOffBat + extras;
  const over = Math.floor(state.legalBalls / 6) + 1;
  const legalInCurrentOverBefore = state.legalBalls % 6;
  const legalBallsAfter = state.legalBalls + (isLegal ? 1 : 0);
  const ballInOver = isLegal ? legalInCurrentOverBefore + 1 : legalInCurrentOverBefore;
  const oversAfter = formatOvers(legalBallsAfter);
  const scoreAfter = state.runs + totalRuns;
  const wicketsAfter = Math.min(state.maxWickets, state.wickets + (isWicket ? 1 : 0));
  const runRateAfter = calculateRunRate(scoreAfter, legalBallsAfter);

  const extraTag =
    extraType === "WIDE"
      ? "WD"
      : extraType === "NO_BALL"
        ? "NB"
        : extraType === "BYE"
          ? "B"
          : extraType === "LEG_BYE"
            ? "LB"
            : "";

  const displayBall = isLegal
    ? `${over - 1}.${legalInCurrentOverBefore + 1}${extraTag ? ` (${extraTag})` : ""}`
    : `${over - 1}.${legalInCurrentOverBefore} (${extraTag})`;

  const defaults = pickPlayers(state.battingTeam, state.bowlingTeam, state.wickets, state.legalBalls);
  const batterName = input?.batterName?.trim() || defaults.batterName;
  const bowlerName = input?.bowlerName?.trim() || defaults.bowlerName;

  let summary: string;
  if (isWicket) {
    summary = `WICKET (${wicketType})`;
  } else if (extraType === "WIDE") {
    summary = `WIDE +${totalRuns}`;
  } else if (extraType === "NO_BALL") {
    summary = runsOffBat > 0 ? `NO BALL +${totalRuns} (${runsOffBat} bat)` : `NO BALL +${totalRuns}`;
  } else if (extraType === "BYE") {
    summary = `BYE +${totalRuns}`;
  } else if (extraType === "LEG_BYE") {
    summary = `LEG BYE +${totalRuns}`;
  } else if (runsOffBat === 6) {
    summary = "SIX";
  } else if (runsOffBat === 4) {
    summary = "FOUR";
  } else if (runsOffBat === 0) {
    summary = "DOT";
  } else if (runsOffBat === 1) {
    summary = "1 run";
  } else {
    summary = `${runsOffBat} runs`;
  }

  return {
    over,
    ballInOver,
    displayBall,
    batterName,
    bowlerName,
    runsOffBat,
    extras,
    extraType,
    totalRuns,
    isLegal,
    isWicket,
    wicketType,
    scoreAfter,
    wicketsAfter,
    legalBallsAfter,
    oversAfter,
    runRateAfter,
    summary
  };
}

export function isInningsComplete(
  legalBalls: number,
  wickets: number,
  runs: number,
  maxOvers: number,
  maxWickets: number,
  target: number | null
): boolean {
  if (target !== null && runs >= target) return true;
  if (wickets >= maxWickets) return true;
  if (legalBalls >= maxOvers * 6) return true;
  return false;
}

export function computeResultSummary(
  teamA: string,
  teamB: string,
  innings1Runs: number,
  innings2Runs: number,
  innings2Wickets: number,
  maxWickets: number
): string {
  if (innings2Runs > innings1Runs) {
    const wicketsLeft = Math.max(1, maxWickets - innings2Wickets);
    return `${teamB} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? "" : "s"}`;
  }
  if (innings1Runs > innings2Runs) {
    const margin = innings1Runs - innings2Runs;
    return `${teamA} won by ${margin} run${margin === 1 ? "" : "s"}`;
  }
  return `Match tied (${innings1Runs}-${innings2Runs})`;
}

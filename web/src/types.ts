export type Role = "FAN" | "ADMIN";
export type ExtraType = "NONE" | "WIDE" | "NO_BALL" | "BYE" | "LEG_BYE";
export type PredictionBucket = "0-5" | "6-10" | "11+";
export type CommentarySource = "GEMINI" | "FALLBACK";
export type ModerationSource = "GEMINI" | "FALLBACK_LOCAL";

export const PREDICTION_BUCKETS: PredictionBucket[] = ["0-5", "6-10", "11+"];

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

export interface BallDTO {
  id: string;
  matchId: string;
  seq: number;
  cycleNumber: number;
  innings: number;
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
  commentary: string | null;
  commentarySource: CommentarySource | null;
  commentaryGeneratedAt: string | null;
  createdAt: string;
}

export interface InningsSummaryDTO {
  cycleNumber: number;
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  totalBalls: number;
  overs: string;
  runRate: number;
  extras: number;
  wides: number;
  noBalls: number;
  fours: number;
  sixes: number;
  status: "LIVE" | "COMPLETED";
}

export interface MatchSummaryDTO {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: "LIVE" | "COMPLETED";
  phase: string;
  maxOvers: number;
  maxWickets: number;
  cycleNumber: number;
  currentInnings: number;
  lastSeq: number;
  target: number | null;
  resultSummary: string | null;
  isAlwaysLive: boolean;
  score: {
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    legalBalls: number;
    runRate: number;
    extras: number;
    wides: number;
    noBalls: number;
    fours: number;
    sixes: number;
    currentOver: number;
    nextOpenOver: number;
    currentOverStarted: boolean;
    requiredRuns: number | null;
    requiredRunRate: number | null;
  };
  innings: InningsSummaryDTO[];
  updatedAt: string;
}

export interface PredictionDTO {
  id: string;
  matchId: string;
  userId: string;
  cycleNumber: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  status: "PENDING" | "SCORED" | "VOID";
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number;
  createdAt: string;
  scoredAt: string | null;
}

export interface LeaderboardEntryDTO {
  rank: number;
  userId: string;
  name: string;
  totalPoints: number;
  exactHits: number;
  adjacentHits: number;
  scoredCount: number;
}

export interface ChatMessageDTO {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: Role;
  text: string;
  moderationSource: ModerationSource;
  createdAt: string;
}

export interface AskResponseDTO {
  answer: string;
  source: CommentarySource;
  grounded: boolean;
  refused: boolean;
  factsUsed: string[];
  disclaimer?: string;
}

export type ServerWsMessage =
  | {
      type: "connected";
      matchId: string;
      since: number;
    }
  | {
      type: "sync";
      matchId: string;
      since: number;
      lastSeq: number;
      replayedCount: number;
    }
  | {
      type: "ball";
      matchId: string;
      seq: number;
      ball: BallDTO;
      match: MatchSummaryDTO;
    }
  | {
      type: "commentary";
      matchId: string;
      seq: number;
      commentary: string;
      commentarySource: CommentarySource;
      commentaryGeneratedAt: string;
    }
  | {
      type: "chat";
      matchId: string;
      message: ChatMessageDTO;
    }
  | {
      type: "leaderboard";
      matchId: string;
      leaderboard: LeaderboardEntryDTO[];
    }
  | {
      type: "match";
      matchId: string;
      match: MatchSummaryDTO;
    }
  | {
      type: "error";
      message: string;
    };

export type WsConnectionStatus = "connecting" | "live" | "reconnecting" | "offline";

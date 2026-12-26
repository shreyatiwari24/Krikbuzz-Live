import type {
  AskResponseDTO,
  BallDTO,
  ChatMessageDTO,
  LeaderboardEntryDTO,
  MatchSummaryDTO,
  PredictionBucket,
  PredictionDTO,
  PublicUser
} from "../types";

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly details?: unknown;

  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request<T>(
  path: string,
  options?: {
    method?: string;
    body?: unknown;
    token?: string | null;
  }
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options?.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method: options?.method ?? "GET",
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new ApiError(
      response.status,
      typeof data.error === "string" ? data.error : `Request failed (HTTP ${response.status})`,
      typeof data.code === "string" ? data.code : undefined,
      data.details
    );
  }

  return data as T;
}

export const api = {
  signup(input: { email: string; password: string; name: string }) {
    return request<{ token: string; user: PublicUser }>("/api/auth/signup", {
      method: "POST",
      body: input
    });
  },
  login(input: { email: string; password: string }) {
    return request<{ token: string; user: PublicUser }>("/api/auth/login", {
      method: "POST",
      body: input
    });
  },
  me(token: string) {
    return request<{ user: PublicUser }>("/api/auth/me", { token });
  },
  getMatches() {
    return request<{ matches: MatchSummaryDTO[]; aiMode: "GEMINI" | "FALLBACK" }>("/api/matches");
  },
  getBalls(matchId: string, since = 0) {
    return request<{ balls: BallDTO[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`
    );
  },
  getLeaderboard(matchId: string) {
    return request<{ leaderboard: LeaderboardEntryDTO[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    );
  },
  getChatMessages(matchId: string) {
    return request<{ messages: ChatMessageDTO[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`
    );
  },
  postChatMessage(matchId: string, text: string, token: string) {
    return request<{ message: ChatMessageDTO; moderationWarning?: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: "POST", body: { text }, token }
    );
  },
  submitPrediction(
    matchId: string,
    payload: { innings: number; over: number; bucket: PredictionBucket },
    token: string
  ) {
    return request<{ prediction: PredictionDTO }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: "POST", body: payload, token }
    );
  },
  getMyPredictions(matchId: string, token: string) {
    return request<{ predictions: PredictionDTO[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      { token }
    );
  },
  askMatch(matchId: string, question: string) {
    return request<AskResponseDTO>(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
      method: "POST",
      body: { question }
    });
  },
  simulateBall(
    matchId: string,
    token: string,
    override?: {
      extraType?: "NONE" | "WIDE" | "NO_BALL" | "BYE" | "LEG_BYE";
      runsOffBat?: number;
      isWicket?: boolean;
    }
  ) {
    return request<{ ball: BallDTO; match: MatchSummaryDTO }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: "POST", body: override ?? {}, token }
    );
  }
};

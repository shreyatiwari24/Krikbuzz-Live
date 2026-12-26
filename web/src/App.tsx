import { useCallback, useEffect, useRef, useState } from "react";
import {
  LogIn,
  LogOut,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Target,
  Trophy,
  Zap
} from "lucide-react";
import { ApiError, api } from "./lib/api";
import { useAuth } from "./lib/auth";
import { MatchStreamClient } from "./lib/ws";
import { AskMatchPanel } from "./components/AskMatchPanel";
import { AuthModal } from "./components/AuthModal";
import { BallFeed } from "./components/BallFeed";
import { ChatPanel } from "./components/ChatPanel";
import { ConnectionBadge } from "./components/ConnectionBadge";
import { Leaderboard } from "./components/Leaderboard";
import { PredictionPanel } from "./components/PredictionPanel";
import { Scoreboard } from "./components/Scoreboard";
import type {
  BallDTO,
  ChatMessageDTO,
  LeaderboardEntryDTO,
  MatchSummaryDTO,
  PredictionBucket,
  PredictionDTO,
  WsConnectionStatus
} from "./types";

type SideTab = "predict" | "leaderboard" | "chat" | "ask";

const MAX_DISPLAY_BALLS = 200;

export default function App() {
  const { user, token, loading: authLoading, logout } = useAuth();
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");

  const [matches, setMatches] = useState<MatchSummaryDTO[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string>("demo");
  const [aiMode, setAiMode] = useState<"GEMINI" | "FALLBACK">("FALLBACK");
  const [loadingMatches, setLoadingMatches] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [balls, setBalls] = useState<BallDTO[]>([]);
  const [loadingBalls, setLoadingBalls] = useState(true);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDTO[]>([]);
  const [loadingLeaderboard, setLoadingLeaderboard] = useState(true);
  const [chatMessages, setChatMessages] = useState<ChatMessageDTO[]>([]);
  const [loadingChat, setLoadingChat] = useState(true);
  const [myPredictions, setMyPredictions] = useState<PredictionDTO[]>([]);

  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>("connecting");
  const [wsAttempt, setWsAttempt] = useState(0);
  const [wsLastSeq, setWsLastSeq] = useState(0);

  const [activeTab, setActiveTab] = useState<SideTab>("predict");
  const [simulating, setSimulating] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  const streamRef = useRef<MatchStreamClient | null>(null);
  const tokenRef = useRef<string | null>(token);

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  const selectedMatch =
    matches.find((m) => m.id === selectedMatchId) ?? matches[0] ?? null;

  const refreshUserPredictions = useCallback(
    async (matchId: string, authToken: string | null) => {
      if (!authToken) {
        setMyPredictions([]);
        return;
      }
      try {
        const res = await api.getMyPredictions(matchId, authToken);
        setMyPredictions(res.predictions);
      } catch {
        // Non-fatal
      }
    },
    []
  );

  const loadMatches = useCallback(async () => {
    setLoadingMatches(true);
    setLoadError(null);
    try {
      const res = await api.getMatches();
      setMatches(res.matches);
      setAiMode(res.aiMode);
      if (res.matches.length > 0 && !res.matches.some((m) => m.id === selectedMatchId)) {
        setSelectedMatchId(res.matches[0]!.id);
      }
    } catch (err) {
      setLoadError(
        err instanceof ApiError ? err.message : "Failed to load live match data from backend."
      );
    } finally {
      setLoadingMatches(false);
    }
  }, [selectedMatchId]);

  useEffect(() => {
    void loadMatches();
  }, [loadMatches]);

  useEffect(() => {
    if (!selectedMatchId || authLoading) return;
    void refreshUserPredictions(selectedMatchId, token);
  }, [selectedMatchId, token, authLoading, refreshUserPredictions]);

  // Hydrate match history & connect reconnecting WebSocket
  useEffect(() => {
    if (!selectedMatch) return;
    const matchId = selectedMatch.id;
    let cancelled = false;

    setLoadingBalls(true);
    setLoadingLeaderboard(true);
    setLoadingChat(true);

    Promise.all([
      api.getBalls(matchId, 0),
      api.getLeaderboard(matchId),
      api.getChatMessages(matchId)
    ])
      .then(([ballsRes, lbRes, chatRes]) => {
        if (cancelled) return;
        const initialBalls = ballsRes.balls.slice(-MAX_DISPLAY_BALLS);
        const maxSeq = initialBalls.length > 0 ? initialBalls[initialBalls.length - 1]!.seq : 0;

        setBalls(initialBalls);
        setLeaderboard(lbRes.leaderboard);
        setChatMessages(chatRes.messages);
        setWsLastSeq(maxSeq);
        setLoadingBalls(false);
        setLoadingLeaderboard(false);
        setLoadingChat(false);

        streamRef.current?.stop();
        const stream = new MatchStreamClient({
          matchId,
          initialSince: maxSeq,
          onStatus: (status, info) => {
            if (cancelled) return;
            setWsStatus(status);
            if (info) {
              setWsAttempt(info.attempt);
              setWsLastSeq(info.lastSeq);
            }
          },
          onMessage: (msg) => {
            if (cancelled) return;

            if (msg.type === "ball") {
              setWsLastSeq(msg.seq);
              setBalls((prev) => {
                if (prev.some((b) => b.seq === msg.ball.seq)) return prev;
                const next = [...prev, msg.ball].sort((a, b) => a.seq - b.seq);
                return next.slice(-MAX_DISPLAY_BALLS);
              });
              setMatches((prev) =>
                prev.map((m) => (m.id === msg.matchId ? msg.match : m))
              );
            } else if (msg.type === "commentary") {
              setBalls((prev) =>
                prev.map((b) =>
                  b.seq === msg.seq
                    ? {
                        ...b,
                        commentary: msg.commentary,
                        commentarySource: msg.commentarySource,
                        commentaryGeneratedAt: msg.commentaryGeneratedAt
                      }
                    : b
                )
              );
            } else if (msg.type === "chat") {
              setChatMessages((prev) => {
                if (prev.some((m) => m.id === msg.message.id)) return prev;
                return [...prev, msg.message].slice(-100);
              });
            } else if (msg.type === "leaderboard") {
              setLeaderboard(msg.leaderboard);
              if (tokenRef.current) {
                void refreshUserPredictions(matchId, tokenRef.current);
              }
            } else if (msg.type === "match") {
              setMatches((prev) =>
                prev.map((m) => (m.id === msg.matchId ? msg.match : m))
              );
            }
          }
        });

        streamRef.current = stream;
        stream.start();
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(
          err instanceof ApiError ? err.message : "Failed to hydrate match feed."
        );
        setLoadingBalls(false);
        setLoadingLeaderboard(false);
        setLoadingChat(false);
      });

    return () => {
      cancelled = true;
      streamRef.current?.stop();
      streamRef.current = null;
    };
    // Reconnect only when switching matches
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedMatch?.id]);

  const handleSubmitPrediction = useCallback(
    async (payload: { innings: number; over: number; bucket: PredictionBucket }) => {
      if (!selectedMatch || !token) return;
      const res = await api.submitPrediction(selectedMatch.id, payload, token);
      setMyPredictions((prev) => [res.prediction, ...prev]);
    },
    [selectedMatch, token]
  );

  const handleSendChat = useCallback(
    async (text: string) => {
      if (!selectedMatch || !token) return;
      const res = await api.postChatMessage(selectedMatch.id, text, token);
      setChatMessages((prev) => {
        if (prev.some((m) => m.id === res.message.id)) return prev;
        return [...prev, res.message].slice(-100);
      });
    },
    [selectedMatch, token]
  );

  const handleAskMatch = useCallback(
    async (question: string) => {
      if (!selectedMatch) {
        throw new ApiError(404, "No match selected");
      }
      return api.askMatch(selectedMatch.id, question);
    },
    [selectedMatch]
  );

  const handleSimulate = useCallback(
    async (override?: { extraType?: "NONE" | "WIDE" | "NO_BALL"; runsOffBat?: number; isWicket?: boolean }) => {
      if (!selectedMatch || !token) return;
      setSimulating(true);
      setSimError(null);
      try {
        await api.simulateBall(selectedMatch.id, token, override);
      } catch (err) {
        setSimError(err instanceof ApiError ? err.message : "Simulation failed.");
      } finally {
        setSimulating(false);
      }
    },
    [selectedMatch, token]
  );

  const handleCloseAuth = useCallback(() => {
    setAuthModalOpen(false);
  }, []);

  const tabs: Array<{ id: SideTab; label: string; icon: typeof Target }> = [
    { id: "predict", label: "Predict", icon: Target },
    { id: "leaderboard", label: "Board", icon: Trophy },
    { id: "chat", label: "Chat", icon: MessageSquare },
    { id: "ask", label: "Q&A", icon: Sparkles }
  ];

  return (
    <div className="min-h-screen text-slate-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-orange-500 focus:px-3 focus:py-2 focus:text-sm focus:font-bold focus:text-white"
      >
        Skip to live scoreboard
      </a>

      <header className="sticky top-0 z-30 border-b border-amber-200 bg-white/95 shadow-sm shadow-amber-500/5 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-md shadow-orange-500/25">
              <Zap className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm font-extrabold tracking-tight text-slate-900 sm:text-base">
                Krikbuzz <span className="text-orange-600">Live</span>
              </p>
              <p className="hidden text-[11px] font-medium text-slate-500 sm:block">
                Live Scores · Over Predictions · Fan Chat
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {aiMode === "GEMINI" && (
              <span className="hidden rounded-full border border-orange-300 bg-orange-50 px-2.5 py-1 text-[11px] font-semibold text-orange-800 md:inline-flex">
                Gemini AI
              </span>
            )}

            <ConnectionBadge status={wsStatus} attempt={wsAttempt} lastSeq={wsLastSeq} />

            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50/70 px-3 py-1 text-xs font-semibold text-slate-800 sm:inline-flex">
                  <span>{user.name}</span>
                  {user.role === "ADMIN" && (
                    <span className="rounded bg-orange-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      ADMIN
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={logout}
                  aria-label="Sign out"
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-amber-50 hover:text-orange-700"
                >
                  <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Logout</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode("login");
                    setAuthModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:bg-amber-50 hover:text-orange-700"
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  Login
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode("signup");
                    setAuthModalOpen(true);
                  }}
                  className="hidden rounded-full bg-gradient-to-r from-amber-400 to-orange-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 shadow-sm transition hover:from-amber-500 hover:to-orange-600 sm:inline-flex"
                >
                  Sign up
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
        {loadingMatches ? (
          <div className="space-y-4" aria-busy="true">
            <div className="h-44 animate-pulse rounded-2xl bg-amber-100/80" />
            <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
              <div className="h-80 animate-pulse rounded-2xl bg-amber-100/70" />
              <div className="h-80 animate-pulse rounded-2xl bg-amber-100/70" />
            </div>
          </div>
        ) : loadError && !selectedMatch ? (
          <div
            role="alert"
            className="mx-auto max-w-lg rounded-2xl border border-red-300 bg-red-50 p-6 text-center"
          >
            <h1 className="text-base font-bold text-red-900">
              Unable to connect to live match server
            </h1>
            <p className="mt-2 text-sm text-red-800">{loadError}</p>
            <button
              type="button"
              onClick={() => void loadMatches()}
              className="mt-4 inline-flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2 text-xs font-bold text-white hover:bg-orange-600"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          </div>
        ) : !selectedMatch ? (
          <div className="rounded-2xl border border-amber-200 bg-white p-8 text-center">
            <p className="text-sm text-slate-600">No matches available right now.</p>
          </div>
        ) : (
          <div className="space-y-5">
            {matches.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Matches:
                </span>
                {matches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMatchId(m.id)}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                      m.id === selectedMatch.id
                        ? "border-orange-400 bg-amber-100 text-orange-900"
                        : "border-amber-200 bg-white text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {m.id}
                  </button>
                ))}
              </div>
            )}

            <Scoreboard
              match={selectedMatch}
              isAdmin={user?.role === "ADMIN"}
              simulating={simulating}
              onSimulate={handleSimulate}
              simError={simError}
            />

            <div className="grid gap-5 lg:grid-cols-[1.45fr_1fr]">
              <BallFeed balls={balls} loading={loadingBalls} />

              <aside
                aria-label="Interactive match panels"
                className="flex flex-col rounded-2xl border border-amber-200 bg-white shadow-lg shadow-amber-500/5"
              >
                <div
                  role="tablist"
                  aria-label="Match interaction tabs"
                  className="grid grid-cols-4 border-b border-amber-100 bg-gradient-to-r from-amber-50/80 to-orange-50/50 p-1.5 rounded-t-2xl"
                >
                  {tabs.map((tab, idx) => {
                    const Icon = tab.icon;
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        id={`tab-${tab.id}`}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        aria-controls={`panel-${tab.id}`}
                        tabIndex={active ? 0 : -1}
                        onClick={() => setActiveTab(tab.id)}
                        onKeyDown={(e) => {
                          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                          e.preventDefault();
                          const nextIdx =
                            e.key === "ArrowRight"
                              ? (idx + 1) % tabs.length
                              : (idx - 1 + tabs.length) % tabs.length;
                          const nextTab = tabs[nextIdx];
                          if (nextTab) {
                            setActiveTab(nextTab.id);
                            document.getElementById(`tab-${nextTab.id}`)?.focus();
                          }
                        }}
                        className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-bold transition ${
                          active
                            ? "bg-white text-orange-600 shadow-sm ring-1 ring-amber-200"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div
                  id={`panel-${activeTab}`}
                  role="tabpanel"
                  aria-labelledby={`tab-${activeTab}`}
                  className="p-4 sm:p-5"
                >
                  {activeTab === "predict" && (
                    <PredictionPanel
                      match={selectedMatch}
                      isAuthenticated={Boolean(user && token)}
                      myPredictions={myPredictions}
                      onSubmit={handleSubmitPrediction}
                      onOpenAuth={() => {
                        setAuthMode("login");
                        setAuthModalOpen(true);
                      }}
                    />
                  )}

                  {activeTab === "leaderboard" && (
                    <Leaderboard
                      entries={leaderboard}
                      currentUserId={user?.id}
                      loading={loadingLeaderboard}
                    />
                  )}

                  {activeTab === "chat" && (
                    <ChatPanel
                      messages={chatMessages}
                      loading={loadingChat}
                      isAuthenticated={Boolean(user && token)}
                      onSend={handleSendChat}
                      onOpenAuth={() => {
                        setAuthMode("login");
                        setAuthModalOpen(true);
                      }}
                    />
                  )}

                  {activeTab === "ask" && <AskMatchPanel onAsk={handleAskMatch} />}
                </div>
              </aside>
            </div>
          </div>
        )}
      </main>

      <AuthModal
        open={authModalOpen}
        initialMode={authMode}
        onClose={handleCloseAuth}
      />
    </div>
  );
}

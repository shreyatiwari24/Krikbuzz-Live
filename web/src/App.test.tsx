import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { AuthProvider } from "./lib/auth";

class MockWebSocket {
  public readyState = 1;
  public onopen: (() => void) | null = null;
  public onmessage: ((event: { data: string }) => void) | null = null;
  public onclose: (() => void) | null = null;
  public onerror: (() => void) | null = null;
  constructor(public url: string) {
    setTimeout(() => this.onopen?.(), 0);
  }
  close() {
    this.readyState = 3;
  }
}

describe("Krikbuzz Live frontend", () => {
  beforeEach(() => {
    vi.stubGlobal("WebSocket", MockWebSocket);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/matches") && !url.includes("/balls") && !url.includes("/leaderboard") && !url.includes("/chat")) {
          return new Response(
            JSON.stringify({
              aiMode: "FALLBACK",
              matches: [
                {
                  id: "demo",
                  title: "Krikbuzz Live Demo: Mumbai Titans vs Bengaluru Royals",
                  teamA: "Mumbai Titans",
                  teamB: "Bengaluru Royals",
                  status: "LIVE",
                  phase: "IN_PROGRESS",
                  maxOvers: 5,
                  maxWickets: 10,
                  cycleNumber: 1,
                  currentInnings: 1,
                  lastSeq: 1,
                  target: null,
                  resultSummary: null,
                  isAlwaysLive: true,
                  score: {
                    battingTeam: "Mumbai Titans",
                    bowlingTeam: "Bengaluru Royals",
                    runs: 4,
                    wickets: 0,
                    overs: "0.1",
                    legalBalls: 1,
                    runRate: 24,
                    extras: 0,
                    wides: 0,
                    noBalls: 0,
                    fours: 1,
                    sixes: 0,
                    currentOver: 1,
                    nextOpenOver: 2,
                    currentOverStarted: true,
                    requiredRuns: null,
                    requiredRunRate: null
                  },
                  innings: [
                    {
                      cycleNumber: 1,
                      inningsNumber: 1,
                      battingTeam: "Mumbai Titans",
                      bowlingTeam: "Bengaluru Royals",
                      runs: 4,
                      wickets: 0,
                      legalBalls: 1,
                      totalBalls: 1,
                      overs: "0.1",
                      runRate: 24,
                      extras: 0,
                      wides: 0,
                      noBalls: 0,
                      fours: 1,
                      sixes: 0,
                      status: "LIVE"
                    }
                  ],
                  updatedAt: new Date().toISOString()
                }
              ]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("/balls")) {
          return new Response(
            JSON.stringify({
              balls: [
                {
                  id: "b1",
                  matchId: "demo",
                  seq: 1,
                  cycleNumber: 1,
                  innings: 1,
                  over: 1,
                  ballInOver: 1,
                  displayBall: "0.1",
                  batterName: "R. Sharma",
                  bowlerName: "M. Siraj",
                  runsOffBat: 4,
                  extras: 0,
                  extraType: "NONE",
                  totalRuns: 4,
                  isLegal: true,
                  isWicket: false,
                  wicketType: null,
                  scoreAfter: 4,
                  wicketsAfter: 0,
                  legalBallsAfter: 1,
                  oversAfter: "0.1",
                  runRateAfter: 24,
                  summary: "FOUR",
                  commentary: "[Fallback commentary] Four by R. Sharma.",
                  commentarySource: "FALLBACK",
                  commentaryGeneratedAt: new Date().toISOString(),
                  createdAt: new Date().toISOString()
                }
              ]
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.includes("/leaderboard")) {
          return new Response(JSON.stringify({ leaderboard: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }
        if (url.includes("/chat")) {
          return new Response(JSON.stringify({ messages: [] }), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders scoreboard, ball feed with fallback badge, and prediction tabs", async () => {
    render(
      <AuthProvider>
        <App />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Krikbuzz Live Demo/i)).toBeInTheDocument();
    });

    expect(await screen.findByText("FOUR")).toBeInTheDocument();
    expect(screen.getByText("Fallback")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Predict/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Board/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Chat/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Q&A/i })).toBeInTheDocument();
  });
});

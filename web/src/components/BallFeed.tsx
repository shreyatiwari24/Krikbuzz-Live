import { Sparkles } from "lucide-react";
import type { BallDTO } from "../types";

interface BallFeedProps {
  balls: BallDTO[];
  loading: boolean;
}

function getBallBadge(ball: BallDTO): { label: string; className: string } {
  if (ball.isWicket) {
    return { label: "W", className: "bg-red-600 text-white border-red-700 shadow-sm" };
  }
  if (ball.extraType === "WIDE") {
    return { label: "WD", className: "bg-yellow-100 text-yellow-900 border-yellow-400" };
  }
  if (ball.extraType === "NO_BALL") {
    return { label: "NB", className: "bg-orange-100 text-orange-900 border-orange-400" };
  }
  if (ball.runsOffBat === 6) {
    return { label: "6", className: "bg-orange-500 text-white border-orange-600 shadow-sm" };
  }
  if (ball.runsOffBat === 4) {
    return { label: "4", className: "bg-amber-400 text-slate-950 border-amber-500 shadow-sm" };
  }
  return {
    label: String(ball.totalRuns),
    className: "bg-slate-100 text-slate-800 border-slate-300"
  };
}

export function BallFeed({ balls, loading }: BallFeedProps) {
  const ordered = [...balls].sort((a, b) => b.seq - a.seq);

  return (
    <section
      aria-label="Ball-by-ball commentary feed"
      className="flex flex-col rounded-2xl border border-amber-200 bg-white shadow-lg shadow-amber-500/5"
    >
      <div className="flex items-center justify-between border-b border-amber-100 bg-gradient-to-r from-amber-50/80 to-orange-50/50 px-5 py-3.5 rounded-t-2xl">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-900">
            Ball-by-Ball Feed
          </h2>
          <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 font-mono text-xs font-semibold text-amber-900">
            {balls.length}
          </span>
        </div>
        <span className="text-xs font-medium text-slate-500">Latest first</span>
      </div>

      {loading ? (
        <div className="space-y-3 p-5" aria-busy="true">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-16 animate-pulse rounded-xl bg-amber-100/70" />
          ))}
        </div>
      ) : ordered.length === 0 ? (
        <div className="p-8 text-center">
          <p className="text-sm font-semibold text-slate-800">Waiting for the first delivery…</p>
          <p className="mt-1 text-xs text-slate-500">
            Balls stream live every few seconds with real-time commentary.
          </p>
        </div>
      ) : (
        <ol className="scrollbar-thin max-h-[540px] divide-y divide-amber-100/90 overflow-y-auto px-2 py-1">
          {ordered.map((ball) => {
            const badge = getBallBadge(ball);
            return (
              <li
                key={`${ball.matchId}-${ball.seq}`}
                className="flex gap-3 rounded-xl px-3 py-3 transition hover:bg-amber-50/60"
              >
                <div className="flex w-11 shrink-0 flex-col items-center gap-1 pt-0.5">
                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-full border font-mono text-xs font-bold ${badge.className}`}
                  >
                    {badge.label}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-slate-500">
                    {ball.displayBall}
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-bold text-slate-900">{ball.summary}</span>
                      <span className="text-xs text-slate-600">
                        {ball.bowlerName} to {ball.batterName}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 font-mono text-xs text-slate-600 tabular-nums">
                      <span>
                        Inn {ball.innings} · {ball.scoreAfter}/{ball.wicketsAfter}
                      </span>
                    </div>
                  </div>

                  {ball.commentary ? (
                    <div className="mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-slate-700">
                      <Sparkles
                        className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                          ball.commentarySource === "GEMINI" ? "text-orange-500" : "text-amber-500"
                        }`}
                        aria-hidden="true"
                      />
                      <p className="min-w-0 flex-1">
                        <span>{ball.commentary.replace(/^\[Fallback commentary\]\s*/i, "")}</span>{" "}
                        <span
                          className={`ml-1 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                            ball.commentarySource === "GEMINI"
                              ? "border border-orange-300 bg-orange-100 text-orange-800"
                              : "border border-amber-300 bg-amber-100 text-amber-900"
                          }`}
                        >
                          {ball.commentarySource === "GEMINI" ? "Gemini AI" : "Fallback"}
                        </span>
                      </p>
                    </div>
                  ) : (
                    <p className="mt-1.5 text-xs italic text-slate-400">
                      Commentary coming up…
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

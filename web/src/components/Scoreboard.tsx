import { Activity, Play, Trophy } from "lucide-react";
import type { MatchSummaryDTO } from "../types";

interface ScoreboardProps {
  match: MatchSummaryDTO;
  isAdmin: boolean;
  simulating: boolean;
  onSimulate: (override?: {
    extraType?: "NONE" | "WIDE" | "NO_BALL";
    runsOffBat?: number;
    isWicket?: boolean;
  }) => void;
  simError?: string | null;
}

export function Scoreboard({ match, isAdmin, simulating, onSimulate, simError }: ScoreboardProps) {
  const { score } = match;
  const inn1 = match.innings.find((i) => i.inningsNumber === 1);
  const inn2 = match.innings.find((i) => i.inningsNumber === 2);

  return (
    <section
      aria-label="Live scoreboard"
      className="relative overflow-hidden rounded-2xl border border-amber-200 bg-gradient-to-br from-white via-amber-50/60 to-orange-50/70 p-5 shadow-lg shadow-amber-500/10 sm:p-6"
    >
      <div
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-amber-400 via-orange-500 to-yellow-400"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-amber-300/30 blur-3xl"
      />

      <div className="relative flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-orange-300 bg-orange-500 px-2.5 py-0.5 text-white shadow-sm">
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              {match.status === "LIVE" ? "Live Match" : "Completed"}
            </span>
            <span className="rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-amber-950">
              Match {match.cycleNumber} · Innings {match.currentInnings}/2 · {match.maxOvers} Overs
            </span>
          </div>
          <h1 className="mt-2 text-lg font-extrabold tracking-tight text-slate-900 sm:text-xl">
            {match.title}
          </h1>
        </div>
      </div>

      <div className="relative mt-5 grid gap-5 lg:grid-cols-[1.4fr_1fr] lg:items-end">
        <div>
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="text-sm font-bold uppercase tracking-wide text-slate-800">
              {score.battingTeam}
            </span>
            <span className="text-xs font-medium text-slate-500">vs {score.bowlingTeam}</span>
          </div>

          <div className="mt-1 flex flex-wrap items-baseline gap-3">
            <div className="font-mono text-4xl font-bold tracking-tight text-slate-950 tabular-nums sm:text-5xl">
              {score.runs}
              <span className="text-orange-400">/</span>
              {score.wickets}
            </div>
            <div className="font-mono text-lg font-bold text-orange-600 tabular-nums sm:text-xl">
              ({score.overs} / {match.maxOvers} ov)
            </div>
          </div>

          {match.phase === "CYCLE_COMPLETE" && match.resultSummary ? (
            <div
              role="status"
              className="mt-3 inline-flex items-center gap-2 rounded-xl border border-amber-400 bg-amber-100 px-3 py-1.5 text-sm font-semibold text-amber-950"
            >
              <Trophy className="h-4 w-4 shrink-0 text-orange-600" aria-hidden="true" />
              <span>{match.resultSummary} — next match starts shortly</span>
            </div>
          ) : match.currentInnings === 2 && match.target !== null ? (
            <p className="mt-2.5 text-sm font-medium text-orange-800">
              Target <span className="font-mono font-bold text-orange-600">{match.target}</span> · Need{" "}
              <span className="font-mono font-bold text-orange-600">{score.requiredRuns ?? 0}</span> run(s)
              {score.requiredRunRate !== null && (
                <>
                  {" "}
                  · RRR{" "}
                  <span className="font-mono font-bold text-orange-600">
                    {score.requiredRunRate.toFixed(2)}
                  </span>
                </>
              )}
            </p>
          ) : (
            <p className="mt-2.5 text-sm text-slate-600">
              1st innings in progress
            </p>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-2">
          <div className="rounded-xl border border-amber-200 bg-white/95 px-3 py-2.5 shadow-sm">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Run Rate
            </dt>
            <dd className="mt-0.5 font-mono text-lg font-bold text-slate-900 tabular-nums">
              {score.runRate.toFixed(2)}
            </dd>
          </div>
          <div className="rounded-xl border border-amber-200 bg-white/95 px-3 py-2.5 shadow-sm">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Extras
            </dt>
            <dd className="mt-0.5 font-mono text-lg font-bold text-slate-900 tabular-nums">
              {score.extras}
              <span className="ml-1.5 text-xs font-normal text-slate-500">
                ({score.wides}wd · {score.noBalls}nb)
              </span>
            </dd>
          </div>
          <div className="rounded-xl border border-amber-200 bg-white/95 px-3 py-2.5 shadow-sm">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Boundaries
            </dt>
            <dd className="mt-0.5 font-mono text-lg font-bold text-slate-900 tabular-nums">
              {score.fours}
              <span className="text-xs font-normal text-slate-500">×4 </span>
              {score.sixes}
              <span className="text-xs font-normal text-slate-500">×6</span>
            </dd>
          </div>
          <div className="rounded-xl border border-amber-200 bg-white/95 px-3 py-2.5 shadow-sm">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Innings
            </dt>
            <dd className="mt-0.5 space-y-0.5 font-mono text-xs text-slate-700 tabular-nums">
              {inn1 ? (
                <div className="truncate">
                  1st: {inn1.runs}/{inn1.wickets} ({inn1.overs})
                </div>
              ) : (
                <div>1st: —</div>
              )}
              {inn2 ? (
                <div className="truncate">
                  2nd: {inn2.runs}/{inn2.wickets} ({inn2.overs})
                </div>
              ) : (
                <div className="text-slate-400">2nd: upcoming</div>
              )}
            </dd>
          </div>
        </dl>
      </div>

      {isAdmin && (
        <div className="relative mt-4 flex flex-wrap items-center gap-2 border-t border-amber-200/80 pt-4">
          <span className="mr-1 text-xs font-bold uppercase tracking-wide text-orange-700">
            Admin controls:
          </span>
          <button
            type="button"
            disabled={simulating}
            onClick={() => onSimulate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-orange-400 bg-orange-500 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-orange-600 disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            {simulating ? "Simulating..." : "Simulate Next Ball"}
          </button>
          <button
            type="button"
            disabled={simulating}
            onClick={() => onSimulate({ extraType: "WIDE" })}
            className="rounded-lg border border-amber-300 bg-amber-100 px-2.5 py-1.5 text-xs font-semibold text-amber-900 transition hover:bg-amber-200 disabled:opacity-50"
          >
            Wide
          </button>
          <button
            type="button"
            disabled={simulating}
            onClick={() => onSimulate({ extraType: "NO_BALL", runsOffBat: 1 })}
            className="rounded-lg border border-orange-300 bg-orange-100 px-2.5 py-1.5 text-xs font-semibold text-orange-900 transition hover:bg-orange-200 disabled:opacity-50"
          >
            No-ball +1
          </button>
          <button
            type="button"
            disabled={simulating}
            onClick={() => onSimulate({ extraType: "NONE", runsOffBat: 0, isWicket: true })}
            className="rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-100 disabled:opacity-50"
          >
            Wicket
          </button>
          {simError && <span className="text-xs font-medium text-red-700">{simError}</span>}
        </div>
      )}
    </section>
  );
}

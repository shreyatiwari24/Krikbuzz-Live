import { useState } from "react";
import { CheckCircle2, Lock, Unlock } from "lucide-react";
import { ApiError } from "../lib/api";
import {
  PREDICTION_BUCKETS,
  type MatchSummaryDTO,
  type PredictionBucket,
  type PredictionDTO
} from "../types";

interface PredictionPanelProps {
  match: MatchSummaryDTO;
  isAuthenticated: boolean;
  myPredictions: PredictionDTO[];
  onSubmit: (payload: { innings: number; over: number; bucket: PredictionBucket }) => Promise<void>;
  onOpenAuth: () => void;
}

const BUCKET_META: Record<PredictionBucket, { title: string; subtitle: string }> = {
  "0-5": { title: "0–5 runs", subtitle: "Tight over" },
  "6-10": { title: "6–10 runs", subtitle: "Steady over" },
  "11+": { title: "11+ runs", subtitle: "Big over" }
};

export function PredictionPanel({
  match,
  isAuthenticated,
  myPredictions,
  onSubmit,
  onOpenAuth
}: PredictionPanelProps) {
  const defaultOver = Math.min(match.maxOvers, match.score.nextOpenOver);
  const hasOpenOverInCurrentInnings =
    match.phase !== "CYCLE_COMPLETE" && match.score.nextOpenOver <= match.maxOvers;
  const targetInnings = hasOpenOverInCurrentInnings
    ? match.currentInnings
    : match.currentInnings === 1 && match.phase !== "CYCLE_COMPLETE"
      ? 2
      : match.currentInnings;
  const targetOver = hasOpenOverInCurrentInnings ? defaultOver : 1;
  const isLocked =
    match.phase === "CYCLE_COMPLETE" ||
    (!hasOpenOverInCurrentInnings && match.currentInnings === 2);

  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>("6-10");
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const existingPick = myPredictions.find(
    (p) => p.cycleNumber === match.cycleNumber && p.innings === targetInnings && p.over === targetOver
  );

  async function handleSubmit() {
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    setFeedback(null);
    setSubmitting(true);
    try {
      await onSubmit({ innings: targetInnings, over: targetOver, bucket: selectedBucket });
      setFeedback({
        type: "ok",
        text: `Locked in "${selectedBucket}" for Innings ${targetInnings}, Over ${targetOver}.`
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof ApiError ? err.message : "Could not submit prediction."
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50/80 to-orange-50/50 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Next Over Target
            </p>
            <p className="mt-0.5 text-base font-extrabold text-slate-900">
              Innings {targetInnings} · Over {targetOver}
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${
              isLocked || existingPick
                ? "border-orange-300 bg-orange-100 text-orange-800"
                : "border-emerald-300 bg-emerald-50 text-emerald-800"
            }`}
          >
            {isLocked || existingPick ? (
              <>
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                {existingPick ? "Submitted" : "Locked"}
              </>
            ) : (
              <>
                <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                Open
              </>
            )}
          </span>
        </div>

        <p className="mt-2 text-xs text-slate-600">
          10 pts exact · 3 pts adjacent · Extras included. Locks on the first delivery of the over.
        </p>

        {existingPick ? (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-orange-300 bg-white px-3 py-2.5 text-sm text-orange-900 shadow-sm">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-orange-500" aria-hidden="true" />
            <span>
              Your pick: <strong className="font-mono text-orange-700">{existingPick.bucket}</strong>{" "}
              (waiting for over to complete)
            </span>
          </div>
        ) : (
          <>
            <fieldset className="mt-4" disabled={isLocked || submitting}>
              <legend className="sr-only">Choose predicted runs bucket</legend>
              <div className="grid grid-cols-3 gap-2">
                {PREDICTION_BUCKETS.map((bucket) => {
                  const active = selectedBucket === bucket;
                  return (
                    <button
                      key={bucket}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedBucket(bucket)}
                      className={`rounded-xl border px-2 py-2.5 text-center transition ${
                        active
                          ? "border-orange-500 bg-amber-300/60 text-slate-950 shadow-sm ring-1 ring-orange-400"
                          : "border-amber-200 bg-white text-slate-700 hover:border-orange-300 hover:bg-amber-50"
                      } disabled:opacity-50`}
                    >
                      <span className="block font-mono text-sm font-bold">
                        {BUCKET_META[bucket].title}
                      </span>
                      <span
                        className={`mt-0.5 block text-[11px] ${
                          active ? "text-orange-950" : "text-slate-500"
                        }`}
                      >
                        {BUCKET_META[bucket].subtitle}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <button
              type="button"
              onClick={handleSubmit}
              disabled={isLocked || submitting}
              className="mt-4 w-full rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-sm transition hover:from-amber-500 hover:to-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {!isAuthenticated
                ? "Sign in to predict"
                : isLocked
                  ? "Match wrapping up — next match opens soon"
                  : submitting
                    ? "Submitting..."
                    : `Predict ${selectedBucket} for Inn ${targetInnings} Ov ${targetOver}`}
            </button>
          </>
        )}

        {feedback && (
          <p
            role={feedback.type === "err" ? "alert" : "status"}
            className={`mt-3 text-xs font-semibold ${
              feedback.type === "err" ? "text-red-700" : "text-emerald-700"
            }`}
          >
            {feedback.text}
          </p>
        )}
      </div>

      <div>
        <h3 className="text-xs font-bold uppercase tracking-wide text-slate-600">
          Your Predictions
        </h3>
        {!isAuthenticated ? (
          <p className="mt-2 text-xs text-slate-500">
            Sign in to view your prediction history and points.
          </p>
        ) : myPredictions.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No predictions placed yet for this match.</p>
        ) : (
          <ul className="scrollbar-thin mt-2 max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {myPredictions.map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50/40 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-slate-800">
                    Match {p.cycleNumber} · Inn {p.innings}, Over {p.over}
                  </span>
                  <span className="ml-2 font-mono font-bold text-orange-600">{p.bucket}</span>
                </div>
                <div className="font-mono">
                  {p.status === "SCORED" ? (
                    <span
                      className={
                        p.points === 10
                          ? "font-bold text-emerald-700"
                          : p.points === 3
                            ? "font-bold text-orange-600"
                            : "text-slate-500"
                      }
                    >
                      {p.actualRuns} runs ({p.actualBucket}) · +{p.points} pts
                    </span>
                  ) : p.status === "VOID" ? (
                    <span className="text-slate-400">Void</span>
                  ) : (
                    <span className="font-semibold text-amber-700">Pending</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

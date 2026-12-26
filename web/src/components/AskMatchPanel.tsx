import React, { useState } from "react";
import { AlertCircle, HelpCircle, Sparkles } from "lucide-react";
import { ApiError } from "../lib/api";
import type { AskResponseDTO } from "../types";

interface AskMatchPanelProps {
  onAsk: (question: string) => Promise<AskResponseDTO>;
}

const SUGGESTED_QUESTIONS = [
  "What is the current score and run rate?",
  "How many extras and wides have been bowled?",
  "Who is the top batter so far?",
  "What was the last wicket?",
  "Who leads the leaderboard?"
];

export function AskMatchPanel({ onAsk }: AskMatchPanelProps) {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AskResponseDTO | null>(null);

  async function submitQuestion(q: string) {
    const trimmed = q.trim();
    if (trimmed.length < 2) return;
    setError(null);
    setLoading(true);
    try {
      const response = await onAsk(trimmed);
      setResult(response);
      setQuestion(trimmed);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Unable to answer right now.");
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void submitQuestion(question);
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-600">
        Ask about the live score, wickets, overs, extras, players, or leaderboard.
      </p>

      <form onSubmit={handleSubmit} className="space-y-2">
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about the match
        </label>
        <input
          id="ask-input"
          type="text"
          aria-label="Ask a question about the match"
          maxLength={500}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="e.g. How many sixes and fours so far?"
          disabled={loading}
          className="w-full rounded-xl border border-amber-300 bg-white px-3 py-2.5 text-xs text-slate-900 placeholder-slate-400 focus:border-orange-500"
        />
        <button
          type="submit"
          disabled={loading || question.trim().length < 2}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
          {loading ? "Checking match stats..." : "Ask the Match"}
        </button>
      </form>

      <div className="flex flex-wrap gap-1.5">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => void submitQuestion(q)}
            className="rounded-lg border border-amber-200 bg-amber-50/70 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:border-orange-400 hover:bg-amber-100 hover:text-orange-950 disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-xs font-medium text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div
          role="region"
          aria-label="Match analyst answer"
          className={`rounded-xl border p-3.5 text-xs leading-relaxed ${
            result.refused
              ? "border-orange-300 bg-orange-50 text-orange-950"
              : "border-amber-300 bg-amber-50 text-slate-900"
          }`}
        >
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <HelpCircle
              className={`h-3.5 w-3.5 shrink-0 ${
                result.refused ? "text-orange-600" : "text-amber-600"
              }`}
              aria-hidden="true"
            />
            <span className="text-[10px] font-bold uppercase tracking-wide">
              {result.refused ? "Not in match data" : "Match Answer"}
            </span>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                result.source === "GEMINI"
                  ? "border border-orange-300 bg-orange-100 text-orange-800"
                  : "border border-amber-300 bg-white text-amber-900"
              }`}
            >
              {result.source === "GEMINI" ? "Gemini AI" : "Fallback"}
            </span>
          </div>
          <p>{result.answer}</p>
        </div>
      )}
    </div>
  );
}

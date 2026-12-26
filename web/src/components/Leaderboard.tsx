import { Trophy } from "lucide-react";
import type { LeaderboardEntryDTO } from "../types";

interface LeaderboardProps {
  entries: LeaderboardEntryDTO[];
  currentUserId?: string;
  loading: boolean;
}

export function Leaderboard({ entries, currentUserId, loading }: LeaderboardProps) {
  if (loading) {
    return (
      <div className="space-y-2" aria-busy="true">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-11 animate-pulse rounded-xl bg-amber-100/70" />
        ))}
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/50 p-6 text-center">
        <Trophy className="mx-auto h-6 w-6 text-orange-500" aria-hidden="true" />
        <p className="mt-2 text-sm font-semibold text-slate-800">No scores on the board yet</p>
        <p className="mt-1 text-xs text-slate-600">
          Predict the next over&apos;s runs to earn 10 pts (exact) or 3 pts (adjacent) when it ends.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="border-b border-amber-200 text-[11px] uppercase tracking-wide text-slate-500">
          <tr>
            <th scope="col" className="pb-2 pr-2 font-semibold">
              #
            </th>
            <th scope="col" className="pb-2 pr-2 font-semibold">
              Fan
            </th>
            <th scope="col" className="pb-2 pr-2 text-right font-semibold">
              Exact
            </th>
            <th scope="col" className="pb-2 pr-2 text-right font-semibold">
              Adj
            </th>
            <th scope="col" className="pb-2 text-right font-semibold">
              Pts
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-amber-100">
          {entries.map((entry) => {
            const isSelf = currentUserId && entry.userId === currentUserId;
            return (
              <tr
                key={entry.userId}
                className={isSelf ? "bg-amber-100/70 text-slate-950" : "text-slate-800"}
              >
                <td className="py-2.5 pr-2 font-mono font-bold text-slate-500">
                  {entry.rank === 1 ? (
                    <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-amber-400 text-[11px] text-slate-950">
                      1
                    </span>
                  ) : (
                    entry.rank
                  )}
                </td>
                <td className="max-w-[140px] truncate py-2.5 pr-2 font-semibold">
                  {entry.name}
                  {isSelf && <span className="ml-1 text-[10px] font-bold text-orange-600">(you)</span>}
                </td>
                <td className="py-2.5 pr-2 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                  {entry.exactHits}
                </td>
                <td className="py-2.5 pr-2 text-right font-mono font-semibold text-orange-600 tabular-nums">
                  {entry.adjacentHits}
                </td>
                <td className="py-2.5 text-right font-mono text-sm font-bold text-slate-950 tabular-nums">
                  {entry.totalPoints}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

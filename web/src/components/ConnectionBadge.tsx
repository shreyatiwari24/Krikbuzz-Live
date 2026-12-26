import { Radio, RefreshCw, WifiOff } from "lucide-react";
import type { WsConnectionStatus } from "../types";

interface ConnectionBadgeProps {
  status: WsConnectionStatus;
  attempt?: number;
  lastSeq?: number;
}

export function ConnectionBadge({ status }: ConnectionBadgeProps) {
  const styles: Record<WsConnectionStatus, { wrapper: string; dot: string; label: string }> = {
    live: {
      wrapper: "bg-emerald-50 text-emerald-800 border-emerald-300",
      dot: "bg-emerald-500 animate-pulse",
      label: "Live"
    },
    connecting: {
      wrapper: "bg-amber-50 text-amber-800 border-amber-300",
      dot: "bg-amber-500 animate-pulse",
      label: "Connecting"
    },
    reconnecting: {
      wrapper: "bg-orange-50 text-orange-800 border-orange-300",
      dot: "bg-orange-500 animate-pulse",
      label: "Reconnecting"
    },
    offline: {
      wrapper: "bg-red-50 text-red-800 border-red-300",
      dot: "bg-red-500",
      label: "Offline"
    }
  };

  const current = styles[status];

  return (
    <div
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold shadow-sm ${current.wrapper}`}
    >
      {status === "reconnecting" ? (
        <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      ) : status === "offline" ? (
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <Radio className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span className={`h-1.5 w-1.5 rounded-full ${current.dot}`} aria-hidden="true" />
      <span>{current.label}</span>
    </div>
  );
}

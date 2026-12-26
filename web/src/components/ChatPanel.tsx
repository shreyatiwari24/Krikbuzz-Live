import React, { useEffect, useRef, useState } from "react";
import { Send, ShieldAlert } from "lucide-react";
import { ApiError } from "../lib/api";
import type { ChatMessageDTO } from "../types";

interface ChatPanelProps {
  messages: ChatMessageDTO[];
  loading: boolean;
  isAuthenticated: boolean;
  onSend: (text: string) => Promise<void>;
  onOpenAuth: () => void;
}

export function ChatPanel({
  messages,
  loading,
  isAuthenticated,
  onSend,
  onOpenAuth
}: ChatPanelProps) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView?.({ behavior: "smooth" });
  }, [messages.length]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;
    setError(null);
    setSending(true);
    try {
      await onSend(trimmed);
      setText("");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setError(`Message not allowed: ${err.message}`);
        } else if (err.status === 429) {
          setError("You're sending messages too fast. Please wait a few seconds.");
        } else if (err.status === 503) {
          setError("Chat is temporarily unavailable. Please try again shortly.");
        } else {
          setError(err.message);
        }
      } else {
        setError("Failed to send message.");
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-[410px] flex-col">
      <div className="scrollbar-thin flex-1 space-y-2.5 overflow-y-auto pr-1" aria-live="polite">
        {loading ? (
          <div className="space-y-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-12 animate-pulse rounded-xl bg-amber-100/70" />
            ))}
          </div>
        ) : messages.length === 0 ? (
          <div className="rounded-xl border border-dashed border-amber-300 bg-amber-50/50 p-6 text-center">
            <p className="text-sm font-semibold text-slate-800">Start the fan chat</p>
            <p className="mt-1 text-xs text-slate-600">
              All messages are moderated before broadcast (max 5 messages / 10s).
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className="rounded-xl border border-amber-200/90 bg-amber-50/40 px-3 py-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="font-bold text-orange-700">{msg.userName}</span>
                  {msg.userRole === "ADMIN" && (
                    <span className="rounded bg-orange-500 px-1 py-0.5 text-[10px] font-bold text-white">
                      ADMIN
                    </span>
                  )}
                </div>
                <span className="font-mono text-[10px] text-slate-500">
                  {new Date(msg.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit"
                  })}
                </span>
              </div>
              <p className="mt-1 break-words text-slate-800">{msg.text}</p>
            </div>
          ))
        )}
        <div ref={listEndRef} />
      </div>

      {error && (
        <div
          role="alert"
          className="mt-2 flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
        >
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-3 flex gap-2">
        <label htmlFor="chat-input" className="sr-only">
          Fan chat message
        </label>
        <input
          id="chat-input"
          type="text"
          aria-label="Fan chat message"
          value={text}
          maxLength={400}
          onChange={(e) => setText(e.target.value)}
          placeholder={isAuthenticated ? "Say something to the crowd..." : "Sign in to join fan chat"}
          disabled={sending}
          className="min-w-0 flex-1 rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-orange-500"
        />
        <button
          type={isAuthenticated ? "submit" : "button"}
          onClick={!isAuthenticated ? onOpenAuth : undefined}
          disabled={sending || (isAuthenticated && !text.trim())}
          aria-label={isAuthenticated ? "Send chat message" : "Login to join fan chat"}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 px-3.5 py-2 text-xs font-bold text-slate-950 shadow-sm transition hover:from-amber-500 hover:to-orange-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">{isAuthenticated ? "Send" : "Login"}</span>
        </button>
      </form>
      <p className="mt-1.5 text-[11px] text-slate-500">
        Up to 5 messages every 10 seconds · Moderated chat
      </p>
    </div>
  );
}

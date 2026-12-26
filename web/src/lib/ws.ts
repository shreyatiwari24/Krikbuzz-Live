import type { ServerWsMessage, WsConnectionStatus } from "../types";

export function buildWsUrl(matchId: string, since: number): string {
  const explicit = import.meta.env.VITE_WS_URL?.trim();
  const base = explicit
    ? explicit.replace(/\/$/, "")
    : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}`;
  return `${base}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
}

export interface MatchStreamOptions {
  matchId: string;
  initialSince: number;
  onStatus: (status: WsConnectionStatus, info?: { attempt: number; lastSeq: number }) => void;
  onMessage: (message: ServerWsMessage) => void;
}

export class MatchStreamClient {
  private ws: WebSocket | null = null;
  private lastSeq: number;
  private attempt = 0;
  private closedByCaller = false;
  private reconnectTimer: number | null = null;
  private readonly options: MatchStreamOptions;

  constructor(options: MatchStreamOptions) {
    this.options = options;
    this.lastSeq = options.initialSince;
  }

  public start(): void {
    this.closedByCaller = false;
    this.connect();
  }

  public stop(): void {
    this.closedByCaller = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close(1000, "client unmounted");
      this.ws = null;
    }
    this.options.onStatus("offline", { attempt: this.attempt, lastSeq: this.lastSeq });
  }

  public getLastSeq(): number {
    return this.lastSeq;
  }

  public advanceLastSeq(seq: number): void {
    if (seq > this.lastSeq) {
      this.lastSeq = seq;
    }
  }

  private connect(): void {
    if (this.closedByCaller) return;

    this.options.onStatus(this.attempt === 0 ? "connecting" : "reconnecting", {
      attempt: this.attempt,
      lastSeq: this.lastSeq
    });

    const url = buildWsUrl(this.options.matchId, this.lastSeq);
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.attempt = 0;
      this.options.onStatus("live", { attempt: 0, lastSeq: this.lastSeq });
    };

    ws.onmessage = (event) => {
      let msg: ServerWsMessage;
      try {
        msg = JSON.parse(String(event.data)) as ServerWsMessage;
      } catch {
        return;
      }

      if (msg.type === "ball") {
        // Deduplicate client-side as a belt-and-suspenders safeguard
        if (msg.seq <= this.lastSeq) {
          return;
        }
        this.lastSeq = msg.seq;
      } else if (msg.type === "sync") {
        this.advanceLastSeq(msg.lastSeq);
      }

      this.options.onMessage(msg);
    };

    ws.onclose = () => {
      this.ws = null;
      if (this.closedByCaller) return;
      this.attempt += 1;
      const delayMs = Math.min(1000 * Math.pow(1.6, this.attempt - 1), 10_000);
      this.options.onStatus("reconnecting", { attempt: this.attempt, lastSeq: this.lastSeq });
      this.reconnectTimer = window.setTimeout(() => this.connect(), delayMs);
    };

    ws.onerror = () => {
      ws.close();
    };
  }
}

/**
 * 50-client simultaneous WebSocket load & reconnection verification test.
 *
 * Usage:
 *   npm run load-test -- --url ws://localhost:4000 --api http://localhost:4000 --matchId demo --clients 50 --balls 5
 *
 * If ADMIN_EMAIL and ADMIN_PASSWORD (or ADMIN_TOKEN) are provided, the script
 * triggers deterministic admin simulations to measure exact end-to-end latency.
 * Otherwise it listens to the running always-live simulator.
 */
import WebSocket from "ws";

interface CliArgs {
  wsBase: string;
  apiBase: string;
  matchId: string;
  clients: number;
  ballsToWait: number;
  reconnectCount: number;
  adminToken?: string;
}

function parseArgs(): CliArgs {
  const args = process.argv.slice(2);
  const get = (name: string, fallback: string): string => {
    const idx = args.indexOf(`--${name}`);
    if (idx !== -1 && args[idx + 1]) return args[idx + 1]!;
    return fallback;
  };

  return {
    wsBase: get("url", process.env.LOAD_TEST_WS_URL ?? "ws://127.0.0.1:4000"),
    apiBase: get("api", process.env.LOAD_TEST_API_URL ?? "http://127.0.0.1:4000"),
    matchId: get("matchId", "demo"),
    clients: Number.parseInt(get("clients", "50"), 10),
    ballsToWait: Number.parseInt(get("balls", "5"), 10),
    reconnectCount: Number.parseInt(get("reconnect", "10"), 10),
    adminToken: get("token", process.env.ADMIN_TOKEN ?? "") || undefined
  };
}

interface ClientTracker {
  id: number;
  ws: WebSocket | null;
  receivedSeqs: number[];
  duplicates: number;
  outOfOrder: number;
  lastSeq: number;
  reconnected: boolean;
  disconnectedAtSeq: number | null;
  latenciesMs: number[];
}

function connectClient(
  tracker: ClientTracker,
  wsBase: string,
  matchId: string,
  since: number,
  targetSeqs: Map<number, number>
): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = `${wsBase.replace(/\/$/, "")}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
    const ws = new WebSocket(url);
    tracker.ws = ws;

    const openTimer = setTimeout(() => {
      reject(new Error(`Client ${tracker.id} timed out connecting to ${url}`));
    }, 10_000);

    ws.on("open", () => {
      clearTimeout(openTimer);
      resolve();
    });

    ws.on("error", (err) => {
      clearTimeout(openTimer);
      reject(err);
    });

    ws.on("message", (raw) => {
      const receivedAt = Date.now();
      let msg: { type: string; seq?: number };
      try {
        msg = JSON.parse(String(raw)) as { type: string; seq?: number };
      } catch {
        return;
      }

      if (msg.type === "ball" && typeof msg.seq === "number") {
        const seq = msg.seq;
        if (tracker.receivedSeqs.includes(seq)) {
          tracker.duplicates += 1;
        }
        if (tracker.receivedSeqs.length > 0 && seq <= tracker.lastSeq) {
          tracker.outOfOrder += 1;
        }
        tracker.receivedSeqs.push(seq);
        tracker.lastSeq = Math.max(tracker.lastSeq, seq);

        const publishedAt = targetSeqs.get(seq);
        if (publishedAt !== undefined && (!tracker.reconnected || seq > (tracker.disconnectedAtSeq ?? 0) + 2)) {
          tracker.latenciesMs.push(Math.max(0, receivedAt - publishedAt));
        }
      }
    });
  });
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)] ?? 0;
}

async function run(): Promise<void> {
  const cfg = parseArgs();

  const matchesRes = await fetch(`${cfg.apiBase.replace(/\/$/, "")}/api/matches/${encodeURIComponent(cfg.matchId)}`);
  if (!matchesRes.ok) {
    throw new Error(`Failed to fetch match ${cfg.matchId}: HTTP ${matchesRes.status}`);
  }
  const { match } = (await matchesRes.json()) as { match: { lastSeq: number } };
  const baselineSeq = match.lastSeq;
  const targetSeqs = new Map<number, number>();

  console.log(
    `[load-test] Connecting ${cfg.clients} clients to ${cfg.wsBase}/ws?matchId=${cfg.matchId}&since=${baselineSeq}`
  );

  const trackers: ClientTracker[] = Array.from({ length: cfg.clients }, (_, id) => ({
    id,
    ws: null,
    receivedSeqs: [],
    duplicates: 0,
    outOfOrder: 0,
    lastSeq: baselineSeq,
    reconnected: false,
    disconnectedAtSeq: null,
    latenciesMs: []
  }));

  await Promise.all(
    trackers.map((t) => connectClient(t, cfg.wsBase, cfg.matchId, baselineSeq, targetSeqs))
  );
  console.log(`[load-test] All ${cfg.clients} clients connected. Baseline seq=${baselineSeq}.`);

  const expectedSeqs: number[] = [];
  const reconnectSlice = trackers.slice(0, Math.min(cfg.reconnectCount, cfg.clients));
  const disconnectAtBallIdx = Math.max(1, Math.floor(cfg.ballsToWait / 2));

  if (cfg.adminToken) {
    for (let i = 1; i <= cfg.ballsToWait; i++) {
      if (i === disconnectAtBallIdx) {
        for (const t of reconnectSlice) {
          t.disconnectedAtSeq = t.lastSeq;
          t.ws?.close(1000, "simulated drop");
          t.ws = null;
        }
        console.log(`[load-test] Disconnected ${reconnectSlice.length} clients before ball ${i}.`);
      }

      const started = Date.now();
      const simRes = await fetch(
        `${cfg.apiBase.replace(/\/$/, "")}/api/matches/${encodeURIComponent(cfg.matchId)}/simulate`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${cfg.adminToken}`
          },
          body: JSON.stringify({})
        }
      );
      if (!simRes.ok) {
        throw new Error(`Simulate failed: HTTP ${simRes.status}`);
      }
      const { ball } = (await simRes.json()) as { ball: { seq: number } };
      expectedSeqs.push(ball.seq);
      targetSeqs.set(ball.seq, started);

      // Wait briefly before reconnecting after simulating missed balls
      if (i === disconnectAtBallIdx + 1) {
        await Promise.all(
          reconnectSlice.map(async (t) => {
            await connectClient(t, cfg.wsBase, cfg.matchId, t.disconnectedAtSeq ?? baselineSeq, targetSeqs);
            t.reconnected = true;
          })
        );
        console.log(`[load-test] Reconnected ${reconnectSlice.length} clients with replay since=${baselineSeq}+.`);
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  } else {
    // Passive mode: listen to live simulator while disconnecting/reconnecting subset
    const waitGoalSeq = baselineSeq + cfg.ballsToWait;
    const deadline = Date.now() + Math.max(30_000, cfg.ballsToWait * 6_000);
    let dropped = false;
    let reconnected = false;

    while (Date.now() < deadline) {
      const probe = trackers[trackers.length - 1]!;
      const observedCount = probe.lastSeq - baselineSeq;

      if (!dropped && observedCount >= 1) {
        dropped = true;
        for (const t of reconnectSlice) {
          t.disconnectedAtSeq = t.lastSeq;
          t.ws?.close(1000, "simulated drop");
          t.ws = null;
        }
        console.log(`[load-test] Disconnected ${reconnectSlice.length} clients at seq=${reconnectSlice[0]?.disconnectedAtSeq}.`);
      }

      if (dropped && !reconnected && observedCount >= Math.max(2, disconnectAtBallIdx + 1)) {
        reconnected = true;
        await Promise.all(
          reconnectSlice.map(async (t) => {
            await connectClient(t, cfg.wsBase, cfg.matchId, t.disconnectedAtSeq ?? baselineSeq, targetSeqs);
            t.reconnected = true;
          })
        );
        console.log(`[load-test] Reconnected ${reconnectSlice.length} clients for replay.`);
      }

      if (probe.lastSeq >= waitGoalSeq && reconnected) {
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }

    for (let s = baselineSeq + 1; s <= trackers[trackers.length - 1]!.lastSeq; s++) {
      expectedSeqs.push(s);
    }
  }

  // Allow final in-flight messages to arrive
  await new Promise((r) => setTimeout(r, 1500));

  let missingTotal = 0;
  let duplicateTotal = 0;
  let outOfOrderTotal = 0;
  const allLatencies: number[] = [];

  for (const t of trackers) {
    const seen = new Set(t.receivedSeqs);
    const missing = expectedSeqs.filter((seq) => !seen.has(seq));
    missingTotal += missing.length;
    duplicateTotal += t.duplicates;
    outOfOrderTotal += t.outOfOrder;
    allLatencies.push(...t.latenciesMs);
    t.ws?.close(1000, "done");
  }

  const maxLatency = allLatencies.length > 0 ? Math.max(...allLatencies) : 0;
  const p50Latency = percentile(allLatencies, 50);
  const p95Latency = percentile(allLatencies, 95);
  const p99Latency = percentile(allLatencies, 99);

  const report = {
    clients: cfg.clients,
    reconnectedClients: reconnectSlice.length,
    expectedBalls: expectedSeqs.length,
    expectedSeqRange:
      expectedSeqs.length > 0 ? `${expectedSeqs[0]}..${expectedSeqs[expectedSeqs.length - 1]}` : "none",
    missingEvents: missingTotal,
    duplicateEvents: duplicateTotal,
    outOfOrderEvents: outOfOrderTotal,
    latencyMeasurement:
      allLatencies.length > 0
        ? {
            samples: allLatencies.length,
            p50Ms: p50Latency,
            p95Ms: p95Latency,
            p99Ms: p99Latency,
            maxMs: maxLatency,
            withinOneSecondSla: maxLatency <= 1000
          }
        : "passive-mode (supply --token for exact server-to-client latency timestamps)"
  };

  console.log("\n[load-test] REPORT:\n" + JSON.stringify(report, null, 2));

  if (
    expectedSeqs.length < cfg.ballsToWait ||
    missingTotal > 0 ||
    duplicateTotal > 0 ||
    outOfOrderTotal > 0 ||
    (allLatencies.length > 0 && maxLatency > 1000)
  ) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error("[load-test] FAILED:", err);
  process.exit(1);
});

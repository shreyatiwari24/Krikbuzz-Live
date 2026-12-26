# Krikbuzz Live

Real-time live cricket scoring, next-over predictions, live leaderboard, AI-moderated fan chat, and grounded match commentary.

## Stack

- **Frontend (`web/`)**: React 18, Vite, TypeScript, Tailwind CSS
- **Backend (`server/`)**: Node.js, Express, TypeScript
- **Database**: PostgreSQL with Prisma 6 ORM & SQL migrations
- **Real-time**: Native `ws` WebSocket server at `/ws`
- **Coordination & Fan-out**: Redis (pub/sub, atomic Lua sliding-window chat rate limiting, distributed simulator leader lock)
- **Auth**: JWT + `bcryptjs` (`FAN` / `ADMIN` RBAC)
- **AI**: Gemini API (server-side only via `GEMINI_API_KEY`) with clearly-labeled deterministic fallback mode when unconfigured
- **Tests**: Vitest, Supertest, WebSocket integration tests, and 50-client WS load test
- 
## 📸 Screenshots

### Live Match Dashboard

![Live Match Dashboard](./screenshots/dashboard.png)

## Local Setup (PowerShell)

### 1. Start PostgreSQL & Redis

Option A — Docker Compose (recommended):

```powershell
docker compose up -d
```

Option B — Local native installs: ensure PostgreSQL is reachable on `localhost:5432` with database `krikbuzz` and Redis is reachable on `localhost:6379`.

### 2. Configure Environment Variables

```powershell
Copy-Item server\.env.example server\.env
Copy-Item web\.env.example web\.env
```

Edit `server\.env` and set a strong `JWT_SECRET`. Leave `GEMINI_API_KEY` empty to run in clearly-labeled deterministic fallback mode, or provide a valid Gemini API key for real AI commentary, moderation, and Ask the Match formatting.

> **Important:** Real AI commentary, AI chat moderation, and LLM answer formatting require a valid `GEMINI_API_KEY` on the backend. When no key is configured, responses are explicitly marked `FALLBACK` / `FALLBACK_LOCAL` and `[Fallback commentary]` / `[Fallback — no Gemini API key configured]` so fallback output is never presented as AI-generated.

### 3. Install, Generate Prisma Client, Migrate, and Seed

```powershell
npm install
npm run db:generate
npm run db:deploy
npm run db:seed
```

To bootstrap an `ADMIN` user for manual simulation testing (users can never self-assign `ADMIN` via signup):

```powershell
$env:ADMIN_EMAIL = "admin@krikbuzz.local"
$env:ADMIN_PASSWORD = "ChangeMeStrongPass!1"
npm run db:seed
```

### 4. Run Development Servers

```powershell
npm run dev
```

- Frontend: `http://localhost:5173`
- Backend API: `http://localhost:4000`
- WebSocket: `ws://localhost:4000/ws?matchId=demo&since=0`

## API Contract

| Method | Path | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Returns `{"status":"ok"}` |
| `POST` | `/api/auth/signup` | Public | `{email,password,name}` → `{token,user}` (always `FAN`) |
| `POST` | `/api/auth/login` | Public | `{email,password}` → `{token,user}` |
| `GET` | `/api/auth/me` | Bearer | Current user session |
| `GET` | `/api/matches` | Public | List matches + `aiMode` |
| `GET` | `/api/matches/:id` | Public | Single match summary |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | `{balls:[...]}` ordered by `seq ASC` |
| `POST` | `/api/matches/:id/predictions` | Bearer | `{innings,over,bucket}` (`0-5`, `6-10`, `11+`) |
| `GET` | `/api/matches/:id/predictions/me` | Bearer | Signed-in user's predictions |
| `GET` | `/api/matches/:id/leaderboard` | Public | Live ranked leaderboard |
| `GET` | `/api/matches/:id/chat` | Public | Recent approved chat messages |
| `POST` | `/api/matches/:id/chat` | Bearer | `{text}` — 5 msg/10s (`429`), abuse (`422`), AI outage fail-closed (`503`) |
| `POST` | `/api/matches/:id/ask` | Public | `{question}` → `{answer,source,grounded,refused,factsUsed}` |
| `POST` | `/api/matches/:id/simulate` | Bearer (`ADMIN`) | Persist & broadcast a delivery (optional override payload) |

## WebSocket Protocol & Reconnection

Endpoint: `ws://<host>/ws?matchId=<id>&since=<seq>`

Server message types:
- `connected`: acknowledges connection and `since` cursor.
- `ball`: `{ type: "ball", matchId, seq, ball, match }` — strictly ascending integer `seq` per match.
- `sync`: emitted after historical PostgreSQL replay completes and live buffer drains.
- `commentary`: async ball commentary update `{ type: "commentary", matchId, seq, commentary, commentarySource, commentaryGeneratedAt }`.
- `chat`: approved fan chat message `{ type: "chat", matchId, message }`.
- `leaderboard`: updated leaderboard after an over is scored.

### Race-Free Replay + Live Handshake

1. Client connects with `since=<lastSeenSeq>`.
2. Server validates `matchId` and `since`, **subscribes to Redis channel `krikbuzz:match:<matchId>` and registers the socket in `replaying = true` mode BEFORE querying PostgreSQL**.
3. Any live `ball` events arriving from Redis while PostgreSQL replay runs are buffered in `liveBallBuffer`.
4. Server replays all persisted rows where `seq > since` ordered by `seq ASC`, advancing `lastSentSeq`.
5. In a single synchronous JavaScript turn (no `await` gap), server flips `replaying = false`, sorts & drains `liveBallBuffer`, skips any `seq <= lastSentSeq` (preventing duplicates), and sends contiguous `seq === lastSentSeq + 1`.
6. If Redis delivers an out-of-order ball (`seq > lastSentSeq + 1`) due to multi-instance publish skew, the server buffers it and runs a coalesced catch-up query against PostgreSQL so no delivery is skipped or duplicated.
7. PostgreSQL row-level locking (`SELECT ... FOR UPDATE` on `Match`) ensures monotonic, gap-free sequence allocation across restarts, innings transitions, match loops, and multiple backend instances.
8. On client disconnect, the React `MatchStreamClient` reconnects with exponential backoff passing its last persisted `lastSeq` as `since`.

## AI Grounding & Safety Design

- **Non-blocking commentary**: Commentary runs via `setImmediate` *after* the PostgreSQL transaction commits and the `ball` WebSocket event is published to Redis. Provider latency, timeouts, or rate limits never delay scoring or WS delivery. With `AI_COMMENTARY_ONLY_WITH_VIEWERS=true` (default), background simulator ticks only call Gemini when at least one WebSocket viewer is connected (and `AI_COMMENTARY_KEY_EVENTS_ONLY=true` can further limit calls to wickets, boundaries, extras, and over-end balls on free-tier keys). Default model is `gemini-3.5-flash-lite`.
- **Database-computed stats**: `Ask the Match` calculates runs, wickets, overs, run rate, extras, wides, no-balls, boundaries, dot balls, top batters, top bowlers, over breakdowns, and leaderboard standings in server TypeScript / PostgreSQL queries. The LLM only formats verified facts JSON using the `x-goog-api-key` HTTP header.
- **Refusal & prompt-injection guard**: Out-of-scope and prompt-injection questions (including hybrid questions containing match keywords) are refused before calling Gemini, user questions are wrapped in `<user_question>` delimiters, and outputs are screened for secret leakage.
- **Fail-closed chat moderation**: When `GEMINI_API_KEY` is configured, any Gemini error, HTTP 429, timeout, or malformed JSON returns `HTTP 503` without persisting or broadcasting the unchecked message. Abusive messages return `HTTP 422`.
- **Honest fallback labeling**: Without `GEMINI_API_KEY` (or when idle under `AI_COMMENTARY_ONLY_WITH_VIEWERS=true`), commentary and answers use deterministic code paths clearly tagged `FALLBACK`, and chat moderation uses deterministic local pattern filtering tagged `FALLBACK_LOCAL`.

## Scaling Bottlenecks at 100,000 Concurrent Fans (Architectural Analysis)

This implementation is verified up to the 50-client simultaneous WebSocket test—it has **not** been load-tested at 100,000 fans. At 100k concurrent subscribers, the primary bottlenecks and mitigations would be:

1. **Single-node WebSocket memory & event-loop JSON fan-out**: Serializing and writing `ws.send()` to 100k sockets on one Node.js process saturates CPU, file descriptors, and egress bandwidth. *Mitigation*: horizontally shard WS edge gateways behind an L4/L7 load balancer (~5k–10k sockets per pod), pre-serialize each Redis event payload once per room rather than per socket, and tune OS TCP/ulimit buffers.
2. **PostgreSQL `FOR UPDATE` row lock & connection pool saturation**: High-frequency reconnections all executing `SELECT ... FROM "Ball" WHERE matchId = ... AND seq > ...` simultaneously creates a thundering herd against Postgres. *Mitigation*: cache the recent rolling tail (e.g., last 200 balls) in Redis sorted sets (`ZRANGEBYSCORE`), use jittered client reconnection backoff, and run PgBouncer in transaction pooling mode.
3. **Redis single-thread pub/sub fan-out**: Standard Redis Pub/Sub pushes every message to every subscribed gateway pod. *Mitigation*: shard pub/sub channels (`krikbuzz:match:<id>:shard:<n>`) or move broadcast fan-out to a dedicated edge pub/sub layer (Redis Cluster sharded pub/sub, NATS, or Kafka).
4. **Chat write & AI moderation throughput**: Sending every fan message through an external LLM API hits provider RPM/TPM limits and adds tail latency immediately during wickets/sixes. *Mitigation*: shard chat into match rooms/slow-mode during spikes, run fast local classifiers/blocklists first, queue edge cases to async workers, and cache repeated moderation verdicts briefly.
5. **Leaderboard recalculation & fan polling**: Per-over scoring updates across tens of thousands of `Prediction` rows in one synchronous transaction can hold the `Match` lock for seconds. *Mitigation*: commit ball scoring immediately and move mass prediction settlement onto an asynchronous chunked worker using keyset pagination, serving leaderboard snapshots from Redis sorted sets.

## Testing & Verification

```powershell
npm run typecheck
npm run build
npm run test
npm run load-test -- --url ws://127.0.0.1:4000 --api http://127.0.0.1:4000 --matchId demo --clients 50 --balls 5
```

Pass `--token <ADMIN_JWT>` to `load-test` to measure exact end-to-end publish-to-client latency percentiles (p50/p95/p99/max against the `< 1000ms` SLA).

## Deployment

### Backend (Render)
1. Push repository to GitHub.
2. In Render, create a new **Blueprint** pointing to `render.yaml` (provisions managed PostgreSQL, Redis, and the Node.js API service).
3. Configure `CORS_ORIGIN` (your Vercel frontend URL) and optionally `GEMINI_API_KEY`.
4. Render executes `npm run db:deploy --workspace=server` in `preDeployCommand` and health-checks `/api/health`.

### Frontend (Vercel)
1. Import the same repository in Vercel (root config in `vercel.json`).
2. Set environment variables:
   - `VITE_API_BASE_URL=https://<your-render-service>.onrender.com`
   - `VITE_WS_URL=wss://<your-render-service>.onrender.com`
3. Deploy. Update `CORS_ORIGIN` on Render to match the deployed Vercel origin.

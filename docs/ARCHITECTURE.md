# Architecture

## Two runtimes, one interface

The React app never knows whether a bot runs on the user's PC or on the official
server. It calls the same API.

```
                 ┌──────────────────────────────┐
   Browser/PWA   │  React 19 SPA (client/)      │
   Tauri desktop │  - bot cards, chat console   │
   Capacitor app │  - WebSocket live feed       │
                 └──────────────┬───────────────┘
                                │ HTTPS + WSS
                 ┌──────────────▼───────────────┐
                 │  Hono API (server/)          │
                 │  auth · bots · billing · ws  │
                 └──────┬───────────────┬───────┘
                        │               │
              ┌─────────▼──────┐  ┌─────▼───────────────┐
              │ Data store     │  │ Bot engine          │
              │ SQLite / Neon  │  │ Mineflayer (Java)   │
              │ + Mongo history│  │ bedrock-protocol    │
              └────────────────┘  └─────────────────────┘
```

- **Local mode** — everything in one Node process on the user's machine. SQLite
  file, bots running in-process (dev) or in worker threads (prod).
- **Cloud mode** — the same process on a VPS, with Neon for relational data and
  Mongo for chat. Bots keep running with every client disconnected.
- **BYO server** — point a desktop or mobile install at your own deployment by
  setting `VITE_API_URL`; the app is a static bundle.

## Data layer

`server/src/db/` is written against two interfaces, `IDataStore` and
`IHistoryStore`.

- `SqlStore` implements `IDataStore` once, emitting `?` placeholders. The SQLite
  driver runs them directly; the Neon driver rewrites to `$1..$n`. Column names
  come from a fixed map, so no request value can reach a SQL string.
- Timestamps are ISO-8601 text and booleans are integers in both dialects, so a
  row from Neon and a row from SQLite have identical shapes.
- `initDatabase()` decides at boot:

```
DB_MODE=cloud and DATABASE_URL  -> Neon PostgreSQL
                                 -> Mongo for history if MONGODB_URI exists
anything missing or unreachable -> SQLite, with a warning surfaced in the UI
```

A cloud outage never prevents the app from starting, which matters for the
desktop build.

The schema covers `users`, `mc_bots`, `subscriptions`, `settings`, `usage_daily`,
plus `chat_lines` / `session_events` when Mongo is absent. Mongo collections are
`chat_logs` and `session_events`, with a 30-day TTL index on chat.

## Bot engine

```
BotManager  ──> BotRunner ──> JavaEngine | BedrockEngine
   │               │
   │               ├─ reconnect backoff 5s → 10s → 20s → 40s (cap 60s) + jitter
   │               ├─ cloud uptime metering
   │               └─ log ring buffer (developer drawer)
   └─ fan-out to WebSocket subscribers per bot
```

- Each engine maps protocol events to four UI-level signals: **status**, **chat**,
  **vitals**, **session**.
- Failures are translated by `lib/friendly.ts`. Raw text stays in the log ring.
- `afkLoop.ts` drives movement presets behind a tiny `AfkActor` interface, which
  is why the same presets work for both editions.
- `authWatcher.ts` answers AuthMe prompts once each, with a debounce against
  servers that echo prompts.
- With `BOT_ISOLATION=true`, `botWorker.ts` runs the engine in a worker thread
  with `resourceLimits.maxOldGenerationSizeMb`, so one crash or memory spike
  affects a single bot. The worker speaks the same four signals over
  `postMessage`.

## Live updates

`ws/liveSocket.ts` authenticates with the same JWT as the API. A client sends
`{ t: 'subscribe', botId }`, the server checks ownership, then streams events.
One socket per app session, shared by all screens through `LiveContext`.

## Quotas and plans

- Local bots are never metered.
- `usage_daily` accumulates cloud minutes once a minute per online cloud bot.
- `checkCanStartBot` blocks cloud starts past the daily budget or slot count,
  returning a sentence the UI can show as a toast.
- Pro removes both limits, the sponsor card, and unlocks proxies and alerts.

## Security

- Passwords: bcrypt. Sessions: HS256 JWT, 30 days.
- Minecraft account passwords: AES-256-GCM with a key derived from
  `JWT_SECRET`/`ENCRYPTION_KEY`; the API returns only `hasPassword`.
- Every `/api/bots/:id` handler re-checks ownership before acting.
- Hostnames are validated against a strict pattern; ports are clamped to 1–65535.
- Stripe webhooks are verified with an HMAC over the raw body and a 5-minute
  timestamp window.

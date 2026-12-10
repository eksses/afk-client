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
plus `chat_lines` / `session_events` when Mongo is absent, and — for plugins —
`plugins`, `plugin_repositories`, `bot_plugins` and `plugin_storage`. Mongo collections are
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

## Plugins

```
API process                  Worker thread (one per bot)
───────────                  ───────────────────────────
PluginController  ──post──▶  WorkerPluginRuntime
  state cache                ├─ BotPluginHost
  error → DB                 │   ├─ PluginSandbox (vm)  plugin A
                             │   ├─ PluginSandbox (vm)  plugin B
                             └─ JavaEngine / BedrockEngine
```

- Sandboxes live in the bot's worker, not the API process. A plugin therefore
  needs two walls to reach the database or another player's bot.
- Each `PluginSandbox` is its own `vm` context with fresh intrinsics. Its global
  object is built from scratch: frozen `Object.prototype`, no `constructor`
  property on the context global (which closes the
  `globalThis.constructor.constructor` escape), no `require`/`process`/`Buffer`,
  and a deep-frozen `ctx` object as the only entry point.
- Everything outbound is a small JSON message (`plugin:chat`, `plugin:movement`,
  `plugin:state`, `plugin:error`). Movement is the only thing a plugin can cause
  on the game: one jump, one look, or a walk burst capped at one second.
- UI is declarative. Sandboxes emit node lists against a closed schema;
  `uiSchema.ts` sanitises them again on the way out, and the React renderer maps
  each type to a fixed component. There is no HTML, style, image or link channel.
- With `BOT_ISOLATION=false` the same `WorkerPluginRuntime` runs in the API
  process instead, so development behaves identically without the extra thread.

## Installation settings and ads

Two rows in `settings` hold everything an operator can change without a redeploy:

- `site.config` — product name, signups on/off, default plan for new accounts,
  free-tier limits, maintenance notice, support email, login note.
- `ads.config` — sponsor units, contact address, AdSense ids.

`services/siteConfig.ts` owns both: defaults, zod shapes, readers and the
weighted pick that decides which live unit a slot gets. Every request that cares
reads through it, so a saved setting applies on the next request instead of
after a restart. Environment variables stay the source of truth for things that
cannot change at runtime (port, JWT secret, database).

The public `GET /api/site` payload is the only way the browser learns any of
this. It is deliberately narrow: no credentials, no user counts, no SMTP host —
just copy, flags and the one sponsor unit each slot should show.

Sponsor units are rendered by `SponsorSlot` into two places that already reserve
space for them (the sidebar and the card under the console). Neither resizes
when a unit loads, and Pro accounts are filtered out server-side rather than in
the browser.

## Admin panel

`routes/admin.ts` is one router mounted at `/api/admin`, guarded by
`requireAdmin` after `requireAuth`. The client page is a tab shell over the same
seven sections; the tab list is a convenience, never the gate.

Bootstrap (`services/adminBootstrap.ts`) runs once at boot: if no admin exists,
it creates `admin@local` with the password `admin` and sets a
`admin.defaultCredentials` flag. Changing the password clears the flag, which is
what the overview banner watches. An existing admin is never modified, so
`ADMIN_*` variables cannot silently reset a live installation.

Guard rails are enforced in the route, not the UI: removing the last admin or
pausing/deleting yourself returns 409, and pausing an account stops its bots
before the write returns.

## Security

- Passwords: bcrypt. Sessions: HS256 JWT, 30 days.
- Minecraft account passwords: AES-256-GCM with a key derived from
  `JWT_SECRET`/`ENCRYPTION_KEY`; the API returns only `hasPassword`.
- Every `/api/bots/:id` handler re-checks ownership before acting.
- Hostnames are validated against a strict pattern; ports are clamped to 1–65535.
- Stripe webhooks are verified with an HMAC over the raw body and a 5-minute
  timestamp window.
- Plugin installs are capped (2 MB archive, 24 files, 512 KB per file), paths are
  rejected if they leave the plugin folder, only `.js`/`.json`/`.md`/`.txt` are
  kept, and a static scan blocks host access before anything reaches a sandbox.
  Downloads are https-only with private/link-local addresses refused.

# AFK Studio

Keep a Minecraft server alive, hold an AFK spot, and read or send in-game chat
from your phone, browser or desktop app — with bots running **on your own PC for
free** or **24/7 in the cloud**.

Supports **Java Edition** (Mineflayer, offline or Microsoft accounts) and
**Bedrock Edition** (`bedrock-protocol`, offline or Xbox Live).

```
AFK Studio
├── server/                    Hono API + bot engine (TypeScript, Node 20+)
│   └── src/
│       ├── index.ts           HTTP + WebSocket bootstrap, graceful shutdown
│       ├── config.ts          every environment knob in one place
│       ├── db/                storage abstraction: SQLite now, Neon+Mongo when configured
│       │   ├── index.ts       auto-fallback: no DATABASE_URL -> SQLite
│       │   ├── SqlStore.ts    one repository, two dialects (SQLite / PostgreSQL)
│       │   ├── sqlDriver.ts   thin driver + optional better-sqlite3 accelerator
│       │   ├── schema.ts      identical table shapes for both dialects
│       │   ├── history.ts     chat history: SQLite locally, MongoDB in cloud
│       │   └── repositories.ts  interfaces the API codes against
│       ├── engine/
│       │   ├── BotManager.ts  tracks every live bot, fans events to sockets
│       │   ├── BotRunner.ts   reconnect backoff, cloud uptime metering, logs
│       │   ├── botWorker.ts   worker_threads entry point (production isolation)
│       │   └── engines/
│       │       ├── javaEngine.ts      Mineflayer: chat, vitals, auto-eat
│       │       ├── bedrockEngine.ts   bedrock-protocol: chat, movement packets
│       │       ├── afkLoop.ts         human-like movement presets
│       │       └── authWatcher.ts     /login and /register answers
│       ├── plugins/           plugin host: sandbox, installer, scanner, UI schema
│       │   ├── sandbox.ts     one vm context per plugin, no host objects
│       │   ├── installer.ts   zip / url / repo installs, caps, path checks
│       │   ├── host.ts        sandboxes for one bot, inside its worker
│       │   └── official/      the three plugins that ship with the app
│       ├── http/              routes: auth, bots, plugins, billing, status, settings
│       ├── services/          bot normalisation, quotas, usage meter
│       └── ws/liveSocket.ts   authenticated live chat + status feed
├── client/                    React 19 + Vite + Tailwind v4 + Lucide PWA
│   └── src/
│       ├── pages/             My bots, Bot console, Presets, Hosting, Settings
│       ├── components/        BotCard, BotForm (3-step wizard), ChatConsole,
│       │                     LogDrawer, AdSlot, UpgradeModal, AppShell
│       ├── state/             auth, live socket, toasts
│       └── lib/               typed API client, formatting, Minecraft colour codes
├── desktop/                   Tauri v2 shell (tray, sidecar, notifications)
├── mobile/                    Capacitor config for Android and iOS
└── scripts/dev.mjs            one command to run both processes
```

## Quick start (local mode, zero setup)

```bash
npm install
npm run dev
```

Open <http://localhost:5173>, create an account, then add a bot.

- `DB_MODE` defaults to `local`: the database is `server/data/mc-afk.db`, created
  on first launch with `node:sqlite`. No Postgres, no Mongo, no compiler.
- Every bot runs in its own worker thread by default, so a crash or memory spike
  in one server's session can never take down the API or other players' bots.
  Set `BOT_ISOLATION=false` only when debugging.
- Engine checks run offline: `npm run smoke` (29 assertions covering error copy,
  address parsing, the AFK loop, auto-login and plugin install safety).
- Demo account if you want to skip signup: `npm run seed` then sign in with
  `demo@afk.studio` / `demo12345`.

### Try it without a real server

A bot pointing at a hostname that does not resolve shows the full loop: the
status pill goes **Joining → Reconnecting**, the hint reads *"That server
address could not be found. Check the spelling."*, and the developer log keeps
the raw `ENOTFOUND` line for you.

## Plugins

Three work out of the box: **Health Guard** (eats before food runs out),
**Chat Responder** (answers a keyword, counts what it hears) and **AFK
Patroller** (small movement on a timer). Open **Plugins** in the sidebar to see
the library, then add one to a bot from that bot's page.

- Plugins are installed once per account and switched on **per bot**.
- Each one runs inside that bot's worker thread, in a `vm` context with no
  `require`, `process`, filesystem or sockets. It can only do what it declares,
  and you see that list before anything is saved.
- Panels are drawn from a fixed set of rows, bars, lists and buttons — a plugin
  cannot inject HTML or load an image.
- Install from a `.zip`, from an https link (optional `sha256:` checksum), or
  from a community `registry.json` repository.
- A plugin that crashes is switched off for that bot and reported on its page.
  The bot itself keeps running.

Writing one is one `manifest.json` plus one JavaScript file — see
[docs/PLUGINS.md](docs/PLUGINS.md) for the API, permissions and the panel node
types.

## Configuration

Copy `server/.env.example` to `server/.env`. Nothing is required for local use.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `4000` | API port |
| `JWT_SECRET` | dev value | Session signing secret — change in production |
| `DB_MODE` | `local` | `local` = SQLite, `cloud` = PostgreSQL + MongoDB |
| `DATABASE_URL` | — | Neon PostgreSQL connection string. Missing = SQLite |
| `MONGODB_URI` | — | Atlas URI for chat history. Missing = history in Postgres/SQLite |
| `BOT_ISOLATION` | `true` | Run each bot in its own worker thread |
| `BOT_MEMORY_LIMIT_MB` | `160` | Per-worker memory cap |
| `FREE_CLOUD_MINUTES_PER_DAY` | `360` | Free cloud runtime per day |
| `FREE_CLOUD_BOT_SLOTS` | `1` | Cloud bots on the free plan |
| `STRIPE_SECRET_KEY` / `STRIPE_PRICE_PRO_MONTHLY` | — | Enable real checkout |
| `STRIPE_WEBHOOK_SECRET` | — | Verifies `POST /api/billing/webhook` |
| `DISCORD_ALERT_WEBHOOK` | — | Fallback alert channel for Pro users |
| `ADMIN_EMAIL` | `admin@local` | Email for the admin created on first boot |
| `ADMIN_PASSWORD` | `admin` | Password for that account. Change it in the panel |
| `ADMIN_NAME` | `Administrator` | Display name for that account |
| `SMTP_HOST` … `SMTP_REPLY_TO` | — | Optional email settings. The panel wins |

The client reads `VITE_API_URL` when it is not served by the API itself.

## Admin panel

The first boot creates one administrator and prints it in the log:

```
[admin] Sign in as admin / admin, then change the password in Admin.
```

Sign in with the username `admin` (or the email `admin@local`) and open **Admin**
in the sidebar — it only appears for accounts with admin rights. The panel has
seven tabs:

| Tab | What it is for |
| --- | --- |
| Overview | Accounts, bots, runtime, health checks, recent activity |
| Accounts | Search, create, edit plan, pause, reset passwords, delete |
| Email | SMTP host and credentials, test connection, send a test message |
| Sponsors | Sponsor cards in the two reserved slots, plus AdSense ids |
| Settings | Product name, signups, free-tier limits, maintenance notice, cleanup |
| Your account | Change your password, email, display name and sign-in name |
| Activity | Append-only log of every admin action |

Two things are deliberately hard to get wrong: the panel refuses to remove the
last admin or to pause/delete the account you are signed in with (409), and the
overview keeps a red banner until the default password has been changed.

### Email

SMTP can be set in `server/.env` or in **Admin → Email**; the panel takes
precedence and stores the password encrypted, so it is never returned to the
browser. Gmail and Outlook need an app password. Outgoing mail is used for
sponsorship enquiries, a notice when someone creates an account, and the test
message in the panel. With email off, everything else still works.

### Ads and sponsorship

Sponsors live in two fixed-height boxes the app already reserves — the sidebar
and the card under the bot console. There are no popups, no interstitials, no
autoplay and no layout shift, and Pro accounts do not see them unless a card
targets everyone.

Each card has a slot, an audience, a weight (how often it is picked when several
fit a slot), an optional schedule and a link. Links and images must be `https`.
AdSense can be switched on instead by entering a `ca-pub-…` client id and slot
ids; units render inside the same boxes.

`POST /api/advertise` is the public form behind "sponsor this space". It is rate
limited to five submissions per hour per address, stores each enquiry in the
activity log and forwards it to the contact address.

## Admin API

```
GET  /api/site                          POST /api/advertise
GET  /api/admin/overview | /me | /settings | /ads | /email | /audit | /diagnostics
PATCH|POST /api/admin/me                POST /api/admin/me/password | /me/email
PUT  /api/admin/settings | /ads | /email
POST /api/admin/email/verify | /email/test | /prune
GET  /api/admin/users                   POST /api/admin/users
PATCH|DELETE /api/admin/users/:id       POST /api/admin/users/:id/password | /sessions
```

Every route below `/api/admin` requires an admin session, and every write is
recorded in the activity log with the actor's email.

## Cloud mode (24/7 hosting)

```bash
# server .env
DB_MODE=cloud
DATABASE_URL=postgres://user:pass@ep-xxx.neon.tech/afk?sslmode=require
MONGODB_URI=mongodb+srv://user:pass@cluster.mongodb.net/afk_studio
JWT_SECRET=$(openssl rand -hex 32)
BOT_ISOLATION=true
```

Tables are created automatically on boot (idempotent `CREATE TABLE IF NOT
EXISTS`). If the cloud database is unreachable the server logs the reason,
falls back to SQLite, and keeps running rather than failing to start — the
Hosting page shows a warning when that happens.

Deploy with any Node host or a plain VPS:

```bash
npm run build
NODE_ENV=production node server/dist/index.js
# or: pm2 start server/dist/index.js --name afk-studio
```

Put a TLS terminator (Caddy, Nginx, Cloudflare) in front so `wss://` works, and
build the client with `VITE_API_URL=https://api.yourdomain.com`.

## Desktop app (Tauri v2)

```bash
cd desktop
npm install
npm run sidecar        # bundles the API + engine into one binary
npm run build          # produces .msi / .dmg / .deb / .AppImage
```

The shell starts the bundled engine on launch, keeps running in the system tray
when the window closes, offers auto-start on login, and stops the engine cleanly
on quit. Icon set: `npm run icons` in `desktop/` generates every size from the
512px PNG.

## Mobile app (Capacitor)

See [`mobile/README.md`](mobile/README.md). Short version:

```bash
npm run build --workspace client
cd mobile && npm install && npx cap add android
npx cap sync android && cd android && ./gradlew assembleRelease
```

## Plans

| | Free | Pro |
| --- | --- | --- |
| Bots on your PC | Unlimited | Unlimited |
| Cloud bots | 1, 6 h/day | Unlimited 24/7 |
| Sponsor card | One, fixed height, dismissible | None |
| SOCKS5 proxy per bot | — | Yes |
| Discord alerts on kick | — | Yes |

Billing works with Stripe when keys are present. Without keys, the plan dialog
offers a clearly labelled demo activation so the whole flow (modal → Pro state →
ads gone → unlimited cloud) can be tested end to end. License keys
(`AFK-XXXX-XXXX-XXXX`) activate Pro on a desktop install with no account portal.

## Tests

```bash
npm run typecheck   # server + client, strict TypeScript
npm run smoke       # engine and validation checks, no network needed
npm run build       # production bundles for both
```

## API at a glance

```
POST /api/auth/signup | /login          GET /api/auth/me
GET  /api/bots                          POST /api/bots
GET  /api/bots/:id                      PATCH /api/bots/:id   DELETE /api/bots/:id
POST /api/bots/:id/start | /stop | /chat | /test
GET  /api/bots/:id/chat | /logs
GET  /api/plugins                       GET /api/plugins/catalogue
POST /api/plugins/install | /install/url
GET  /api/plugins/bots/:botId           POST /api/plugins/bots/:botId
PATCH|DELETE /api/plugins/bots/:botId/:pluginId
POST /api/plugins/bots/:botId/:pluginId/action
GET  /api/plugins/repositories          POST /api/plugins/repositories
POST /api/plugins/repositories/:id/sync | /install
GET  /api/billing/plans | /quota        POST /api/billing/checkout | /webhook
POST /api/billing/license/activate      GET /api/status
GET  /api/site                          POST /api/advertise
GET|PUT /api/admin/…  (admin only)      see Admin panel below
WS   /ws?token=…                        subscribe { t: 'subscribe', botId }
```

## Design rules this codebase follows

- Light, neutral palette (`#FAFAFA`, `#FFFFFF`, `#E5E7EB`, `#111827`, `#6B7280`)
  with a single cobalt action colour and emerald/amber/rose status colours.
  No gradients on content, no glass blur, no neon. Dark mode is a plain
  neutral swap.
- Four navigation tabs, four data points per bot card, 44px touch targets,
  fixed-height skeletons and a 90px sponsor slot so the layout never shifts.
- Raw errors stay in the **Developer logs** drawer. Users see sentences such as
  *"Token rejected — click to fix"* or *"Waiting 10s before trying again"*.
- No buzzwords anywhere in the interface copy.

## Notes

- Bedrock uses `raknet-native`, which compiles on install. On minimal servers
  run `npm rebuild raknet-native`; if it cannot build, Bedrock bots show a
  plain explanation and Java bots keep working.
- Server passwords are encrypted with AES-256-GCM using a key derived from
  `JWT_SECRET` (or `ENCRYPTION_KEY`). They are never returned by the API.
- Minecraft AFK bots are for keeping your own servers alive. Check the rules of
  the server you play on.

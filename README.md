<div align="center">

<img src="docs/assets/hero.gif" alt="AFK Studio: a dashboard with three bots, one in game, one reconnecting, one offline" width="100%">

# AFK Studio

**Keep your Minecraft server awake.**

Run a bot on your own PC for free, or keep it online 24/7 in the cloud.
Read the chat and type commands from your phone.

<sub>Java + Bedrock · Windows, macOS, Linux · your data stays on your machine</sub>

[Quick start](#quick-start) · [Install on a server](#install-on-a-server) · [How it works](#how-it-works) · [Plugins](#plugins) · [Admin panel](#admin-panel) · [Desktop app](#desktop-app) · [Config](#configuration)

</div>

---

## The problem, in one line

Minecraft servers go to sleep when nobody is online. You do not want to leave your
PC running all night, and you do not want to sit and stare at a server list.

AFK Studio joins the server as a normal player and keeps the session alive. It
reconnects on its own. It answers login prompts. It moves just enough to look
like a person instead of a statue.

## What you get

| | |
| --- | --- |
| **Free, on your PC** | Unlimited bots, one Node process, one small database file. Nothing to sign up for. |
| **Or always on** | Point the same app at a cloud server and bots stay online with every browser closed. |
| **Chat from anywhere** | Live chat in the browser, plus a desktop app and a phone app. |
| **Login handled** | Answers `/login` and `/register` on AuthMe-style servers. |
| **It recovers** | Waits 5 seconds, then 10, then 20 — up to a minute — and tries again. Kicked, restarted, timed out, it comes back. |
| **You stay in control** | Passwords are encrypted, never returned by the API, and nothing is sent to a third party. |

<img src="docs/assets/modes.png" alt="One interface talks to the same bot engine, whether bots run on your PC or in the cloud" width="100%">

## Quick start

On your own computer you need **Node 20.6 or newer**. That is the whole list. No database, no Docker, no account.

```bash
git clone https://github.com/eksses/afk-client.git afk-studio
cd afk-studio
npm install
npm run dev
```

Open <http://localhost:5173>. Add a bot with four fields — a name, the edition,
the server address and the username you want it to use — then press **Join**.

That is it. On first launch the app creates `server/data/mc-afk.db` and an admin
account so you can open the settings panel straight away.

> **Just want to look around?** Run `npm run seed` first. It creates a demo account
> (`demo@afk.studio` / `demo12345`) with one bot already in it.

> **No server to test with?** Point a bot at a hostname that does not exist. The
> card goes *Joining* → *Reconnecting* and the hint says *"That server address could
> not be found. Check the spelling."* — the whole loop, safely.

## Install on a server

For a real Linux box that should keep running after you close the laptop, one
command does the whole job:

```bash
curl -fsSL https://raw.githubusercontent.com/eksses/afk-client/main/install.sh | sudo bash
```

It asks five questions, shows a summary, and then installs Node, the app, the
database, a service that starts on boot, and HTTPS if you give it a domain. Your
data lives in `/var/lib/afk-studio`, the settings in `/etc/afk-studio`, and
everything is removed again with `sudo ./install.sh --uninstall`.

```
? Where should the databases live?
  1) SQLite — one file, nothing else to run (best for one server)
  2) Postgres + Mongo — for many users, needs connection strings

? How will people reach it?
  1) http://203.0.113.10:4000 — quickest, plain HTTP (recommended)
  2) A domain with automatic HTTPS
```

Works on Debian, Ubuntu, Fedora, Rocky, AlmaLinux, Arch and Alpine. Unattended
installs take flags:

```bash
sudo ./install.sh --yes --domain afk.example.com --email me@example.com
```

Full guide, including proxies, backups and password recovery:
[docs/SELF-HOSTING.md](docs/SELF-HOSTING.md).

## What pressing Join looks like

<img src="docs/assets/flow.gif" alt="Four states: joining, in game, reconnecting, back in game" width="100%">

You press the button once. Everything after that is the app's job.

If something goes wrong, you get a sentence, not a stack trace:

- *"That server address could not be found. Check the spelling."*
- *"Token rejected — click to fix"*
- *"Waiting 10s before trying again (attempt 2)"*

The raw error (`ENOTFOUND`, `ECONNREFUSED`, whatever it was) is kept in the
**Developer logs** drawer for the day you actually want it.

## How it works

```
Browser · desktop app · phone
            │
            ▼
       Same API  ──────────►  Bot engine
    (Hono + SQLite)           Mineflayer (Java)
                              bedrock-protocol (Bedrock)
```

The interface never knows or cares where the bot is running. It makes the same
calls either way.

- **Your PC.** One Node process. Bots run in their own worker threads, so one
  server's crash cannot take down the others.
- **The cloud.** The same process on a small VPS, with Postgres and Mongo if you
  set them up. If they are unreachable, it falls back to SQLite and keeps going
  instead of refusing to start.

## Plugins

<img src="docs/assets/plugins.png" alt="Three plugin cards with permission chips and per-bot switches" width="100%">

Three plugins come with the app:

| Plugin | What it does |
| --- | --- |
| **Health Guard** | Eats before hunger runs out. |
| **Chat Responder** | Answers a keyword and counts what it hears. |
| **AFK Patroller** | Small, human-looking movement on a timer. |

A few rules make them safe to use:

- Installed once per account, switched on **per bot**. One bot can run all three,
  another can run none.
- Each one runs inside that bot's worker thread, in a sandbox with no `require`,
  no `process`, no filesystem and no sockets.
- A plugin can only do what it declares, and you see that list **before** it is
  saved.
- Panels are drawn from a fixed set of rows, bars, lists and buttons. A plugin
  cannot inject HTML or load an image.
- If a plugin crashes, it is switched off for that bot and reported. The bot keeps
  playing.

Writing one is a `manifest.json` plus one JavaScript file. See
[docs/PLUGINS.md](docs/PLUGINS.md).

## Admin panel

<img src="docs/assets/admin.png" alt="The admin overview with account counts, running bots, memory, health checks and recent activity" width="100%">

The first boot prints this in the terminal:

```
[admin] Sign in as admin / admin, then change the password in Admin.
```

Sign in with the username `admin` (or the email `admin@local`) and open **Admin**
in the sidebar. It only appears for accounts that are allowed in.

| Tab | What it is for |
| --- | --- |
| **Overview** | Account and bot counts, memory, five health checks, recent activity. |
| **Accounts** | Search, create, change plan, pause, reset passwords, delete. |
| **Email** | Your mail server, a test connection and a test message. |
| **Sponsors** | The two sponsor slots, plus AdSense ids if you prefer those. |
| **Settings** | Product name, signups, free limits, maintenance notice. |
| **Your account** | Password, email, display name, sign-in name. |
| **Activity** | A plain list of every admin change. Nothing can be edited out. |

Two things are deliberately hard to get wrong:

- The panel refuses to remove the last admin, and refuses to pause, demote or
  delete the account you are signed in with.
- A red banner stays on the overview until the default password is changed.

<details>
<summary><b>Email settings</b></summary>

Set your mail server in `server/.env`, or in **Admin → Email** — the panel wins
and stores the password encrypted, so it is never sent back to the browser.

Gmail and Outlook need an app password; normal passwords are refused by the
provider, not by us. Mail is used for sponsorship enquiries, a notice when
someone creates an account, and the test message button. With email off,
everything else still works.

</details>

## Sponsors, without the mess

<img src="docs/assets/sponsor.png" alt="A fixed height sponsor card, with the rules listed beside it" width="100%">

If you sell a slot, it lives in one of the two boxes the app already reserves: the
sidebar and the card under the console. Both are fixed height.

- No popups, no interstitials, no autoplay, no layout shift.
- Pro accounts do not see them at all, unless you say "everyone".
- Links and images must be `https`. That is checked when you save.
- Anyone can ask about a slot from the public card. Each enquiry is rate limited,
  logged in the activity list and forwarded to the address you set.

Prefer to run none? Turn them off. Nothing else changes.

## Configuration

Copy `server/.env.example` to `server/.env`. **Nothing is required for local use.**

| Variable | Default | What it changes |
| --- | --- | --- |
| `PORT` | `4000` | The API port. |
| `JWT_SECRET` | dev value | Signs sessions. Change it before you deploy. |
| `DB_MODE` | `local` | `local` uses SQLite. `cloud` uses Postgres + Mongo. |
| `DATABASE_URL` | — | Postgres connection string. Missing means SQLite. |
| `MONGODB_URI` | — | Mongo URI for chat history. Missing means history stays in SQL. |
| `BOT_ISOLATION` | `true` | Give each bot its own worker thread. |
| `BOT_MEMORY_LIMIT_MB` | `160` | Memory cap per bot. |
| `FREE_CLOUD_MINUTES_PER_DAY` | `360` | Free cloud minutes per day. |
| `FREE_CLOUD_BOT_SLOTS` | `1` | Free cloud bots per account. |
| `ADMIN_EMAIL` | `admin@local` | The admin created on first boot. |
| `ADMIN_PASSWORD` | `admin` | Its password. Change it in the panel. |
| `ADMIN_NAME` | `Administrator` | Its display name. |
| `SMTP_HOST` … `SMTP_REPLY_TO` | — | Optional mail settings. The panel wins. |
| `STRIPE_SECRET_KEY` | — | Turns on real checkout. |
| `STRIPE_PRICE_PRO_MONTHLY` | — | The Pro price. |
| `STRIPE_WEBHOOK_SECRET` | — | Checks `POST /api/billing/webhook`. |
| `DISCORD_ALERT_WEBHOOK` | — | A second alert channel for Pro users. |

Settings in `ADMIN_*` only decide what gets **created**. An existing account is
never overwritten, so a redeploy cannot reset your password.

## Keeping it online

Local mode stops when your PC sleeps. For 24/7, put the same code on a small
server:

```ini
# server/.env
NODE_ENV=production
JWT_SECRET=<openssl rand -hex 32>
DB_MODE=cloud
DATABASE_URL=postgres://...neon.tech/neondb?sslmode=require
MONGODB_URI=mongodb+srv://...mongodb.net/afk_studio
BOT_ISOLATION=true
```

```bash
npm run build
NODE_ENV=production node server/dist/index.js
# or: pm2 start server/dist/index.js --name afk-studio
```

Tables are created on first boot. Put Caddy, Nginx or Cloudflare in front so
`wss://` works, and build the client with `VITE_API_URL=https://api.yourdomain.com`.

Full walkthrough, including free database tiers: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Desktop app

Prebuilt installers are on the [releases page](https://github.com/eksses/afk-client/releases) — `.msi` for
Windows, `.dmg` for macOS, `.deb` and `.AppImage` for Linux. Every release is
built by CI on all three platforms from the same commit.

To build it yourself:

```bash
# Tray icon, auto-start, and the API bundled as one binary
npm run icons:desktop
cd desktop && npm install && npm run sidecar && npm run build
```

The desktop app keeps bots running after you close the window — it stays in the
system tray until you quit it. Nothing is installed on the user's machine beyond
the app itself: Node, the API and the bot engine travel inside it.

The pipeline lives in [`.github/workflows/desktop.yml`](.github/workflows/desktop.yml).
Push a tag like `v1.2.0` and it type-checks, builds all three platforms, and
attaches the installers to the release. Run it from the Actions tab to get build
artifacts without publishing anything.

## Phone

Two apps, two different jobs.

**The native app (`mobile-native/`) runs the bots on the phone itself.** No
server, no PC, no account. Close the window, lock the screen — the bot stays
online, because the engine runs inside an Android foreground service and the
screen is not what keeps it alive.

**The Capacitor shell (`mobile/`) is the old approach**: it wraps the web app and
talks to a server. Both still work; the native one is the one to use if you want
bots without a server.

```bash
cd mobile-native
npm install
npm run bundle:engine      # packs the bot engine into the APK
npm run build:apk          # needs JDK 17 and the Android SDK
```

The APK lands in `mobile-native/android/app/build/outputs/apk/release/`. If you
would rather not install a toolchain, [the workflow](.github/workflows/android.yml)
builds it for you and attaches it to a tag — push `android-v1.0.0` and download
the result from Releases.

**Where it points.** The app ships with the address published in this repository
(`defaults.json`), and checks GitHub for a newer one each time it starts. Type any
other address in Settings to use your own server instead. Both paths are first
class: *On this phone* and *Cloud server* are two tabs on the same screen.

**What it needs.** Android 8 or newer, and about 90 MB of storage. Battery optimisation off
for this app, or Android will pause it when the screen goes dark — the app asks
once, in plain words, and never nags again.

## Plans

| | Free | Pro |
| --- | --- | --- |
| Bots on your PC | Unlimited | Unlimited |
| Cloud bots | 1, 6 h/day | Unlimited, 24/7 |
| Sponsor card | One, fixed size, dismissible | None |
| Proxy per bot | — | SOCKS5 |
| Discord alerts on kick | — | Yes |

Stripe turns on real checkout. Without keys, the upgrade dialog offers a clearly
labelled demo activation so you can see the whole flow. Desktop installs can be
activated with a license key (`AFK-XXXX-XXXX-XXXX`) instead of an account.

## Checks

```bash
npm run typecheck     # strict TypeScript, server + client
npm run smoke         # engine and validation checks, no network needed
npm run admin:smoke   # the admin API end to end, against a running server
npm run build         # production bundles
npm run icons:desktop # regenerate the desktop icon set
```

CI runs the first two on every push and pull request.

## Project layout

```
server/         API, bot engine, plugins, storage   (TypeScript, Node 20+)
client/         React 19 + Vite + Tailwind app      (installable PWA)
desktop/        Tauri v2 shell with a bundled engine
mobile/         Capacitor project for Android and iOS
mobile-native/  Native Android app: the engine runs on the phone
install.sh      one-command Linux server installer
servers.json    Suggested servers, read by the app
defaults.json   The cloud address the app starts with
docs/           Architecture, self-hosting, deployment, plugins
```

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

<details>
<summary><b>A few things worth knowing</b></summary>

- **Bedrock** uses `raknet-native`, which compiles during install. On a minimal
  server run `npm rebuild raknet-native`. If it cannot build, Bedrock bots show a
  plain explanation and Java bots keep working.
- **Passwords** for game accounts are encrypted with AES-256-GCM using a key
  derived from `JWT_SECRET` (or `ENCRYPTION_KEY`). The API never returns them.
- **Design rules** this codebase follows: a light neutral palette with one blue
  action colour, 44px touch targets, fixed-height placeholders, raw errors kept in
  the logs drawer, and no buzzwords anywhere in the interface.
- **Be fair.** AFK bots are for keeping your own servers alive. Check the rules of
  the server you play on.

</details>

---

<div align="center">
<sub>Built with TypeScript, Hono, React, Mineflayer and bedrock-protocol.</sub>
</div>

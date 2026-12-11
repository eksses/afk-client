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
data lives in `/var/lib/afk-studio`, the settings in `/etc/afk-studio`.

The same script handles the whole life of the install, so there is nothing to
remember beyond one command:

```bash
sudo ./install.sh              # install, or upgrade if something is already here
sudo ./install.sh --status     # what is installed right now
sudo ./install.sh --uninstall  # remove it, keeping your accounts and bots
```

An upgrade replaces the code and keeps the database, the secrets, the settings,
the domain and every account — no uninstall first. It also recognises the state
"data but no app" (you removed it before) and reinstalls over the old secrets, so
everybody's bots come back instead of silently disappearing behind new encryption
keys.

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
| `AFK_SELLING` | `0` | `1` makes a fresh install sell plans. The admin panel switch wins and needs no restart. |
| `AFK_ALLOW_DEMO` | `0` | `1` lets the upgrade dialog test the paid path without money. Only applies when selling is off. |
| `DISCORD_ALERT_WEBHOOK` | — | A second alert channel for Pro users. |

Settings in `ADMIN_*` only decide what gets **created**. An existing account is
never overwritten, so a redeploy cannot reset your password.

### Selling access

There is no payment provider. Money reaches you however you like — a bank
transfer, a message, a subscription on another platform — and the server only
records the result.

Turn on **Product → Sell plans on this server**. Then, per sale, **Product → Issue
a key**: the key is shown once, you send it to the buyer, and they enter it under
Upgrade. A key works once; revoking it puts that account back on the free plan.
To comp someone with no key at all, set their plan on the Accounts tab — that is
recorded as a grant in the audit log.

With selling off, the paid tier disappears from every client and everyone gets
the single-tier limits. The switch is instant either way.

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

## Phone

One Android app. The bots run on the phone itself: no server, no PC, no account
needed. Lock the screen and the bot stays online, because the bot engine runs
inside an Android foreground service rather than in the window.

[**Download the APK**](https://github.com/eksses/afk-client/releases/latest). Pick
the file for your phone — `arm64-v8a` if it was made in the last eight years,
`universal` if you would rather not think about it. [Which one do I need?](docs/ARTIFACTS.md)

On first launch it asks once for the two things Android will otherwise block: the
battery exception (without it, the bot dies when the screen does) and
notifications. Then one screen with three choices — **this phone**, **the official
server**, or **your own server** — and every one of them stays available afterwards
as a segment on the main screen. Nothing is a one-time decision.

[**A ten-minute guide to the app**](docs/PHONE-GUIDE.md) — install, permissions,
what the three options actually mean, and how to keep it alive.

The bots you own all appear in one list: those running on the phone, those running
on the official server, and those on any server you added yourself. The switch at
the top changes which of them you are looking at.

```bash
cd mobile-native
npm install
npm run build              # fetch Node, pack the engine, assemble the release APK
# needs JDK 17 and the Android SDK; `npm run build:debug` for a debug build
```

The APK lands in `mobile-native/android/app/build/outputs/apk/release/`. You do
not need a toolchain: pushing a `v*` tag builds and publishes it.

### One config file, every app

The address of the official server is not compiled into any app. It is read from
**[`defaults.json`](defaults.json)** at runtime — by the Android app, the desktop
app and a self-hosted server alike — so a merged file reaches installs without a
release.

That one file holds more than an address:

```jsonc
{
  "cloud":        { "url": "https://afk-studio.vercel.app" },  // where the official server is
  "serversUrl":   ".../servers.json",                          // the suggested-server list
  "labels":       { "phone": "This phone", "official": "Official server" },
  "links":        { "phoneGuide": "...", "selfHost": "..." },  // every link the app opens
  "limits":       { "maxBots": 8, "maxSelfBots": 32 },
  "flags":        { "allowLocalBots": true, "allowSignups": true },
  "refreshHours": { "config": 48, "servers": 168 }             // how often each is re-read
}
```

Four rules the readers enforce, because a config that can break an install is
worse than no config at all:

1. **Every key is optional.** A missing key means the app's own default, so a
   half-written file can never make a phone behave worse than if it had never
   fetched one.
2. **A truncated fetch cannot erase what a phone already has.** If the file comes
   back missing the address, the last good value is kept: a bad merge costs one
   refresh cycle, not every install.
3. **Unknown keys are dropped and values are type-checked.** `"maxBots": "lots"`
   is 8. A `javascript:` URL is not an address. A key no build knows never
   reaches the phone.
4. **The refresh interval is itself in the file.** `refreshHours.config` is 48, so
   the app re-reads it every two days; `refreshHours.servers` is a week.

Where each app reads it:

| App | Read from | Falls back to |
| --- | --- | --- |
| Android | `raw.githubusercontent.com/.../defaults.json` | the copy inside the APK (`mobile-native/engine/assets/defaults.json`) |
| Desktop | same, at start | the copy inside the installer |
| Self-hosted server | its own `defaults.json`, served at `GET /api/config` | its environment |

The server serves the file on its own origin, with `cloud.url` rewritten to its
`PUBLIC_ORIGIN` and `allowSignups` taken from its own settings — a self-hosted
install describes itself to the clients that point at it.

- The address on the Servers screen is **read-only on purpose**: the official
  server is the same server for everyone, and a field there would only be a way
  to break the app by accident. Your own server goes in its own card, and adding
  one never signs you out of the official one.
- If GitHub cannot be reached, the app keeps the last copy it fetched. Settings →
  **Configuration** shows which file, when it was last read, and how often it
  will be read again, with a **Check** button for the manual case.
- [`servers.json`](servers.json) holds the suggested Minecraft servers the app
  offers as starting points. Add entries by pull request; `"enabled": false`
  hides one without deleting it.

An account is per server. Signing in to the official server and signing in to
yours are two separate things, with two separate sessions, and either card can
sign out without touching the other.

**What it needs.** Android 8 or newer, about 50 MB installed. The battery
exception, which the app asks for on first launch.

## Desktop

The desktop app runs on Windows, macOS and Linux, keeps bots alive after you close
the window, and bundles Node, the API and the bot engine so nothing else needs
installing. A tray icon, auto-start, and one binary.

Every tag builds all three platforms, so each release carries a `.msi`, a `.dmg`,
a `.deb` and an `.AppImage` alongside the APKs. If you would rather a tag skipped
them — they add about twenty minutes — set the repository variable
`DESKTOP_RELEASES` to `false`.
[What the `.exe` and `.msi` actually are](docs/ARTIFACTS.md).

```bash
npm run icons:desktop
cd desktop && npm install && npm run sidecar && npm run build
```

## Container

The server is published as a container for the places where a shell script that
wants root is not an option:

```bash
docker run -d -p 4000:4000 -v afk-data:/data \
  -e PUBLIC_ORIGIN=https://afk.example.com \
  -e JWT_SECRET=$(openssl rand -hex 32) \
  ghcr.io/eksses/afk-client:latest
```

`linux/amd64` and `linux/arm64` (a Raspberry Pi is a normal way to run this), one
volume for everything writable, runs as a non-root user, and answers `/api/config`
so it describes itself like any other install. `:edge` tracks `main`.

## Web and self-hosting

The React console and the Node server are packaged together as one archive and
attached to every release as `afk-studio-server-<version>.tar.gz`. It is the same
code the official server runs. [docs/SELF-HOSTING.md](docs/SELF-HOSTING.md).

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

cd mobile-native/engine && npm test   # 24 bot-engine and config tests, no network
node mobile-native/scripts/check-resources.mjs   # duplicate strings, bad XML
```

CI runs all of these on every push and pull request. A tag publishes the APK, the
web bundle, a multi-architecture container image and the desktop installers, and
attaches `SHA256SUMS` so a download can be checked. [docs/PIPELINE.md](docs/PIPELINE.md) has the whole
map: what runs when, what each job publishes, and why the security checks do not
block a release.

## Project layout

```
server/         API, bot engine, plugins, storage   (TypeScript, Node 20+)
client/         React 19 + Vite + Tailwind console  (installable PWA)
desktop/        Tauri v2 shell with a bundled engine (not built at the moment)
mobile-native/  Native Android app: the bot engine runs on the phone
mobile/         Older Capacitor shell, wraps the web app
install.sh      one-command Linux server installer
servers.json    Suggested servers, read by the app
defaults.json   The published config every app reads at runtime
docs/           Artifacts, architecture, self-hosting, deployment, plugins
```

More detail: [every download explained](docs/ARTIFACTS.md) ·
[the phone app](docs/PHONE-GUIDE.md) · [why the app looks like this](docs/DESIGN.md) ·
[architecture](docs/ARCHITECTURE.md).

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

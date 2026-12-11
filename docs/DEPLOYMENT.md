# Deployment guide

Three targets, in the order most people need them.

---

## 1. Just my PC (free, five minutes)

You need Node 20.6 or newer. Nothing else — no database, no Docker, no accounts.

```bash
git clone <repo> afk-studio && cd afk-studio
npm install
npm run dev
```

Open <http://localhost:5173>. The first launch creates
`server/data/mc-afk.db`. Add a bot with four fields (name, edition, server
address, username) and press **Join**.

To run it permanently without a terminal window, install the desktop app
(section 3) — closing the window keeps bots in the system tray.

---

## 2. 24/7 cloud server

### 2a. Create the databases (both have free tiers)

**Neon PostgreSQL** — accounts, bots, subscriptions, settings, usage.

1. Create a project at <https://neon.tech>.
2. Copy the pooled connection string (`...neon.tech/neondb?sslmode=require`).

**MongoDB Atlas** — chat logs and session events, 30-day automatic expiry.

1. Create a free `M0` cluster.
2. Add a database user, allow your server IP (or `0.0.0.0/0` while testing).
3. Copy the `mongodb+srv://…` URI.

Tables are created on first boot. You do not need a migration step.

### 2b. Configure

```bash
cp server/.env.example server/.env
```

```ini
NODE_ENV=production
PORT=4000
JWT_SECRET=<openssl rand -hex 32>
DB_MODE=cloud
DATABASE_URL=postgres://...neon.tech/neondb?sslmode=require
MONGODB_URI=mongodb+srv://...mongodb.net/afk_studio
BOT_ISOLATION=true
BOT_MEMORY_LIMIT_MB=160
FREE_CLOUD_MINUTES_PER_DAY=360
```

### 2c. Build and run

```bash
npm run build
NODE_ENV=production node server/dist/index.js
```

Keep it alive with `pm2`:

```bash
npm i -g pm2
pm2 start server/dist/index.js --name afk-studio --max-memory-restart 700M
pm2 save && pm2 startup
```

### 2d. TLS and the web app

Bots talk to Minecraft servers over raw TCP, so the API only needs HTTP access.
Put Caddy in front for automatic TLS (WebSockets work with no extra config):

```caddyfile
api.yourdomain.com {
    reverse_proxy 127.0.0.1:4000
}
```

```bash
VITE_API_URL=https://api.yourdomain.com npm run build --workspace client
# copy client/dist to any static host, or serve it from Caddy:
```

```caddyfile
app.yourdomain.com {
    root * /srv/afk-studio/client/dist
    try_files {path} /index.html
    file_server
}
```

### 2e. Sizing

Each live Java bot uses roughly 40–90 MB. A 1 GB VPS holds 6–10 bots
comfortably with `BOT_ISOLATION=true` and a 160 MB cap. Bedrock bots cost about
the same.

---

## 3. Desktop installers (Tauri v2)

```bash
# one-time
rustup target add x86_64-pc-windows-msvc   # on the target OS
cargo install tauri-cli --version "^2"     # or use npx @tauri-apps/cli

cd desktop
npm install
npm run icons       # generates icons from client/public/icon-512.png
npm run sidecar     # bundles the API + engine into one binary
npm run build
```

Output:

| OS | Artefact |
| --- | --- |
| Windows | `src-tauri/target/release/bundle/msi/AFK Studio_1.0.0_x64_en-US.msi` |
| macOS | `src-tauri/target/release/bundle/dmg/AFK Studio_1.0.0_aarch64.dmg` |
| Linux | `src-tauri/target/release/bundle/deb/afk-studio_1.0.0_amd64.deb` |

Cross-compiling is not supported by Tauri; build each OS on its own machine or
in CI (`tauri-apps/tauri-action`).

The shell runs the sidecar on launch. Users get:

- system tray with **Open** and **Quit**
- closing the window keeps bots running
- auto-start on login (`tauri-plugin-autostart`)
- native notifications when a bot is kicked

---

## 4. Android and iOS (Capacitor)

```bash
npm run build --workspace client
cd mobile
npm install
npx cap add android
npx cap sync android
npx cap open android        # Android Studio -> Run on device
# release:
cd android && ./gradlew bundleRelease
```

For iOS, `npx cap add ios && npx cap open ios` on a Mac with a signing team.

Set `VITE_API_URL` before building when the app should talk to the cloud API
instead of a bundled local mode.

---

## 5. Selling access

There is no payment provider to set up. Nothing in this section needs an
account with anybody, a webhook endpoint, or a callback URL — which also means
there is no `POST /api/billing/webhook` for anyone to call.

1. Open **Admin → Product** and tick **Sell plans on this server**. The paid
   tier appears on every client immediately; untick it and the tier disappears,
   leaving one free tier for everybody. No restart.
2. Take the money however you already take money — bank transfer, a mobile
   wallet, a message, a page on another platform.
3. Open **Admin → Product → Issue a key**, write what the payment was in the
   note (`bKash 12 Dec, ref 4471`), and send the key to the buyer. It is shown
   once and works once.
4. The buyer enters the key under **Upgrade**. Their plan becomes Pro at once.

The register on that screen lists every key, whether it was used and by whom.
**Revoke** ends a sale and returns that account to the free plan. To give
somebody Pro without a key, set their plan on the **Accounts** tab; the audit log
records it as a grant.

Set `AFK_SELLING=1` in `server/.env` if a fresh deploy should start with plans
on sale, so the switch is already where you want it. `AFK_ALLOW_DEMO=1` re-enables
the labelled test path for trying the paid screens out before you sell anything.

If a key is entered but not accepted, the message says which of the four things
happened: not issued here, cancelled, already used, or a typo.

---

## 6. Checklist before going live

- [ ] `JWT_SECRET` is a long random value (it also encrypts stored passwords).
- [ ] `DB_MODE=cloud` with both connection strings, verified in the Hosting page.
- [ ] `BOT_ISOLATION=true` so one bad server cannot take down others.
- [ ] `PUBLIC_ORIGIN` set to the web app URL (tightens CORS).
- [ ] TLS in front of the API so the browser can open `wss://`.
- [ ] Backups: Neon point-in-time restore + nightly `mongodump`.
- [ ] Bedrock: `npm rebuild raknet-native` on the server, or accept Java-only.
- [ ] Cloud time limits match your plan copy (`FREE_CLOUD_MINUTES_PER_DAY`).

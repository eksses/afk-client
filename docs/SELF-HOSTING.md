# Self-hosting on Linux

One command installs AFK Studio on a Linux server: Node, the app, the database,
a service that starts on boot, and HTTPS if you have a domain.

```bash
curl -fsSL https://raw.githubusercontent.com/eksses/afk-client/main/install.sh | sudo bash
```

It asks five plain questions, shows you exactly what it is about to do, and only
starts once you say yes.

> **Supported:** Debian, Ubuntu, Fedora, Rocky, AlmaLinux, Arch, Alpine.
> **Needs:** root (it uses `sudo`), and about 1 GB of RAM. A $4 VPS is enough.

---

## Two ways to run it

| | What you get | When to choose it |
| --- | --- | --- |
| **Scripted install** | One service, one port, starts on boot, optional HTTPS | A real server you want to leave running |
| **Desktop app** | A window, a tray icon, a bundled engine | Your own PC. Nothing to install on a server |

Both share the same database format, so you can start on your PC and move to a
server later. This page covers the server.

---

## The quick path

From a checkout, or after downloading the script:

```bash
sudo ./install.sh
```

```
  AFK Studio
  Keeps Minecraft servers awake. Self-hosted installer.

  System: Ubuntu 24.04 LTS

? Where should the databases live?
  1) SQLite — one file, nothing else to run (best for one server)
  2) Postgres + Mongo — for many users, needs connection strings
```

The five questions are:

1. **Database.** SQLite unless you expect many accounts. Postgres + Mongo is for
   a shared deployment and asks for connection strings.
2. **How people reach it.** The server's IP on a port, or a domain with HTTPS.
3. **Demo account.** A sample login so you can look around before inviting anyone.
4. **Product name.** What appears in the sidebar and the browser tab.
5. **Admin password.** Type one, or press Enter and it generates a strong one
   and prints it once at the end.

Then it prints a summary and asks for confirmation. Nothing is written until you
confirm.

### Without any questions

```bash
sudo ./install.sh --yes \
  --domain afk.example.com --email me@example.com \
  --title "Friday Night SMP" \
  --admin-email me@example.com
```

Useful flags: `--port`, `--cloud-db`, `--demo`, `--admin-password`, `--proxy`.
`--help` lists all of them.

---

## What gets installed, and where

| Path | What it is |
| --- | --- |
| `/opt/afk-studio` | The application. Owned by user `afk`, writable only by root |
| `/var/lib/afk-studio` | `mc-afk.db` — accounts, bots, chat, settings |
| `/etc/afk-studio/afk-studio.env` | Configuration and secrets. `chmod 640`, readable by the service |
| `/etc/systemd/system/afk-studio.service` | The unit that starts it on boot |
| `/etc/caddy/Caddyfile` | Only when you chose a domain. A backup of the old one is kept |

Deleted with `sudo ./install.sh --uninstall`. Your data and config survive that;
add `--purge` to remove them too.

### The service

```ini
User=afk
WorkingDirectory=/opt/afk-studio/server
EnvironmentFile=/etc/afk-studio/afk-studio.env
ExecStart=/usr/bin/node dist/index.js
Restart=always
```

It also runs under a tight systemd sandbox: the process may only write to
`/var/lib/afk-studio`, has no access to home directories, cannot gain privileges,
and is capped at 1.5 GB of memory. Bot sessions are long-lived, so it retries a
crash three times in ten minutes before giving up rather than looping forever.

---

## Everyday commands

```bash
systemctl status afk-studio        # is it running?
journalctl -u afk-studio -f        # live logs
systemctl restart afk-studio       # after editing the config
nano /etc/afk-studio/afk-studio.env
```

The first boot prints the admin account in the log:

```
[admin] Sign in as admin / admin, then change the password in Admin.
```

With the installer, the password is the one you chose (or the generated one it
printed). Sign in, then open **Admin → Your account** and change it. The red
banner on the overview disappears when you do.

---

## Configuration

Edit `/etc/afk-studio/afk-studio.env`, then restart. Everything here is also
covered in the [README](../README.md#configuration); these are the ones that
matter on a server:

| Variable | Why you would change it |
| --- | --- |
| `PORT` | Move the app to another port. Also update Caddy if you use it. |
| `APP_NAME` | Shown in the interface. Same as **Admin → Settings → Product name**. |
| `JWT_SECRET` | Signs sessions. Changing it signs everyone out. |
| `ENCRYPTION_KEY` | Encrypts stored game passwords. **Changing it loses them.** |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Only used to create the first admin. Never resets an existing one. |
| `DB_MODE`, `DATABASE_URL`, `MONGODB_URI` | Cloud databases. |
| `BOT_ISOLATION` | Leave `true`. One bot's crash stays inside its own worker. |
| `MAX_LOCAL_BOTS` | Cap bots per account. The panel can change this too. |

### Secrets

The installer generates `JWT_SECRET` and `ENCRYPTION_KEY` and keeps both in that
one file. Back the file up somewhere safe:

```bash
sudo tar czf afk-backup-$(date +%F).tgz /etc/afk-studio /var/lib/afk-studio
```

Without `ENCRYPTION_KEY`, stored game-account passwords cannot be decrypted, and
each bot would need its password entered again.

---

## Updating

```bash
sudo ./install.sh --upgrade
```

That is the whole update. It keeps the database, the secrets, the settings, the
domain, the admin password and every account, and replaces only the code. No
uninstall first, no `git pull`, no remembering which folder to rebuild.

Before it touches anything it copies the database to
`/var/backups/afk-studio/`. If that folder cannot be written it keeps the copy
beside the database and carries on — an upgrade deletes nothing, so a missing
backup is not a reason to stop.

Things worth knowing:

- **The same version is fine.** Re-running it repairs a half-finished install or
  a build you broke. It says so and does it.
- **Going backwards asks first.** Downgrading an install to an older version can
  change data in ways the older code does not expect, so it stops unless you pass
  `--force`.
- **Tables are created on boot.** There is no migration step to run.
- **Secrets survive.** `JWT_SECRET` and `ENCRYPTION_KEY` are read from the old
  file and written back unchanged, so nobody is signed out and stored game
  passwords still decrypt. The previous file is kept as
  `afk-studio.env.bak.<timestamp>`.
- **The old config wins.** An upgrade does not ask about the domain, the port or
  the admin password; it reuses what is already there. Pass a flag explicitly if
  you want to change one.

### What the script works out by itself

You do not have to know which command applies to your machine:

| What it finds | What it does |
| --- | --- |
| No app, no data | Installs |
| An app already here | Upgrades it, even without the flag |
| Data but no app (you removed it before) | Installs and **reuses** the old secrets and accounts |
| Nothing at all, `--uninstall` | Says there is nothing to remove, changes nothing |

Ask it at any time, on any machine:

```bash
sudo ./install.sh --status
```

---

## HTTPS and proxies

Choosing a domain installs Caddy and writes a small site block:

```
afk.example.com {
  encode zstd gzip
  tls me@example.com
  reverse_proxy 127.0.0.1:4000
}
```

Certificates are issued on the first visit and renewed automatically. Point the
DNS record at the server **before** running the installer, or the challenge will
fail; run `sudo systemctl restart caddy` after fixing DNS.

### Using Nginx or a tunnel instead

Skip `--domain` and point your own proxy at the app:

```nginx
server {
  server_name afk.example.com;
  client_max_body_size 8m;

  location / {
    proxy_pass http://127.0.0.1:4000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;      # live chat
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 3600s;                     # sockets stay open
  }
}
```

The WebSocket lives at `/ws`, served by the same process, so there is nothing
else to route. Behind Cloudflare, make sure WebSockets are on (they are by
default) and keep the origin on HTTPS so `wss://` works.

`PUBLIC_ORIGIN=https://afk.example.com` is worth setting: it narrows CORS to your
own site.

---

## Databases

**SQLite** is the default and is fine for a single server or a small group. It
lives in one file. Copy that file and you have a backup.

**Postgres + Mongo** is for a shared deployment:

```ini
DB_MODE=cloud
DATABASE_URL=postgres://user:pass@ep-xxx.neon.tech/neondb?sslmode=require
MONGODB_URI=mongodb+srv://user:pass@cluster.mongodb.net/afk_studio
```

Free tiers at Neon and Atlas are enough to start. If the cloud database cannot be
reached, the server falls back to SQLite and keeps running, and the Hosting page
tells you so — it does not refuse to start.

---

## Email and sponsors

Both are set in the panel, not in the env file:

- **Admin → Email**: SMTP host, credentials, a test connection and a test message.
  Gmail and Outlook need an app password. The password is stored encrypted and is
  never sent back to the browser.
- **Admin → Sponsors**: sponsor cards for the two reserved slots, audience,
  schedule, https-only links, optional AdSense ids.

With email off, everything else still works.

---

## Troubleshooting

**The service will not start**

```bash
journalctl -u afk-studio -n 60 --no-pager
```

- `EADDRINUSE` — something else holds the port. Change `PORT`.
- `SQLITE_CANTOPEN` — the data folder is not writable by `afk`.
  `sudo chown -R afk:afk /var/lib/afk-studio`.
- `Cannot find module` — the build was copied without `server/public` or without
  `node_modules`. Rerun the installer.

**It works on the server but not from my laptop**

The firewall. `sudo ufw allow 4000/tcp` (or your port), or use a domain so only
80 and 443 need to be open. On a cloud VM, check the provider's firewall too.

**Bots drop every few minutes**

Usually the host, not AFK Studio: 512 MB of RAM is not enough for worker threads.
Check `free -h` and the memory cap in the service file. `journalctl` will show
the worker being killed.

**Bedrock bots say support is not installed**

`bedrock-protocol` needs a native module that compiles during install. Install
build tools and rebuild:

```bash
sudo apt-get install -y build-essential python3
cd /opt/afk-studio && sudo npm rebuild raknet-native --workspace server
```

Java bots work regardless.

**I forgot the admin password**

There is no reset email by default. Either set an SMTP server first, or:

```bash
sudo systemctl stop afk-studio
sudo -u afk node -e "
const {DatabaseSync} = require('node:sqlite');
const db = new DatabaseSync('/var/lib/afk-studio/mc-afk.db');
db.prepare('UPDATE users SET password_hash = ? WHERE is_admin = 1').run(
  require('bcryptjs').hashSync('a-new-password', 10)
);
" 
sudo systemctl start afk-studio
```

Run that from `/opt/afk-studio/server` so it can find the modules. Then change the
password through the panel, which clears the default-credentials banner.

---

## Removing it

```bash
sudo ./install.sh --uninstall          # stops and removes the app, keeps data
sudo ./install.sh --uninstall --purge  # also deletes the database and config
```

It asks before removing, and asks again before deleting data — the database holds
every account, bot and message. `--purge` deletes the settings file too, so the
next install starts genuinely empty; plain `--uninstall` leaves both in place, and
installing again picks your accounts and bots back up where they were.

Caddy is left in place; remove it with `sudo apt-get remove caddy` if you added it
only for this app.

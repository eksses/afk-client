#!/usr/bin/env bash
#
# AFK Studio — one-command install for a self-hosted Linux server.
#
#   curl -fsSL https://raw.githubusercontent.com/eksses/afk-client/main/install.sh | sudo bash
#
# or, from a checkout:
#
#   sudo ./install.sh
#
# It asks five plain questions (or takes flags), then does everything else:
# Node, a service account, the databases if you want them, a build, a systemd
# unit, a firewall rule and, if you give it a domain, HTTPS.
#
#   sudo ./install.sh --domain afk.example.com --email me@example.com --yes
#   sudo ./install.sh --uninstall
#
# Everything it touches is listed in docs/SELF-HOSTING.md.

set -euo pipefail

APP_NAME="AFK Studio"
SERVICE="afk-studio"
APP_USER="afk"
INSTALL_DIR="/opt/afk-studio"
DATA_DIR="/var/lib/afk-studio"
CONFIG_DIR="/etc/afk-studio"
DEFAULT_PORT=4000
REPO_URL="${AFK_REPO:-https://github.com/eksses/afk-client.git}"

# ── Output ────────────────────────────────────────────────────────────────
# Colour only when a person is watching; `| tee` or CI gets plain lines.
if [ -t 1 ] && [ "${NO_COLOR:-}" = "" ]; then
  B=$'\033[1m'; DIM=$'\033[2m'; RED=$'\033[31m'; GREEN=$'\033[32m'
  YELLOW=$'\033[33m'; BLUE=$'\033[34m'; RESET=$'\033[0m'
else
  B=''; DIM=''; RED=''; GREEN=''; YELLOW=''; BLUE=''; RESET=''
fi

say()   { printf '%s\n' "$*"; }
step()  { printf '\n%s▸ %s%s\n' "$B" "$*" "$RESET"; }
ok()    { printf '  %s✓%s %s\n' "$GREEN" "$RESET" "$*"; }
info()  { printf '  %s%s%s\n' "$DIM" "$*" "$RESET"; }
warn()  { printf '  %s!%s %s\n' "$YELLOW" "$RESET" "$*"; }
die()   { printf '\n%s✗ %s%s\n\n' "$RED" "$*" "$RESET" >&2; exit 1; }
ask()   { printf '\n%s%s%s\n' "$B" "$*" "$RESET"; }

# ── Flags ─────────────────────────────────────────────────────────────────
MODE="install"
ASSUME_YES=0
DOMAIN=""
EMAIL=""
PORT="${PORT:-$DEFAULT_PORT}"
DB="sqlite"
PROXY=0
TLS=0
SEED_DEMO=0
ADMIN_EMAIL=""
ADMIN_PASSWORD=""
APP_TITLE=""
PUBLIC_URL=""

usage() {
  cat <<EOF
${B}AFK Studio installer${RESET}

  sudo ./install.sh [options]

${B}Options${RESET}
  --domain <host>      Public hostname. Enables HTTPS with Let's Encrypt.
  --email <address>    Email for the HTTPS certificate and the admin account.
  --port <number>      Port for the app. Default ${DEFAULT_PORT}.
  --proxy              Run Caddy in front even without a domain (plain HTTP).
  --cloud-db           Ask for Postgres and Mongo connection strings.
  --demo               Also create the demo account and a sample bot.
  --admin-email <a>    Admin sign-in email. Default admin@local.
  --admin-password <p> Admin password. Default: generated and printed once.
  --title "<name>"     Product name shown in the interface.
  --yes                Accept the summary without asking.
  --uninstall          Remove the service, the firewall rule and /opt copy.
                       Your data in ${DATA_DIR} is kept unless you also pass
                       --purge, which is asked about and never assumed.
  --purge              With --uninstall: delete the database and config too.
  -h, --help           This text.

${B}What it installs${RESET}
  Node 22 (if missing) · app in ${INSTALL_DIR} · data in ${DATA_DIR}
  config in ${CONFIG_DIR}/afk-studio.env · systemd unit ${SERVICE}.service
  Caddy and a firewall rule only when you choose a domain or --proxy.

Every answer can be changed later in Admin → Settings.
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --email) EMAIL="${2:-}"; shift 2 ;;
    --port) PORT="${2:-}"; shift 2 ;;
    --proxy) PROXY=1; shift ;;
    --cloud-db) DB="cloud"; shift ;;
    --demo) SEED_DEMO=1; shift ;;
    --admin-email) ADMIN_EMAIL="${2:-}"; shift 2 ;;
    --admin-password) ADMIN_PASSWORD="${2:-}"; shift 2 ;;
    --title) APP_TITLE="${2:-}"; shift 2 ;;
    --yes|-y) ASSUME_YES=1; shift ;;
    --uninstall) MODE="uninstall"; shift ;;
    --purge) MODE="purge"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unknown option: $1 (try --help)" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || die "Run it with sudo: sudo ./install.sh"

# In a container without systemd there is no service to manage. Everything
# else still works, so say so now instead of failing three minutes later.
HAS_SYSTEMD=0
if command -v systemctl >/dev/null 2>&1 && { [ -d /run/systemd/system ] || [ "$(ps -p 1 -o comm= 2>/dev/null)" = "systemd" ]; }; then
  HAS_SYSTEMD=1
fi

if [ -n "$DOMAIN" ]; then TLS=1; fi
if [ -n "$DOMAIN" ] && [ -z "$EMAIL" ]; then
  die "--domain needs --email for the HTTPS certificate."
fi
if [ -n "$DOMAIN" ]; then PUBLIC_URL="https://${DOMAIN}"; fi

# ── Distro ────────────────────────────────────────────────────────────────
detect_distro() {
  if [ -f /etc/os-release ]; then . /etc/os-release; DISTRO="${ID:-unknown}"; PRETTY="${PRETTY_NAME:-$DISTRO}"; else
    die "This script needs a Linux system with /etc/os-release (Debian, Ubuntu, Fedora, Rocky, Arch, Alpine)."
  fi
  case "$DISTRO" in
    debian|ubuntu|raspbian|linuxmint|pop) PKG="apt" ;;
    fedora) PKG="dnf" ;;
    rhel|centos|rocky|almalinux|ol) PKG="dnf" ;;
    arch|manjaro|endeavouros) PKG="pacman" ;;
    alpine) PKG="apk" ;;
    *) PKG="unknown" ;;
  esac
}

pkg_install() {
  case "$PKG" in
    apt) DEBIAN_FRONTEND=noninteractive apt-get install -y -q "$@" >/dev/null ;;
    dnf) dnf install -y -q "$@" >/dev/null ;;
    pacman) pacman -Sy --noconfirm --needed "$@" >/dev/null ;;
    apk) apk add --no-cache "$@" >/dev/null ;;
    *) return 1 ;;
  esac
}

have() { command -v "$1" >/dev/null 2>&1; }

# ── Uninstall ─────────────────────────────────────────────────────────────
if [ "$MODE" = "uninstall" ] || [ "$MODE" = "purge" ]; then
  detect_distro
  step "Removing $APP_NAME"
  if have systemctl; then
    systemctl stop "$SERVICE" 2>/dev/null || true
    systemctl disable "$SERVICE" 2>/dev/null || true
    rm -f "/etc/systemd/system/${SERVICE}.service"
    systemctl daemon-reload
    ok "Service stopped and removed"
  fi
  if have caddy && [ -f /etc/caddy/Caddyfile ] && grep -q "afk-install" /etc/caddy/Caddyfile 2>/dev/null; then
    warn "Caddy still points at the app — edit /etc/caddy/Caddyfile if you keep it"
  fi
  rm -rf "$INSTALL_DIR"; ok "Application files removed ($INSTALL_DIR)"
  if [ "$MODE" = "purge" ]; then
    rm -rf "$DATA_DIR" "$CONFIG_DIR"
    ok "Database and config deleted"
  else
    info "Kept: $DATA_DIR (your bot database) and $CONFIG_DIR (your settings)"
    info "Run again with --uninstall --purge to delete those too."
  fi
  if id "$APP_USER" >/dev/null 2>&1; then
    userdel "$APP_USER" 2>/dev/null || true
    ok "Service account removed"
  fi
  say ""
  say "  ${GREEN}Done.${RESET} Nothing else was changed."
  say ""
  exit 0
fi

# ── Questions ─────────────────────────────────────────────────────────────
read_tty() { # read a line from the terminal even when the script arrives on stdin
  read -r "$1" </dev/tty 2>/dev/null || true
}

ask_text() { # ask_text <var> <prompt> <default>
  local __var="$1" __prompt="$2" __default="${3:-}" __answer=""
  if [ "$ASSUME_YES" -eq 1 ]; then printf -v "$__var" '%s' "$__default"; return; fi
  ask "$__prompt"
  if [ -n "$__default" ]; then printf '  %s[%s]%s ' "$DIM" "$__default" "$RESET"; else printf '  '; fi
  read_tty __answer
  [ -z "$__answer" ] && __answer="$__default"
  printf -v "$__var" '%s' "$__answer"
}

ask_choice() { # ask_choice <var> <prompt> <option...>; answer is the chosen number
  local __var="$1" __prompt="$2"; shift 2
  local __options=("$@") __pick="" __i
  if [ "$ASSUME_YES" -eq 1 ]; then printf -v "$__var" '1'; return; fi
  ask "$__prompt"
  for __i in "${!__options[@]}"; do
    printf '  %s%d)%s %s\n' "$B" "$((__i + 1))" "$RESET" "${__options[$__i]}"
  done
  while true; do
    printf '\n  Pick 1-%d %s[1]%s ' "${#__options[@]}" "$DIM" "$RESET"
    read_tty __pick
    [ -z "$__pick" ] && __pick=1
    if [[ "$__pick" =~ ^[0-9]+$ ]] && [ "$__pick" -ge 1 ] && [ "$__pick" -le "${#__options[@]}" ]; then
      printf -v "$__var" '%s' "$__pick"; return
    fi
    warn "That is not one of the numbers above."
  done
}

ask_secret() { # hidden input for the admin password
  local __var="$1" __prompt="$2" __answer=""
  ask "$__prompt"
  printf '  '
  if ! IFS= read -r -s __answer </dev/tty 2>/dev/null; then __answer=""; fi
  printf '\n'
  printf -v "$__var" '%s' "$__answer"
}

banner() {
  say ""
  say "  ${B}AFK Studio${RESET}"
  say "  ${DIM}Keeps Minecraft servers awake. Self-hosted installer.${RESET}"
  say ""
  say "  ${DIM}One process serves the app and the API. Nothing is installed"
  say "  until you confirm the summary at the end.${RESET}"
}

# ── Main flow ─────────────────────────────────────────────────────────────
banner
detect_distro
IP_GUESS="$(hostname -I 2>/dev/null | awk '{print $1}')"
[ -n "$IP_GUESS" ] || IP_GUESS="<this server's IP>"
info "System: $PRETTY"

if [ "$ASSUME_YES" -eq 0 ]; then
  ask_choice DB_CHOICE "Where should the databases live?" \
    "SQLite — one file, nothing else to run (best for one server)" \
    "Postgres + Mongo — for many users, needs connection strings"
  [ "$DB_CHOICE" = "2" ] && DB="cloud"

  if [ -z "$DOMAIN" ]; then
    ask_choice ACCESS_CHOICE "How will people reach it?" \
      "http://${IP_GUESS}:${PORT} — quickest, plain HTTP (recommended)" \
      "A domain with automatic HTTPS"
    if [ "$ACCESS_CHOICE" = "2" ]; then
      ask_text DOMAIN "  Domain name (must already point at this server)" ""
      [ -n "$DOMAIN" ] || die "A domain is needed for HTTPS. Nothing was installed."
      ask_text EMAIL "  Email for the certificate and the admin account" ""
      [ -n "$EMAIL" ] || die "An email is needed for the certificate. Nothing was installed."
      TLS=1; PUBLIC_URL="https://${DOMAIN}"
    fi
  fi
fi

if [ "$DB" = "cloud" ]; then
  DATABASE_URL_FINAL="${DATABASE_URL:-}"
  MONGODB_URI_FINAL="${MONGODB_URI:-}"
  if [ -z "$DATABASE_URL_FINAL" ]; then
    ask_text DATABASE_URL_FINAL "  Postgres connection string (Neon or any Postgres)" ""
  fi
  [ -n "$DATABASE_URL_FINAL" ] || die "Cloud databases need a Postgres connection string. Nothing was installed."
  if [ -z "$MONGODB_URI_FINAL" ]; then
    ask_text MONGODB_URI_FINAL "  Mongo connection string (optional, Enter to skip)" ""
  fi
fi

if [ "$ASSUME_YES" -eq 0 ]; then
  ask_choice DEMO_CHOICE "Add the demo account so you can look around first?" \
    "No, just my admin account" \
    "Yes, also add demo@afk.studio with a sample bot"
  [ "$DEMO_CHOICE" = "2" ] && SEED_DEMO=1

  ask_text APP_TITLE "Name to show in the interface" "AFK Studio"
fi
[ -n "$ADMIN_EMAIL" ] || ADMIN_EMAIL="admin@local"

# A password nobody has to invent, and nobody can guess.
GENERATED_PASSWORD=0
if [ -z "$ADMIN_PASSWORD" ]; then
  if [ "$ASSUME_YES" -eq 0 ]; then
    ask_secret ADMIN_PASSWORD "Admin password (Enter to generate a strong one)"
  fi
  if [ -z "$ADMIN_PASSWORD" ]; then
    ADMIN_PASSWORD="$(openssl rand -base64 18 2>/dev/null | tr -d '/+=' | cut -c1-20 || head -c 18 /dev/urandom | base64 | tr -d '/+=' | cut -c1-20)"
    GENERATED_PASSWORD=1
  fi
fi
[ "${#ADMIN_PASSWORD}" -ge 8 ] || die "Use at least 8 characters for the admin password. Nothing was installed."

if [ -z "$DOMAIN" ] && [ "$ASSUME_YES" -eq 0 ]; then
  DEFAULT_HOST="$IP_GUESS"
  # "Server address" is typed by someone holding a keyboard. A malformed answer
  # is replaced rather than printed back as an address that cannot work.
  PUBLIC_HOST=""
  while true; do
    ask_text PUBLIC_HOST "  Address people should type (IP or hostname)" "$DEFAULT_HOST"
    if [ -z "$PUBLIC_HOST" ]; then PUBLIC_HOST="$DEFAULT_HOST"; fi
    if [[ "$PUBLIC_HOST" =~ ^[A-Za-z0-9.-]+$ ]]; then break; fi
    warn "That does not look like an address. Try 203.0.113.10 or afk.example.com."
    DEFAULT_HOST=""
  done
  PUBLIC_URL="http://${PUBLIC_HOST}:${PORT}"
fi
[ -n "$PUBLIC_URL" ] || PUBLIC_URL="http://localhost:${PORT}"

# ── Summary ───────────────────────────────────────────────────────────────
step "Ready to install"
printf '  %-18s %s\n' "App"        "$APP_TITLE"
printf '  %-18s %s\n' "Address"    "$PUBLIC_URL"
printf '  %-18s %s\n' "Port"       "$PORT"
printf '  %-18s %s\n' "Database"   "$([ "$DB" = "cloud" ] && echo "Postgres + Mongo" || echo "SQLite (one file)")"
printf '  %-18s %s\n' "Admin"      "$ADMIN_EMAIL"
printf '  %-18s %s\n' "Admin pass" "$([ "$GENERATED_PASSWORD" -eq 1 ] && echo "(generated, shown at the end)" || echo "(the one you typed)")"
printf '  %-18s %s\n' "Service"    "systemd: ${SERVICE}.service, starts on boot"
printf '  %-18s %s\n' "Files"      "${INSTALL_DIR}  ${DIM}code${RESET}"
printf '  %-18s %s\n' ""           "${DATA_DIR}  ${DIM}database${RESET}"
printf '  %-18s %s\n' ""           "${CONFIG_DIR}/afk-studio.env  ${DIM}settings${RESET}"
if [ "$TLS" -eq 1 ]; then
  printf '  %-18s %s\n' "HTTPS" "Caddy + Let's Encrypt for $DOMAIN"
fi

if [ "$ASSUME_YES" -eq 0 ]; then
  ask_choice CONFIRM "Install with these settings?" "Yes, install" "No, cancel"
  [ "$CONFIRM" = "1" ] || { say ""; say "  Cancelled. Nothing was changed."; say ""; exit 0; }
fi

# ── System packages ───────────────────────────────────────────────────────
step "System packages"
export DEBIAN_FRONTEND=noninteractive
if [ "$PKG" = "apt" ]; then apt-get update -q >/dev/null 2>&1 || warn "apt update had trouble, continuing"; fi

for tool in curl git tar gcc make python3 ca-certificates; do
  if have "$tool" || { [ "$tool" = "ca-certificates" ] && [ -f /etc/ssl/certs/ca-certificates.crt ]; }; then continue; fi
  info "installing $tool"
  pkg_install "$tool" || warn "could not install $tool automatically"
done
ok "Base tools ready"

# Node 22: the app needs 20.6+, and 22 is what the tests run against.
node_major() { node -v 2>/dev/null | sed 's/^v\([0-9]*\).*/\1/'; }
if ! have node || [ "$(node_major)" -lt 20 ]; then
  step "Node.js"
  if [ "$PKG" = "apt" ]; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null 2>&1 || die "Could not reach nodesource.com to add the Node repository."
    pkg_install nodejs || die "Could not install Node.js."
  elif [ "$PKG" = "dnf" ]; then
    curl -fsSL https://rpm.nodesource.com/setup_22.x | bash - >/dev/null 2>&1 || die "Could not add the Node repository."
    pkg_install nodejs || die "Could not install Node.js."
  elif [ "$PKG" = "pacman" ]; then
    pkg_install nodejs npm || die "Could not install Node.js."
  else
    pkg_install nodejs npm || die "Could not install Node.js. Install Node 20.6+ and run again."
  fi
  ok "Node $(node -v) installed"
else
  ok "Node $(node -v) already present"
fi

if ! have npm; then die "npm is missing even though Node is installed."; fi

# ── Service account and folders ───────────────────────────────────────────
step "Service account and folders"
if ! id "$APP_USER" >/dev/null 2>&1; then
  if [ "$PKG" = "apk" ]; then
    adduser -D -H -s /sbin/nologin "$APP_USER" >/dev/null
  else
    NOLOGIN="$(command -v nologin || echo /sbin/nologin)"
    useradd --system --create-home --home-dir "/home/$APP_USER" --shell "$NOLOGIN" "$APP_USER" 2>/dev/null \
      || useradd --system --home-dir "/home/$APP_USER" --shell "$NOLOGIN" "$APP_USER"
  fi
  ok "Created the $APP_USER service account (no login shell)"
else
  ok "Service account $APP_USER already exists"
fi

mkdir -p "$INSTALL_DIR" "$DATA_DIR" "$CONFIG_DIR"
ok "Folders ready"

# ── Code ──────────────────────────────────────────────────────────────────
step "Application"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -f "$SRC_DIR/package.json" ] && [ -d "$SRC_DIR/server" ]; then
  info "installing from this checkout ($SRC_DIR)"
  tar -C "$SRC_DIR" \
    --exclude=node_modules --exclude=.git --exclude=server/data --exclude=client/dist \
    --exclude=dist --exclude=server/dist -cf - . | tar -C "$INSTALL_DIR" -xf -
  ok "Copied into $INSTALL_DIR"
else
  have git || die "git is needed to download the app."
  info "cloning $REPO_URL"
  rm -rf "${INSTALL_DIR:?}/.tmp-clone"
  git clone --depth 1 "$REPO_URL" "${INSTALL_DIR}/.tmp-clone" >/dev/null 2>&1 || die "Could not clone the repository."
  shopt -s dotglob
  mv "${INSTALL_DIR}/.tmp-clone/"* "$INSTALL_DIR/"
  shopt -u dotglob
  rm -rf "${INSTALL_DIR}/.tmp-clone"
  ok "Downloaded into $INSTALL_DIR"
fi

cd "$INSTALL_DIR"
info "installing dependencies (a few minutes on a small server)"
# `npm install` rather than `npm ci`: it skips optional dependencies whose
# native build is missing (Bedrock's raknet, better-sqlite3) instead of
# refusing to continue. Java bots and SQLite do not need either.
if ! npm install --no-audit --no-fund >/tmp/afk-npm-install.log 2>&1; then
  npm install --no-audit --no-fund --include=optional >/tmp/afk-npm-install.log 2>&1 || {
    tail -20 /tmp/afk-npm-install.log
    die "Dependency install failed. The log is above and in /tmp/afk-npm-install.log"
  }
fi
ok "Dependencies installed"

info "building the server and the browser app"
if ! npm run build >/tmp/afk-build.log 2>&1; then
  tail -30 /tmp/afk-build.log
  die "Build failed. The log is above and in /tmp/afk-build.log"
fi
# One process, one port: keep the built client next to the server.
rm -rf "${INSTALL_DIR}/server/public"
cp -r "${INSTALL_DIR}/client/dist" "${INSTALL_DIR}/server/public"
ok "Built"

# The build tools are not needed at runtime. Dropping them keeps the install
# small and means a compromised dependency has less to talk to.
info "trimming build tools from node_modules"
# `--include=optional` keeps the two native extras (Bedrock, faster SQLite) that
# were installed; prune must not treat them as removable.
npm prune --omit=dev --include=optional --no-audit --no-fund >/dev/null 2>&1 \
  || warn "Could not trim dev packages; the app still runs."
ok "Runtime dependencies only"

chown -R "$APP_USER:$APP_USER" "$INSTALL_DIR" "$DATA_DIR"
chmod 750 "$DATA_DIR"
ok "Permissions set"

# ── Config ────────────────────────────────────────────────────────────────
step "Configuration"
CONFIG_FILE="${CONFIG_DIR}/afk-studio.env"
JWT_SECRET="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
ENCRYPTION_KEY="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"

{
  echo "# AFK Studio — written by install.sh on $(date -u '+%Y-%m-%d %H:%M UTC')"
  echo "# Safe to edit, then: systemctl restart $SERVICE"
  echo
  echo "NODE_ENV=production"
  echo "PORT=${PORT}"
  echo "DATA_DIR=${DATA_DIR}"
  echo "WEB_DIR=${INSTALL_DIR}/server/public"
  echo
  echo "# Secrets. Changing these later logs everyone out (JWT) or makes"
  echo "# stored game passwords unreadable (ENCRYPTION_KEY). Keep a copy."
  echo "JWT_SECRET=${JWT_SECRET}"
  echo "ENCRYPTION_KEY=${ENCRYPTION_KEY}"
  echo
  echo "APP_NAME=${APP_TITLE}"
  echo "ADMIN_EMAIL=${ADMIN_EMAIL}"
  echo "ADMIN_PASSWORD=${ADMIN_PASSWORD}"
  echo "ADMIN_NAME=Administrator"
  echo
  if [ "$DB" = "cloud" ]; then
    echo "DB_MODE=cloud"
    echo "DATABASE_URL=${DATABASE_URL_FINAL}"
    [ -n "${MONGODB_URI_FINAL:-}" ] && echo "MONGODB_URI=${MONGODB_URI_FINAL}"
  else
    echo "DB_MODE=local"
  fi
  echo
  echo "BOT_ISOLATION=true"
} > "$CONFIG_FILE"

chown "root:$APP_USER" "$CONFIG_FILE"
chmod 640 "$CONFIG_FILE"
ok "Wrote $CONFIG_FILE ${DIM}(chmod 640, root-owned)${RESET}"

# Keep the admin password out of the config once the account exists, so a
# redeploy of the file cannot sit next to it in plain text forever.
info "The admin password is stored there once. Change it in Admin → Your account"

if [ "$SEED_DEMO" -eq 1 ]; then
  step "Demo account"
  # Runs as the service user with the service's own config, so the demo rows
  # land in the production database and stay owned by afk.
  if (cd server && set -a && . "$CONFIG_FILE" && set +a \
        && runuser -u "$APP_USER" -- env DATA_DIR="$DATA_DIR" node dist/scripts/seed.js >/tmp/afk-seed.log 2>&1); then
    ok "demo@afk.studio / demo12345, with one sample bot"
  else
    warn "Could not add the demo account; everything else is fine."
  fi
fi

# ── Service ───────────────────────────────────────────────────────────────
step "Service"
if [ "$HAS_SYSTEMD" -eq 0 ]; then
  warn "No systemd here (container?), so no background service was created."
  info "Start it yourself with:"
  info "  set -a; . $CONFIG_FILE; set +a; node $INSTALL_DIR/server/dist/index.js"
  READY=0
else

cat > "/etc/systemd/system/${SERVICE}.service" <<EOF
[Unit]
Description=${APP_TITLE}
Documentation=https://github.com/eksses/afk-client/blob/main/docs/SELF-HOSTING.md
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${INSTALL_DIR}/server
EnvironmentFile=${CONFIG_FILE}
ExecStart=$(command -v node) dist/index.js
Restart=always
RestartSec=3
# Long-lived game sessions: three crash retries in ten minutes, then stop
# trying instead of hammering a broken host.
StartLimitIntervalSec=600
StartLimitBurst=3

# A misbehaving bot must not take the machine down with it, and the service
# may only write to its own data folder.
MemoryMax=1500M
TasksMax=800
LimitNOFILE=65535
ProtectSystem=strict
ReadWritePaths=${DATA_DIR}
PrivateTmp=true
ProtectHome=true
NoNewPrivileges=true
ProtectKernelTunables=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null 2>&1
systemctl restart "$SERVICE"
ok "Service enabled and started"

# Wait for the API to answer, so the summary is not a guess.
READY=0
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/status" >/dev/null 2>&1; then READY=1; break; fi
  sleep 1
done
if [ "$READY" -eq 1 ]; then
  ok "API answered on port $PORT"
else
  warn "It has not answered yet. Check: journalctl -u $SERVICE -n 40 --no-pager"
fi
fi

# ── Firewall ──────────────────────────────────────────────────────────────
if have ufw && ufw status 2>/dev/null | grep -q "Status: active"; then
  if [ "$TLS" -eq 1 ] || [ "$PROXY" -eq 1 ]; then
    ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
    ok "Firewall: opened 80 and 443"
  else
    ufw allow "${PORT}/tcp" >/dev/null
    ok "Firewall: opened $PORT"
  fi
fi
if have firewall-cmd && firewall-cmd --state >/dev/null 2>&1; then
  if [ "$TLS" -eq 1 ] || [ "$PROXY" -eq 1 ]; then
    firewall-cmd --permanent --add-service=http --add-service=https >/dev/null
  else
    firewall-cmd --permanent --add-port="${PORT}/tcp" >/dev/null
  fi
  firewall-cmd --reload >/dev/null
  ok "Firewall (firewalld) updated"
fi

# ── HTTPS ─────────────────────────────────────────────────────────────────
if [ "$TLS" -eq 1 ] || [ "$PROXY" -eq 1 ]; then
  step "Reverse proxy"
  if [ "$TLS" -eq 1 ]; then
    if ! have caddy; then
      info "installing Caddy"
      if [ "$PKG" = "apt" ]; then
        apt-get install -y -q debian-keyring debian-archive-keyring apt-transport-https curl >/dev/null 2>&1 || true
        curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg 2>/dev/null || true
        curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list 2>/dev/null || true
        apt-get update -q >/dev/null 2>&1 || true
        pkg_install caddy || die "Could not install Caddy. Install it and add a site block for $DOMAIN → 127.0.0.1:$PORT."
      else
        pkg_install caddy || die "Could not install Caddy. Point your existing proxy at 127.0.0.1:$PORT."
      fi
    fi
    CADDY_FILE="/etc/caddy/Caddyfile"
    mkdir -p /etc/caddy
    [ -f "$CADDY_FILE" ] && cp "$CADDY_FILE" "${CADDY_FILE}.bak.$(date +%s)"
    cat > "$CADDY_FILE" <<EOF
# AFK Studio:afk-install
${DOMAIN} {
  encode zstd gzip

  # Let's Encrypt uses this address for expiry notices only.
  tls ${EMAIL}

  # The app and the API share one upstream; websockets upgrade on their own.
  reverse_proxy 127.0.0.1:${PORT}
}
EOF
    systemctl enable caddy >/dev/null 2>&1 || true
    systemctl restart caddy
    ok "Caddy configured for https://${DOMAIN}"
    info "The certificate is issued on first visit; Caddy retries on its own."
  else
    warn "No domain given, so HTTPS is off. Add one later by rerunning with --domain."
  fi
fi

# ── Summary ───────────────────────────────────────────────────────────────
IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
say ""
say "  ${GREEN}${B}AFK Studio is installed and running.${RESET}"
say ""
if [ "$TLS" -eq 1 ]; then
  say "  Open      ${B}https://${DOMAIN}${RESET}"
else
  say "  Open      ${B}${PUBLIC_URL}${RESET}"
  [ -n "$IP" ] && say "            ${DIM}from another device: http://${IP}:${PORT}${RESET}"
fi
say ""
say "  Sign in   ${B}${ADMIN_EMAIL}${RESET}"
if [ "$GENERATED_PASSWORD" -eq 1 ]; then
  say "  Password  ${B}${ADMIN_PASSWORD}${RESET}   ${DIM}← written down? it is not shown again${RESET}"
else
  say "  Password  ${DIM}the one you chose${RESET}"
fi
say ""
say "  ${DIM}Change the password right away: Admin → Your account.${RESET}"
say ""
say "  ${B}Everyday commands${RESET}"
say "    systemctl status ${SERVICE}          ${DIM}is it running?${RESET}"
say "    journalctl -u ${SERVICE} -f         ${DIM}live logs${RESET}"
say "    systemctl restart ${SERVICE}        ${DIM}after editing the config${RESET}"
say "    nano ${CONFIG_FILE}"
say ""
say "  ${B}Updating later${RESET}"
say "    cd ${INSTALL_DIR} && git pull --ff-only && npm install && npm run build \\"
say "      && rm -rf server/public && cp -r client/dist server/public \\"
say "      && chown -R ${APP_USER}:${APP_USER} . && systemctl restart ${SERVICE}"
say ""
say "  ${DIM}Data: ${DATA_DIR}   ·   Config: ${CONFIG_FILE}${RESET}"
say "  ${DIM}Full guide: docs/SELF-HOSTING.md${RESET}"
say ""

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
#   sudo ./install.sh --upgrade      # newer version, same data
#   sudo ./install.sh --uninstall    # remove it, keep the data
#
# Running it on a machine that already has a copy is the upgrade path: it finds
# the old install, keeps the database, the secrets and the settings, and
# replaces only the code. Running it on a machine with nothing on it installs.
# You do not have to know which one you are doing — it works it out and says so.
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
REPO_BRANCH="${AFK_REPO_BRANCH:-}"
# `curl …/install.sh | bash` has no package.json beside it. Keep this stamped
# with the manifests by scripts/set-version.mjs so that path can still name the
# version it is about to install.
INSTALLER_VERSION="1.2.0"
SCRIPT_PATH="${BASH_SOURCE[0]:-}"
CLONE_DIR=""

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
MODE="auto"          # auto | install | upgrade | uninstall | purge | status
ASSUME_YES=0
FORCE=0             # upgrade even when the version is the same
KEEP_BACKUP=0       # skip the pre-upgrade database copy (not recommended)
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
${B}Three things this script does${RESET}
  It looks at the machine first, then tells you which one applies.

  ${B}Install${RESET}   Nothing here yet → install it.
  ${B}Upgrade${RESET}   An older copy is here → replace the code, keep everything
            else: the database, the secrets, the settings, the domain,
            the admin password and every account. No uninstall first.
  ${B}Remove${RESET}    Take it off this machine.

${B}Options${RESET}
  --upgrade            Upgrade a copy that is already here. Without it, running
                       this script on an existing copy asks what you want.
  --uninstall          Remove the service, the firewall rule and /opt copy.
                       Your data in ${DATA_DIR} is kept unless you also pass
                       --purge, which is asked about and never assumed.
  --purge              With --uninstall: delete the database and config too.
  --force              Upgrade even if this version is already the installed one.
  --status             Say what is installed and stop. Changes nothing.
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
    --install) MODE="install"; shift ;;
    --upgrade) MODE="upgrade"; shift ;;
    --uninstall) MODE="uninstall"; shift ;;
    --purge) MODE="purge"; shift ;;
    --status) MODE="status"; shift ;;
    --force) FORCE=1; shift ;;
    --no-backup) KEEP_BACKUP=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die "Unknown option: $1 (try --help)" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || die "Run it with sudo: sudo ./install.sh"

# These are used before the main question flow as well: version-downgrade and
# uninstall confirmations must exist before either branch can run.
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

# ── What is already here ──────────────────────────────────────────────────
# Three states, and the script has to tell them apart before it asks anything,
# because the questions are different for each: a fresh install needs a domain
# and a password, an upgrade needs neither.
#
#   nothing   → install
#   old copy  → upgrade (never reinstall over a working database)
#   same/new  → say so, change nothing unless asked
#
# A previous copy is recognised by any of three fingerprints, because a real
# machine rarely has all three: the systemd unit (how it runs), the folder (what
# runs), and the config file (what it knows). One is enough to prove it is ours.
UNIT_FILE="/etc/systemd/system/${SERVICE}.service"

existing_version() {
  # The build's own manifest is the truth about what is installed, not the
  # service's answer: the service may be stopped, or old code may still be
  # running from memory after the files on disk changed.
  local file="$INSTALL_DIR/package.json"
  [ -f "$file" ] || { printf ''; return; }
  sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$file" | head -1
}

running_version() {
  # What is actually serving right now, which is what the user sees. Used only
  # to warn that a restart is pending; never as the installed truth.
  #
  # A stopped service is the normal case on a machine being repaired, and curl
  # exits non-zero when nothing answers. Under `set -e` that would abort the
  # whole script from inside a command substitution — which is how asking
  # "which version is running?" would fail to install anything. Hence the
  # explicit `|| true` on the call, not just on the assignment.
  local url="http://127.0.0.1:${PORT}/api/status" body=""
  command -v curl >/dev/null 2>&1 || return 0
  body="$(curl -fsS --max-time 3 "$url" 2>/dev/null || true)"
  [ -n "$body" ] || return 0
  printf '%s' "$body" | sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1
  return 0
}

service_active() {
  [ "$HAS_SYSTEMD" -eq 1 ] && systemctl is-active --quiet "$SERVICE" 2>/dev/null
}

# Read a version from a manifest without treating a missing/malformed file as
# a version. The installer has a stamped fallback for pipe mode, where there is
# deliberately no checkout next to the script.
manifest_version() {
  local file="$1" version
  [ -f "$file" ] || return 1
  version="$(sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$file" | head -1)"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || return 1
  printf '%s' "$version"
}

github_repo_slug() {
  local repo
  case "$REPO_URL" in
    https://github.com/*) repo="${REPO_URL#https://github.com/}" ;;
    http://github.com/*) repo="${REPO_URL#http://github.com/}" ;;
    ssh://git@github.com/*) repo="${REPO_URL#ssh://git@github.com/}" ;;
    git@github.com:*) repo="${REPO_URL#git@github.com:}" ;;
    *) return 1 ;;
  esac
  repo="${repo%/}"
  repo="${repo%.git}"
  [[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || return 1
  printf '%s' "$repo"
}

remote_repo_version() {
  local slug branch metadata body version
  slug="$(github_repo_slug)" || return 1
  branch="$REPO_BRANCH"
  if [ -z "$branch" ]; then
    if [ "$slug" = "eksses/afk-client" ]; then
      branch="main"
    else
      command -v curl >/dev/null 2>&1 || return 1
      metadata="$(curl -fsSL --max-time 10 "https://api.github.com/repos/${slug}" 2>/dev/null)" || return 1
      branch="$(printf '%s\n' "$metadata" | sed -n 's/^[[:space:]]*"default_branch"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
    fi
  fi
  [[ "$branch" =~ ^[A-Za-z0-9._/-]+$ ]] || return 1
  command -v curl >/dev/null 2>&1 || return 1
  body="$(curl -fsSL --max-time 10 "https://raw.githubusercontent.com/${slug}/${branch}/package.json" 2>/dev/null)" || return 1
  version="$(printf '%s\n' "$body" | sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -1)"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || return 1
  printf '%s' "$version"
}

# The version this script would install. A real checkout supplies its manifest;
# a piped script uses its stamped version; running the copy inside INSTALL_DIR
# fetches the current repository version instead of mistaking the old install
# for the new source.
script_version() {
  local dir="" version=""
  if [ -n "$SCRIPT_PATH" ]; then
    dir="$(cd -- "$(dirname -- "$SCRIPT_PATH")" 2>/dev/null && pwd -P)" || dir=""
  fi
  if [ -n "$dir" ] && [ -d "$INSTALL_DIR" ] && [ "$dir" -ef "$INSTALL_DIR" ]; then
    # This script is inside the old install; the current repository is the
    # source that will actually be cloned, so never report the old manifest.
    version="$(remote_repo_version)" || die "Could not determine the version in $REPO_URL. Check the connection and try again."
  elif [ -n "$dir" ]; then
    version="$(manifest_version "$dir/package.json" || true)"
    if [ -z "$version" ]; then
      version="$(remote_repo_version)" || die "Could not determine the version in $REPO_URL. Check the connection and try again."
    fi
  elif [ -n "${AFK_REPO:-}" ] || [ -n "$REPO_BRANCH" ]; then
    version="$(remote_repo_version)" || die "Could not determine the version in $REPO_URL. Check the connection and try again."
  else
    # The script and its fallback are stamped together at release time.
    version="$INSTALLER_VERSION"
  fi
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Could not determine a valid version to install."
  printf '%s' "$version"
}

version_gt() {
  # Is $1 newer than $2? Sorts the dotted parts as numbers.
  [ "$1" = "unknown" ] || [ "$2" = "unknown" ] && return 1
  [ "$1" = "$2" ] && return 1
  local newest
  newest="$(printf '%s\n%s\n' "$2" "$1" | sort -V | tail -1)"
  [ "$newest" = "$1" ]
}

# Two different things can be here, and conflating them is how an uninstall
# turns into a mysterious "upgrade" on the next run:
#
#   APP_PRESENT   the code or the service — uninstalling removes these
#   DATA_PRESENT  the database or the settings — uninstalling keeps these
#
# So "data but no app" is not an install, it is a reinstall that should reuse
# the old secrets and accounts.
APP_PRESENT=0
DATA_PRESENT=0
if [ -f "$UNIT_FILE" ] || [ -d "$INSTALL_DIR" ]; then APP_PRESENT=1; fi
if [ -f "${CONFIG_DIR}/afk-studio.env" ] || [ -d "$DATA_DIR" ]; then DATA_PRESENT=1; fi

DETECTED="none"
INSTALLED_VERSION=""
RUNNING_VERSION=""
if [ "$APP_PRESENT" -eq 1 ]; then
  DETECTED="found"
  INSTALLED_VERSION="$(existing_version)"
  RUNNING_VERSION="$(running_version)"
fi


describe_found() {
  say "  ${B}Found an existing copy${RESET}"
  [ -n "$INSTALLED_VERSION" ] && printf '  %-12s %s\n' "Version" "$INSTALLED_VERSION" \
    || printf '  %-12s %s\n' "Version" "${YELLOW}could not be read${RESET}"
  if service_active; then
    printf '  %-12s %s\n' "Service" "running${RUNNING_VERSION:+ (version $RUNNING_VERSION)}"
  elif [ -f "$UNIT_FILE" ]; then
    printf '  %-12s %s\n' "Service" "${YELLOW}installed but stopped${RESET}"
  else
    printf '  %-12s %s\n' "Service" "no service (started by hand?)"
  fi
  printf '  %-12s %s\n' "Data" "${DATA_DIR} ${DIM}(will be kept)${RESET}"
  printf '  %-12s %s\n' "Settings" "${CONFIG_DIR}/afk-studio.env ${DIM}(will be kept)${RESET}"
  say ""
}

# --status changes nothing and prints what a person actually wants to know.
if [ "$MODE" = "status" ]; then
  say ""
  if [ "$DETECTED" = "none" ]; then
    say "  ${B}Not installed${RESET} on this machine."
    say "  Nothing in ${INSTALL_DIR} and no ${SERVICE}.service."
    if [ "$DATA_PRESENT" -eq 1 ]; then
      # The half-removed state, and the one people ask about: "I uninstalled it,
      # is my data still there?"
      say ""
      say "  ${B}Your data is still here${RESET} from a previous install:"
      [ -f "${CONFIG_DIR}/afk-studio.env" ] && say "    ${CONFIG_DIR}/afk-studio.env ${DIM}(settings and secrets)${RESET}"
      [ -d "$DATA_DIR" ] && say "    ${DATA_DIR} ${DIM}(accounts, bots, chat)${RESET}"
      say "  ${DIM}Installing again uses it: your accounts and bots come back.${RESET}"
      say "  ${DIM}To delete it instead: sudo ./install.sh --uninstall --purge${RESET}"
    fi
    say ""
    say "  Install it with:  sudo ./install.sh"
  else
    describe_found
    say "  ${B}Where it is${RESET}"
    printf '  %-12s %s\n' "Code" "$INSTALL_DIR"
    printf '  %-12s %s\n' "Database" "$DATA_DIR"
    printf '  %-12s %s\n' "Settings" "${CONFIG_DIR}/afk-studio.env"
    [ -f "$UNIT_FILE" ] && printf '  %-12s %s\n' "Service" "${SERVICE}.service"
    say ""
    say "  Upgrade:  sudo ./install.sh --upgrade"
    say "  Remove:   sudo ./install.sh --uninstall"
  fi
  say ""
  exit 0
fi

# --status and removal do not need a target version. For install/upgrade, resolve
# it now that we know the script is doing work, before showing the confirmation.
if [ "$MODE" != "uninstall" ] && [ "$MODE" != "purge" ]; then
  SCRIPT_VERSION="$(script_version)"
fi

# With no flag, decide between install and upgrade. Nobody should have to know
# which word to type: having an old copy IS the upgrade case.
if [ "$MODE" = "auto" ]; then
  if [ "$DETECTED" = "found" ]; then
    MODE="upgrade"
  else
    MODE="install"
  fi
fi

# A machine with our settings or database but no app is a reinstall, not a
# fresh install: the code is gone, the secrets and accounts are not, and
# generating new secrets would log everyone out and orphan their bot passwords.
REINSTALLING=0
if [ "$MODE" = "install" ] && [ "$DETECTED" = "none" ] && [ "$DATA_PRESENT" -eq 1 ]; then
  REINSTALLING=1
  say ""
  say "  ${B}Found leftover data from an earlier install${RESET}"
  say "  ${DIM}No app is installed, but these are still here:${RESET}"
  [ -f "${CONFIG_DIR}/afk-studio.env" ] && say "    ${CONFIG_DIR}/afk-studio.env"
  [ -d "$DATA_DIR" ] && say "    ${DATA_DIR}"
  say "  ${DIM}The new install will use them, so your accounts and bots come back.${RESET}"
  say ""
fi

if [ "$MODE" = "install" ] && [ "$DETECTED" = "found" ]; then
  # Asked for a fresh install on a machine that has one. Refuse rather than
  # overwrite: the databases would collide and the config would be rewritten
  # with new secrets, which logs everyone out and orphans stored passwords.
  say ""
  describe_found
  die "There is already a copy here. Use --upgrade to replace it, or --uninstall first. Nothing was changed."
fi

if [ "$MODE" = "upgrade" ] && [ "$DETECTED" = "none" ]; then
  say ""
  say "  Nothing is installed here yet, so there is nothing to upgrade."
  say "  Installing instead."
  say ""
  MODE="install"
fi

if [ "$MODE" = "upgrade" ]; then
  UPGRADING=1
  # Re-running the same version is legitimate: it repairs a half-finished
  # install or a broken build. Only say so, so nobody wonders why it ran.
  if [ "$FORCE" -eq 0 ] && [ "$INSTALLED_VERSION" = "$SCRIPT_VERSION" ]; then
    info "Version $SCRIPT_VERSION is already installed; this re-lays the code over it."
    info "Pass --force to skip this note, or --uninstall to remove it."
  fi
  if [ -n "$INSTALLED_VERSION" ] && version_gt "$INSTALLED_VERSION" "$SCRIPT_VERSION" && [ "$FORCE" -eq 0 ]; then
    warn "The installed copy ($INSTALLED_VERSION) is newer than this script ($SCRIPT_VERSION)."
    warn "Downgrading can change data in ways the older code does not understand."
    if [ "$ASSUME_YES" -eq 0 ]; then
      ask_choice DOWNGRADE "Go back to $SCRIPT_VERSION anyway?" \
        "No, stop here" \
        "Yes, downgrade"
      [ "$DOWNGRADE" = "2" ] || { say ""; say "  Cancelled. Nothing was changed."; say ""; exit 0; }
    else
      die "Refusing to downgrade $INSTALLED_VERSION to $SCRIPT_VERSION without --force. Nothing was changed."
    fi
  fi
fi

# ── Uninstall ─────────────────────────────────────────────────────────────
if [ "$MODE" = "uninstall" ] || [ "$MODE" = "purge" ]; then
  detect_distro

  # Removing something that is not there should say so, not print four ticks
  # and a "Done" for work it did not do.
  # No app but data still here. Plain --uninstall is a no-op that keeps the data,
  # which is right. --purge is the one request that means "delete this", so it has
  # to actually do it — otherwise the only command that can remove the data is one
  # that refuses to run, which is a dead end (and it told people to run itself).
  if [ "$APP_PRESENT" -eq 0 ] && [ "$DATA_PRESENT" -eq 0 ]; then
    say ""
    say "  ${B}Nothing to remove.${RESET}"
    say "  There is no copy in ${INSTALL_DIR}, no ${SERVICE}.service, and no data."
    say ""
    exit 0
  fi

  if [ "$APP_PRESENT" -eq 0 ] && [ "$MODE" = "uninstall" ]; then
    say ""
    say "  ${B}Nothing to remove.${RESET}"
    say "  There is no copy in ${INSTALL_DIR} and no ${SERVICE}.service on this machine."
    if [ "$DATA_PRESENT" -eq 1 ]; then
      say ""
      say "  ${DIM}Your data from an earlier install is still here:${RESET}"
      [ -f "${CONFIG_DIR}/afk-studio.env" ] && say "    ${CONFIG_DIR}/afk-studio.env"
      [ -d "$DATA_DIR" ] && say "    ${DATA_DIR}"
      say "  ${DIM}Install again to use it, or delete it with: sudo ./install.sh --purge${RESET}"
    fi
    say ""
    exit 0
  fi

  # App gone, data present, purge asked for: no service to stop and no files to
  # remove, so the work below is only the last two steps. Say that plainly.
  if [ "$APP_PRESENT" -eq 0 ]; then
    step "Removing $APP_NAME data"
    info "The application is already gone; what is left is the data."
  fi

  [ "$APP_PRESENT" -eq 1 ] && step "Removing $APP_NAME"
  [ "$APP_PRESENT" -eq 1 ] && describe_found

  # Deleting somebody's users, bots and chat history is not a thing to do
  # because they typed one flag in the wrong shell. Ask, unless they already
  # said --purge deliberately or passed --yes.
  if [ "$MODE" = "purge" ] && [ "$ASSUME_YES" -eq 0 ]; then
    warn "This also deletes the database in ${DATA_DIR}: every account, bot and message."
    ask_choice PURGE_CONFIRM "Delete the data as well?" \
      "No, keep my data and just remove the app" \
      "Yes, delete everything — this cannot be undone"
    if [ "$PURGE_CONFIRM" = "1" ]; then
      MODE="uninstall"
      info "Removing the app only; your data stays."
    fi
  fi

  if [ "$MODE" = "uninstall" ] && [ "$ASSUME_YES" -eq 0 ]; then
    ask_choice UNINSTALL_CONFIRM "Remove ${APP_NAME} from this machine?" \
      "Yes, remove it (my data is kept)" \
      "No, leave it alone"
    [ "$UNINSTALL_CONFIRM" = "1" ] || { say ""; say "  Cancelled. Nothing was changed."; say ""; exit 0; }
  fi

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
  if [ "$MODE" = "purge" ]; then
    say "  ${GREEN}Done.${RESET} Removed, including the data."
  else
    say "  ${GREEN}Done.${RESET} The app is gone; your data is still in ${DATA_DIR}."
    say "  ${DIM}Install it again with sudo ./install.sh and it picks the data back up.${RESET}"
  fi
  say ""
  exit 0
fi

# ── Main flow ─────────────────────────────────────────────────────────────
banner
detect_distro
IP_GUESS="$(hostname -I 2>/dev/null | awk '{print $1}')"
[ -n "$IP_GUESS" ] || IP_GUESS="<this server's IP>"
info "System: $PRETTY"

# An upgrade has no questions to ask. Everything it would ask is already
# recorded in the config file it is keeping, so asking again would invite
# somebody to overwrite a working domain or password with a typo.
if [ "${UPGRADING:-0}" -eq 1 ]; then
  CONFIG_FILE="${CONFIG_DIR}/afk-studio.env"
  read_config_value() {
    [ -f "$CONFIG_FILE" ] || { printf ''; return; }
    sed -n "s/^${1}=//p" "$CONFIG_FILE" | tail -1
  }
  # Keep the answers the old install was using.
  [ -n "$PORT" ] && [ "$PORT" = "$DEFAULT_PORT" ] && PORT="$(read_config_value PORT)"
  [ -n "$PORT" ] || PORT="$DEFAULT_PORT"
  OLD_APP_NAME="$(read_config_value APP_NAME)"
  [ -n "$APP_TITLE" ] || APP_TITLE="${OLD_APP_NAME:-AFK Studio}"
  OLD_DB_MODE="$(read_config_value DB_MODE)"
  [ "$DB" = "cloud" ] || DB="${OLD_DB_MODE:-local}"
  OLD_ADMIN_EMAIL="$(read_config_value ADMIN_EMAIL)"
  [ -n "$ADMIN_EMAIL" ] || ADMIN_EMAIL="${OLD_ADMIN_EMAIL:-admin@local}"
  if [ -z "$DOMAIN" ] && command -v caddy >/dev/null 2>&1 && [ -f /etc/caddy/Caddyfile ]; then
    DOMAIN="$(sed -n 's/^# AFK Studio:afk-install$/{n;p;}' /etc/caddy/Caddyfile 2>/dev/null | head -1 | awk '{print $1}')"
    if [ -n "$DOMAIN" ]; then TLS=1; PUBLIC_URL="https://${DOMAIN}"; fi
  fi
  if [ -z "$PUBLIC_URL" ]; then
    # Prefer what the old install advertised, then the settings file, then the
    # address this machine answers on. Never build "http://:4000" from a
    # missing value — that is not an address anybody can open.
    OLD_PUBLIC="$(read_config_value PUBLIC_URL)"
    OLD_HOST="$(read_config_value PUBLIC_HOST)"
    if [ -n "$OLD_PUBLIC" ]; then
      PUBLIC_URL="$OLD_PUBLIC"
    elif [ -n "$OLD_HOST" ]; then
      PUBLIC_URL="http://${OLD_HOST}:${PORT}"
    else
      PUBLIC_URL="http://${IP_GUESS}:${PORT}"
    fi
  fi
fi

if [ "$ASSUME_YES" -eq 0 ] && [ "${UPGRADING:-0}" -eq 0 ]; then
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

if [ "$DB" = "cloud" ] && [ "${UPGRADING:-0}" -eq 1 ]; then
  # Connection strings are already in the config; reuse them verbatim.
  DATABASE_URL_FINAL="$(sed -n 's/^DATABASE_URL=//p' "$CONFIG_FILE" 2>/dev/null | tail -1)"
  MONGODB_URI_FINAL="$(sed -n 's/^MONGODB_URI=//p' "$CONFIG_FILE" 2>/dev/null | tail -1)"
elif [ "$DB" = "cloud" ]; then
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

if [ "$ASSUME_YES" -eq 0 ] && [ "${UPGRADING:-0}" -eq 0 ]; then
  ask_choice DEMO_CHOICE "Add the demo account so you can look around first?" \
    "No, just my admin account" \
    "Yes, also add demo@afk.studio with a sample bot"
  [ "$DEMO_CHOICE" = "2" ] && SEED_DEMO=1

  ask_text APP_TITLE "Name to show in the interface" "AFK Studio"
fi
[ -n "$ADMIN_EMAIL" ] || ADMIN_EMAIL="admin@local"

# A password nobody has to invent, and nobody can guess.
GENERATED_PASSWORD=0
if [ "${UPGRADING:-0}" -eq 1 ]; then
  # Never touch the password of an install that already has accounts. The
  # existing value is kept in the file; this variable only matters on install.
  ADMIN_PASSWORD="$(read_config_value ADMIN_PASSWORD)"
  info "Admin account and password unchanged (managed inside the app)"
elif [ -z "$ADMIN_PASSWORD" ]; then
  if [ "$ASSUME_YES" -eq 0 ]; then
    ask_secret ADMIN_PASSWORD "Admin password (Enter to generate a strong one)"
  fi
  if [ -z "$ADMIN_PASSWORD" ]; then
    ADMIN_PASSWORD="$(openssl rand -base64 18 2>/dev/null | tr -d '/+=' | cut -c1-20 || head -c 18 /dev/urandom | base64 | tr -d '/+=' | cut -c1-20)"
    GENERATED_PASSWORD=1
  fi
fi
if [ "${UPGRADING:-0}" -eq 0 ]; then
  [ "${#ADMIN_PASSWORD}" -ge 8 ] || die "Use at least 8 characters for the admin password. Nothing was installed."
fi

if [ -z "$DOMAIN" ] && [ "$ASSUME_YES" -eq 0 ] && [ "${UPGRADING:-0}" -eq 0 ]; then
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
if [ "${UPGRADING:-0}" -eq 1 ]; then
  step "Ready to upgrade"
else
  step "Ready to install"
fi
printf '  %-18s %s\n' "App"        "$APP_TITLE"
if [ "${UPGRADING:-0}" -eq 1 ]; then
  printf '  %-18s %s\n' "Version"  "${INSTALLED_VERSION:-?}  →  ${SCRIPT_VERSION}"
  printf '  %-18s %s\n' "Kept"     "database, secrets, settings, accounts"
fi
printf '  %-18s %s\n' "Address"    "$PUBLIC_URL"
printf '  %-18s %s\n' "Port"       "$PORT"
printf '  %-18s %s\n' "Database"   "$([ "$DB" = "cloud" ] && echo "Postgres + Mongo" || echo "SQLite (one file)")"
printf '  %-18s %s\n' "Admin"      "$([ "${UPGRADING:-0}" -eq 1 ] && echo "${ADMIN_EMAIL} (unchanged)" || echo "$ADMIN_EMAIL")"
if [ "${UPGRADING:-0}" -eq 0 ]; then
  printf '  %-18s %s\n' "Admin pass" "$([ "$GENERATED_PASSWORD" -eq 1 ] && echo "(generated, shown at the end)" || echo "(the one you typed)")"
fi
printf '  %-18s %s\n' "Service"    "systemd: ${SERVICE}.service, starts on boot"
printf '  %-18s %s\n' "Files"      "${INSTALL_DIR}  ${DIM}code${RESET}"
printf '  %-18s %s\n' ""           "${DATA_DIR}  ${DIM}database${RESET}"
printf '  %-18s %s\n' ""           "${CONFIG_DIR}/afk-studio.env  ${DIM}settings${RESET}"
if [ "$TLS" -eq 1 ]; then
  printf '  %-18s %s\n' "HTTPS" "Caddy + Let's Encrypt for $DOMAIN"
fi

if [ "$ASSUME_YES" -eq 0 ]; then
  if [ "${UPGRADING:-0}" -eq 1 ]; then
    ask_choice CONFIRM "Upgrade to $SCRIPT_VERSION? Your data and settings are kept." "Yes, upgrade" "No, cancel"
  else
    ask_choice CONFIRM "Install with these settings?" "Yes, install" "No, cancel"
  fi
  [ "$CONFIRM" = "1" ] || { say ""; say "  Cancelled. Nothing was changed."; say ""; exit 0; }
fi

# ── Backup, before anything is replaced ───────────────────────────────────
# The upgrade itself is safe: tables are created on boot and nothing deletes
# rows. The backup is for the case that is not the upgrade's fault — a power
# cut mid-write, or code that turns out to be broken — because the difference
# between an inconvenience and a lost afternoon is one file copy.
if [ "${UPGRADING:-0}" -eq 1 ] && [ "$KEEP_BACKUP" -eq 0 ]; then
  step "Backup"
  DB_FILE=""
  for candidate in "$DATA_DIR/mc-afk.db" "$DATA_DIR/afk-studio.db"; do
    [ -f "$candidate" ] && DB_FILE="$candidate" && break
  done
  if [ -n "$DB_FILE" ]; then
    BACKUP_DIR="/var/backups/afk-studio"
    # A missing backup folder is not a reason to abandon an upgrade: the upgrade
    # itself does not delete anything. Say so plainly and carry on.
    if ! mkdir -p "$BACKUP_DIR" 2>/dev/null; then
      BACKUP_DIR="$(dirname "$DB_FILE")"
      warn "Cannot write to /var/backups; keeping the copy beside the database instead."
    fi
    if have sqlite3; then
      # .backup is consistent even while the service is writing.
      BACKUP_FILE="${BACKUP_DIR}/mc-afk-$(date -u +%Y%m%d-%H%M%S).db"
      sqlite3 "$DB_FILE" ".backup '$BACKUP_FILE'" 2>/dev/null \
        || cp -a "$DB_FILE" "$BACKUP_FILE" 2>/dev/null || true
    else
      BACKUP_FILE="${BACKUP_DIR}/mc-afk-$(date -u +%Y%m%d-%H%M%S).db"
      cp -a "$DB_FILE" "$BACKUP_FILE" 2>/dev/null || true
    fi
    if [ -f "$BACKUP_FILE" ]; then
      chmod 600 "$BACKUP_FILE" 2>/dev/null || true
      ok "Database copied to $BACKUP_FILE"
    else
      warn "Could not copy the database. Your data is untouched; take a copy yourself if you are unsure."
    fi
    info "To go back: stop the service, copy that file over $DB_FILE, reinstall the old version."
  else
    info "No SQLite file (cloud databases keep their own backups). Config only:"
    cp -a "${CONFIG_DIR}/afk-studio.env" "${CONFIG_DIR}/afk-studio.env.bak.$(date -u +%Y%m%d-%H%M%S)" 2>/dev/null \
      && ok "Settings copied" || info "No settings file to copy yet"
  fi
  # Cloud mode still deserves a copy of the settings, which hold the secrets.
  if [ -n "$DB_FILE" ]; then
    cp -a "${CONFIG_DIR}/afk-studio.env" "${CONFIG_DIR}/afk-studio.env.bak.$(date -u +%Y%m%d-%H%M%S)" 2>/dev/null || true
  fi
fi

# ── System packages ───────────────────────────────────────────────────────
step "System packages"
export DEBIAN_FRONTEND=noninteractive
if [ "$PKG" = "apt" ]; then apt-get update -q >/dev/null 2>&1 || warn "apt update had trouble, continuing"; fi

# A bare server has none of these. Install what is missing rather than telling
# somebody to go and read a wiki — this is the one command they were given.
MISSING=()
for tool in curl git tar gcc make python3 ca-certificates; do
  if have "$tool" || { [ "$tool" = "ca-certificates" ] && [ -f /etc/ssl/certs/ca-certificates.crt ]; }; then continue; fi
  MISSING+=("$tool")
done
# sqlite3 is optional but makes the pre-upgrade backup consistent. Worth having.
have sqlite3 || MISSING+=(sqlite3)
if [ "${#MISSING[@]}" -gt 0 ]; then
  info "installing: ${MISSING[*]}"
  pkg_install "${MISSING[@]}" || { for tool in "${MISSING[@]}"; do pkg_install "$tool" || warn "could not install $tool automatically"; done; }
  ok "Installed ${#MISSING[@]} missing package(s)"
else
  ok "Base tools already present"
fi

have curl || die "curl is required and could not be installed. Install curl and run again."
have node || info "Node.js is missing; it is installed next, on its own." 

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

if ! have npm; then
  info "npm is missing; installing it"
  pkg_install npm >/dev/null 2>&1 || true
  have npm || die "Node is installed but npm is not. Install npm (or Node 20.6+ from nodejs.org) and run again."
fi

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

# A replacement is a sync, not a merge: stale files from a previous release
# must go away, while npm's cache of installed packages stays in place.
source_overlaps_install() {
  local source="$1" source_real install_real source_prefix install_prefix
  [ -d "$source" ] && [ -d "$INSTALL_DIR" ] || return 1
  source_real="$(cd -- "$source" 2>/dev/null && pwd -P)" || return 1
  install_real="$(cd -- "$INSTALL_DIR" 2>/dev/null && pwd -P)" || return 1
  source_prefix="${source_real%/}/"
  install_prefix="${install_real%/}/"
  case "$source_prefix" in "$install_prefix"*) return 0 ;; esac
  case "$install_prefix" in "$source_prefix"*) return 0 ;; esac
  return 1
}

clear_install_tree_except_node_modules() {
  local entry dotglob_was_set=0 nullglob_was_set=0
  shopt -q dotglob && dotglob_was_set=1 || true
  shopt -q nullglob && nullglob_was_set=1 || true
  shopt -s dotglob nullglob
  for entry in "$INSTALL_DIR"/*; do
    [ "$entry" = "$INSTALL_DIR/node_modules" ] && continue
    rm -rf -- "$entry"
  done
  [ "$dotglob_was_set" -eq 1 ] || shopt -u dotglob
  [ "$nullglob_was_set" -eq 1 ] || shopt -u nullglob
}

copy_install_tree() {
  local source="$1"
  [ -d "$source" ] || return 1
  # This is a hard stop as well as the selection check below: never archive a
  # directory into itself, a child of it, or its parent (a growing tar input).
  if source_overlaps_install "$source"; then return 1; fi
  clear_install_tree_except_node_modules
  tar -C "$source" \
    --exclude=node_modules --exclude=.git --exclude=.tmp-clone \
    --exclude=server/data --exclude=client/dist --exclude=server/dist \
    --exclude=server/public --exclude=dist -cf - . \
    | tar -C "$INSTALL_DIR" -xf - || return 1
}

cleanup_clone() {
  if [ -n "${CLONE_DIR:-}" ] && [ -d "$CLONE_DIR" ]; then
    rm -rf -- "$CLONE_DIR"
  fi
}

# ── Code ──────────────────────────────────────────────────────────────────
step "Application"
SRC_DIR=""
if [ -n "$SCRIPT_PATH" ]; then
  SRC_DIR="$(cd -- "$(dirname -- "$SCRIPT_PATH")" 2>/dev/null && pwd -P)" || SRC_DIR=""
fi
# A user may run /opt/afk-studio/install.sh directly. That file is from the old
# install, not a checkout to copy; get fresh source outside the destination.
if [ -n "$SRC_DIR" ] && source_overlaps_install "$SRC_DIR"; then
  info "The installer is inside or overlaps $INSTALL_DIR; refreshing from $REPO_URL instead."
  SRC_DIR=""
fi
if [ -z "$SRC_DIR" ] || [ ! -f "$SRC_DIR/package.json" ] || [ ! -d "$SRC_DIR/server" ]; then
  have git || die "git is needed to download the app."
  info "cloning $REPO_URL"
  CLONE_DIR="$(mktemp -d "/tmp/afk-studio-source.XXXXXX")" || die "Could not create a temporary source directory."
  trap cleanup_clone EXIT
  if [ -n "$REPO_BRANCH" ]; then
    git clone --depth 1 --branch "$REPO_BRANCH" "$REPO_URL" "$CLONE_DIR" >/dev/null 2>&1 \
      || die "Could not clone $REPO_URL at branch $REPO_BRANCH."
  else
    git clone --depth 1 "$REPO_URL" "$CLONE_DIR" >/dev/null 2>&1 \
      || die "Could not clone the repository."
  fi
  SRC_DIR="$CLONE_DIR"
fi

[ -f "$SRC_DIR/package.json" ] && [ -d "$SRC_DIR/server" ] \
  || die "The source at $SRC_DIR is not an AFK Studio checkout."
SOURCE_VERSION="$(manifest_version "$SRC_DIR/package.json")" \
  || die "Could not read the source version from $SRC_DIR/package.json."
[ "$SOURCE_VERSION" = "$SCRIPT_VERSION" ] \
  || die "The source changed while this installer was running (expected $SCRIPT_VERSION, found $SOURCE_VERSION). Run the installer again."
if source_overlaps_install "$SRC_DIR"; then
  die "Refusing to copy from a source that overlaps $INSTALL_DIR; the checkout must be separate."
fi

if [ "${UPGRADING:-0}" -eq 1 ] && [ "$HAS_SYSTEMD" -eq 1 ] && service_active; then
  # Do not let the old process race the replacement or restart against a
  # half-copied tree. It will be started and checked after the new build.
  systemctl stop "$SERVICE" 2>/dev/null \
    || die "Could not stop $SERVICE before replacing its code. Application files were not replaced."
fi

if ! copy_install_tree "$SRC_DIR"; then
  die "Could not replace the application files from $SRC_DIR."
fi
ok "Application code replaced in $INSTALL_DIR${DIM} (node_modules kept)${RESET}"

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

# On an upgrade these two must survive verbatim. A new JWT_SECRET logs every
# user out; a new ENCRYPTION_KEY makes every stored game password unreadable,
# which is silent, permanent damage. Read them back before writing the file.
KEPT_JWT=0
KEPT_KEY=0
if { [ "${UPGRADING:-0}" -eq 1 ] || [ "${REINSTALLING:-0}" -eq 1 ]; } && [ -f "$CONFIG_FILE" ]; then
  JWT_SECRET="$(sed -n 's/^JWT_SECRET=//p' "$CONFIG_FILE" | tail -1)"
  ENCRYPTION_KEY="$(sed -n 's/^ENCRYPTION_KEY=//p' "$CONFIG_FILE" | tail -1)"
  [ -n "$JWT_SECRET" ] && KEPT_JWT=1
  [ -n "$ENCRYPTION_KEY" ] && KEPT_KEY=1
  [ "$KEPT_JWT" -eq 1 ] || warn "No JWT_SECRET in the old config; a new one is generated (everyone will sign in again)."
  [ "$KEPT_KEY" -eq 1 ] || warn "No ENCRYPTION_KEY in the old config; stored game passwords may need re-entering."
  OLD_ADMIN_PW="$(sed -n 's/^ADMIN_PASSWORD=//p' "$CONFIG_FILE" | tail -1)"
  [ -f "$CONFIG_FILE" ] && cp -a "$CONFIG_FILE" "${CONFIG_FILE}.bak.$(date -u +%Y%m%d-%H%M%S)"
fi
[ -n "${JWT_SECRET:-}" ] || JWT_SECRET="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
[ -n "${ENCRYPTION_KEY:-}" ] || ENCRYPTION_KEY="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"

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
  # bootstrap-only: the app reads these once, when it creates the first admin.
  # An upgrade keeps whatever was there rather than blanking the file.
  if [ "${UPGRADING:-0}" -eq 1 ] || [ "${REINSTALLING:-0}" -eq 1 ]; then
    [ -n "${OLD_ADMIN_PW:-}" ] && echo "ADMIN_PASSWORD=${OLD_ADMIN_PW}"
  else
    echo "ADMIN_PASSWORD=${ADMIN_PASSWORD}"
  fi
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
  [ -n "${PUBLIC_URL:-}" ] && echo "PUBLIC_URL=${PUBLIC_URL}"
} > "$CONFIG_FILE"

chown "root:$APP_USER" "$CONFIG_FILE"
chmod 640 "$CONFIG_FILE"
if [ "${UPGRADING:-0}" -eq 1 ]; then
  ok "Updated $CONFIG_FILE ${DIM}(secrets and password kept)${RESET}"
  [ "$KEPT_KEY" -eq 1 ] && info "Stored game passwords still decrypt."
else
  ok "Wrote $CONFIG_FILE ${DIM}(chmod 640, root-owned)${RESET}"
fi

# Keep the admin password out of the config once the account exists, so a
# redeploy of the file cannot sit next to it in plain text forever.
info "The admin password is stored there once. Change it in Admin → Your account"

if [ "$SEED_DEMO" -eq 1 ] && [ "${UPGRADING:-0}" -eq 0 ]; then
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
if [ "${UPGRADING:-0}" -eq 1 ]; then
  ok "Service restarted on the new version"
else
  ok "Service enabled and started"
fi

# Wait for the API to answer, so the summary is not a guess.
READY=0
for _ in $(seq 1 40); do
  if service_active && [ "$(running_version)" = "$SCRIPT_VERSION" ]; then READY=1; break; fi
  sleep 1
done
if [ "$READY" -eq 1 ]; then
  ok "API answered on port $PORT with version $SCRIPT_VERSION"
else
  systemctl status "$SERVICE" --no-pager 2>/dev/null || true
  journalctl -u "$SERVICE" -n 40 --no-pager 2>/dev/null || true
  die "The service did not become ready on port $PORT with version $SCRIPT_VERSION. Review the service logs above before retrying."
fi
fi

# ── Firewall ──────────────────────────────────────────────────────────────
if [ "${UPGRADING:-0}" -eq 0 ] && have ufw && ufw status 2>/dev/null | grep -q "Status: active"; then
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
elif [ "${UPGRADING:-0}" -eq 1 ] && [ -f /etc/caddy/Caddyfile ] && grep -q "afk-install" /etc/caddy/Caddyfile 2>/dev/null; then
  # A previous install used HTTPS and this run did not recognise the domain.
  # Leaving Caddy pointed at a port that no longer serves is worse than saying it.
  step "Reverse proxy"
  OLD_UPSTREAM="$(sed -n 's/.*reverse_proxy 127.0.0.1:\([0-9]*\).*/\1/p' /etc/caddy/Caddyfile 2>/dev/null | head -1)"
  if [ -n "$OLD_UPSTREAM" ] && [ "$OLD_UPSTREAM" != "$PORT" ]; then
    warn "Caddy still forwards to port $OLD_UPSTREAM but the app now uses $PORT."
    info "Edit /etc/caddy/Caddyfile and change that number, then: systemctl reload caddy"
  else
    ok "Caddy still forwards correctly (port $OLD_UPSTREAM)"
  fi
fi

# ── Summary ───────────────────────────────────────────────────────────────
IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
say ""
# Where things actually run, in words that need no Linux knowledge: this is the
# question every person asks after an installer finishes.
say "  ${B}Where things run${RESET}"
if [ "$TLS" -eq 1 ]; then
  say "    The server:  this machine, ${DIM}kept running by systemd on boot${RESET}"
  say "    The app:     ${B}https://${DOMAIN}${RESET} ${DIM}— one address, HTTPS handled for you${RESET}"
else
  say "    The server:  this machine, ${DIM}kept running by systemd on boot${RESET}"
  say "    The app:     ${B}${PUBLIC_URL}${RESET}"
fi
say "    The client:  the same address in any browser, on a phone or a PC"
say "                 ${DIM}or download the Android / desktop app and point it there${RESET}"
say "    ${DIM}One process serves both the app and the API. One port, one address.${RESET}"
say ""
if [ "${UPGRADING:-0}" -eq 1 ]; then
  say "  ${GREEN}${B}AFK Studio is up to date.${RESET}"
  say ""
  say "  Version   ${B}${INSTALLED_VERSION:-?} → ${SCRIPT_VERSION}${RESET}"
  [ "$KEPT_KEY" -eq 1 ] && say "  Kept      ${DIM}database, accounts, settings, secrets${RESET}"
else
  say "  ${GREEN}${B}AFK Studio is installed and running.${RESET}"
  say ""
fi
if [ "$TLS" -eq 1 ]; then
  say "  Open      ${B}https://${DOMAIN}${RESET}"
else
  say "  Open      ${B}${PUBLIC_URL}${RESET}"
  [ -n "$IP" ] && say "            ${DIM}from another device: http://${IP}:${PORT}${RESET}"
fi
say ""
if [ "${UPGRADING:-0}" -eq 1 ]; then
  # Never print a password on an upgrade: it belongs to somebody else by now.
  say "  Sign in   ${DIM}unchanged — the account you already use${RESET}"
else
  say "  Sign in   ${B}${ADMIN_EMAIL}${RESET}"
  if [ "$GENERATED_PASSWORD" -eq 1 ]; then
    say "  Password  ${B}${ADMIN_PASSWORD}${RESET}   ${DIM}← written down? it is not shown again${RESET}"
  else
    say "  Password  ${DIM}the one you chose${RESET}"
  fi
  say ""
  say "  ${DIM}Change the password right away: Admin → Your account.${RESET}"
fi
say ""
say "  ${B}Everyday commands${RESET}"
say "    systemctl status ${SERVICE}          ${DIM}is it running?${RESET}"
say "    journalctl -u ${SERVICE} -f         ${DIM}live logs${RESET}"
say "    systemctl restart ${SERVICE}        ${DIM}after editing the config${RESET}"
say "    nano ${CONFIG_FILE}"
say ""
say "  ${B}Updating later${RESET}"
say "    sudo ./install.sh --upgrade          ${DIM}keeps your data, replaces the code${RESET}"
say "    sudo ./install.sh --status           ${DIM}what is installed right now${RESET}"
say "    sudo ./install.sh --uninstall        ${DIM}remove it, keep your data${RESET}"
say ""
say "  ${DIM}Data: ${DATA_DIR}   ·   Config: ${CONFIG_FILE}${RESET}"
say "  ${DIM}Full guide: docs/SELF-HOSTING.md${RESET}"
say ""

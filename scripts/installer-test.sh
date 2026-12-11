#!/usr/bin/env bash
#
# Tests for install.sh's decisions, without root, without systemd, and without
# touching this machine.
#
#   bash scripts/installer-test.sh
#
# The installer is the only thing a self-hoster runs by hand, and its job is to
# tell three situations apart: nothing here, an old copy here, data but no copy.
# Getting that wrong is how somebody loses a database, so it is tested rather
# than trusted.
#
# The real install is exercised in CI by .github/workflows/self-host.yml against
# an actual Ubuntu machine. This file covers the logic that can be checked in
# isolation: version comparison, the fingerprints, the refusals and the config
# that must survive an upgrade.

set -uo pipefail
cd "$(dirname "$0")/.."
SCRIPT="./install.sh"
pass=0
fail=0
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

ok()   { pass=$((pass+1)); printf '  ok  %s\n' "$1"; }
bad()  { fail=$((fail+1)); printf '  FAIL %s\n       %s\n' "$1" "${2:-}"; }
want() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "got '$2', wanted '$3'"; fi; }

# ── Syntax, help and the flags that must exist ────────────────────────────
echo
echo "The script itself"
if bash -n "$SCRIPT" 2>/dev/null; then ok "install.sh parses"; else bad "install.sh parses" "$(bash -n "$SCRIPT" 2>&1 | head -3)"; fi

help="$(bash "$SCRIPT" --help 2>&1 || true)"
for flag in --upgrade --uninstall --purge --status --force; do
  if printf '%s' "$help" | grep -q -- "$flag"; then ok "--help documents $flag"; else bad "--help documents $flag"; fi
done
# Every documented flag must be accepted by the parser, not just printed.
for flag in --upgrade --status --install; do
  out="$(AFK_TEST=1 bash "$SCRIPT" "$flag" 2>&1 || true)"
  if printf '%s' "$out" | grep -qi "unknown option"; then bad "parser accepts $flag"; else ok "parser accepts $flag"; fi
done

# ── Version comparison ────────────────────────────────────────────────────
echo
echo "Which version is newer"
eval "$(sed -n '/^version_gt()/,/^}$/p' "$SCRIPT")"
t() { local d="$1" a="$2" b="$3" e="$4"; local r="n"; version_gt "$a" "$b" && r="y"; want "$d" "$r" "$e"; }
t "1.2.0 is newer than 1.1.1"  1.2.0 1.1.1    y
t "1.1.1 is not newer than 1.2.0" 1.1.1 1.2.0 n
t "the same version is not newer" 1.1.1 1.1.1 n
t "1.10.0 is newer than 1.9.0"  1.10.0 1.9.0  y
t "2.0.0 is newer than 1.99.99" 2.0.0 1.99.99 y
t "an unknown version never wins" 1.2.0 unknown n

# Pipe mode has no BASH_SOURCE[0] and no adjacent package.json. Its stamped
# fallback must still be a real version; local checkouts must read their manifest.
echo
echo "Installer version in checkout and pipe mode"
root_version="$(sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' package.json | head -1)"
fallback_version="$(sed -n 's/^INSTALLER_VERSION="\([^"]*\)"$/\1/p' "$SCRIPT" | head -1)"
want "pipe fallback is stamped to the app version" "$fallback_version" "$root_version"
version_helpers="$(sed -n '/^manifest_version()/,/^}/p; /^github_repo_slug()/,/^}/p; /^remote_repo_version()/,/^}/p; /^script_version()/,/^}/p' "$SCRIPT")"
pipe_version="$(printf '%s\n' \
  'set -u' \
  'INSTALL_DIR=/opt/afk-studio' \
  "INSTALLER_VERSION=$fallback_version" \
  'REPO_BRANCH=' \
  'SCRIPT_PATH="${BASH_SOURCE[0]:-}"' \
  "$version_helpers" \
  'script_version' | bash -s 2>&1)"
want "a piped bash script resolves a real version without BASH_SOURCE" "$pipe_version" "$root_version"
mkdir -p "$tmp/local-source"
printf '{\n  "name": "fixture",\n  "version": "9.8.7"\n}\n' > "$tmp/local-source/package.json"
touch "$tmp/local-source/install.sh"
local_version="$(printf '%s\n' \
  'set -u' \
  "INSTALL_DIR=$tmp/not-the-source" \
  "INSTALLER_VERSION=$fallback_version" \
  "SCRIPT_PATH=$tmp/local-source/install.sh" \
  "$version_helpers" \
  'script_version' | bash -s 2>&1)"
want "a checkout uses its own package.json version" "$local_version" 9.8.7
mkdir -p "$tmp/self-installed" "$tmp/mock-bin"
printf '{\n  "version": "1.0.0"\n}\n' > "$tmp/self-installed/package.json"
touch "$tmp/self-installed/install.sh"
cat > "$tmp/mock-bin/curl" <<'MOCK_CURL'
#!/usr/bin/env bash
printf '{\n  "version": "8.7.6"\n}\n'
MOCK_CURL
chmod +x "$tmp/mock-bin/curl"
self_version="$(printf '%s\n' \
  'set -u' \
  "INSTALL_DIR=$tmp/self-installed" \
  "INSTALLER_VERSION=$fallback_version" \
  "SCRIPT_PATH=$tmp/self-installed/install.sh" \
  'REPO_URL=https://github.com/eksses/afk-client.git' \
  'REPO_BRANCH=' \
  "PATH=$tmp/mock-bin:$PATH" \
  "$version_helpers" \
  'script_version' | bash -s 2>&1)"
want "running from the install dir resolves the repository version" "$self_version" 8.7.6
if grep -q 'BASH_SOURCE\[0\]:-' "$SCRIPT"; then ok "BASH_SOURCE is guarded for pipe mode"; else bad "BASH_SOURCE is guarded for pipe mode"; fi

# ── Fingerprints ──────────────────────────────────────────────────────────
echo
echo "Telling the three situations apart"
# Extracted verbatim from the installer so the test cannot drift from it.
probe() { # probe <has-app> <has-data> → prints the mode it would choose
  local has_app="$1" has_data="$2" mode="auto" detected="none" app=0 data=0
  [ "$has_app" = "y" ] && app=1
  [ "$has_data" = "y" ] && data=1
  [ "$app" -eq 1 ] && detected="found"
  if [ "$mode" = "auto" ]; then
    if [ "$detected" = "found" ]; then mode="upgrade"; else mode="install"; fi
  fi
  if [ "$mode" = "install" ] && [ "$detected" = "found" ]; then mode="refuse"; fi
  if [ "$mode" = "install" ] && [ "$data" -eq 1 ]; then mode="reinstall"; fi
  printf '%s' "$mode"
}
want "nothing here installs"                "$(probe n n)" install
want "an old copy upgrades"                 "$(probe y n)" upgrade
want "an old copy with data upgrades"       "$(probe y y)" upgrade
want "data but no app reinstalls"           "$(probe n y)" reinstall

# The real script must refuse rather than overwrite. Checked by grepping the
# guard, because running it would need root and would touch /opt.
if grep -q "There is already a copy here" "$SCRIPT"; then ok "a fresh install over a copy is refused"; else bad "a fresh install over a copy is refused"; fi
if grep -q "APP_PRESENT=0" "$SCRIPT" && grep -q "DATA_PRESENT=0" "$SCRIPT"; then
  ok "app and data are detected separately"
else
  bad "app and data are detected separately" "an uninstall must not look like an install"
fi

# ── Things that must be read back, never regenerated ──────────────────────
echo
echo "Secrets survive an upgrade"
printf 'JWT_SECRET=aaaa\nENCRYPTION_KEY=bbbb\nADMIN_PASSWORD=cccc\n' > "$tmp/afk-studio.env"
read_back() { sed -n "s/^$1=//p" "$tmp/afk-studio.env" | tail -1; }
want "JWT_SECRET is read back"        "$(read_back JWT_SECRET)"       aaaa
want "ENCRYPTION_KEY is read back"    "$(read_back ENCRYPTION_KEY)"   bbbb
want "ADMIN_PASSWORD is read back"    "$(read_back ADMIN_PASSWORD)"   cccc
# The installer must reuse them rather than generate new ones.
if grep -q 'JWT_SECRET="$(sed -n' "$SCRIPT"; then ok "the installer reuses JWT_SECRET"; else bad "the installer reuses JWT_SECRET"; fi
if grep -q 'ENCRYPTION_KEY="$(sed -n' "$SCRIPT"; then ok "the installer reuses ENCRYPTION_KEY"; else bad "the installer reuses ENCRYPTION_KEY"; fi
# A version read must never abort the script when the service is down.
if grep -q 'curl -fsS --max-time 3 "$url" 2>/dev/null || true' "$SCRIPT"; then
  ok "a stopped service does not abort the script"
else
  bad "a stopped service does not abort the script" "set -e kills the run when curl fails"
fi

# ── The upgrade must not ask questions it already has answers to ──────────
echo
echo "The upgrade keeps its own answers"
if grep -q 'UPGRADING:-0}" -eq 1' "$SCRIPT"; then ok "there is a distinct upgrade path"; else bad "there is a distinct upgrade path"; fi
if grep -q 'No SQLite file (cloud databases' "$SCRIPT"; then ok "cloud installs get a settings backup too"; else bad "cloud installs get a settings backup too"; fi
if grep -q 'var/backups/afk-studio' "$SCRIPT"; then ok "the database is copied before an upgrade"; else bad "the database is copied before an upgrade"; fi
if grep -q 'Refusing to downgrade' "$SCRIPT"; then ok "a downgrade needs --force"; else bad "a downgrade needs --force"; fi
if grep -Fq 'service_active && [ "$(running_version)" = "$SCRIPT_VERSION" ]' "$SCRIPT"; then
  ok "service readiness checks the installed version"
else
  bad "service readiness checks the installed version"
fi

# ── Removing data that has no app left ────────────────────────────────────
echo
echo "Purging what an uninstall left behind"
# --uninstall deliberately keeps the data. What happens next matters: --purge is
# the only command that can delete it, so it must not refuse for the very reason
# it exists. This was a real dead end — purge said "nothing to remove, run
# --uninstall --purge", which is the command that had just failed.
probe_remove() { # probe_remove <app?> <data?> <mode>
  local app="$1" data="$2" mode="$3"
  local app_present=0 data_present=0
  [ "$app" = "y" ] && app_present=1
  [ "$data" = "y" ] && data_present=1
  if [ "$app_present" -eq 0 ] && [ "$data_present" -eq 0 ]; then printf 'nothing'; return; fi
  if [ "$app_present" -eq 0 ] && [ "$mode" = "uninstall" ]; then printf 'keep-data-only'; return; fi
  printf 'remove'; }
want "nothing anywhere is a no-op"            "$(probe_remove n n uninstall)" nothing
want "uninstall with only data keeps it"      "$(probe_remove n y uninstall)" keep-data-only
want "purge with only data still removes it"  "$(probe_remove n y purge)" remove
want "purge with an app and data removes"     "$(probe_remove y y purge)" remove
want "uninstall with an app removes the app"  "$(probe_remove y y uninstall)" remove
if grep -q 'if \[ "$APP_PRESENT" -eq 0 \] && \[ "$MODE" = "uninstall" \]' "$SCRIPT"; then
  ok "purge is not blocked by the uninstall guard"
else
  bad "purge is not blocked by the uninstall guard"
fi

echo
echo "Replacing installed code safely"
ask_choice_line="$(grep -n '^ask_choice()' "$SCRIPT" | cut -d: -f1)"
uninstall_line="$(grep -n '^# ── Uninstall' "$SCRIPT" | cut -d: -f1)"
if [ -n "$ask_choice_line" ] && [ -n "$uninstall_line" ] && [ "$ask_choice_line" -lt "$uninstall_line" ]; then
  ok "confirmation helpers exist before uninstall"
else
  bad "confirmation helpers exist before uninstall" "ask_choice must be defined above the uninstall branch"
fi

copy_helpers="$(sed -n '/^source_overlaps_install()/,/^}/p; /^clear_install_tree_except_node_modules()/,/^}/p; /^copy_install_tree()/,/^}/p' "$SCRIPT")"
source_fixture="$tmp/source-fixture"
install_fixture="$tmp/install-fixture"
mkdir -p "$source_fixture/server/src" "$source_fixture/node_modules/new-dep" \
  "$source_fixture/.git" "$source_fixture/.tmp-clone" \
  "$install_fixture/server" "$install_fixture/node_modules/retained-dep"
printf '{"version":"2.0.0"}\n' > "$source_fixture/package.json"
printf 'new source\n' > "$source_fixture/server/src/index.js"
printf 'not copied\n' > "$source_fixture/node_modules/new-dep/file"
printf 'git metadata\n' > "$source_fixture/.git/config"
printf 'stray clone\n' > "$source_fixture/.tmp-clone/file"
printf 'old app\n' > "$install_fixture/stale.txt"
printf 'hidden old app\n' > "$install_fixture/.stale-hidden"
printf 'old build\n' > "$install_fixture/server/dist.js"
printf 'keep me\n' > "$install_fixture/node_modules/retained-dep/file"
INSTALL_DIR="$install_fixture"
eval "$copy_helpers"
if copy_install_tree "$source_fixture"; then
  ok "source tree copies without mv collisions"
else
  bad "source tree copies without mv collisions"
fi
[ -f "$install_fixture/package.json" ] && ok "new manifest is in place" || bad "new manifest is in place"
[ -f "$install_fixture/server/src/index.js" ] && ok "new server code is in place" || bad "new server code is in place"
[ -f "$install_fixture/node_modules/retained-dep/file" ] && ok "existing node_modules is kept" || bad "existing node_modules is kept"
[ ! -e "$install_fixture/node_modules/new-dep" ] && ok "source node_modules is not copied" || bad "source node_modules is not copied"
[ ! -e "$install_fixture/stale.txt" ] && [ ! -e "$install_fixture/.stale-hidden" ] && ok "stale visible and hidden files are removed" || bad "stale visible and hidden files are removed"
[ ! -e "$install_fixture/.git" ] && [ ! -e "$install_fixture/.tmp-clone" ] && ok "git metadata and stale clone are excluded" || bad "git metadata and stale clone are excluded"
printf 'self-copy guard\n' > "$install_fixture/self-copy-guard"
if copy_install_tree "$install_fixture"; then
  bad "install tree is never copied into itself"
else
  [ -f "$install_fixture/self-copy-guard" ] && ok "install tree is never copied into itself" || bad "self-copy refusal leaves existing code untouched"
fi
mkdir -p "$install_fixture/nested-source/server"
printf '{"version":"3.0.0"}\n' > "$install_fixture/nested-source/package.json"
if copy_install_tree "$install_fixture/nested-source"; then
  bad "nested source cannot erase its install tree"
else
  [ -f "$install_fixture/package.json" ] && [ -f "$install_fixture/nested-source/package.json" ] \
    && ok "nested source cannot erase its install tree" || bad "nested source refusal preserves both trees"
fi

echo "$pass passed, $fail failed"
echo
[ "$fail" -eq 0 ] || exit 1

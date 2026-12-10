# Every file on the releases page

A release has between five and twelve files attached, and the names contain
things nobody should have to decode. This page explains each one: what it is, who
it is for, and when to pick something else.

If you only want one answer: **download `AFK-Studio-<version>-arm64-v8a.apk`**.
That is the right file for essentially every Android phone made since 2016.

---

## Android

The app comes in three APKs, because one APK containing all three CPU
architectures would be roughly twice the download for every person. Android
picks nothing for you here — the file you tap is the file you install — so the
name says what is inside.

| File | Who it is for | Size |
| --- | --- | --- |
| `AFK-Studio-<v>-arm64-v8a.apk` | Almost everyone. 64-bit ARM, every phone from about 2016 on. | ~50 MB |
| `AFK-Studio-<v>-armeabi-v7a.apk` | Older and cheaper 32-bit phones. If the arm64 one refuses to install, try this. | ~45 MB |
| `AFK-Studio-<v>-universal.apk` | Contains all of the above. Works everywhere. Choose it if you do not want to think about it, or if you are sideloading through a tool that insists on one file. | ~95 MB |

**Why the difference is nearly 2×.** Inside each APK is the bot engine: a Node.js
runtime and the Bedrock networking native library. Those are compiled C and C++
code, and each CPU architecture needs its own copy. The `universal` file carries
all of them; the per-architecture files carry one, and the other two are not
taken up by anything else.

All three are built from the same commit, in the same run, and are signed with the
same key, so any of them installs **over** the previous version without an
uninstall. You never need to remove the app to update it, and your bots and
accounts survive the update.

If you have an `arm64` build installed and later install `universal`, that works
too — Android replaces the app in place. Changing between the two does not lose
anything.

### How to check which one your phone needs

Settings → About phone → *Processor* or *Chipset*, or run `uname -m` in Termux:
`aarch64` is arm64-v8a, `armv7l` is armeabi-v7a. If you cannot find it, take the
universal one; that is what it is for.

### Why there is no "x86" APK

Phones do not use it. The emulator does, and the app runs there from the
universal build through translation. A separate x86 release would be a file
almost nobody can use.

### Why the app is not on the Play Store

It would be a review process between you and every optimisation, and one that
does not accept "runs a Node.js process in a foreground service" without an
argument. Sideloading is the whole distribution model. See
[Signing](#signing) below for what that means for your phone's warnings.

---

## Windows

Two files, and they are not two apps — they are two ways of installing the same
desktop app. Both are about 37 MB and both do exactly the same thing once
installed.

| File | What it is | Pick it when |
| --- | --- | --- |
| `AFK-Studio_<v>_x64-setup.exe` | An NSIS installer: a small wizard, an install directory of your choosing, a Start-menu entry, and an uninstaller in *Apps & features*. | You want to choose where it goes, or you are used to `.exe` installers. |
| `AFK-Studio_<v>_x64_en-US.msi` | A Windows Installer package. Managed installation, usable by group policy and by tools like Intune or Winget. | You are deploying it to several machines, or your IT rules prefer MSI. |

**Both are the application, not a runtime.** Neither needs Node.js installed
beforehand: the Node runtime, the API server and the bot engine are inside the
package. Nothing extra is downloaded during install.

**What the installer creates.** The app, a Start-menu shortcut, and — by default
— a registry entry so it can start with Windows. It does **not** install a
Windows service, and it does not open a port to the internet; the API it runs
listens on `127.0.0.1` only. Closing the window leaves the app in the tray, which
is what keeps bots online; quitting from the tray stops it.

**Uninstalling** removes the app and leaves your data in
`%APPDATA%\app.afkstudio.desktop` so a reinstall finds your bots again.

### "The server exe"

There is no separate `afk-server.exe` download in the Android releases. The
server is included in two places instead:

1. **Inside the desktop installers above**, as `afk-server-<target>` (or `.exe`
   on Windows) in the install directory. That binary is what the desktop app
   starts. You can run it yourself — see the next section — but it is not meant to
   be double-clicked.
2. **In `afk-studio-server-<v>.tar.gz`**, which is the one to use if you actually
   want to *host* the server. It contains the Node build of the API plus the React
   console, ready for `node dist/index.js` behind a reverse proxy. That is the
   thing the official server runs. See [SELF-HOSTING.md](SELF-HOSTING.md).

The difference matters: the `.exe` inside the installer is a single-file bundle
for one desktop app to launch. The `.tar.gz` is the supported way to run a server
that several phones and browsers connect to.

### Windows SmartScreen

An unsigned `.exe` downloaded from the internet gets *"Windows protected your PC"*
and a *Don't run* button. This is expected for a file that has not paid for a
code-signing certificate, and it is not a sign the file is broken —
[here is why we do not](#signing). Choose **More info** → **Run anyway**.
The `.msi` shows a similar prompt.

---

## macOS

| File | What it is |
| --- | --- |
| `AFK-Studio_<v>_x64.dmg` | A disk image. Open it, drag the app to *Applications*, eject. Unsigned, so the first launch needs right-click → **Open** rather than a double-click, or *System Settings → Privacy & Security → Open Anyway*. |

The macOS build is Intel (x64) and runs on Apple Silicon through Rosetta. Expect
the "app is damaged" message if you open it the normal way the first time; that
specific wording is macOS's way of describing an unsigned app, and right-click →
Open clears it.

---

## Linux

| File | What it is |
| --- | --- |
| `afk-studio_<v>_amd64.deb` | A Debian package for Ubuntu, Debian, Mint, Pop!\_OS and anything else that uses `apt`. Installs to `/usr/bin`, adds a desktop entry, and lets `apt remove` clean up. |
| `AFK-Studio_<v>_amd64.AppImage` | A single executable file. `chmod +x` it and run it. No installation, no root, no dependencies. Works on any distribution with a modern glibc. |

Pick the `.deb` if you install software the normal way for your distribution.
Pick the AppImage if you do not have root, use a distribution without `.deb`, or
want to try it before committing. Both are the same app; the AppImage is larger
because it carries its own runtime.

---

## The self-hosted server

| File | What it is |
| --- | --- |
| `afk-studio-server-<v>.tar.gz` | The Node API and the React console, built and bundled. This is what the official server is. Extract, `npm ci --omit=dev`, set a `.env`, run it behind Caddy or nginx. Nothing in it needs a build toolchain. |

This is the file that lets a phone point at **your** server instead of the
official one: install it, then paste its address into the *Your own server* card
in the app. [SELF-HOSTING.md](SELF-HOSTING.md) covers the whole thing, including
TLS and the first account.

It is not related to the desktop `.exe` beyond sharing source code. The desktop
installer is for one person's machine; this is for several people's phones.

---

## Quick reference: which file do I want?

- **I have an Android phone** → `arm64-v8a.apk` (or `universal.apk` if unsure).
- **I have an older 32-bit Android phone** → `armeabi-v7a.apk`.
- **I use Windows and want to install it** → the `.exe`.
- **I deploy Windows machines in bulk** → the `.msi`.
- **I use a Mac** → the `.dmg`.
- **I use Ubuntu/Debian** → the `.deb`; any other Linux → the `.AppImage`.
- **I want to run my own server for other people** → `afk-studio-server-<v>.tar.gz`.
- **I want to check what changed** → `RELEASE-NOTES.md`, attached to the release.

---

## Signing

Two separate things are called "signing", and only one of them is free.

**Android: signed, and required.** Every APK is signed with a release key held in
the repository's CI secrets. Android refuses to install an unsigned APK at all,
and refuses to update one signed with a different key — this is why in-place
updates work and why the keystore is worth protecting. There is nothing for you to
do here, and no warning to click through.

**Windows and macOS: not signed.** A code-signing certificate that removes
SmartScreen's warning costs roughly $200–$400 a year and needs a company identity
to be issued to. It cannot be done with a self-made certificate: a self-signed one
produces the *same* warning, so it would cost effort and buy nothing. Given the
choice between a yearly certificate and no warning, the warning stays, and this
page explains it instead. The macOS equivalent (a $99/year Apple Developer
account, plus notarisation) is the same trade.

If that changes — a certificate donated, or enough sponsors — the installers are
already built to be signed: the workflow takes the certificate and password as
secrets and nothing else needs editing.

**Verifying a download anyway.** Every file is built by GitHub Actions from a
public commit, so the trustworthy check is the build log rather than a signature:
open the Actions run for the tag, and the "Upload artifacts" step lists exactly
what was produced and from which commit.

---

<sub>Something here wrong or missing? Open an issue — this page is meant to answer
the question before it gets asked.</sub>

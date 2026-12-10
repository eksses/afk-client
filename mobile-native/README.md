# AFK Studio for Android

A small, light app that keeps a Minecraft account online **from the phone
itself**. No server, no PC, no account, nothing to install anywhere else.

Close the app and lock the screen. The bot keeps playing, because the engine
runs in a foreground service — the window is only a remote control.

---

## What it does

| | |
| --- | --- |
| **Bots live here** | The same engine the desktop app uses runs inside the app. Java servers today. |
| **Survives the screen going off** | Foreground service, a partial wake lock, and one honest battery screen. |
| **Survives a restart** | Optional: bring bots back after the phone reboots. |
| **Answers `/login`** | AuthMe-style servers are handled without you watching. |
| **Recovers on its own** | Waits 5 s, then 10, 20, up to a minute, then tries again. |
| **Says what went wrong** | "Nothing is answering at that address", not `ECONNREFUSED`. |

## Two ways to run a bot

**On this phone** — the default. Free, unlimited, works in a tunnel. The phone
does the work, so it needs a network and enough battery.

**Cloud server** — sign in to a server that is already online and the bots run
there instead. Works when the phone is off. Point it at the official server or at
your own `afk-studio` install; it is the same API either way.

## Where the server address comes from

The cloud address is not baked into the app. It is read from
[`defaults.json`](../defaults.json) in this repository on every start, so it can
change without shipping a new APK. The app keeps the last copy it read and falls
back to the copy inside the APK if GitHub is unreachable.

Suggested Minecraft servers come from
[`servers.json`](../servers.json) the same way. Neither file is required: type any
address and it is used.

## Build it

You need **JDK 17**, **Node 20.6+** and the **Android SDK** (compile SDK 35).

```bash
npm install                 # app dependencies
npm run bundle:engine       # packs the bot engine into the APK (about 25 MB)
npm run build:apk           # android/gradlew assembleRelease
```

The APK is written to `android/app/build/outputs/apk/release/`. Without signing
secrets it is signed with the debug key, which installs fine for personal use.
CI signs it properly if you set `ANDROID_KEYSTORE_BASE64`,
`ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`.

`npm run bundle:engine` is not optional. It installs the engine, prunes
`minecraft-data` from 500 MB to the part a Java session actually reads, and copies
the result into `android/app/src/main/assets/nodejs-project/`. The Gradle build
stops with an explanation if that folder is missing.

## How the pieces fit

```
┌─ Android app ─────────────────────────────────────────────┐
│  React Native  ──commands──▶  127.0.0.1:<port>            │
│  (the screens)  ◀──events──  (one JSON object per line)   │
│                                    ▲                      │
│  BotService (foreground) ──────────┘                      │
│  wake lock · notification · restart-on-boot               │
│                                    │                      │
│                          Node runtime (nodejs-mobile)     │
│                          engine/index.js · mineflayer     │
└───────────────────────────────────────────────────────────┘
```

Node runs in its own thread, so nothing depends on a window being open. The
service and the screens share one connection to it; events are replayed from a
small buffer when a screen opens late.

A loopback socket, rather than the library's message channel, is deliberate: the
channel only delivers to a live React instance, and this app is designed to work
with none.

## Files worth knowing

```
engine/               the bot engine (plain Node, no React)
  index.js            entry: bridge socket, channel or stdio
  src/engine.js       commands, bot records, server list, cloud client
  src/bot.js          one bot: connect, reconnect, eat, afk loop
  src/cloud.js        the same app's API, used as a remote
  assets/             fallback server list and defaults, shipped in the APK
android/              the app
  app/src/main/java/app/afkstudio/android/
    BotService.kt     the part that keeps bots alive
    EngineHost.kt     starts Node, holds the socket, buffers events
    EngineModule.kt   the four things the interface is allowed to ask
src/                  the interface
  state.ts            one store, fed only by engine events
  screens/            list, add-bot sheet, detail drawer, settings
scripts/bundle-engine.mjs   packs and prunes the engine
```

## Tests

```bash
cd engine && npm test
```

Fifteen tests, no network: address parsing, friendly errors, the AFK loop, the
store, the bridge socket, the cloud client against a fake server, and a real
connection attempt to a port that is closed. `--test-force-exit` is used on
purpose; the comment at the top of the test file explains why.

## Choices you might question

- **No WebView.** The interface is real native widgets. The Capacitor app in
  `../mobile` is the opposite approach and still exists for people who want it.
- **No SQLite.** Bots, settings and the cached server list are one JSON file you
  can copy off the phone with `adb pull`.
- **No account, no telemetry.** Nothing leaves the phone unless you sign in to a
  cloud server.
- **Bedrock is not offered here.** It needs a native library that does not build
  for the phone runtime; Java bots are unaffected and are the whole of the local
  product.

## What is verified, and what is not

This repository has no Android toolchain in the sandbox it was developed in, so
be precise about the difference:

**Tested, repeatedly, on Node 22:**

- the engine and everything it does: 15 tests, plus runs against a real
  `net` server that accepts and drops connections
- the loopback bridge: a second client can attach after the first leaves and
  still receives `hello` and the current bot list
- the cloud client against a fake HTTP server: sign-in, wrong password, list,
  create, start, chat, and a bot that has been deleted
- the address published in `defaults.json` reaching the app, and the cached copy
  being used when GitHub is unreachable
- the *packed* engine, as the APK will ship it: `node index.js <port>`, real
  connection attempt, `mineflayer` loads, all 72 Minecraft versions in
  `minecraft-data` still resolve after pruning

**Not verified here, because it needs a real build:**

- anything Kotlin, and the Gradle wiring itself
- the foreground service staying alive across a real Doze period
- the APK size (the engine assets are 65 MB; the two ABIs of `libnode` add
  roughly 25 MB, so expect around 90 MB installed)

The workflow in `.github/workflows/android.yml` is the honest check for that
half: it compiles the app, assembles the release APK and attaches it to a tag.

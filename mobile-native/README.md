# AFK Studio for Android

A native Android app — Kotlin and XML only, no React Native, no WebView — that
keeps a Minecraft bot online while you are away. It runs the bot itself, on the
phone, with the screen off.

The app is small on purpose. The only large thing inside it is the Node runtime
that Mineflayer needs; everything you look at is plain Android views.

## What it does

- **Java edition bots run on the phone.** Free, no account, no limit.
- **Bedrock bots run in the cloud**, because a phone cannot speak the Bedrock
  protocol. Free tier: one bot, six hours a day.
- Bots keep running with the screen off, after a reboot, and through doze,
  as long as the ongoing notification is allowed to stay.
- Dark and light, following the system. No third theme that pretends otherwise.

## This app is a user client

It is for the person keeping their own bots online. There is no admin console in
it and there will not be one: whoever runs a server manages it in a browser, and
every `/admin` route is a door that would need a permission check this app does
not have. A test walks the sources and fails the build if an admin route ever
appears here.

## Plans and keys

A server can sell plans or give everything away; the app does not decide which,
it asks. When the server sells nothing, the plan never comes up — there is
nothing to buy and no key to redeem.

When it does sell, **Account** shows the plan and what it allows, and a key field.
Payment is manual, always: the operator takes the money however they take it and
issues a key, which is entered once. There is no card field, no checkout and no
payment provider anywhere in this app or the server it talks to. A key that has
been used, cancelled or mistyped is refused in the server's own words, which say
which of those it was.

The allowance shown is the server's numbers, not the app's arithmetic — a free
account and a paid one differ by what the server will do, not by what the screen
says.

## Where the server address comes from

The cloud address is not compiled in. The app reads `defaults.json` from this
repository at startup:

```json
{
  "cloud": { "url": "https://your-server.example", "label": "AFK Cloud" }
}
```

Edit that file on GitHub, and every app picks up the new address the next time
it starts — or immediately, if someone long-presses the address field in
Settings. There is no domain to set up and no new release needed to move the
server.

`servers.json` works the same way and provides the suggested Java servers
offered when adding a bot.

For local development, `AFK_DEFAULTS_URL` and `AFK_SERVERS_URL` override both.

## Building

```bash
npm run node:fetch     # Node runtime for arm64 + armv7 (about 115 MB, cached)
npm run engine:pack    # pruned engine + mineflayer into app assets (about 66 MB)
./gradlew assembleRelease
```

Release builds read `AFK_VERSION_NAME`, `AFK_VERSION_CODE` and the
`AFK_KEYSTORE_*` variables, all supplied by CI. Without a keystore the build
still produces an unsigned APK, which is fine for a smoke test but not for
installing over an older copy.

## Releases

`.github/workflows/release.yml` at the repository root is the single pipeline.
Push a tag:

```bash
git tag v1.4.0 && git push origin v1.4.0
```

That one tag builds the Android APKs and the desktop installers from the same
commit and publishes one GitHub release with all of them. The Android version
code is derived from the tag (`v1.4.0` → `10400`), so a new release always
installs **over** the old one. There is never a reason to uninstall first.

## Layout

```
app/src/main/java/app/afkstudio/android/
  MainActivity.kt      the list: phone bots, cloud bots, one switch
  AddBotActivity.kt    address, name, behaviour
  DetailActivity.kt    chat and raw logs for one bot
  AccountActivity.kt   sign in, create an account, plan and key
  SettingsActivity.kt  battery, notifications, cloud address, sign-in
  BotService.kt        foreground service that keeps the engine alive
  bot/                 engine protocol, state, storage, power helpers
  ui/                  adapters and window chrome
node/                  the Node runtime as a Gradle module (JNI, no JVM bridge)
engine/                the bot engine, shared with the desktop app
```

The service and the activities talk to the engine through one JSON channel.
Nothing else crosses that boundary, which is why the UI has no loading spinners
to speak of — state arrives as it changes.

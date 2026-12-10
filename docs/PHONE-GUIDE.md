# AFK Studio on a phone

A bot that keeps your Minecraft server alive while you are not looking, running on
the phone in your pocket. No PC left on, no server of your own, no account
required.

This page is the ten minutes after you install it.

[Download the APK](https://github.com/eksses/afk-client/releases/latest) ·
[Which file do I need?](ARTIFACTS.md)

---

## 1. Install

Tap the `.apk`. Android will say the file came from your browser and offer
*Settings* — allow that browser to install unknown apps, come back, tap *Install*.
This warning appears for every app installed outside the Play Store and is not a
sign anything is wrong. [Why it is not in the store](../docs/ARTIFACTS.md#why-there-is-no-x86-apk)

Open it. There is no sign-up form.

## 2. The two permissions it asks for

Android will kill a background process to save battery, and that is exactly the
process a bot needs. So the first screen asks for two things, in plain words:

- **Let it run when the screen is off.** One tap opens the system page for this
  app; choose *Unrestricted* (or *Don't optimise*) and come back. This is the one
  that matters — without it, every bot dies a few minutes after you lock the
  phone.
- **Notifications.** Android needs this before the app can show the permanent,
  quiet "2 bots online" line that stops the system from treating the app as
  idle. It is not a marketing channel; it is the thing that keeps the service
  alive, and it says nothing but how many bots are online.

The screen shows a tick next to each when it is done. If you say no, nothing
breaks immediately — you are just likely to find the bots stopped later. Both are
reversible at any time in **Settings**, where a row that is fine stays quiet and a
row that needs fixing says **Fix**.

## 3. Where should the bot run?

One screen, three choices. Read this once and you never have to think about it
again, because all three stay on the main screen afterwards.

### This phone

The bot runs here. No account, no server, works on a plane. It joins a Minecraft
server as a player and does what you tell it — keeps a chunk loaded, walks in a
small pattern, stays spawned.

What it costs you: the phone needs to be on and connected. This is fine for a
phone on a charger next to the router; it is not fine for a phone in a pocket that
travels between signal and no signal.

### The official server

An account on a machine that is always on. Bots keep running when your phone is
off, in another country, or dead.

The address is fixed and read-only — it is the same server for everyone, published
in the repository, and you cannot break it by editing a field. Sign in with your
email (or make an account from the same card; it is one toggle: *Create an
account*). If you have used the web version, the same login works here.

### Your own server

You run the server: a VPS, a home box, a Raspberry Pi. Paste its address, save,
then sign in to *that* server with *that* server's account.

This is separate from the official one on purpose. Two servers, two logins, two
sessions — signing out of one does not touch the other, and nothing you do to your
own server can affect the official address.

[How to run one](SELF-HOSTING.md).

## 4. The main screen

Three segments at the top: **Phone**, **Official**, **Mine**. They are a view, not
a mode — switching back and forth never logs you out, never stops a bot, and never
moves anything. A bot started on the phone keeps running while you look at the
official list.

- **The dot and the line above the list** say what is going on: offline, signing
  in, online, or something wants your attention. The line is a sentence, not a
  code.
- **The plus button** starts a new bot. On *Phone* it asks for a Minecraft server
  address and a name. On *Official* and *Mine* it asks the same, and the bot is
  created on that server instead.
- **Tapping a bot** opens it: its state, its log, its chat, and the two buttons
  that matter — stop, and remove.
- **The switch on each row** is start and stop. It is the only toggle you need.

Nothing on this screen is there to sell you something.

## 5. Keeping it alive

Three things, in order of importance:

1. **The battery exception** from step 2. Nothing else compensates for it.
2. **Leave the notification on.** Swiping it away is fine — the app puts it back —
   but disabling it lets Android treat the service as idle.
3. **Charging.** A phone running a bot is doing real work; expect a warm phone and
   a battery that drains over hours. Overnight on a charger is the normal use.

**Start on boot** is in Settings, and is on by default: after a restart the bots
that were meant to be running come back by themselves.

The app survives being swiped out of the recent-apps list. If it is force-stopped
from Android's own app info page, nothing can restart it until you open it again —
that is Android's rule, not the app's.

### Does it need my phone to stay on the same Wi-Fi?

No. Bots on the official server or your own server are not connected to your
phone's network at all; the phone is just a remote control. Only the *Phone*
segment needs the phone itself to be online.

## 6. Common questions

**Does this violate Minecraft's rules?** AFK bots are normal on servers that
allow them — most survival servers with a "keep the farm loaded" culture do. Read
the server's rules; the app cannot make that decision for you. It is a player
client doing what a player could do, not a modified client or a cheat.

**Bedrock?** Java servers run on the phone directly. Bedrock needs an account
system that the phone build cannot host, so Bedrock bots run on the official
server or on your own, not locally.

**How many bots?** As many as the phone handles. Each one is a real network
session; three or four on a mid-range phone is comfortable, ten on a flagship is
fine, and a 2018 budget phone will be honest with you about one.

**Which files are my bots and accounts in?** They live in the app's private
storage. Uninstalling deletes them, as with any Android app — the bots are
re-created from what you type, so keep the Minecraft addresses somewhere.

**Updating.** Install the newer APK over the old one. Android replaces it in
place; bots, accounts and settings are kept. No uninstall, ever.

**Something is stuck.** Open the bot, open its log — the real error is there, in
the words the server or library used, not a friendly rewrite.

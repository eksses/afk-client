# The Android app, on purpose

Most of what makes an interface feel designed rather than assembled is not a
style. It is being able to answer, in one sentence, what the software is for, and
then refusing every feature that does not serve that sentence.

This page is those sentences, and the rules that came out of them.

---

## The problem

**A Minecraft server sleeps when nobody is online.** Players log in, find it empty,
and log out again. The owner leaves a PC running overnight to keep it awake, or
pays for an always-on machine, or comes back to a dead world.

A bot counts as a player. So the fix is a bot — one that stays for an hour, or
overnight, or a week, and does nothing except be there.

## What the app is

**The smallest thing that puts a bot in your server and keeps it there.**

Everything else — the account system, the presets, the chat, the logs, the second
and third place a bot can run — exists because it serves that. A feature that did
not serve it was not built, and a few that had been built were removed.

## The four questions the app answers, in order

Every screen exists to answer exactly one of these, and a screen that was
answering none of them was deleted:

1. **"Is it working?"** — the main screen, before anything else, in one sentence
   and one dot.
2. **"Where is it running?"** — three segments, because there are three honest
   answers and no fourth: this phone, the official server, your own.
3. **"How do I start one?"** — an address, a name, and a button. Nothing else is
   required, and everything else is folded away.
4. **"Why did it stop?"** — a log in the words the server used, not a friendly
   rewrite of them.

## Rules that came out of that

**Say the problem once, at the door.** A single sentence on the welcome screen
explains why the app exists. Nowhere else repeats it. Every other screen shows
the thing instead of describing it: a state, a control, an address.

**Status before controls.** The answer to "is it working" is the largest thing on
the screen and it never scrolls away. Controls sit under it, in the order a
person uses them.

**Three places, one list.** Bots on the phone, on the official server and on a
server the person runs are one list with a switch, not three sections. Switching
is a filter, not a mode: nothing logs out, nothing stops, nothing moves.

**The official address is not editable.** It is published in
[`defaults.json`](../defaults.json) and read at runtime. A field for it would be a
way to break the app by accident, and the server is the same server for everyone.
Your own server gets its own card, and adding one never signs you out of the
other.

**Colour is a state, never decoration.** Green means in the world, amber means
working on it, rose means it wants a person. Only one thing on a screen is blue:
the action. A screen with two blue things has a bug.

**Words, not glyphs.** Hearts and drumsticks render as tofu on some phones and
read as decoration on all of them. Health is `18/20`.

**No spinner.** An indeterminate spinner says "something is happening" without
saying what or for how long, and on a slow connection it looks like a hung app.
Progress that cannot be measured does not get drawn.

**Confirmation after, not before.** Swipe a bot away and the app says its name and
offers Undo. A dialog asking "are you sure" every time is the same feature with
more reading.

**Nothing to unlearn.** The gesture vocabulary is the one Android already has:
swipe left to remove, pull down to refresh, a switch is a switch. Gestures are
not reintroduced under new names.

## Motion

All of it is in one file, `ui/Motion.kt`, under one rule: **motion explains a
change; it never performs.**

| What | How long | Why |
| --- | --- | --- |
| A state change (colour, dot, segment) | 140 ms | Below this it looks like a glitch; above it feels like hesitation, and people tap twice. |
| Something appearing (a row, a card, a notice) | 220 ms | Long enough to read as arriving from somewhere. |
| A list's first appearance | 220 ms, 18 ms stagger | The stagger is 18 ms because it is felt, not counted. |
| The settle of a dragged row | 180 ms | It has to feel like the finger let go. |

What is deliberately absent: page transitions, shared-element zooms, easing
bounces, counters that count up, skeletons that shimmer, anything that loops. A
loop on a phone is a phone that never gets to idle, and this app exists on a
phone that is meant to be doing something else.

**Reduced motion is honoured.** Every entry point checks the system animation
scale first. At zero, every call becomes the finished state, in place. Not a
slower version of the same animation: none.

## Cost

The app has to be fast on a cheap phone and small on a metered connection.

- No Material Components, no React, no WebView. Rows are `TextView`s; the
  floating button is a `FrameLayout` with a shape drawable.
- One `RecyclerView` with a `DiffUtil` adapter and no item animator: a status
  change repaints one row.
- Colours come from resource lookups, not from objects allocated per bind.
- The 60 MB of Minecraft data inside the APK is pruned to what a bot reads
  (`scripts/slim-data.mjs`), which is the single biggest lever on download size.

## The config file

Every one of these apps reads the same [`defaults.json`](../defaults.json): the
official address, the links, the words things are called, the quotas, the feature
flags, and how often it is re-read. The rules the readers enforce — every key
optional, a truncated fetch cannot erase what a phone already has, unknown keys
dropped, values type-checked — are in the [README](../README.md#one-config-file-every-app).

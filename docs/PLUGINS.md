# Plugins

A plugin is a small zip with a `manifest.json` and one JavaScript file. It runs
next to one bot, inside that bot's own worker thread, in a `vm` context that has
no `require`, no `process`, no `fs` and no network beyond what it declares.

Plugins are **installed once per account** and **switched on per bot**. Nothing
runs until you add it to a bot and start that bot.

```
my-plugin/
├── manifest.json
└── index.js
```

## Manifest

```json
{
  "slug": "welcome-wagon",
  "name": "Welcome Wagon",
  "version": "1.0.0",
  "author": "You",
  "description": "Says hello to players who join.",
  "icon": "messages-square",
  "entry": "index.js",
  "permissions": ["bot:chat", "bot:events", "ui:slot"],
  "config": [
    {
      "key": "greeting",
      "label": "Greeting",
      "type": "text",
      "default": "Welcome to the server!"
    }
  ],
  "ui": [
    {
      "id": "welcome",
      "title": "Welcome Wagon",
      "slot": "bot.page.panel",
      "actions": [{ "name": "greet", "label": "Greet everyone" }]
    }
  ]
}
```

| Field | Notes |
| --- | --- |
| `slug` | lowercase words joined by dashes, unique per account |
| `version` | `1.2.3` |
| `entry` | relative `.js` path inside the zip |
| `permissions` | see below; anything not listed throws when called |
| `config` | fields the user edits. Types: `number`, `text`, `password`, `boolean`, `select`, `url` |
| `ui` | panels to draw on the bot page, and the buttons they may send |

## Permissions

| Permission | What it unlocks |
| --- | --- |
| `bot:chat` | `ctx.bot.chat(text)` |
| `bot:movement` | `ctx.bot.jump()`, `ctx.bot.look(yaw, pitch)`, `ctx.bot.walk(dir)` |
| `bot:events` | `onBotEvent`, `ctx.bot.snapshot()` |
| `storage:botKV` | `ctx.storage` (private per bot, 8 KB per value) |
| `net:fetch` | `ctx.httpFetch(url)` — https only, size and time capped |
| `ui:slot` | panels declared in `ui` |

The installer scans the code and cross-checks it against this list; asking for
less than the code uses is reported as a warning at install time.

## Lifecycle

```js
module.exports = {
  onEnable(ctx) {},                       // plugin switched on
  onDisable(ctx) {},                      // switched off or bot stopped
  onConfigChange(config, ctx) {},         // user saved settings
  onBotEvent(name, payload, ctx) {},      // chat, health, entityHurt, death, spawn…
  onAction(action, payload, ctx) {}       // a panel button was pressed
};
```

`ctx` is frozen. The full surface:

```
ctx.plugin          { id, name, botId }
ctx.config()        user settings, always complete
ctx.bot.chat / jump / look / walk / snapshot
ctx.storage.get / set / list
ctx.httpFetch(url)  → { ok, status, text, json() }
ctx.setState(patch) flat JSON values, 40 keys max
ctx.getState()
ctx.render(nodes)   replace the panel layout
ctx.log(message)
ctx.setTimeout / setInterval / clearTimeout / clearInterval
```

Timers are tracked and cleared when the plugin is disabled. A plugin that throws
is logged, reported on the bot page, and switched off for that bot — the bot
itself keeps running.

## Panels

`ctx.render()` takes a closed set of nodes. Text may contain `{{state.key}}`
placeholders, which are inserted as plain text.

```js
ctx.setState({ food: 12 });
ctx.render([
  { type: 'row', label: 'Food', value: '{{state.food}} / 20', tone: 'wait' },
  { type: 'progress', label: 'Eats', value: 3, max: 20, tone: 'live' },
  { type: 'text', value: 'Eats when food drops below 14.', muted: true },
  { type: 'button', label: 'Eat now', action: 'eat-now' }
]);
```

Available types: `row`, `text`, `badge`, `progress`, `divider`, `list`, `stat`,
`button`. A button only works if the same `action` name is declared in the
manifest `ui` block. There is no HTML, no styles, no images and no links — a
plugin cannot draw anything it was not given a shape for.

## Install paths

- **Zip upload** on the Plugins page (2 MB, 24 files, 512 KB per file).
- **https link** to a manifest or a zip, with an optional `sha256:` checksum.
- **Repository**: a `registry.json` listing plugins, added on the Plugins page.

Every path ends in the same validation: manifest schema, path-traversal checks,
extension allow-list, a static scan for host access (`require`, `process`,
`child_process`, `eval`, dynamic import) and a checksum. The user then sees a
permission review screen; nothing is saved until it is confirmed.

## Local development

Bundled plugins live in `server/src/plugins/official/<slug>/`. They are
re-validated and re-written to the database on every boot, so editing a file and
restarting the API is the whole loop.

```bash
npm run dev
npm run smoke     # includes install-safety and sandbox checks
```

To try an unpublished plugin, zip the folder and install it from file. A plugin
that is installed but bound to no bot has no effect.

## Registry format

```json
{
  "name": "Example plugins",
  "description": "Optional",
  "plugins": [
    {
      "slug": "welcome-wagon",
      "name": "Welcome Wagon",
      "version": "1.0.0",
      "author": "You",
      "description": "Says hello to players who join.",
      "icon": "messages-square",
      "manifest": "https://example.com/plugins/welcome-wagon/manifest.json",
      "checksum": "sha256:…"
    }
  ]
}
```

`manifest` is resolved relative to the registry URL. The entry file is resolved
relative to the manifest URL.

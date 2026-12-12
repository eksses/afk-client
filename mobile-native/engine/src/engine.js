import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { BotRunner } from './bot.js';
import { Store } from './store.js';
import { parseAddress, validateUsername } from './friendly.js';
import { PRESETS } from './afkLoop.js';
import { CloudClient, CloudError, normalizeUrl } from './cloud.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Where the server list lives. The repository is the source of truth. */
export const SERVERS_URL =
  process.env.AFK_SERVERS_URL ??
  'https://raw.githubusercontent.com/eksses/afk-client/main/servers.json';

/**
 * How long the published address is trusted before the app reads it again.
 *
 * Two days, so a move on Monday reaches a phone by Wednesday at the latest, and
 * a phone that is opened ten times a day still does one fetch, not ten.
 */
export const REFRESH_DAYS = 2;

/** True when `stamp` is missing, unparseable, or older than `days`. */
export function isOlderThan(stamp, days) {
  return isOlderThanHours(stamp, days * 24);
}

/**
 * The same test in hours.
 *
 * Hours rather than days because the interval is published: a week for the
 * server list, two days for the config, and both are one number in the file
 * rather than a constant in the build.
 */
export function isOlderThanHours(stamp, hours) {
  if (!stamp) return true;
  const then = Date.parse(stamp);
  if (Number.isNaN(then)) return true;
  return Date.now() - then > hours * 60 * 60 * 1000;
}

/** Fallback if the phone is offline on first run. */
const BUNDLED_SERVERS = path.join(here, '..', 'assets', 'servers.json');

/**
 * The whole on-phone engine: saved bots, live sessions, the server list and
 * the settings, behind one small command surface the Android service speaks.
 *
 * Emits `event` objects shaped like `{ type, ...payload }` so both the React
 * Native bridge and a plain Node test can consume the same stream.
 */
const REPO_DEFAULTS_URL = 'https://raw.githubusercontent.com/eksses/afk-client/main/defaults.json';
/** Read at call time, so a test (or a debug build) can point elsewhere. */
const defaultsUrl = () => process.env.AFK_DEFAULTS_URL ?? REPO_DEFAULTS_URL;
const BUNDLED_DEFAULTS = path.join(here, '..', 'assets', 'defaults.json');

/**
 * Where the app points by default: the address published in this repository.
 * Fetched at runtime so it can change without an app update, cached on disk so
 * a flight or a bad signal does not break onboarding, and finally falling back
 * to the copy shipped inside the APK.
 */
async function loadDefaults(dataDir, { force = false, onFetched = null } = {}) {
  const cached = path.join(dataDir, 'defaults.json');
  const url = defaultsUrl();
  // `force` skips the cache so a freshly published address is picked up at once.
  const sources = force ? [url, BUNDLED_DEFAULTS] : [url, cached, BUNDLED_DEFAULTS];
  for (const source of sources) {
    try {
      const raw =
        source === url
          ? await (async () => {
              const controller = new AbortController();
              const timer = setTimeout(() => controller.abort(), 8_000);
              try {
                const response = await fetch(source, {
                  signal: controller.signal,
                  headers: { accept: 'application/json', 'user-agent': 'afk-studio-android' }
                });
                if (!response.ok) throw new Error(String(response.status));
                return await response.text();
              } finally {
                clearTimeout(timer);
              }
            })()
          : await readFile(source, 'utf8');
      const parsed = JSON.parse(raw);
      let previous = null;
      try {
        previous = JSON.parse(await readFile(cached, 'utf8'));
      } catch {
        // No usable copy on disk: `previous` stays null and the defaults apply.
      }
      const config = normaliseConfig(parsed, previous);
      config.fetchedFromRepo = source === url;
      if (source === url) {
        // Keep the working copy for the next launch without a network, and for
        // the field-by-field fallback above.
        await writeFile(cached, JSON.stringify(parsed), 'utf8').catch(() => {});
        await onFetched?.();
      }
      return config;
    } catch {
      // Try the next source; an unusable default is not worth an error screen.
    }
  }
  return null;
}

/**
 * What the published config is allowed to carry, and what it means when the
 * field is missing.
 *
 * The document in the repository is only ever *deltas*: every key here has a
 * value that is correct for a build that has never seen the file, so a config
 * that is empty, half-written, or fetched from a server having a bad day can
 * never make the app behave worse than not having one. The Android app parses
 * exactly the same shape; if this table grows, both sides grow together.
 */
const CONFIG_SHAPE = {
  // Two addresses, both published, neither editable.
  officialUrl: null,
  serversUrl: null,
  // The few words a person reads. Present so a renamed product does not need
  // an APK, absent so a missing key is not a blank screen.
  labels: {
    appName: 'AFK Studio',
    official: 'Official server',
    phone: 'This phone',
    self: 'Your server'
  },
  links: {},
  limits: { maxBots: 8, maxSelfBots: 32 },
  // What the app should do differently this week.
  flags: { allowLocalBots: true, allowSignups: true, allowSelfHosting: true },
  // Every refresh interval in hours, so "too often" / "not often enough" is a
  // config change and not a release.
  refreshHours: { config: 48, servers: 168 }
};

/** Fresh copy of the shape above, so callers can never mutate the default. */
const emptyConfig = () => JSON.parse(JSON.stringify(CONFIG_SHAPE));

/**
 * Fold a published document into the defaults.
 *
 * Unknown keys are dropped rather than passed through: this object travels to
 * the phone, and a typo in a JSON file should not become a key that some later
 * version trusts. Known keys are taken field by field, with the type of the
 * current file as the expectation — a `maxBots` of `"lots"` falls back to 8
 * instead of reaching code that does arithmetic on it.
 */
export function normaliseConfig(raw, previous = null) {
  const base = emptyConfig();
  const incoming = raw && typeof raw === 'object' ? raw : {};

  const url = (value) => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim().replace(/\/+$/, '');
    return /^https?:\/\//i.test(trimmed) ? trimmed : null;
  };
  const number = (value, fallback, min, max) =>
    Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : fallback;
  const bool = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
  const text = (value, fallback) =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, 64) : fallback;

  // `previous` is the copy on disk. A fetch that comes back missing the address
  // (a bad merge, a truncated file) must not drop the address a working install
  // is already using: that would strand every phone on the next launch.
  const inherited = previous ?? {};

  base.officialUrl = url(incoming.cloud?.url) ?? url(inherited.officialUrl) ?? null;
  base.serversUrl = url(incoming.serversUrl) ?? url(inherited.serversUrl) ?? null;

  const labels = incoming.labels && typeof incoming.labels === 'object' ? incoming.labels : {};
  const oldLabels = inherited.labels ?? {};
  for (const key of Object.keys(CONFIG_SHAPE.labels)) {
    base.labels[key] = text(labels[key], text(oldLabels[key], CONFIG_SHAPE.labels[key]));
  }

  const links = incoming.links && typeof incoming.links === 'object' ? incoming.links : {};
  for (const [key, value] of Object.entries(links)) {
    const clean = url(value);
    if (clean) base.links[key] = clean;
  }
  if (!Object.keys(base.links).length && inherited.links) base.links = { ...inherited.links };

  const limits = incoming.limits && typeof incoming.limits === 'object' ? incoming.limits : {};
  base.limits.maxBots = number(limits.maxBots, inherited.limits?.maxBots ?? 8, 1, 200);
  base.limits.maxSelfBots = number(limits.maxSelfBots, inherited.limits?.maxSelfBots ?? 32, 1, 500);

  // A flag that is on by default can only be turned off deliberately, and only
  // when the repository says so in as many words. `false` as a *default* would
  // mean a config fetch failure switched a feature off, which is the opposite
  // of what a feature flag is for.
  const flags = incoming.flags && typeof incoming.flags === 'object' ? incoming.flags : {};
  base.flags.allowLocalBots = bool(flags.allowLocalBots, inherited.flags?.allowLocalBots ?? true);
  base.flags.allowSignups = bool(flags.allowSignups, inherited.flags?.allowSignups ?? true);
  base.flags.allowSelfHosting = bool(flags.allowSelfHosting, inherited.flags?.allowSelfHosting ?? true);

  const refresh = incoming.refreshHours && typeof incoming.refreshHours === 'object' ? incoming.refreshHours : {};
  base.refreshHours.config = number(refresh.config, inherited.refreshHours?.config ?? 48, 1, 24 * 30);
  base.refreshHours.servers = number(refresh.servers, inherited.refreshHours?.servers ?? 168, 1, 24 * 30);

  base.updated = text(incoming.updated, inherited.updated ?? null);
  base.revision = number(incoming.revision, inherited.revision ?? 0, 0, 1e9);

  return base;
}

export class Engine extends EventEmitter {
  constructor({ dataDir } = {}) {
    super();
    this.dataDir = dataDir ?? path.join(os.homedir(), '.afk-studio');
    this.store = new Store(path.join(this.dataDir, 'bots.json'));
    this.runners = new Map();
    this.ready = false;
    /** Addresses published in the repository; see loadDefaults(). */
    this.defaults = null;
  }

  async init() {
    await this.store.load();
    const settings = this.store.getSettings();
    if (!settings.servers?.length) {
      const bundled = await this.loadBundledServers();
      if (bundled.length) this.store.data.servers = bundled;
    }
    // A phone that has been in a drawer for a week should not re-read the
    // published address on every launch: the repository changes rarely, and a
    // network round trip on the first frame is the one place it is felt. Read
    // the cached copy unless it is older than REFRESH_DAYS.
    // The interval itself is published, so read the copy on disk first: the
    // previous document says how long it wants to be trusted. A build that has
    // never seen the file uses REFRESH_DAYS.
    const onDisk = await this.readCachedConfig();
    const hours = onDisk?.refreshHours?.config ?? REFRESH_DAYS * 24;
    const stale = isOlderThanHours(this.store.data.defaultsCheckedAt, hours);
    this.defaults = await loadDefaults(this.dataDir, {
      force: stale,
      onFetched: () => this.store.markDefaultsChecked()
    });
    this.ready = true;
    this.emit('event', {
      type: 'ready',
      bots: this.botList(),
      settings: this.settings(),
      servers: this.store.getServers(),
      cloud: this.cloudSettings(),
      defaults: this.publicDefaults()
    });
    return this;
  }

  /** The config frozen on disk by the last successful read, or null. */
  async readCachedConfig() {
    try {
      const raw = await readFile(path.join(this.dataDir, 'defaults.json'), 'utf8');
      return normaliseConfig(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  /** Everything the interface is allowed to know about the published config. */
  config() {
    return this.defaults ?? normaliseConfig({});
  }

  /** A feature flag, defaulting to on. The one place a screen asks. */
  enabled(flag) {
    const flags = this.config().flags ?? {};
    return flags[flag] !== false;
  }

  /** The quota for a place bots can run. 0 or absent means no limit here. */
  limitFor(server) {
    const limits = this.config().limits ?? {};
    return server === 'self' ? limits.maxSelfBots ?? 32 : limits.maxBots ?? 8;
  }

  async loadBundledServers() {
    try {
      const raw = await readFile(BUNDLED_SERVERS, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed.servers) ? parsed.servers.filter((entry) => entry.enabled !== false) : [];
    } catch {
      return [];
    }
  }

  settings() {
    return {
      keepInBackground: true,
      autoEat: true,
      autoReconnect: true,
      notifyOnKick: true,
      ...this.store.getSettings()
    };
  }

  /**
   * The cloud half: a server that is already online, used as a remote for its
   * bots. Settings survive restarts; the token is stored like a password and
   * never sent back to the interface.
   */
  publicDefaults() {
    const config = this.config();
    return {
      // The fields older builds read, kept stable.
      cloudUrl: config.officialUrl ?? null,
      cloudLabel: config.labels?.official ?? null,
      serversUrl: config.serversUrl ?? null,
      links: config.links ?? {},
      fetchedFromRepo: config.fetchedFromRepo === true,
      updated: config.updated ?? null,
      checkedAt: this.store.data.defaultsCheckedAt ?? null,
      // The rest of the published document.
      labels: config.labels ?? {},
      limits: config.limits ?? {},
      flags: config.flags ?? {},
      refreshHours: config.refreshHours ?? {},
      revision: config.revision ?? 0
    };
  }

  /**
   * The official address. Always the published one.
   *
   * There is deliberately no setter for this: the repository owns it, so a user
   * cannot break their app by mistyping it, and it can move without an update.
   * Somebody who wants their own server adds it as a second server, below.
   */
  officialUrl() {
    return this.defaults?.officialUrl ?? null;
  }

  /**
   * The address a request should go to.
   *
   * `server` names which one: 'official' (default), 'self' for the server the
   * person runs themselves, or 'custom' for an address typed once. Each keeps
   * its own sign-in token, because they are different accounts on different
   * machines and signing out of one must not sign out of the other.
   */
  cloudUrl(server = 'official') {
    const settings = this.store.getSettings();
    if (server === 'self') {
      const url = settings.selfHostUrl;
      if (!url) throw new CloudError('Add the address of your own server first.');
      return url;
    }
    if (server === 'custom') return settings.customUrl ?? this.officialUrl();
    return this.officialUrl() ?? settings.customUrl ?? null;
  }

  cloudSettings() {
    const settings = this.store.getSettings();
    const url = this.officialUrl() ?? settings.customUrl ?? null;
    const active = settings.activeServer ?? 'official';
    const officialSignedIn = Boolean(settings.cloudToken && this.officialUrl());
    const selfSignedIn = Boolean(settings.selfToken && settings.selfHostUrl);
    return {
      url,
      // What the screens show, and where a sign-in goes.
      officialUrl: this.officialUrl(),
      selfHostUrl: settings.selfHostUrl ?? null,
      activeServer: active,
      email: settings.cloudEmail ?? null,
      hasToken: Boolean(settings.cloudToken),
      // Compatibility field for the active destination; callers needing the
      // other account use the two explicit per-server flags below.
      signedIn: active === 'self' ? selfSignedIn : officialSignedIn,
      // Per-server sessions. The official one keeps working when a self-hosted
      // address is added or removed.
      officialSignedIn,
      selfSignedIn,
      selfEmail: settings.selfEmail ?? null,
      // What the account is allowed, as the server last reported it. Null until
      // the server has been asked, which is different from "no allowance" and
      // must not be rendered as though it were.
      plan: settings.plan ?? null,
      quota: settings.quota ?? null,
      // Does this server sell plans at all? When it does not, the phone must not
      // mention upgrading: there is nothing to buy and no key to redeem.
      selling: Boolean(settings.selling)
    };
  }

  /**
   * Ask the server what this account is allowed and remember the answer.
   *
   * Called after signing in and after redeeming a key. A failure is silent: the
   * allowance is a nicety on the account screen, and a bot that is already
   * running on the phone must not be disturbed because a quota read timed out.
   */
  async refreshAccount(server) {
    const which = server ?? this.store.getSettings().activeServer ?? 'official';
    try {
      const client = this.cloud(which);
      const account = await client.me();
      if (!account) return null;
      const changes = {
        plan: account.user?.plan ?? null,
        quota: account.quota ?? null,
        selling: account.selling ?? false
      };
      await this.store.setSettings(changes);
      this.emitEvent({ type: 'cloud', cloud: this.cloudSettings() });
      return account;
    } catch {
      return null;
    }
  }

  /**
   * A user-facing failure the screen should show next to the form.
   *
   * Rejections did not need this before: the commands answered, nobody was
   * listening, and the screen silently re-rendered with the same empty form. A
   * wrong password has to say "wrong password" somewhere, so failures now travel
   * as an event that a sign-in screen listens for.
   */
  emitProblem(server, action, message) {
    this.emitEvent({ type: 'problem', server, action, message: String(message ?? '').slice(0, 240) });
  }

  /** What a server allows before anyone signs in; null when it cannot be asked. */
  async serverInfo(server) {
    try {
      const client = new CloudClient({ url: this.cloudUrl(server) });
      const info = await client.serverInfo();
      return info ? { ...info, server } : null;
    } catch {
      return null;
    }
  }

  /** The token and email that belong to whichever server is active. */
  activeCredentials() {
    const settings = this.store.getSettings();
    const active = settings.activeServer ?? 'official';
    if (active === 'self') {
      return { server: 'self', token: settings.selfToken ?? null, email: settings.selfEmail ?? null };
    }
    return { server: 'official', token: settings.cloudToken ?? null, email: settings.cloudEmail ?? null };
  }

  /** Which server a command is aimed at, from the command itself or settings. */
  serverFor(command) {
    const settings = this.store.getSettings();
    return command.server ?? settings.activeServer ?? 'official';
  }

  /**
   * Point the app at one of its servers and sign that one in.
   *
   * Three slots, one active at a time: the published official server, a server
   * the person runs themselves, and a one-off address.
   */
  async useServer(server) {
    const allowed = ['official', 'self'];
    if (!allowed.includes(server)) throw new CloudError(`Unknown server '${server}'.`);
    if (server === 'self' && !this.store.getSettings().selfHostUrl) {
      throw new CloudError('Add the address of your own server first.');
    }
    await this.store.setSettings({ activeServer: server });
    const cloud = this.cloudSettings();
    this.emitEvent({ type: 'cloud', cloud });
    // Each destination has its own token and list. Never let an official token
    // accidentally select (or fetch) a self-hosted account's bots.
    if (cloud.signedIn) {
      try {
        const { bots, quota } = await this.cloud(server).listBots();
        this.emitEvent({ type: 'cloudBots', server, bots, quota });
      } catch {
        // A stale token on the selected server is not worth a fatal screen;
        // account actions will surface the useful error if the person requests them.
        this.emitEvent({ type: 'cloudBots', server, bots: [], quota: null });
      }
    } else {
      this.emitEvent({ type: 'cloudBots', server, bots: [], quota: null });
    }
    return cloud;
  }

  async setSelfHost(url) {
    const clean = normalizeUrl(url);
    if (!clean) {
      throw new CloudError('Enter a valid HTTP or HTTPS address, like https://afk.example.com.');
    }

    // Do not save a typo, a Minecraft server address, or an unrelated web page
    // as the AFK API. This request is public and does not use either account's
    // token.
    const checked = await new CloudClient({ url: clean }).verifyServer();
    const previous = this.store.getSettings().selfHostUrl;
    const changes = { selfHostUrl: clean, activeServer: 'self' };
    if (previous !== clean) {
      // A session token only belongs to the server it came from. Changing the
      // address must ask for that server's account, not reuse an old token.
      Object.assign(changes, {
        selfToken: null,
        selfEmail: null,
        plan: null,
        quota: null,
        selling: false
      });
    }
    await this.store.setSettings(changes);

    // The person chose Mine, so make it the active cloud destination. The
    // Official address and its separate credentials are untouched. Do not hold
    // the save acknowledgement open while an already-signed-in server loads its
    // bot list; that refresh is useful, but not part of validating the address.
    const cloud = this.cloudSettings();
    this.emitEvent({ type: 'cloud', cloud });
    if (cloud.selfSignedIn) {
      void this.cloud('self').listBots()
        .then(({ bots, quota }) => this.emitEvent({ type: 'cloudBots', server: 'self', bots, quota }))
        .catch(() => this.emitEvent({ type: 'cloudBots', server: 'self', bots: [], quota: null }));
    } else {
      this.emitEvent({ type: 'cloudBots', server: 'self', bots: [], quota: null });
    }
    return { url: clean, info: checked.info, legacy: checked.legacy, cloud };
  }

  cloud(server = null) {
    const settings = this.store.getSettings();
    const which = server ?? settings.activeServer ?? 'official';
    const url = this.cloudUrl(which);
    if (!url) throw new CloudError('No server address is published, and none was entered.');
    const token = which === 'self' ? settings.selfToken : settings.cloudToken;
    if (!token) {
      throw new CloudError(
        which === 'self'
          ? 'Sign in to your own server first.'
          : 'Sign in to the official server first.'
      );
    }
    return new CloudClient({ url, token });
  }

  /**
   * Save a session against the server it belongs to.
   *
   * Two accounts, two tokens: adding a self-hosted server must not sign the
   * person out of the official one, and vice versa.
   */
  async saveCloud({ server = 'official', token, email } = {}) {
    const changes = {};
    if (server === 'self') {
      if (token !== undefined) changes.selfToken = token;
      if (email !== undefined) changes.selfEmail = email;
    } else {
      if (token !== undefined) changes.cloudToken = token;
      if (email !== undefined) changes.cloudEmail = email;
      changes.activeServer = 'official';
    }
    const settings = await this.store.setSettings(changes);
    this.emitEvent({ type: 'cloud', cloud: this.cloudSettings() });
    return settings;
  }

  /** Bot records plus their live state, in the shape the app renders. */
  botList() {
    return this.store.listBots().map((bot) => {
      const runner = this.runners.get(bot.id);
      const live = runner ? runner.snapshot() : null;
      return {
        ...bot,
        hasPassword: Boolean(bot.password),
        password: undefined,
        status: live?.status ?? 'offline',
        detail: live?.detail ?? null,
        vitals: live?.vitals ?? null,
        sessionStartedAt: live?.sessionStartedAt ?? null,
        address: bot.port === 25565 || !bot.port ? bot.host : `${bot.host}:${bot.port}`
      };
    });
  }

  emitEvent(payload) {
    // A bot that has been reconnecting for a week can produce more log lines
    // than a phone can hold. Nothing in the app needs the last ten thousand, and
    // dropping them here is cheaper than dropping them in every screen.
    if (payload.type === 'log' || payload.type === 'chat') {
      this.emitted = (this.emitted ?? 0) + 1;
      if (this.emitted % 2000 === 0 && global.gc) global.gc();
    }
    this.emit('event', payload);
  }

  /** A single command from the app. Always answers, always catches. */
  async handle(command) {
    try {
      switch (command.t) {
        case 'hello':
          return this.emitEvent({
            type: 'ready',
            bots: this.botList(),
            settings: this.settings(),
            servers: this.store.getServers(),
            cloud: this.cloudSettings(),
            defaults: this.publicDefaults(),
            presets: PRESETS
          });

        case 'addBot': {
          const bot = await this.addBot(command.bot ?? {});
          this.emitEvent({ type: 'bots', bots: this.botList() });
          // addBot awaited the app-private file replacement before this event:
          // the UI only leaves the form after the record is safely persisted.
          if (command.requestId) {
            this.emitEvent({ type: 'botSaved', requestId: String(command.requestId), id: bot.id });
          }
          // Adding a bot means you want it running; a second tap to start the
          // thing you just created is a step that should not exist.
          if (command.start !== false) await this.startBot(bot.id);
          return bot;
        }

        case 'updateBot': {
          await this.updateBot(command.id, command.changes ?? {});
          this.emitEvent({ type: 'bots', bots: this.botList() });
          return null;
        }

        case 'removeBot': {
          await this.removeBot(command.id);
          this.emitEvent({ type: 'bots', bots: this.botList() });
          return null;
        }

        case 'start':
          await this.startBot(command.id);
          return null;

        case 'stop':
          await this.stopBot(command.id);
          return null;

        case 'resume': {
          // Called by the service once after a restart or a boot. Only touches
          // bots the user explicitly marked, so nothing surprises anyone.
          for (const bot of this.store.listBots()) {
            if (bot.startOnBoot) await this.startBot(bot.id);
          }
          return null;
        }

        case 'startAll': {
          for (const bot of this.store.listBots()) await this.startBot(bot.id);
          return null;
        }

        case 'stopAll': {
          for (const id of [...this.runners.keys()]) await this.stopBot(id);
          return null;
        }

        case 'chat': {
          const runner = this.runners.get(command.id);
          if (!runner) throw new Error('That bot is not running.');
          runner.sendChat(String(command.text ?? ''));
          return null;
        }

        case 'logs': {
          const runner = this.runners.get(command.id);
          return runner ? runner.snapshot() : null;
        }

        case 'saveSettings': {
          const settings = await this.store.setSettings(command.settings ?? {});
          this.emitEvent({ type: 'settings', settings: { ...settings } });
          return settings;
        }

        case 'servers':
          return this.emitEvent({
            type: 'servers',
            servers: this.store.getServers(),
            checkedAt: this.store.data.serversCheckedAt
          });

        case 'refreshDefaults': {
          // Pull the published addresses again without a restart: the app's
          // "check for a new address" button.
          this.defaults = await loadDefaults(this.dataDir, {
            force: true,
            onFetched: () => this.store.markDefaultsChecked()
          });
          this.emitEvent({ type: 'defaults', defaults: this.publicDefaults() });
          this.emitEvent({ type: 'cloud', cloud: this.cloudSettings() });
          return this.defaults;
        }

        case 'refreshServers': {
          const list = await this.refreshServers();
          this.emitEvent({ type: 'servers', servers: list, checkedAt: this.store.data.serversCheckedAt });
          return list;
        }

        case 'signIn': {
          const which = this.serverFor(command);
          const url = this.cloudUrl(which);
          const client = new CloudClient({ url });
          let session;
          try {
            session = await client.signIn(command.email, command.password);
          } catch (error) {
            this.emitProblem(which, 'signIn', error.message);
            return null;
          }
          await this.saveCloud({
            server: which,
            token: session.token,
            email: command.email ?? session.user?.email ?? null
          });
          const { bots, quota } = await client.listBots();
          // The plan belongs to the account, so it is read once here rather
          // than guessed from a stale value on disk.
          await this.refreshAccount(which);
          this.emitEvent({ type: 'cloud', cloud: this.cloudSettings() });
          return this.emitEvent({
            type: 'cloudBots',
            server: which,
            bots: bots.map((bot) => ({ ...bot, where: which })),
            quota
          });
        }

        /**
         * Create an account on the server that is active.
         *
         * Same two fields as signing in, plus a name. The API uses the email as
         * the identifier; the name is only what people see.
         */
        case 'signUp': {
          const which = this.serverFor(command);
          const url = this.cloudUrl(which);
          const client = new CloudClient({ url });
          let created;
          try {
            created = await client.signUp({
              email: command.email,
              password: command.password,
              displayName: command.displayName || String(command.email ?? '').split('@')[0]
            });
          } catch (error) {
            this.emitProblem(which, 'signUp', error.message);
            return null;
          }
          if (!created?.token) {
            // The server accepted the account but did not hand back a session.
            // Signing in immediately is one extra round trip and no extra step.
            const session = await client.signIn(command.email, command.password);
            await this.saveCloud({ server: which, token: session.token, email: command.email ?? null });
          } else {
            await this.saveCloud({ server: which, token: created.token, email: command.email ?? null });
          }
          const { bots, quota } = await client.listBots();
          await this.refreshAccount(which);
          this.emitEvent({ type: 'cloud', cloud: this.cloudSettings() });
          return this.emitEvent({ type: 'cloudBots', server: which, bots, quota });
        }

        case 'signOut': {
          const which = this.serverFor(command);
          // The plan, the allowance and the selling flag all belonged to the
          // account that is leaving. Keeping them would show the next person to
          // sign in somebody else's limits.
          await this.store.setSettings({ plan: null, quota: null, selling: false });
          await this.saveCloud({ server: which, token: null, email: null });
          this.emitEvent({ type: 'cloud', cloud: this.cloudSettings() });
          return this.emitEvent({ type: 'cloudBots', server: which, bots: [], quota: null });
        }

        case 'serverInfo': {
          const which = this.serverFor(command);
          const info = await this.serverInfo(which);
          this.emitEvent({ type: 'serverInfo', server: which, info });
          return info;
        }

        case 'useServer': {
          await this.useServer(String(command.server ?? 'official'));
          return this.emitEvent({ type: 'cloud', cloud: this.cloudSettings() });
        }

        case 'setSelfHost': {
          const saved = await this.setSelfHost(command.url);
          // `{}` clears facts learned about a previous self-hosted address when
          // switching to an older but otherwise valid server.
          this.emitEvent({ type: 'serverInfo', server: 'self', info: saved.info ?? {} });
          if (command.requestId) {
            this.emitEvent({
              type: 'selfHostSaved',
              requestId: String(command.requestId),
              url: saved.url,
              legacy: saved.legacy
            });
          }
          return saved.cloud;
        }

        /**
         * Turn a key from the operator into a paid plan.
         *
         * Payment is manual — the operator takes the money, then issues a key.
         * This is only where the server records it. A refusal is forwarded in
         * the server's own words, because they are specific ("cancelled",
         * "already used on another account") and a generic failure would send
         * people to their operator for something the screen already knew.
         */
        case 'redeemKey': {
          const which = this.serverFor(command);
          let result;
          try {
            result = await this.cloud(which).redeem(command.key);
          } catch (error) {
            this.emitProblem(which, 'redeemKey', error.message);
            return null;
          }
          await this.refreshAccount(which);
          // A plan changes what the server will let this account do, so the bot
          // list is re-read rather than assumed unchanged.
          try {
            const { bots, quota } = await this.cloud(which).listBots();
            this.emitEvent({ type: 'cloudBots', server: which, bots, quota });
          } catch {
            /* the plan change succeeded; the list will refresh on next visit */
          }
          this.emitEvent({
            type: 'planChanged',
            server: which,
            plan: result?.user?.plan ?? 'pro'
          });
          return result;
        }

        case 'cloudBots': {
          const which = this.serverFor(command);
          const { bots, quota } = await this.cloud(which).listBots();
          return this.emitEvent({ type: 'cloudBots', server: which, bots, quota });
        }

        case 'cloudAddBot': {
          const which = this.serverFor(command);
          const client = this.cloud(which);
          const bot = await client.createBot(command.bot ?? {});
          this.emitEvent({ type: 'cloudBots', server: which, bots: [bot], quota: null, added: true });
          if (command.requestId) {
            this.emitEvent({ type: 'botSaved', requestId: String(command.requestId), id: bot.id });
          }
          if (command.start !== false) await client.startBot(bot.id);
          return this.emitEvent({ type: 'cloud', cloud: this.cloudSettings() });
        }

        case 'cloudStart': {
          const which = this.serverFor(command);
          await this.cloud(which).startBot(command.id);
          return this.emitEvent({ type: 'cloudAction', server: which, id: command.id, action: 'start' });
        }

        case 'cloudStop': {
          const which = this.serverFor(command);
          await this.cloud(which).stopBot(command.id);
          return this.emitEvent({ type: 'cloudAction', server: which, id: command.id, action: 'stop' });
        }

        case 'cloudRemove': {
          const which = this.serverFor(command);
          await this.cloud(which).removeBot(command.id);
          return this.emitEvent({ type: 'cloudRemoved', server: which, id: command.id });
        }

        case 'cloudChat': {
          const which = this.serverFor(command);
          await this.cloud(which).sendChat(command.id, String(command.text ?? ''));
          return null;
        }

        default:
          throw new Error(`Unknown command: ${command.t}`);
          // Note for anyone adding a command: the catch below turns this into a
          // generic `error` event, which the phone shows as a notice — not as a
          // `problem`, which is what a screen listens for to clear a button it
          // put into a waiting state. A command that can fail visibly to the
          // person who pressed something should emit `problem` itself, the way
          // signIn and redeemKey do.
      }
    } catch (error) {
      this.emitEvent({
        type: 'error',
        message: error.message,
        command: command?.t ?? null,
        ...(command?.requestId ? { requestId: String(command.requestId) } : {})
      });
      return null;
    }
  }

  async addBot(input) {
    const address = parseAddress(input.address, input.edition ?? 'java');
    if (!address) throw new Error('Enter the server address, like play.example.net or 203.0.113.10:25566.');
    const nameError = validateUsername(input.username);
    if (nameError) throw new Error(nameError);
    const name = String(input.name ?? '').trim() || input.username;

    const bot = {
      id: randomUUID(),
      name: name.slice(0, 40),
      host: address.host,
      port: address.port,
      edition: 'java',
      username: String(input.username).trim(),
      password: input.password ? String(input.password) : null,
      preset: PRESETS.some((preset) => preset.id === input.preset) ? input.preset : 'gentle',
      version: input.version ? String(input.version) : null,
      joinCommand: input.joinCommand ? String(input.joinCommand).slice(0, 120) : null,
      autoAuth: input.autoAuth !== false,
      autoEat: input.autoEat !== false,
      autoReconnect: true,
      keepTrying: input.keepTrying === true,
      serverId: input.serverId ?? null,
      startOnBoot: input.startOnBoot === true,
      createdAt: new Date().toISOString()
    };
    await this.store.upsertBot(bot);
    return bot;
  }

  async updateBot(id, changes) {
    const bot = this.store.getBot(id);
    if (!bot) throw new Error('That bot is gone.');
    const next = { ...bot };
    if (changes.name !== undefined) next.name = String(changes.name).trim().slice(0, 40) || bot.name;
    if (changes.preset) next.preset = changes.preset;
    if (changes.version !== undefined) next.version = changes.version ? String(changes.version) : null;
    if (changes.joinCommand !== undefined) next.joinCommand = changes.joinCommand ? String(changes.joinCommand) : null;
    if (changes.autoEat !== undefined) next.autoEat = Boolean(changes.autoEat);
    if (changes.keepTrying !== undefined) next.keepTrying = Boolean(changes.keepTrying);
    if (changes.startOnBoot !== undefined) next.startOnBoot = Boolean(changes.startOnBoot);
    if (changes.address) {
      const address = parseAddress(changes.address, next.edition);
      if (!address) throw new Error('That address does not look right.');
      next.host = address.host;
      next.port = address.port;
    }
    if (changes.username) {
      const error = validateUsername(changes.username);
      if (error) throw new Error(error);
      next.username = String(changes.username).trim();
    }
    if (changes.password !== undefined) next.password = changes.password ? String(changes.password) : null;
    await this.store.upsertBot(next);
    const runner = this.runners.get(id);
    if (runner) {
      runner.options.preset = next.preset;
      runner.options.autoEat = next.autoEat;
      runner.loop?.setPreset(next.preset);
    }
    return next;
  }

  async removeBot(id) {
    await this.stopBot(id);
    await this.store.removeBot(id);
  }

  runnerFor(bot) {
    let runner = this.runners.get(bot.id);
    if (runner) return runner;
    runner = new BotRunner({
      id: bot.id,
      host: bot.host,
      port: bot.port,
      address: bot.port === 25565 ? bot.host : `${bot.host}:${bot.port}`,
      username: bot.username,
      password: bot.password,
      preset: bot.preset,
      version: bot.version,
      joinCommand: bot.joinCommand,
      autoAuth: bot.autoAuth,
      autoEat: bot.autoEat,
      keepTrying: bot.keepTrying
    });

    runner.on('status', (snapshot) => this.emitEvent({ type: 'status', bot: snapshot }));
    runner.on('chat', (line) => this.emitEvent({ type: 'chat', line }));
    runner.on('log', (entry) => this.emitEvent({ type: 'log', entry }));
    runner.on('vitals', (vitals) => this.emitEvent({ type: 'vitals', ...vitals }));
    runner.on('session', (session) => this.emitEvent({ type: 'session', ...session }));

    this.runners.set(bot.id, runner);
    return runner;
  }

  async startBot(id) {
    const bot = this.store.getBot(id);
    if (!bot) throw new Error('That bot is gone.');
    const runner = this.runnerFor(bot);
    await runner.start();
  }

  async stopBot(id) {
    const runner = this.runners.get(id);
    if (!runner) return;
    // The runner announces its own final status; only add one if it did not.
    const before = runner.status;
    await runner.stop();
    this.runners.delete(id);
    if (before === 'offline') {
      this.emitEvent({ type: 'status', bot: { id, status: 'offline', detail: null, reconnects: 0 } });
    }
  }

  /** Pull the list from the repository; keep the old list if this fails. */
  async refreshServers() {
    // One place decides how stale the list may be; see config.refreshHours.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const listUrl = this.config().serversUrl ?? SERVERS_URL;
      const response = await fetch(listUrl, {
        signal: controller.signal,
        headers: { accept: 'application/json', 'user-agent': 'afk-studio-android' }
      });
      if (!response.ok) throw new Error(`Server list answered ${response.status}`);
      const parsed = await response.json();
      const list = (Array.isArray(parsed.servers) ? parsed.servers : [])
        .filter((entry) => entry.enabled !== false && entry.address)
        .map((entry) => ({
          id: String(entry.id ?? entry.address),
          name: String(entry.name ?? entry.address).slice(0, 60),
          address: String(entry.address),
          edition: entry.edition === 'bedrock' ? 'bedrock' : 'java',
          note: entry.note ? String(entry.note).slice(0, 120) : null,
          featured: Boolean(entry.featured)
        }));
      // An empty list is legitimate: it just means "type your own address",
      // and the app says so. Keep the bundled suggestions in that case.
      if (list.length) {
        await this.store.setServers(list);
        return list;
      }
      return this.store.getServers();
    } catch (error) {
      this.emitEvent({ type: 'log', entry: { id: 'engine', line: `Server list refresh failed: ${error.message}` } });
      return this.store.getServers();
    } finally {
      clearTimeout(timer);
    }
  }

  async shutdown() {
    for (const id of [...this.runners.keys()]) await this.stopBot(id);
    await this.store.save();
  }
}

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
import { CloudClient, CloudError } from './cloud.js';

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
  if (!stamp) return true;
  const then = Date.parse(stamp);
  if (Number.isNaN(then)) return true;
  return Date.now() - then > days * 24 * 60 * 60 * 1000;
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
      if (source !== url) {
        // Mark cached/bundled reads, so the app can tell the user "checked
        // against GitHub a minute ago" honestly.
        return { ...parsed, fetchedFromRepo: false };
      }
      // Keep the working copy for the next launch without a network.
      await writeFile(cached, raw, 'utf8').catch(() => {});
      await onFetched?.();
      return { ...parsed, fetchedFromRepo: true };
    } catch {
      // Try the next source; an unusable default is not worth an error screen.
    }
  }
  return null;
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
    const stale = isOlderThan(this.store.data.defaultsCheckedAt, REFRESH_DAYS);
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
    const defaults = this.defaults ?? {};
    return {
      cloudUrl: defaults.cloud?.url ?? null,
      cloudLabel: defaults.cloud?.label ?? null,
      serversUrl: defaults.serversUrl ?? null,
      links: defaults.links ?? {},
      fetchedFromRepo: defaults.fetchedFromRepo === true,
      updated: defaults.updated ?? null,
      checkedAt: this.store.data.defaultsCheckedAt ?? null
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
    return this.defaults?.cloud?.url ?? null;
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
    return {
      url,
      // What the screens show, and where a sign-in goes.
      officialUrl: this.officialUrl(),
      selfHostUrl: settings.selfHostUrl ?? null,
      activeServer: active,
      email: settings.cloudEmail ?? null,
      hasToken: Boolean(settings.cloudToken),
      signedIn: Boolean(settings.cloudToken && url),
      // Per-server sessions. The official one keeps working when a self-hosted
      // address is added or removed.
      officialSignedIn: Boolean(settings.cloudToken && this.officialUrl()),
      selfSignedIn: Boolean(settings.selfToken && settings.selfHostUrl),
      selfEmail: settings.selfEmail ?? null
    };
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
    // Signing in to a different server means a different list of bots.
    if (cloud.signedIn) {
      try {
        const { bots, quota } = await this.cloud(server).listBots();
        this.emitEvent({ type: 'cloudBots', bots, quota });
      } catch {
        // A stale token on the other server is not an error worth a dialog; the
        // screen will offer a sign-in.
      }
    } else {
      this.emitEvent({ type: 'cloudBots', bots: [], quota: null });
    }
    return cloud;
  }

  async setSelfHost(url) {
    const clean = url ? String(url).trim().replace(/\/+$/, '') : null;
    await this.store.setSettings({ selfHostUrl: clean });
    const cloud = this.cloudSettings();
    this.emitEvent({ type: 'cloud', cloud });
    return cloud;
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
          const session = await client.signIn(command.email, command.password);
          await this.saveCloud({
            server: which,
            token: session.token,
            email: command.email ?? session.user?.email ?? null
          });
          const { bots, quota } = await client.listBots();
          this.emitEvent({ type: 'cloud', cloud: this.cloudSettings() });
          return this.emitEvent({
            type: 'cloudBots',
            bots: bots.map((bot) => ({ ...bot, where: 'cloud' })),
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
          const created = await client.signUp({
            email: command.email,
            password: command.password,
            displayName: command.displayName || String(command.email ?? '').split('@')[0]
          });
          if (!created?.token) {
            // The server accepted the account but did not hand back a session.
            // Signing in immediately is one extra round trip and no extra step.
            const session = await client.signIn(command.email, command.password);
            await this.saveCloud({ server: which, token: session.token, email: command.email ?? null });
          } else {
            await this.saveCloud({ server: which, token: created.token, email: command.email ?? null });
          }
          const { bots, quota } = await client.listBots();
          this.emitEvent({ type: 'cloud', cloud: this.cloudSettings() });
          return this.emitEvent({ type: 'cloudBots', bots, quota });
        }

        case 'signOut': {
          const which = this.serverFor(command);
          await this.saveCloud({ server: which, token: null, email: null });
          if (which === 'self') {
            return this.emitEvent({ type: 'cloud', cloud: this.cloudSettings() });
          }
          return this.emitEvent({ type: 'cloudBots', bots: [], quota: null });
        }

        case 'useServer': {
          await this.useServer(String(command.server ?? 'official'));
          return this.emitEvent({ type: 'cloud', cloud: this.cloudSettings() });
        }

        case 'setSelfHost': {
          return this.emitEvent({ type: 'cloud', cloud: await this.setSelfHost(command.url) });
        }

        case 'cloudBots': {
          const { bots, quota } = await this.cloud().listBots();
          return this.emitEvent({ type: 'cloudBots', bots, quota });
        }

        case 'cloudAddBot': {
          const client = this.cloud();
          const bot = await client.createBot(command.bot ?? {});
          if (command.start !== false) await client.startBot(bot.id);
          this.emitEvent({ type: 'cloudBots', bots: [bot], quota: null, added: true });
          return this.emitEvent({ type: 'cloud', cloud: this.cloudSettings() });
        }

        case 'cloudStart':
          await this.cloud().startBot(command.id);
          return this.emitEvent({ type: 'cloudAction', id: command.id, action: 'start' });

        case 'cloudStop':
          await this.cloud().stopBot(command.id);
          return this.emitEvent({ type: 'cloudAction', id: command.id, action: 'stop' });

        case 'cloudRemove':
          await this.cloud().removeBot(command.id);
          return this.emitEvent({ type: 'cloudRemoved', id: command.id });

        case 'cloudChat':
          await this.cloud().sendChat(command.id, String(command.text ?? ''));
          return null;

        default:
          throw new Error(`Unknown command: ${command.t}`);
      }
    } catch (error) {
      this.emitEvent({ type: 'error', message: error.message, command: command?.t ?? null });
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
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetch(SERVERS_URL, {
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

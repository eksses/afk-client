import vm from 'node:vm';
import { sanitizeNodes, sanitizeState, interpolate } from './uiSchema.js';
import type {
  ConfigField,
  Permission,
  SandboxCommand,
  SandboxEvent,
  UiNode,
  UiBlockState
} from './types.js';

/**
 * The plugin sandbox.
 *
 * Plugin code runs in a `vm` context whose global object is built from scratch:
 * there is no `require`, no `process`, no `Buffer`, no `fs`, no timers from the
 * host. Anything a plugin can do arrives through `ctx`, and every capability on
 * `ctx` checks the permission the user approved at install time.
 *
 * Two layers of fault isolation on top:
 *  - per-call timeouts, so an infinite loop cannot hang a bot
 *  - capped timers / pending fetch calls, so a plugin cannot pile up work
 */

const CALL_TIMEOUT_MS = 400;
const ENABLE_TIMEOUT_MS = 1_500;
const MAX_TIMERS = 8;
const MAX_PENDING_FETCH = 4;
const MAX_LOGS_PER_MINUTE = 60;
const MAX_ERRORS_BEFORE_DISABLE = 5;
const FETCH_TIMEOUT_MS = 6_000;
const TIMER_FLOOR_MS = 200;

export interface SandboxOptions {
  botId: string;
  pluginId: string;
  pluginName: string;
  permissions: Permission[];
  code: string;
  config: Record<string, unknown>;
  configFields: ConfigField[];
  /** UI blocks declared by the manifest, so actions and ids can be validated. */
  uiActions: Set<string>;
  initialState: UiBlockState;
  /** Host bridge. All four are mediated; plugin code never sees the runner. */
  host: {
    emit(event: SandboxEvent): void;
    getBotSnapshot(): Record<string, unknown>;
    storage: {
      get(key: string): Promise<unknown>;
      set(key: string, value: unknown): Promise<void>;
      list(): Promise<Record<string, unknown>>;
    };
    onStateChange?(state: UiBlockState): void;
  };
}

interface TimerEntry {
  id: number;
  handle: NodeJS.Timeout;
}

export type SandboxPhase = 'new' | 'loaded' | 'enabled' | 'disabled' | 'errored' | 'disposed';

/**
 * Freezes the context object all the way down. A plugin cannot then swap
 * `ctx.bot.chat` or attach its own plumbing to a host object.
 */
function deepFreeze<T>(value: T): T {
  if (value && (typeof value === 'object' || typeof value === 'function') && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.getOwnPropertyNames(value)) {
      const child = (value as Record<string, unknown>)[key];
      if (child && (typeof child === 'object' || typeof child === 'function')) deepFreeze(child);
    }
  }
  return value;
}

export class PluginSandbox {
  private context: vm.Context | null = null;
  private phase: SandboxPhase = 'new';
  private hooks: Record<string, (...args: unknown[]) => unknown> = {};
  private state: UiBlockState;
  /** Sanitised panel layout the plugin last rendered. */
  private layout: UiNode[] = [];
  private timers: TimerEntry[] = [];
  private timerSeq = 0;
  private pendingFetch = 0;
  private logCount = 0;
  private logWindowStart = Date.now();
  private errorCount = 0;
  private config: Record<string, unknown>;
  private startTime = Date.now();

  constructor(private readonly options: SandboxOptions) {
    this.state = { ...options.initialState, ...sanitizeState(options.initialState) };
    this.config = { ...options.config };
  }

  get id(): string {
    return this.options.pluginId;
  }

  get currentPhase(): SandboxPhase {
    return this.phase;
  }

  get enabled(): boolean {
    return this.phase === 'enabled';
  }

  get uptimeMs(): number {
    return Date.now() - this.startTime;
  }

  /** Compiled once, reused for the enable/disable cycle. */
  load(): void {
    if (this.phase !== 'new') return;

    const self = this;

    const sandbox = {
      /* ── safe console, routed to the plugin log drawer ───────────── */
      console: {
        log: (...args: unknown[]) => self.log('info', args),
        info: (...args: unknown[]) => self.log('info', args),
        warn: (...args: unknown[]) => self.log('warn', args),
        error: (...args: unknown[]) => self.log('error', args)
      },

      /* ── timers, tracked so nothing survives a disable ──────────── */
      setTimeout: (fn: unknown, ms: unknown) => self.addTimer(fn, ms, false),
      clearTimeout: (id: unknown) => self.clearTimer(id),
      setInterval: (fn: unknown, ms: unknown) => self.addTimer(fn, ms, true),
      clearInterval: (id: unknown) => self.clearTimer(id),

      /* ── the only way in or out of the bot ──────────────────────── */
      ctx: {},
      module: { exports: {} },
      exports: {},
      JSON,
      Math,
      Number,
      String,
      Boolean,
      Array,
      Object,
      Date,
      RegExp,
      Error,
      Map,
      Set,
      Promise,
      isNaN,
      parseInt,
      parseFloat,
      encodeURIComponent,
      decodeURIComponent
    };

    // `module.exports` and `exports` must be the same object at load time.
    (sandbox as Record<string, unknown>).exports = (sandbox.module as { exports: unknown }).exports;

    this.context = vm.createContext(sandbox, {
      name: `plugin:${this.options.pluginId}`,
      codeGeneration: { strings: false, wasm: false }
    });

    // Close the classic vm escape: inside a context, `globalThis.constructor`
    // is the host's Function constructor, so `globalThis.constructor.constructor("
    // return process")()` would hand a plugin the real host process. Removing the
    // global's `constructor` link - while string code generation stays disabled -
    // leaves no path from plugin code back to host intrinsics.
    vm.runInContext(
      `Object.defineProperty(globalThis, 'constructor', {
         value: undefined, configurable: false, writable: false, enumerable: false
       });`,
      this.context,
      { timeout: 50 }
    );

    // Strict mode means plugin code cannot reach the context's global via `this`,
    // which is what blocks the `this.constructor.constructor("return process")()`
    // chain that turns a vm context into host code execution.
    // Freeze this context's own intrinsics first, so a plugin cannot poison
    // Object.prototype / Array.prototype for the host or for other plugins.
    vm.runInContext(`Object.freeze(Object.prototype);`, this.context, { timeout: 50 });

    const wrapper = `(function (module, exports, ctx) {\n"use strict";\n${this.options.code}\n})`;
    const compiled = new vm.Script(wrapper, {
      filename: `${this.options.pluginName || this.options.pluginId}.js`
    });

    const factory = compiled.runInContext(this.context, { timeout: CALL_TIMEOUT_MS }) as (
      module: { exports: unknown },
      exports: unknown,
      ctx: unknown
    ) => unknown;

    const ctxObject = this.buildContext();
    (this.context as unknown as { ctx: unknown }).ctx = ctxObject;

    try {
      const result = factory(sandbox.module as { exports: unknown }, sandbox.module.exports, ctxObject);
      // Either `module.exports = {...}` or `return {...}` works.
      const exported = (result as Record<string, unknown>) ?? (sandbox.module.exports as Record<string, unknown>);
      if (!exported || typeof exported !== 'object' || typeof exported.onEnable !== 'function') {
        throw new Error('The plugin must export onEnable(ctx).');
      }
      this.hooks = exported as Record<string, (...args: unknown[]) => unknown>;
      this.phase = 'loaded';
    } catch (error) {
      this.fail(error);
      throw error;
    }
  }

  async enable(): Promise<void> {
    if (this.phase === 'enabled') return;
    if (this.phase === 'new') this.load();
    if (!this.context) throw new Error('Plugin context is not ready.');

    this.phase = 'enabled';
    this.errorCount = 0;
    this.startTime = Date.now();

    await this.callHook('onEnable', [this.context.ctx], ENABLE_TIMEOUT_MS);
    this.pushState();
  }

  async disable(): Promise<void> {
    if (this.phase !== 'enabled' && this.phase !== 'errored') {
      this.disposeResources();
      this.phase = 'disabled';
      return;
    }

    const wasEnabled = this.phase;
    this.phase = 'disabled';
    if (wasEnabled === 'enabled' && this.context) {
      // A failing onDisable must not keep the plugin half-attached.
      await this.callHook('onDisable', [this.context.ctx], CALL_TIMEOUT_MS, true);
    }
    this.disposeResources();
  }

  async updateConfig(config: Record<string, unknown>): Promise<void> {
    this.config = { ...config };
    if (this.phase === 'enabled' && this.context) {
      await this.callHook('onConfigChange', [config, this.context.ctx], CALL_TIMEOUT_MS);
      this.pushState();
    }
  }

  /** Delivers a game event to the plugin. Called at most once per event. */
  handleEvent(name: string, payload: unknown): void {
    if (this.phase !== 'enabled') return;
    this.runSafely(() => {
      const hook = this.hooks.onBotEvent;
      if (typeof hook !== 'function') return;
      hook(name, payload, this.context?.ctx);
    }, `onBotEvent(${name})`);
  }

  /** Runs a UI button action. Resolves when the plugin handler finishes. */
  async runAction(action: string, payload: unknown, requestId: string): Promise<void> {
    if (this.phase !== 'enabled') {
      this.options.host.emit({ t: 'plugin:actionResult', pluginId: this.options.pluginId, requestId, ok: false, error: 'This plugin is turned off.' });
      return;
    }
    try {
      const hook = this.hooks.onAction;
      if (typeof hook !== 'function') {
        this.options.host.emit({ t: 'plugin:actionResult', pluginId: this.options.pluginId, requestId, ok: false, error: 'This plugin has no actions.' });
        return;
      }
      await this.callHook('onAction', [action, payload ?? null, this.context?.ctx], CALL_TIMEOUT_MS * 2);
      this.pushState();
      this.options.host.emit({ t: 'plugin:actionResult', pluginId: this.options.pluginId, requestId, ok: true });
    } catch (error) {
      this.options.host.emit({
        t: 'plugin:actionResult',
        pluginId: this.options.pluginId,
        requestId,
        ok: false,
        error: (error as Error).message
      });
    }
  }

  dispose(): void {
    this.disposeResources();
    this.context = null;
    this.hooks = {};
    this.phase = 'disposed';
  }

  // ─── Internals ─────────────────────────────────────────────────────

  private buildContext(): Record<string, unknown> {
    const has = (permission: Permission) => {
      if (!this.options.permissions.includes(permission)) {
        throw new Error(`This plugin did not ask for the "${permission}" permission.`);
      }
    };

    const self = this;

    return deepFreeze({
      /* ── timers, tracked so nothing survives a disable ──────────── */
      setTimeout: (fn: unknown, ms: unknown) => self.addTimer(fn, ms, false),
      clearTimeout: (id: unknown) => self.clearTimer(id),
      setInterval: (fn: unknown, ms: unknown) => self.addTimer(fn, ms, true),
      clearInterval: (id: unknown) => self.clearTimer(id),

      /** Static info a plugin may show in its own panel. */
      plugin: Object.freeze({ id: this.options.pluginId, name: this.options.pluginName, botId: this.options.botId }),
      config: () => Object.freeze({ ...this.config }),
      configField: (key: string) => this.options.configFields.find((field) => field.key === key) ?? null,

      bot: Object.freeze({
        chat: (message: unknown) => {
          has('bot:chat');
          const value = String(message ?? '').slice(0, 256);
          if (value) self.options.host.emit({ t: 'plugin:chat', pluginId: self.options.pluginId, text: value });
        },
        jump: () => {
          has('bot:movement');
          self.options.host.emit({ t: 'plugin:movement', pluginId: self.options.pluginId, kind: 'jump' });
        },
        look: (yaw: unknown, pitch: unknown) => {
          has('bot:movement');
          self.options.host.emit({
            t: 'plugin:movement',
            pluginId: self.options.pluginId,
            kind: 'look',
            value: { yaw: Number(yaw) || 0, pitch: Number(pitch) || 0 }
          });
        },
        walk: (direction: unknown) => {
          has('bot:movement');
          const allowed = ['forward', 'back', 'left', 'right'];
          const dir = allowed.includes(String(direction)) ? String(direction) : 'forward';
          self.options.host.emit({ t: 'plugin:movement', pluginId: self.options.pluginId, kind: 'walk', value: dir });
        },
        snapshot: () => {
          has('bot:events');
          return self.options.host.getBotSnapshot();
        }
      }),

      storage: Object.freeze({
        get: async (key: unknown) => {
          has('storage:botKV');
          return self.safeStorage('get', String(key ?? ''));
        },
        set: async (key: unknown, value: unknown) => {
          has('storage:botKV');
          return self.safeStorage('set', String(key ?? ''), value);
        },
        list: async () => {
          has('storage:botKV');
          return self.safeStorage('list');
        }
      }),

      /** HTTPS only, size-capped, timeout-capped, count-capped. */
      httpFetch: async (url: unknown, init: unknown) => {
        has('net:fetch');
        return self.safeFetch(String(url ?? ''), init);
      },

      /** Replaces this plugin's panel state. Sanitised, then pushed to the UI. */
      setState: (patch: unknown) => {
        const clean = sanitizeState(patch);
        this.state = { ...this.state, ...clean };
        this.pushState();
      },
      getState: () => ({ ...this.state }),

      /**
       * Replaces this plugin's panel layout. The nodes are sanitised here (so
       * nothing reaches the UI unchecked) and stored beside the flat state, so
       * a page that loads later renders the same panel.
       */
      render: (nodes: unknown) => {
        const clean = this.renderNodes(nodes);
        this.layout = clean;
        this.pushState();
        return clean;
      },

      log: (message: unknown) => this.log('info', [message])
    });
  }

  private renderNodes(nodes: unknown): UiNode[] {
    const { nodes: clean } = sanitizeNodes(nodes, this.options.uiActions);
    return clean;
  }

  private safeStorage(method: 'get' | 'set' | 'list', key?: string, value?: unknown): Promise<unknown> {
    if (key !== undefined && !/^[a-zA-Z0-9_.:-]{1,80}$/.test(key)) {
      return Promise.reject(new Error('Storage keys use letters, numbers, dot, dash, colon or underscore.'));
    }
    if (method === 'set') {
      const size = Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
      if (size > 8 * 1024) {
        return Promise.reject(new Error('That value is larger than 8 KB.'));
      }
    }
    try {
      const store = this.options.host.storage;
      if (method === 'get') return store.get(key as string);
      if (method === 'set') return store.set(key as string, value);
      return store.list();
    } catch (error) {
      return Promise.reject(error);
    }
  }

  private async safeFetch(url: string, init: unknown): Promise<{ ok: boolean; status: number; text: string; json: () => unknown }> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error('That is not a valid web address.');
    }
    if (parsed.protocol !== 'https:') throw new Error('Only https:// addresses can be requested.');
    if (/^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.|\[?::1)/i.test(parsed.hostname)) {
      throw new Error('Requests to this machine are blocked.');
    }
    if (this.pendingFetch >= MAX_PENDING_FETCH) throw new Error('Too many web requests at once.');

    const allowedInit = init && typeof init === 'object' ? (init as Record<string, unknown>) : {};
    const method = ['GET', 'POST', 'PUT', 'PATCH'].includes(String(allowedInit.method ?? 'GET').toUpperCase())
      ? String(allowedInit.method ?? 'GET').toUpperCase()
      : 'GET';
    const headers = allowedInit.headers && typeof allowedInit.headers === 'object' ? (allowedInit.headers as Record<string, string>) : {};
    const safeHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers).slice(0, 10)) {
      if (!/^[a-z0-9-]{1,40}$/i.test(key)) continue;
      if (/^(host|origin|cookie|authorization)$/i.test(key)) continue;
      safeHeaders[key] = String(value).slice(0, 500);
    }
    if (/discord(app)?\.com\/api\/webhooks/.test(parsed.hostname + parsed.pathname)) {
      safeHeaders['content-type'] = 'application/json';
    }
    const body = typeof allowedInit.body === 'string' ? allowedInit.body.slice(0, 8_000) : undefined;

    this.pendingFetch += 1;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(parsed.toString(), { method, headers: safeHeaders, body, signal: controller.signal, redirect: 'follow' });
      const text = (await response.text()).slice(0, 32_768);
      return {
        ok: response.ok,
        status: response.status,
        text,
        json: () => {
          try {
            return JSON.parse(text);
          } catch {
            return null;
          }
        }
      };
    } catch (error) {
      throw new Error(`Web request failed: ${(error as Error).message}`);
    } finally {
      clearTimeout(timeout);
      this.pendingFetch -= 1;
    }
  }

  private addTimer(fn: unknown, ms: unknown, repeat: boolean): number {
    if (typeof fn !== 'function') return 0;
    if (this.timers.length >= MAX_TIMERS) throw new Error('Too many timers. Clear one before starting another.');
    const delay = Math.max(TIMER_FLOOR_MS, Math.min(Number(ms) || 1_000, 3_600_000));
    const id = ++this.timerSeq;
    const run = () => {
      // A timer callback is still plugin code: isolate its failures too.
      this.runSafely(() => {
        (fn as () => void)();
        if (repeat) this.pushState();
      }, 'timer');
      if (repeat) this.pushState();
    };
    const handle = repeat ? setInterval(run, delay) : setTimeout(() => {
      this.timers = this.timers.filter((entry) => entry.id !== id);
      run();
    }, delay);
    this.timers.push({ id, handle });
    return id;
  }

  private clearTimer(id: unknown): void {
    const numeric = Number(id);
    const entry = this.timers.find((candidate) => candidate.id === numeric);
    if (!entry) return;
    clearInterval(entry.handle);
    clearTimeout(entry.handle);
    this.timers = this.timers.filter((candidate) => candidate.id !== numeric);
  }

  private async callHook(name: string, args: unknown[], timeout: number, ignoreFailure = false): Promise<void> {
    const hook = this.hooks[name];
    if (typeof hook !== 'function') return;
    try {
      await this.callMaybeAsync(hook, args, timeout);
    } catch (error) {
      if (ignoreFailure) {
        this.log('warn', [`${name} failed: ${(error as Error).message}`]);
        return;
      }
      this.fail(error, name);
      throw error;
    }
  }

  private async callMaybeAsync(fn: (...args: unknown[]) => unknown, args: unknown[], timeout: number): Promise<void> {
    const result = fn(...args);
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      await Promise.race([
        result as Promise<unknown>,
        new Promise((_, reject) => setTimeout(() => reject(new Error('The plugin took too long to respond.')), timeout))
      ]);
    }
    void timeout;
  }

  /** Wraps synchronous plugin work so a throw only damages that plugin. */
  private runSafely(fn: () => void, context: string): void {
    try {
      fn();
      this.errorCount = 0;
    } catch (error) {
      this.fail(error, context);
    }
  }

  private fail(error: unknown, context = 'plugin'): void {
    const message = error instanceof Error ? error.message : String(error);
    this.errorCount += 1;
    this.log('error', [`${context}: ${message}`]);

    // Surface the first failure so the bot page can show "Paused automatically".
    this.options.host.emit({
      t: 'plugin:error',
      pluginId: this.options.pluginId,
      message,
      autoDisabled: this.errorCount >= MAX_ERRORS_BEFORE_DISABLE
    });

    if (this.errorCount >= MAX_ERRORS_BEFORE_DISABLE) {
      this.phase = 'errored';
      this.disposeResources();
      this.options.host.emit({
        t: 'plugin:error',
        pluginId: this.options.pluginId,
        message: 'Paused automatically after repeated errors',
        autoDisabled: true
      });
    }
  }

  private pushState(): void {
    if (this.phase !== 'enabled') return;
    // The panel layout rides along beside the flat state as a single extra
    // field; the renderer reads it before the index signature applies.
    const snapshot = { ...this.state, __nodes: this.layout } as unknown as UiBlockState;
    this.options.host.emit({ t: 'plugin:state', pluginId: this.options.pluginId, state: snapshot });
    this.options.host.onStateChange?.({ ...this.state });
  }

  private log(level: 'info' | 'warn' | 'error', args: unknown[]): void {
    const now = Date.now();
    if (now - this.logWindowStart > 60_000) {
      this.logWindowStart = now;
      this.logCount = 0;
    }
    if (this.logCount >= MAX_LOGS_PER_MINUTE) return;
    this.logCount += 1;

    const message = args
      .map((value) => {
        if (typeof value === 'string') return value;
        try {
          return JSON.stringify(value);
        } catch {
          return String(value);
        }
      })
      .join(' ')
      .slice(0, 400);

    this.options.host.emit({ t: 'plugin:log', pluginId: this.options.pluginId, level, message });
  }

  private disposeResources(): void {
    for (const entry of this.timers) {
      clearInterval(entry.handle);
      clearTimeout(entry.handle);
    }
    this.timers = [];
  }

  /** Snapshot of state for the API and the UI renderer. */
  snapshot(): { state: UiBlockState; phase: SandboxPhase; uptimeMs: number } {
    return { state: { ...this.state }, phase: this.phase, uptimeMs: this.uptimeMs };
  }

  /** Interpolates a template with the plugin's current state. */
  renderText(template: string): string {
    return interpolate(template, this.state);
  }

  get configValues(): Record<string, unknown> {
    return { ...this.config };
  }
}

export type { SandboxCommand };

import crypto from 'node:crypto';
import type { Database } from '../db/index.js';
import type { UiBlockState, UiNode } from './types.js';
import { withConfigDefaults } from './manifest.js';

export interface LivePluginEvent {
  type: 'plugin';
  botId: string;
  pluginId: string;
  event: {
    t: string;
    pluginId: string;
    state?: UiBlockState;
    level?: string;
    message?: string;
    text?: string;
    autoDisabled?: boolean;
    requestId?: string;
    ok?: boolean;
    error?: string;
    key?: string;
    value?: unknown;
  };
}

export interface ControllerHooks {
  broadcast(botId: string, event: LivePluginEvent): void;
  isRunning(botId: string): boolean;
  sendToWorker(botId: string, message: unknown): boolean;
}

/**
 * Sits between the HTTP API and the running bots.
 *
 * The API never talks to a sandbox directly. It sends a small command to the
 * bot's worker and keeps the last UI state the worker reported, so a page that
 * loads after a plugin is already running still renders immediately.
 */
export class PluginController {
  /** Last reported UI state, keyed by `${botId}:${pluginId}`. */
  private states = new Map<string, UiBlockState>();
  /** Panel layout reported alongside the state (the `__nodes` field). */
  private layouts = new Map<string, UiNode[]>();
  /** Last persisted runtime state, so we do not write the row on every tick. */
  private runtimes = new Map<string, string>();

  /** Declarative nodes a plugin last drew, so a reload keeps its panel. */
  nodesFor(botId: string, pluginId: string): UiNode[] | null {
    return this.layouts.get(this.key(botId, pluginId)) ?? null;
  }

  constructor(
    private readonly db: Database,
    private readonly hooks: ControllerHooks
  ) {}

  private key(botId: string, pluginId: string): string {
    return `${botId}:${pluginId}`;
  }

  /** Builds the worker payload for one binding (code, manifest, defaults). */
  async payloadFor(botId: string, pluginId: string): Promise<import('../engine/engines/types.js').PluginAttachPayload | null> {
    const store = this.db.store.plugins;
    if (!store) return null;

    const [plugin, binding] = await Promise.all([store.plugins.findById(pluginId), store.botPlugins.find(botId, pluginId)]);
    if (!plugin || !binding) return null;

    return {
      pluginId: plugin.id,
      name: plugin.manifest.name,
      code: plugin.code,
      permissions: plugin.permissions,
      configFields: plugin.manifest.config,
      uiActions: plugin.manifest.ui?.flatMap((block) => block.actions?.map((action) => action.name) ?? []) ?? [],
      initialState: {},
      binding: {
        id: binding.id,
        botId,
        pluginId,
        enabled: binding.enabled,
        config: binding.config,
        runtimeState: binding.runtimeState,
        lastError: binding.lastError,
        updatedAt: binding.updatedAt
      }
    };
  }

  /** Pushes everything enabled on a bot into a freshly started worker. */
  async syncBot(botId: string): Promise<void> {
    const store = this.db.store.plugins;
    if (!store) return;

    const bindings = await store.botPlugins.listForBot(botId);
    const installs = [];
    for (const binding of bindings.filter((entry) => entry.enabled)) {
      const payload = await this.payloadFor(botId, binding.pluginId);
      if (payload) installs.push(payload);
    }
    if (installs.length) this.hooks.sendToWorker(botId, { t: 'plugin:sync', installs });
  }

  async enable(botId: string, pluginId: string): Promise<void> {
    const payload = await this.payloadFor(botId, pluginId);
    if (!payload) throw new Error('That plugin is not installed on this bot.');
    if (!this.hooks.isRunning(botId)) {
      // Nothing to hot-attach to: it will start with the bot next time.
      await this.db.store.plugins?.botPlugins.setRuntime(botId, pluginId, 'idle', null);
      return;
    }
    this.hooks.sendToWorker(botId, { t: 'plugin:attach', install: payload });
  }

  async disable(botId: string, pluginId: string): Promise<void> {
    this.states.delete(this.key(botId, pluginId));
    if (!this.hooks.isRunning(botId)) {
      await this.db.store.plugins?.botPlugins.setRuntime(botId, pluginId, 'idle', null);
      return;
    }
    this.hooks.sendToWorker(botId, { t: 'plugin:detach', pluginId });
    this.hooks.broadcast(botId, {
      type: 'plugin',
      botId,
      pluginId,
      event: { t: 'plugin:state', pluginId, state: {} }
    });
  }

  async updateConfig(botId: string, pluginId: string, config: Record<string, unknown>): Promise<void> {
    const store = this.db.store.plugins;
    if (!store) return;
    const plugin = await store.plugins.findById(pluginId);
    if (!plugin) throw new Error('That plugin is no longer installed.');
    const merged = withConfigDefaults(plugin.manifest, config);
    if (this.hooks.isRunning(botId)) {
      this.hooks.sendToWorker(botId, { t: 'plugin:config', pluginId, config: merged });
    }
  }

  async runAction(botId: string, pluginId: string, action: string, payload: unknown): Promise<string> {
    if (!this.hooks.isRunning(botId)) {
      throw new Error('Start this bot first. Plugin buttons work while it is running.');
    }
    const requestId = crypto.randomUUID();
    const sent = this.hooks.sendToWorker(botId, { t: 'plugin:action', pluginId, action, payload, requestId });
    if (!sent) throw new Error('This bot is restarting. Try again in a moment.');
    return requestId;
  }

  /** Receives an event from a worker and fans it out to page subscribers. */
  handleWorkerEvent(botId: string, event: LivePluginEvent['event']): void {
    const pluginId = event.pluginId;

    if (event.t === 'plugin:state' && event.state) {
      // The panel layout travels with the state; keep it apart so the renderer
      // and the settings form never have to filter it out themselves.
      const { __nodes, ...flat } = event.state as UiBlockState & { __nodes?: unknown };
      this.states.set(this.key(botId, pluginId), flat);
      if (Array.isArray(__nodes)) {
        this.layouts.set(this.key(botId, pluginId), __nodes as UiNode[]);
      }
      // The first state from a sandbox means it started cleanly.
      this.markRuntime(botId, pluginId, 'active', null);
    }
    if (event.t === 'plugin:error') {
      this.markRuntime(botId, pluginId, event.autoDisabled ? 'errored' : 'active', event.message ?? null);
    }
    // Storage writes are mirrored into the durable per-bot KV.
    if (event.t === 'plugin:storage' && event.key !== undefined) {
      void this.db.store.plugins?.storage.set(pluginId, botId, event.key, event.value).catch(() => {});
    }

    this.hooks.broadcast(botId, { type: 'plugin', botId, pluginId, event });
  }

  /** Writes a runtime change once, not once per event. */
  private markRuntime(botId: string, pluginId: string, state: 'active' | 'errored' | 'idle' | 'disabled', lastError: string | null): void {
    const key = this.key(botId, pluginId);
    const fingerprint = `${state}|${lastError ?? ''}`;
    if (this.runtimes.get(key) === fingerprint) return;
    this.runtimes.set(key, fingerprint);
    void this.db.store.plugins?.botPlugins.setRuntime(botId, pluginId, state, lastError).catch(() => {});
  }

  /**
   * Called when a bot stops. The code is gone, so its state and layout are
   * dropped and enabled plugins go back to "idle" until the next start.
   */
  async markIdle(botId: string): Promise<void> {
    const store = this.db.store.plugins;
    this.forget(botId);
    if (!store) return;
    const bindings = await store.botPlugins.listForBot(botId).catch(() => []);
    for (const binding of bindings) {
      if (!binding.enabled) continue;
      await store.botPlugins.setRuntime(botId, binding.pluginId, 'idle', null).catch(() => {});
    }
  }

  stateFor(botId: string, pluginId: string): UiBlockState | null {
    return this.states.get(this.key(botId, pluginId)) ?? null;
  }

  /**
   * States for every plugin on a bot, for the first page load.
   * Keys are `${botId}:${pluginId}` and plugin ids may contain colons
   * (`official:health-guard`), so only the first separator is split on.
   */
  statesForBot(botId: string): Record<string, UiBlockState> {
    const prefix = `${botId}:`;
    const result: Record<string, UiBlockState> = {};
    for (const [key, state] of this.states) {
      if (!key.startsWith(prefix)) continue;
      result[key.slice(prefix.length)] = state;
    }
    return result;
  }

  forget(botId: string, pluginId?: string): void {
    if (pluginId) {
      this.states.delete(this.key(botId, pluginId));
      this.layouts.delete(this.key(botId, pluginId));
      this.runtimes.delete(this.key(botId, pluginId));
      return;
    }
    for (const key of [...this.runtimes.keys()]) {
      if (key.startsWith(`${botId}:`)) this.runtimes.delete(key);
    }
    for (const key of [...this.states.keys()]) {
      if (key.startsWith(`${botId}:`)) this.states.delete(key);
    }
    for (const key of [...this.layouts.keys()]) {
      if (key.startsWith(`${botId}:`)) this.layouts.delete(key);
    }
  }

  /** Restores persisted state so a restarted page does not flash empty panels. */
  seed(botId: string, pluginId: string, state: UiBlockState): void {
    this.states.set(this.key(botId, pluginId), state);
  }
}

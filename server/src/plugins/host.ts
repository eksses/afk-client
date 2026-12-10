import { PluginSandbox } from './sandbox.js';
import type { BotPluginRecord, ConfigField, Permission, SandboxEvent, UiBlockState } from './types.js';

/**
 * Runs the sandboxes for one bot and nothing else.
 *
 * The host lives inside the bot's own worker thread when isolation is on, so a
 * plugin cannot reach the API process, the database, or another player's bot.
 * It only speaks the small `SandboxEvent` protocol upwards.
 */

export interface HostPluginInstall {
  binding: BotPluginRecord;
  pluginId: string;
  name: string;
  code: string;
  permissions: Permission[];
  configFields: ConfigField[];
  uiActions: Set<string>;
  initialState: UiBlockState;
}

export interface HostOptions {
  botId: string;
  /** Called for every outbound plugin event; the worker forwards it. */
  emit(event: SandboxEvent): void;
  sendChat(text: string): void;
  updateMovement(kind: 'jump' | 'look' | 'walk', value?: unknown): void;
  getBotSnapshot(): Record<string, unknown>;
  storage: {
    get(pluginId: string, key: string): Promise<unknown>;
    set(pluginId: string, key: string, value: unknown): Promise<void>;
    list(pluginId: string): Promise<Record<string, unknown>>;
  };
  log(note: string): void;
}

export class BotPluginHost {
  private sandboxes = new Map<string, PluginSandbox>();
  private plugins = new Map<string, HostPluginInstall>();

  constructor(private readonly options: HostOptions) {}

  /** Attaches and enables a plugin on a running bot. No restart involved. */
  async attach(install: HostPluginInstall): Promise<void> {
    const existing = this.sandboxes.get(install.pluginId);
    if (existing) await this.detach(install.pluginId);

    this.plugins.set(install.pluginId, install);

    const sandbox = new PluginSandbox({
      botId: this.options.botId,
      pluginId: install.pluginId,
      pluginName: install.name,
      permissions: install.permissions,
      code: install.code,
      config: install.binding.config,
      configFields: install.configFields,
      uiActions: install.uiActions,
      initialState: install.initialState,
      host: {
        emit: (event) => this.options.emit(event),
        getBotSnapshot: () => this.options.getBotSnapshot(),
        storage: {
          get: (key) => this.options.storage.get(install.pluginId, key),
          set: (key, value) => this.options.storage.set(install.pluginId, key, value),
          list: () => this.options.storage.list(install.pluginId)
        }
      }
    });

    this.sandboxes.set(install.pluginId, sandbox);
    try {
      sandbox.load();
      await sandbox.enable();
      this.options.log(`Plugin "${install.name}" is on`);
    } catch (error) {
      this.options.emit({
        t: 'plugin:error',
        pluginId: install.pluginId,
        message: (error as Error).message,
        autoDisabled: true
      });
      sandbox.dispose();
      this.sandboxes.delete(install.pluginId);
      this.options.log(`Plugin "${install.name}" could not start: ${(error as Error).message}`);
    }
  }

  /** Disables and unloads a plugin, clearing every timer it created. */
  async detach(pluginId: string): Promise<void> {
    const sandbox = this.sandboxes.get(pluginId);
    if (!sandbox) return;
    await sandbox.disable().catch(() => {});
    sandbox.dispose();
    this.sandboxes.delete(pluginId);
    this.options.log(`Plugin "${this.plugins.get(pluginId)?.name ?? pluginId}" is off`);
  }

  async setEnabled(pluginId: string, enabled: boolean): Promise<void> {
    const install = this.plugins.get(pluginId);
    if (!install) return;
    if (!enabled) {
      await this.detach(pluginId);
      return;
    }
    const sandbox = this.sandboxes.get(pluginId);
    if (sandbox?.enabled) return;
    await this.attach({ ...install, binding: { ...install.binding, enabled: true } });
  }

  async updateConfig(pluginId: string, config: Record<string, unknown>): Promise<void> {
    const install = this.plugins.get(pluginId);
    if (install) install.binding = { ...install.binding, config };
    const sandbox = this.sandboxes.get(pluginId);
    if (!sandbox) return;
    try {
      await sandbox.updateConfig(config);
    } catch (error) {
      this.options.emit({
        t: 'plugin:error',
        pluginId,
        message: (error as Error).message,
        autoDisabled: false
      });
    }
  }

  async runAction(pluginId: string, action: string, payload: unknown, requestId: string): Promise<void> {
    const sandbox = this.sandboxes.get(pluginId);
    if (!sandbox) {
      this.options.emit({
        t: 'plugin:actionResult',
        pluginId,
        requestId,
        ok: false,
        error: 'This plugin is not running on this bot.'
      });
      return;
    }
    await sandbox.runAction(action, payload, requestId);
  }

  /**
   * Fans a game event out to the enabled plugins that asked for it.
   * Chat is delivered once, so a plugin cannot double-count its own reply.
   */
  dispatch(eventName: string, payload: unknown): void {
    for (const [pluginId, sandbox] of this.sandboxes) {
      if (!sandbox.enabled) continue;
      if (eventName === 'chat') {
        const message = (payload as { message?: string } | undefined)?.message;
        const sender = (payload as { sender?: string } | undefined)?.sender;
        // Ignore the bot's own messages to avoid feedback loops.
        if (sender && this.options.getBotSnapshot().username === sender) continue;
        void message;
      }
      sandbox.handleEvent(eventName, payload);
    }
  }

  /** Current UI state for one plugin, used when the page (re)connects. */
  stateOf(pluginId: string): UiBlockState | null {
    const sandbox = this.sandboxes.get(pluginId);
    return sandbox ? sandbox.snapshot().state : null;
  }

  allStates(): Record<string, UiBlockState> {
    const result: Record<string, UiBlockState> = {};
    for (const [pluginId, sandbox] of this.sandboxes) {
      if (sandbox.enabled) result[pluginId] = sandbox.snapshot().state;
    }
    return result;
  }

  async disposeAll(): Promise<void> {
    for (const pluginId of [...this.sandboxes.keys()]) {
      await this.detach(pluginId);
    }
    this.plugins.clear();
  }

  get size(): number {
    return this.sandboxes.size;
  }
}

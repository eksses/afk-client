import { BotPluginHost } from '../plugins/host.js';
import type { SandboxEvent } from '../plugins/types.js';
import type { BotPluginRecord, ConfigField, Permission, UiBlockState } from '../plugins/types.js';
import type { BotEngine, PluginAction, PluginAttachPayload, WorkerInbound } from './engines/types.js';

/**
 * Runs inside the bot's worker thread.
 *
 * It owns the sandboxes for one bot, forwards game events into them, and turns
 * their requests (chat, small movements) into engine calls. The plugin code and
 * the Minecraft connection therefore share one isolation boundary, and the API
 * process only ever sees small JSON messages.
 */
export class WorkerPluginRuntime {
  private host: BotPluginHost | null = null;
  private engine: BotEngine | null = null;
  /** Session copy of plugin KV; the API holds the durable copy. */
  private storage = new Map<string, Map<string, unknown>>();

  constructor(
    private readonly botId: string,
    private readonly forward: (event: SandboxEvent) => void,
    private readonly log: (line: string) => void,
    private readonly persistStorage?: (pluginId: string, key: string, value: unknown) => void
  ) {}

  /** Seeds the session KV from the durable store before plugins attach. */
  seedStorage(pluginId: string, values: Record<string, unknown>): void {
    const bucket = this.storage.get(pluginId) ?? new Map<string, unknown>();
    for (const [key, value] of Object.entries(values)) bucket.set(key, value);
    this.storage.set(pluginId, bucket);
  }

  /** Called once the engine exists, before or after plugins are attached. */
  attachEngine(engine: BotEngine): void {
    this.engine = engine;
    this.ensureHost();
  }

  /**
   * The host does not need a live engine: chat and movement calls simply do
   * nothing until one is attached. Creating it on first use means plugins can
   * be configured while the bot is still connecting.
   */
  private ensureHost(): void {
    if (this.host) return;
    this.host = new BotPluginHost({
      botId: this.botId,
      emit: (event) => {
        // Persist storage writes even while the API is not listening.
        this.forward(event);
      },
      sendChat: (text) => {
        try {
          this.engine?.sendChat(text);
        } catch {
          /* bot went away */
        }
      },
      updateMovement: (kind, value) => {
        const action = this.toAction(kind, value);
        if (action) this.engine?.applyPluginAction(action);
      },
      getBotSnapshot: () => {
        try {
          return this.engine?.pluginSnapshot() ?? { online: false };
        } catch {
          return { online: false };
        }
      },
      storage: {
        get: async (pluginId, key) => this.storage.get(pluginId)?.get(key) ?? null,
        set: async (pluginId, key, value) => {
          const bucket = this.storage.get(pluginId) ?? new Map<string, unknown>();
          bucket.set(key, value);
          this.storage.set(pluginId, bucket);
          // Mirror to the API process so the value survives a reconnect.
          this.persistStorage?.(pluginId, key, value);
        },
        list: async (pluginId) => Object.fromEntries(this.storage.get(pluginId) ?? new Map())
      },
      log: (note) => this.log(note)
    });
  }

  private toAction(kind: string, value: unknown): PluginAction | null {
    if (kind === 'jump') return { kind: 'jump' };
    if (kind === 'look') {
      const raw = (value ?? {}) as { yaw?: number; pitch?: number };
      return { kind: 'look', yaw: Number(raw.yaw) || 0, pitch: Number(raw.pitch) || 0 };
    }
    if (kind === 'walk') {
      const direction = ['forward', 'back', 'left', 'right'].includes(String(value))
        ? (String(value) as PluginAction extends { direction: infer D } ? D & string : never)
        : 'forward';
      return { kind: 'walk', direction };
    }
    return null;
  }

  async sync(installs: PluginAttachPayload[]): Promise<void> {
    if (!this.host) return;
    for (const install of installs) {
      await this.attach(install);
    }
  }

  async attach(payload: PluginAttachPayload): Promise<void> {
    this.ensureHost();
    if (!this.host) return;
    await this.host.attach({
      pluginId: payload.pluginId,
      name: payload.name,
      code: payload.code,
      permissions: payload.permissions as Permission[],
      configFields: payload.configFields as ConfigField[],
      uiActions: new Set(payload.uiActions),
      initialState: payload.initialState as UiBlockState,
      binding: {
        ...payload.binding,
        runtimeState: payload.binding.runtimeState as BotPluginRecord['runtimeState']
      } as BotPluginRecord
    });
  }

  async detach(pluginId: string): Promise<void> {
    await this.host?.detach(pluginId);
  }

  async setEnabled(pluginId: string, enabled: boolean): Promise<void> {
    await this.host?.setEnabled(pluginId, enabled);
  }

  async updateConfig(pluginId: string, config: Record<string, unknown>): Promise<void> {
    await this.host?.updateConfig(pluginId, config);
  }

  async runAction(pluginId: string, action: string, payload: unknown, requestId: string): Promise<void> {
    await this.host?.runAction(pluginId, action, payload, requestId);
  }

  dispatch(name: string, payload: unknown): void {
    this.host?.dispatch(name, payload);
  }

  /**
   * Runs one plugin control message. Shared by the worker entry point and the
   * in-process path so both behave identically.
   */
  async apply(message: WorkerInbound): Promise<void> {
    switch (message.t) {
      case 'plugin:sync':
        for (const install of message.installs) await this.attach(install);
        break;
      case 'plugin:attach':
        await this.attach(message.install);
        break;
      case 'plugin:detach':
        await this.detach(message.pluginId);
        break;
      case 'plugin:config':
        await this.updateConfig(message.pluginId, message.config);
        break;
      case 'plugin:action':
        await this.runAction(message.pluginId, message.action, message.payload, message.requestId);
        break;
      default:
        break;
    }
  }

  states(): Record<string, UiBlockState> {
    return this.host?.allStates() ?? {};
  }

  async dispose(): Promise<void> {
    await this.host?.disposeAll();
  }
}

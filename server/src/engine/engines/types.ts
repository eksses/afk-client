import type { AfkPreset, BotStatus, ChatLine } from '../../types.js';

/** Everything the runner must tell the outside world. */
export interface EngineEvents {
  onStatus(status: BotStatus, detail: string | null): void;
  onChat(line: ChatLine): void;
  onVitals(vitals: { health: number | null; food: number | null; position: { x: number; y: number; z: number } | null; playersOnline: number }): void;
  onSession(kind: 'joined' | 'left' | 'kicked' | 'error' | 'reconnect', message: string): void;
  onGameOver(reason: string, canReconnect: boolean): void;
  onLog(line: string): void;
  /**
   * Phase 2: game events forwarded to the plugin sandboxes of this bot.
   * Optional so the engine keeps working with no plugins installed.
   */
  onPluginEvent?(name: string, payload: unknown): void;
}

export interface EngineConfig {
  botId: string;
  host: string;
  port: number;
  username: string;
  edition: 'java' | 'bedrock';
  version: string | null;
  authType: 'offline' | 'microsoft' | 'xbox';
  password: string | null;
  joinCommand: string | null;
  proxyUrl: string | null;
  afkPreset: AfkPreset;
  autoEat: boolean;
  autoAuth: boolean;
  autoReconnect: boolean;
}

/**
 * What a plugin is allowed to move or read on the live bot.
 * Deliberately tiny: no inventory, no entity list, no protocol client.
 */
export type PluginAction =
  | { kind: 'jump' }
  | { kind: 'look'; yaw: number; pitch: number }
  | { kind: 'walk'; direction: 'forward' | 'back' | 'left' | 'right' };

export interface BotEngine {
  readonly kind: 'java' | 'bedrock';
  start(): Promise<void>;
  stop(): Promise<void>;
  sendChat(text: string): void;
  setAfkPreset(preset: AfkPreset): void;
  isOnline(): boolean;
  /** Phase 2: the only movement a plugin can cause. */
  applyPluginAction(action: PluginAction): void;
  /** Phase 2: a read-only view for plugin logic and UI. */
  pluginSnapshot(): Record<string, unknown>;
}

/**
 * Messages exchanged with an isolated bot worker.
 * Kept tiny on purpose: worker_threads structured-clones these.
 */
export type WorkerInbound =
  | { t: 'start'; config: EngineConfig }
  | { t: 'stop' }
  | { t: 'chat'; text: string }
  | { t: 'preset'; preset: AfkPreset }
  // Phase 2 plugin control, all live
  | { t: 'plugin:attach'; install: PluginAttachPayload }
  | { t: 'plugin:detach'; pluginId: string }
  | { t: 'plugin:config'; pluginId: string; config: Record<string, unknown> }
  | { t: 'plugin:action'; pluginId: string; action: string; payload?: unknown; requestId: string }
  | { t: 'plugin:sync'; installs: PluginAttachPayload[] };

/** Structured-cloneable form of a plugin binding for worker transport. */
export interface PluginAttachPayload {
  pluginId: string;
  name: string;
  code: string;
  permissions: string[];
  configFields: unknown[];
  uiActions: string[];
  initialState: Record<string, string | number | boolean | null>;
  binding: {
    id: string;
    botId: string;
    pluginId: string;
    enabled: boolean;
    config: Record<string, unknown>;
    runtimeState: string;
    lastError: string | null;
    updatedAt: string;
  };
}

export type WorkerOutbound =
  | { t: 'status'; status: BotStatus; detail: string | null }
  | { t: 'chat'; line: ChatLine }
  | { t: 'vitals'; health: number | null; food: number | null; position: { x: number; y: number; z: number } | null; playersOnline: number }
  | { t: 'session'; kind: 'joined' | 'left' | 'kicked' | 'error' | 'reconnect'; message: string }
  | { t: 'gameover'; reason: string; canReconnect: boolean }
  | { t: 'log'; line: string }
  /** Phase 2 plugin events, forwarded verbatim to the API process. */
  | { t: 'plugin'; event: unknown };

import type { AfkPreset, BotStatus, ChatLine } from '../../types.js';

/** Everything the runner must tell the outside world. */
export interface EngineEvents {
  onStatus(status: BotStatus, detail: string | null): void;
  onChat(line: ChatLine): void;
  onVitals(vitals: { health: number | null; food: number | null; position: { x: number; y: number; z: number } | null; playersOnline: number }): void;
  onSession(kind: 'joined' | 'left' | 'kicked' | 'error' | 'reconnect', message: string): void;
  onGameOver(reason: string, canReconnect: boolean): void;
  onLog(line: string): void;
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

export interface BotEngine {
  readonly kind: 'java' | 'bedrock';
  start(): Promise<void>;
  stop(): Promise<void>;
  sendChat(text: string): void;
  setAfkPreset(preset: AfkPreset): void;
  isOnline(): boolean;
}

/**
 * Messages exchanged with an isolated bot worker.
 * Kept tiny on purpose: worker_threads structured-clones these.
 */
export type WorkerInbound =
  | { t: 'start'; config: EngineConfig }
  | { t: 'stop' }
  | { t: 'chat'; text: string }
  | { t: 'preset'; preset: AfkPreset };

export type WorkerOutbound =
  | { t: 'status'; status: BotStatus; detail: string | null }
  | { t: 'chat'; line: ChatLine }
  | { t: 'vitals'; health: number | null; food: number | null; position: { x: number; y: number; z: number } | null; playersOnline: number }
  | { t: 'session'; kind: 'joined' | 'left' | 'kicked' | 'error' | 'reconnect'; message: string }
  | { t: 'gameover'; reason: string; canReconnect: boolean }
  | { t: 'log'; line: string };

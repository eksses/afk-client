import { Worker } from 'node:worker_threads';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AfkPreset, BotLiveState, BotRecord, ChatLine, EngineEvent } from '../types.js';
import { config } from '../config.js';
import { decryptSecret } from '../lib/secrets.js';
import { BedrockEngine } from './engines/bedrockEngine.js';
import { JavaEngine } from './engines/javaEngine.js';
import type { BotEngine, EngineConfig, WorkerInbound, WorkerOutbound } from './engines/types.js';
import type { WorkerPluginRuntime } from './pluginRuntime.js';
import type { SandboxEvent } from '../plugins/types.js';

export interface RunnerHooks {
  onEvent(botId: string, event: EngineEvent): void;
  onLog(botId: string, line: string): void;
  /** Called once a second while a cloud bot is online, for quota metering. */
  onCloudTick(botId: string, userId: string): void;
  onStopped(botId: string, reason: string): void;
  /** Phase 2: a plugin event from this bot's sandbox host. */
  onPluginEvent?(botId: string, event: SandboxEvent): void;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * Locates the worker entry point for both builds:
 *   compiled:  dist/engine/botWorker.js
 *   dev (tsx): src/engine/botWorker.ts  -> loaded with the tsx loader
 */
function resolveWorker(): { file: string; execArgv: string[] } {
  const compiled = path.join(HERE, 'botWorker.js');
  if (existsSync(compiled)) return { file: compiled, execArgv: [] };
  return { file: path.join(HERE, 'botWorker.ts'), execArgv: ['--import', 'tsx'] };
}

/**
 * Owns exactly one live Minecraft session: connect, reconnect with backoff,
 * forward chat/vitals, and shut down cleanly.
 */
export class BotRunner {
  readonly live: BotLiveState;
  private engine: BotEngine | null = null;
  private worker: Worker | null = null;
  private stopped = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private cloudMeter: NodeJS.Timeout | null = null;
  private attempt = 0;
  private readonly logRing: string[] = [];
  /** Set by the manager in in-process mode; the worker owns its own copy. */
  private runtime: WorkerPluginRuntime | null = null;

  constructor(
    private readonly record: BotRecord,
    private readonly hooks: RunnerHooks
  ) {
    this.live = {
      status: 'connecting',
      detail: null,
      health: null,
      food: null,
      position: null,
      playersOnline: 0,
      sessionStartedAt: null,
      reconnects: 0
    };
  }

  private engineConfig(): EngineConfig {
    return {
      botId: this.record.id,
      host: this.record.host,
      port: this.record.port,
      username: this.record.username,
      edition: this.record.edition,
      version: this.record.version,
      authType: this.record.authType,
      password: decryptSecret(this.record.passwordEnc),
      joinCommand: this.record.joinCommand,
      proxyUrl: this.record.proxyUrl,
      afkPreset: this.record.afkPreset,
      autoEat: this.record.autoEat,
      autoAuth: this.record.autoAuth,
      autoReconnect: this.record.autoReconnect
    };
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.emit({ type: 'status', status: 'connecting', detail: 'Starting up' });

    if (config.engine.isolateWorkers) {
      this.startWorker();
    } else {
      const cfg = this.engineConfig();
      this.engine =
        cfg.edition === 'bedrock'
          ? new BedrockEngine(cfg, this.engineEvents())
          : new JavaEngine(cfg, this.engineEvents());
      await this.engine.start();
    }

    // Meter cloud uptime for the free-tier quota.
    this.cloudMeter = setInterval(() => {
      if (this.live.status === 'online' && this.record.runMode === 'cloud') {
        this.hooks.onCloudTick(this.record.id, this.record.userId);
      }
    }, 60_000);
  }

  private startWorker(): void {
    const { file, execArgv } = resolveWorker();
    let worker: Worker;
    try {
      worker = new Worker(file, {
        resourceLimits: { maxOldGenerationSizeMb: config.engine.memoryLimitMb },
        execArgv,
        stdout: false,
        stderr: false
      });
    } catch (error) {
      // Never let isolation problems stop the bot from running.
      this.log(`Isolation unavailable (${(error as Error).message}), running in-process`);
      const cfg = this.engineConfig();
      this.engine =
        cfg.edition === 'bedrock'
          ? new BedrockEngine(cfg, this.engineEvents())
          : new JavaEngine(cfg, this.engineEvents());
      void this.engine.start();
      return;
    }
    this.worker = worker;

    worker.on('message', (message: WorkerOutbound) => this.handleWorkerMessage(message));
    worker.on('error', (error) => {
      // A protocol bug in the game library is contained to this one worker.
      this.log(`Bot process crashed: ${error.message}`);
      this.scheduleReconnect(error.message);
    });
    worker.on('exit', (code) => {
      if (!this.stopped && code !== 0) {
        this.hooks.onLog(this.record.id, `Worker exited with code ${code}`);
        this.hooks.onStopped(this.record.id, `worker-exit-${code}`);
      }
    });

    worker.postMessage({ t: 'start', config: this.engineConfig() });
  }

  private handleWorkerMessage(message: WorkerOutbound): void {
    switch (message.t) {
      case 'status':
        this.updateStatus(message.status, message.detail);
        break;
      case 'chat':
        this.hooks.onEvent(this.record.id, { type: 'chat', line: message.line });
        break;
      case 'vitals':
        this.updateVitals(message.health, message.food, message.position, message.playersOnline);
        break;
      case 'session':
        this.hooks.onEvent(this.record.id, { type: 'session', kind: message.kind, message: message.message });
        break;
      case 'gameover':
        this.scheduleReconnect(message.reason);
        break;
      case 'log':
        this.log(message.line);
        break;
      case 'plugin':
        this.hooks.onPluginEvent?.(this.record.id, message.event as SandboxEvent);
        break;
    }
  }

  private engineEvents() {
    return {
      onStatus: (status: BotLiveState['status'], detail: string | null) => this.updateStatus(status, detail),
      onChat: (line: ChatLine) => this.hooks.onEvent(this.record.id, { type: 'chat', line }),
      onVitals: (v: { health: number | null; food: number | null; position: { x: number; y: number; z: number } | null; playersOnline: number }) =>
        this.updateVitals(v.health, v.food, v.position, v.playersOnline),
      onSession: (kind: 'joined' | 'left' | 'kicked' | 'error' | 'reconnect', message: string) =>
        this.hooks.onEvent(this.record.id, { type: 'session', kind, message }),
      onGameOver: (reason: string, canReconnect: boolean) => {
        if (canReconnect) this.scheduleReconnect(reason);
      },
      onLog: (line: string) => this.log(line),
      // Game events reach the in-process sandboxes directly.
      onPluginEvent: (name: string, payload: unknown) => this.runtime?.dispatch(name, payload)
    };
  }

  private updateStatus(status: BotLiveState['status'], detail: string | null): void {
    this.live.status = status;
    this.live.detail = detail;
    if (status === 'online') {
      if (!this.live.sessionStartedAt) this.live.sessionStartedAt = new Date().toISOString();
      this.attempt = 0;
    }
    if (status === 'offline') this.live.sessionStartedAt = null;
    this.emit({ type: 'status', status, detail });
  }

  private updateVitals(
    health: number | null,
    food: number | null,
    position: { x: number; y: number; z: number } | null,
    playersOnline: number
  ): void {
    this.live.health = health;
    this.live.food = food;
    this.live.position = position;
    this.live.playersOnline = playersOnline;
    this.emit({ type: 'vitals', health, food, position, playersOnline });
  }

  private emit(event: EngineEvent): void {
    this.hooks.onEvent(this.record.id, event);
  }

  private log(line: string): void {
    this.logRing.push(line);
    if (this.logRing.length > 200) this.logRing.shift();
    this.hooks.onLog(this.record.id, line);
  }

  recentLogs(): string[] {
    return [...this.logRing];
  }

  private scheduleReconnect(_reason: string): void {
    if (this.stopped || !this.record.autoReconnect) {
      this.updateStatus('needs_attention', 'Stopped. Click Start to try again.');
      this.hooks.onStopped(this.record.id, 'no-reconnect');
      return;
    }
    if (this.reconnectTimer) return;

    this.attempt += 1;
    this.live.reconnects = this.attempt;
    // Exponential backoff: 5s, 10s, 20s, 40s, capped at 60s, with jitter.
    const base = Math.min(60_000, 5_000 * 2 ** (this.attempt - 1));
    const delay = Math.round(base * (0.85 + Math.random() * 0.3));
    const detail = `Waiting ${Math.round(delay / 1000)}s before trying again (attempt ${this.attempt})`;
    this.updateStatus('reconnecting', detail);
    this.emit({ type: 'session', kind: 'reconnect', message: detail });

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.restartEngine().catch((error) => {
        this.log(`Reconnect failed: ${(error as Error).message}`);
        this.scheduleReconnect((error as Error).message);
      });
    }, delay);
  }

  private async restartEngine(): Promise<void> {
    if (this.stopped) return;
    this.log(`Reconnecting (attempt ${this.attempt})`);
    if (config.engine.isolateWorkers) {
      this.worker?.terminate().catch(() => {});
      this.worker = null;
      this.startWorker();
    } else {
      await this.engine?.stop().catch(() => {});
      const cfg = this.engineConfig();
      this.engine = cfg.edition === 'bedrock' ? new BedrockEngine(cfg, this.engineEvents()) : new JavaEngine(cfg, this.engineEvents());
      await this.engine.start();
    }
  }

  sendChat(text: string): void {
    if (this.worker) this.worker.postMessage({ t: 'chat', text });
    else this.engine?.sendChat(text);
  }

  /** In-process plugin host (only used when worker isolation is off). */
  usePluginRuntime(runtime: WorkerPluginRuntime): void {
    this.runtime = runtime;
  }

  /** Sends one plugin control message to whichever side owns the sandboxes. */
  pluginCommand(message: WorkerInbound): boolean {
    if (this.worker) {
      this.worker.postMessage(message);
      return true;
    }
    if (this.runtime) {
      void this.runtime.apply(message).catch((error) => {
        this.hooks.onLog(this.record.id, `Plugin command failed: ${(error as Error).message}`);
      });
      return true;
    }
    return false;
  }

  setPreset(preset: AfkPreset): void {
    if (this.worker) this.worker.postMessage({ t: 'preset', preset });
    else this.engine?.setAfkPreset(preset);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.cloudMeter) clearInterval(this.cloudMeter);
    this.reconnectTimer = null;
    this.cloudMeter = null;

    if (this.worker) {
      this.worker.postMessage({ t: 'stop' });
      const worker = this.worker;
      this.worker = null;
      setTimeout(() => worker.terminate().catch(() => {}), 1_500);
    }
    await this.engine?.stop().catch(() => {});
    this.engine = null;
    await this.runtime?.dispose().catch(() => {});
    this.runtime = null;
    this.updateStatus('offline', 'Stopped by you');
  }
}

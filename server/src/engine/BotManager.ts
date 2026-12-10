import { BotRunner, type RunnerHooks } from './BotRunner.js';
import { friendlyNetworkError } from '../lib/friendly.js';
import type { AfkPreset, BotLiveState, BotRecord, ChatLine, EngineEvent } from '../types.js';

import type { Database } from '../db/index.js';
import { notifyKick } from '../services/alerts.js';
import { PluginController } from '../plugins/controller.js';
import { WorkerPluginRuntime } from './pluginRuntime.js';
import { config } from '../config.js';

export interface EngineSubscriber {
  (botId: string, event: EngineEvent | { type: 'log'; line: string }): void;
  (botId: string, event: { type: 'live'; live: BotLiveState }): void;
}

/**
 * Keeps track of every live session in this process and fans out events to
 * WebSocket subscribers. Also enforces the local bot count cap.
 */
export class BotManager {
  private runners = new Map<string, BotRunner>();
  private logs = new Map<string, string[]>();
  private subscribers = new Set<EngineSubscriber>();
  private records = new Map<string, BotRecord>();
  private statusTimer = new Map<string, NodeJS.Timeout>();
  private db: Database | null = null;
  /** Phase 2: bridges the API to the plugin sandboxes inside each bot. */
  readonly plugins: PluginController | null = null;

  /**
   * Gives the manager a history store so chat survives a reload. The plugin
   * controller is created here because it needs the same database.
   */
  attachDatabase(db: Database): void {
    this.db = db;
    (this as { plugins: PluginController | null }).plugins = new PluginController(db, {
      broadcast: (botId, event) => this.broadcast(botId, event as unknown as EngineEvent),
      isRunning: (botId) => this.isRunning(botId),
      sendToWorker: (botId, message) => {
        const runner = this.runners.get(botId);
        if (!runner) return false;
        return runner.pluginCommand(message as Parameters<BotRunner['pluginCommand']>[0]);
      }
    });
  }

  private get pluginController(): PluginController | null {
    return this.plugins;
  }

  subscribe(fn: EngineSubscriber): () => void {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  private broadcast(botId: string, event: EngineEvent | { type: 'log'; line: string } | { type: 'live'; live: BotLiveState }): void {
    for (const fn of this.subscribers) {
      try {
        fn(botId, event as EngineEvent);
      } catch {
        /* a broken socket must not break the engine */
      }
    }
  }

  isRunning(botId: string): boolean {
    return this.runners.has(botId);
  }

  getLive(botId: string): BotLiveState | null {
    return this.runners.get(botId)?.live ?? null;
  }

  runningCount(): number {
    return this.runners.size;
  }

  /** Every bot this process has started, so usage metering can find owners. */
  lastKnownBots(): BotRecord[] {
    return [...this.records.values()];
  }

  async start(record: BotRecord): Promise<BotLiveState> {
    if (this.runners.has(record.id)) return this.runners.get(record.id)!.live;

    const hooks: RunnerHooks = {
      onEvent: (botId, event) => {
        // Persist what matters, without hammering the database.
        if (event.type === 'chat') {
          this.db?.history.appendChat(event.line).catch(() => {});
        }
        if (event.type === 'session') {
          const record = this.records.get(botId);
          if (record && (event.kind === 'kicked' || event.kind === 'error') && this.db) {
            void notifyKick(this.db, record, event.message);
          }
          if (record) {
            this.db?.history
              .appendEvent({
                id: crypto.randomUUID(),
                botId,
                userId: record.userId,
                kind: event.kind,
                message: event.message,
                createdAt: new Date().toISOString()
              })
              .catch(() => {});
          }
        }
        if (event.type === 'status') {
          const record = this.records.get(botId);
          if (record) {
            // Debounce: only settled states are written to the bot row.
            const pending = this.statusTimer.get(botId);
            if (pending) clearTimeout(pending);
            this.statusTimer.set(
              botId,
              setTimeout(() => {
                this.statusTimer.delete(botId);
                const live = this.runners.get(botId)?.live;
                if (!live) return;
                this.db?.store.bots
                  .update(botId, {
                    status: live.status,
                    statusDetail: live.detail,
                    lastSeenAt: live.status === 'online' ? new Date().toISOString() : undefined
                  })
                  .catch(() => {});
              }, 800)
            );
          }
        }
        if (event.type === 'status') {
          const runner = this.runners.get(botId);
          if (runner) this.broadcast(botId, { type: 'live', live: runner.live });
        }
        if (event.type === 'vitals') {
          const runner = this.runners.get(botId);
          if (runner) this.broadcast(botId, { type: 'live', live: runner.live });
        }
        this.broadcast(botId, event);
      },
      onLog: (botId, line) => {
        const ring = this.logs.get(botId) ?? [];
        ring.push(`${new Date().toISOString()} ${line}`);
        if (ring.length > 300) ring.shift();
        this.logs.set(botId, ring);
        this.broadcast(botId, { type: 'log', line });
      },
      onCloudTick: () => {
        /* minute metering happens in usageMeter on a single shared timer */
      },
      onStopped: (botId) => {
        const runner = this.runners.get(botId);
        if (runner && runner.live.status === 'offline') {
          this.runners.delete(botId);
        }
      },
      onPluginEvent: (botId, event) => {
        this.pluginController?.handleWorkerEvent(botId, event as unknown as Parameters<PluginController['handleWorkerEvent']>[1]);
      }
    };

    const runner = new BotRunner(record, hooks);
    this.runners.set(record.id, runner);
    this.records.set(record.id, record);
    this.logs.set(record.id, []);

    // Without worker isolation the sandboxes live in this process instead.
    if (!config.engine.isolateWorkers) {
      const runtime = new WorkerPluginRuntime(
        record.id,
        (event) => hooks.onPluginEvent?.(record.id, event),
        (line) => hooks.onLog(record.id, line),
        (pluginId, key, value) => {
          void this.db?.store.plugins?.storage.set(pluginId, record.id, key, value).catch(() => {});
        }
      );
      await this.seedPluginStorage(runtime, record.id);
      runner.usePluginRuntime(runtime);
    }

    try {
      await runner.start();
    } catch (error) {
      hooks.onLog(record.id, `Could not start: ${(error as Error).message}`);
      this.broadcast(record.id, {
        type: 'status',
        status: 'needs_attention',
        detail: friendlyNetworkError(error)
      });
      this.runners.delete(record.id);
      throw error;
    }

    // Push the plugins that were enabled when the bot was last stopped.
    await this.pluginController?.syncBot(record.id).catch(() => {});

    return runner.live;
  }

  /** Pre-loads durable per-bot KV so plugins see last session's values. */
  private async seedPluginStorage(runtime: WorkerPluginRuntime, botId: string): Promise<void> {
    const store = this.db?.store.plugins;
    if (!store) return;
    const bindings = await store.botPlugins.listForBot(botId).catch(() => []);
    for (const binding of bindings) {
      const values = await store.storage.list(binding.pluginId, botId).catch(() => ({}));
      if (Object.keys(values).length) runtime.seedStorage(binding.pluginId, values);
    }
  }

  async stop(botId: string): Promise<void> {
    const runner = this.runners.get(botId);
    if (!runner) return;
    await runner.stop();
    this.runners.delete(botId);
    this.records.delete(botId);
    // Plugins are no longer running; leave an honest runtime state behind.
    await this.pluginController?.markIdle(botId).catch(() => {});
    const pending = this.statusTimer.get(botId);
    if (pending) clearTimeout(pending);
    this.statusTimer.delete(botId);
  }

  /** Drops cached plugin UI state when a bot is removed entirely. */
  forgetPlugins(botId: string): void {
    this.pluginController?.forget(botId);
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.runners.keys()].map((id) => this.stop(id)));
  }

  sendChat(botId: string, text: string): ChatLine | null {
    const runner = this.runners.get(botId);
    if (!runner) return null;
    runner.sendChat(text);
    return null;
  }

  setPreset(botId: string, preset: AfkPreset): boolean {
    const runner = this.runners.get(botId);
    if (!runner) return false;
    runner.setPreset(preset);
    return true;
  }

  recentLogs(botId: string): string[] {
    return [...(this.logs.get(botId) ?? [])];
  }
}

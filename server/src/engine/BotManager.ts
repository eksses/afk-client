import { BotRunner, type RunnerHooks } from './BotRunner.js';
import { friendlyNetworkError } from '../lib/friendly.js';
import type { AfkPreset, BotLiveState, BotRecord, ChatLine, EngineEvent } from '../types.js';

import type { Database } from '../db/index.js';
import { notifyKick } from '../services/alerts.js';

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

  /** Gives the manager a history store so chat survives a reload. */
  attachDatabase(db: Database): void {
    this.db = db;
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
      }
    };

    const runner = new BotRunner(record, hooks);
    this.runners.set(record.id, runner);
    this.records.set(record.id, record);
    this.logs.set(record.id, []);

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

    return runner.live;
  }

  async stop(botId: string): Promise<void> {
    const runner = this.runners.get(botId);
    if (!runner) return;
    await runner.stop();
    this.runners.delete(botId);
    this.records.delete(botId);
    const pending = this.statusTimer.get(botId);
    if (pending) clearTimeout(pending);
    this.statusTimer.delete(botId);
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

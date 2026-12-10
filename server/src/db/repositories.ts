import type {
  BotRecord,
  ChatLine,
  DbInfo,
  Plan,
  SessionEvent,
  SubscriptionRecord,
  UserRecord
} from '../types.js';

export interface UsageRow {
  userId: string;
  botId: string;
  mode: 'pc' | 'cloud';
  minutes: number;
  day: string;
}

/**
 * Everything the API needs from the relational store.
 * Implemented by `SqlStore`, which runs unchanged on SQLite (local mode)
 * and PostgreSQL (cloud mode).
 */
export interface IDataStore {
  users: {
    create(input: { id: string; email: string; displayName: string; passwordHash: string }): Promise<UserRecord>;
    findByEmail(email: string): Promise<UserRecord | null>;
    findById(id: string): Promise<UserRecord | null>;
    setPlan(id: string, plan: Plan, licenseKey: string | null): Promise<void>;
    setPassword(id: string, passwordHash: string): Promise<void>;
    setDisplayName(id: string, displayName: string): Promise<void>;
  };
  bots: {
    listForUser(userId: string): Promise<BotRecord[]>;
    findById(id: string): Promise<BotRecord | null>;
    create(record: BotRecord): Promise<BotRecord>;
    update(id: string, patch: Partial<BotRecord>): Promise<BotRecord | null>;
    remove(id: string): Promise<void>;
    countByMode(userId: string, mode: BotRecord['runMode']): Promise<number>;
  };
  subscriptions: {
    create(record: SubscriptionRecord): Promise<void>;
    latestForUser(userId: string): Promise<SubscriptionRecord | null>;
    listForUser(userId: string): Promise<SubscriptionRecord[]>;
  };
  usage: {
    add(userId: string, botId: string, mode: 'pc' | 'cloud', minutes: number, day: string): Promise<void>;
    minutesOnDay(userId: string, mode: 'pc' | 'cloud', day: string): Promise<number>;
  };
  settings: {
    get(userId: string, key: string): Promise<string | null>;
    set(userId: string, key: string, value: string): Promise<void>;
    all(userId: string): Promise<Record<string, string>>;
  };
  /** Phase 2: plugins, repositories, bot bindings and scoped KV storage. */
  plugins?: import('./pluginStore.js').PluginStore;
  close(): Promise<void>;
  info: DbInfo;
}

/** Chat + session history lives in MongoDB in cloud mode, SQLite locally. */
export interface IHistoryStore {
  appendChat(line: ChatLine): Promise<void>;
  listChat(botId: string, limit: number, before?: string): Promise<ChatLine[]>;
  clearChat(botId: string): Promise<void>;
  appendEvent(event: SessionEvent): Promise<void>;
  listEvents(botId: string, limit: number): Promise<SessionEvent[]>;
  info: string;
}

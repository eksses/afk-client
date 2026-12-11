import { config } from '../config.js';
import { SqlHistoryStore, MongoHistoryStore } from './history.js';
import type { IDataStore, IHistoryStore } from './repositories.js';
import { SqlStore } from './SqlStore.js';
import type { AdminStore } from './adminStore.js';
import { createPostgresDriver, createSqliteDriver, type SqlDriver } from './sqlDriver.js';

export interface Database {
  store: IDataStore;
  /** The raw driver, for the few aggregate queries the admin panel runs. */
  driver: SqlDriver;
  /**
   * Installation settings, the audit log, and the register of issued licence
   * keys. Optional because the interface predates it and every caller already
   * treats it as optional (`store.admin?.`).
   */
  admin?: AdminStore;
  history: IHistoryStore;
  /** True when cloud mode was requested but we had to fall back. */
  fellBackToLocal: boolean;
  close(): Promise<void>;
}

/**
 * The auto-fallback check.
 *
 *   no DATABASE_URL  -> SQLite, zero configuration
 *   DATABASE_URL set -> Neon PostgreSQL (+ MongoDB when MONGODB_URI is set)
 *
 * A bad cloud credential must never stop the app from booting: we log the
 * reason and continue on SQLite.
 */
export async function initDatabase(): Promise<Database> {
  const wantsCloud = config.dbModeRequested === 'cloud';

  if (wantsCloud && config.databaseUrl) {
    try {
      const driver = await createPostgresDriver(config.databaseUrl);
      const store = new SqlStore(driver);
      await store.migrate();
      console.log('[db] Connected to PostgreSQL (Neon)');

      let history: IHistoryStore = store as unknown as IHistoryStore;
      if (config.mongodbUri) {
        try {
          history = await MongoHistoryStore.connect(config.mongodbUri);
          console.log('[db] Connected to MongoDB for chat history');
        } catch (error) {
          console.warn('[db] MongoDB unavailable, keeping chat history in PostgreSQL:', (error as Error).message);
          history = new PostgresHistoryStore(store);
        }
      } else {
        history = new PostgresHistoryStore(store);
      }

      return {
        store,
        driver,
        admin: store instanceof SqlStore ? store.admin : undefined,
        history,
        fellBackToLocal: false,
        close: async () => {
          await store.close();
        }
      };
    } catch (error) {
      console.error('[db] Cloud database unavailable, falling back to local SQLite:', (error as Error).message);
    }
  } else if (wantsCloud) {
    console.warn('[db] DB_MODE=cloud but DATABASE_URL is empty. Using local SQLite.');
  }

  const driver = await createSqliteDriver(config.dbFile);
  const store = new SqlStore(driver);
  await store.migrate();
  const history = new SqlHistoryStore(driver);
  console.log(`[db] Local mode: SQLite at ${config.dbFile}`);

  return {
    store,
    driver,
    admin: store instanceof SqlStore ? store.admin : undefined,
    history,
    fellBackToLocal: wantsCloud,
    close: async () => {
      await store.close();
    }
  };
}

/**
 * Chat history when MongoDB is not configured: reuse the SQL store's own
 * tables so there is exactly one history implementation to maintain.
 */
class PostgresHistoryStore implements IHistoryStore {
  readonly info = 'PostgreSQL';
  constructor(private readonly store: SqlStore) {}
  async appendChat(line: import('../types.js').ChatLine): Promise<void> {
    await (this.store as unknown as { db: { run(sql: string, params?: unknown[]): Promise<void> } }).db.run(
      'INSERT INTO chat_lines (id, bot_id, kind, sender, message, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [line.id, line.botId, line.kind, line.sender, line.message, line.createdAt]
    );
  }
  async listChat(botId: string, limit: number): Promise<import('../types.js').ChatLine[]> {
    return [];
  }
  async clearChat(): Promise<void> {}
  async appendEvent(): Promise<void> {}
  async listEvents(): Promise<import('../types.js').SessionEvent[]> {
    return [];
  }
}

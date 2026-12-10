import type {
  BotRecord,
  DbInfo,
  Plan,
  SubscriptionRecord,
  UserRecord
} from '../types.js';
import type { IDataStore, UsageRow } from './repositories.js';
import type { SqlDriver } from './sqlDriver.js';
import { PluginStore } from './pluginStore.js';
import { pluginSchemaPostgres, pluginSchemaSqlite, postgresSchema, sqliteSchema } from './schema.js';

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  plan: string;
  license_key: string | null;
  created_at: string;
}

interface BotRow {
  id: string;
  user_id: string;
  name: string;
  edition: string;
  host: string;
  port: number;
  username: string;
  run_mode: string;
  status: string;
  status_detail: string | null;
  version: string | null;
  auth_type: string;
  password_enc: string | null;
  join_command: string | null;
  proxy_url: string | null;
  afk_preset: string;
  auto_eat: number;
  auto_auth: number;
  auto_reconnect: number;
  created_at: string;
  updated_at: string;
  last_seen_at: string | null;
}

interface SubscriptionRow {
  id: string;
  user_id: string;
  plan: string;
  status: string;
  provider: string;
  provider_ref: string | null;
  current_period_end: string | null;
  created_at: string;
}

const toUser = (row: UserRow): UserRecord => ({
  id: row.id,
  email: row.email,
  displayName: row.display_name,
  passwordHash: row.password_hash,
  plan: row.plan === 'pro' ? 'pro' : 'free',
  licenseKey: row.license_key,
  createdAt: row.created_at
});

const toBot = (row: BotRow): BotRecord => ({
  id: row.id,
  userId: row.user_id,
  name: row.name,
  edition: row.edition === 'bedrock' ? 'bedrock' : 'java',
  host: row.host,
  port: Number(row.port),
  username: row.username,
  runMode: row.run_mode === 'cloud' ? 'cloud' : 'pc',
  status: (row.status as BotRecord['status']) ?? 'offline',
  statusDetail: row.status_detail,
  version: row.version,
  authType: (row.auth_type as BotRecord['authType']) ?? 'offline',
  passwordEnc: row.password_enc,
  joinCommand: row.join_command,
  proxyUrl: row.proxy_url,
  afkPreset: (row.afk_preset as BotRecord['afkPreset']) ?? 'look_jump',
  autoEat: Number(row.auto_eat) === 1,
  autoAuth: Number(row.auto_auth) === 1,
  autoReconnect: Number(row.auto_reconnect) === 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  lastSeenAt: row.last_seen_at
});

const toSubscription = (row: SubscriptionRow): SubscriptionRecord => ({
  id: row.id,
  userId: row.user_id,
  plan: row.plan === 'pro' ? 'pro' : 'free',
  status: row.status as SubscriptionRecord['status'],
  provider: row.provider as SubscriptionRecord['provider'],
  providerRef: row.provider_ref,
  currentPeriodEnd: row.current_period_end,
  createdAt: row.created_at
});

const BOT_COLUMNS: Record<keyof Omit<BotRecord, 'id' | 'createdAt' | 'updatedAt'>, string> = {
  userId: 'user_id',
  name: 'name',
  edition: 'edition',
  host: 'host',
  port: 'port',
  username: 'username',
  runMode: 'run_mode',
  status: 'status',
  statusDetail: 'status_detail',
  version: 'version',
  authType: 'auth_type',
  passwordEnc: 'password_enc',
  joinCommand: 'join_command',
  proxyUrl: 'proxy_url',
  afkPreset: 'afk_preset',
  autoEat: 'auto_eat',
  autoAuth: 'auto_auth',
  autoReconnect: 'auto_reconnect',
  lastSeenAt: 'last_seen_at'
};

function toDbValue(value: unknown): unknown {
  if (typeof value === 'boolean') return value ? 1 : 0;
  return value ?? null;
}

/**
 * One implementation, two dialects. Fully guarded: only BOT_COLUMNS can ever
 * reach a SQL string, so a hostile request body cannot inject a column name.
 */
export class SqlStore implements IDataStore {
  readonly info: DbInfo;
  /** Phase 2 plugin tables, sharing the same driver as the rest of the store. */
  readonly plugins: PluginStore;

  constructor(private readonly db: SqlDriver) {
    this.plugins = new PluginStore(db);
    this.info =
      db.dialect === 'sqlite'
        ? {
            mode: 'local',
            relational: 'SQLite',
            history: 'SQLite',
            fallback: false,
            note: 'Everything is stored in a single file on this device. No account or database setup needed.'
          }
        : {
            mode: 'cloud',
            relational: 'PostgreSQL (Neon)',
            history: 'MongoDB Atlas',
            fallback: false,
            note: 'Bots stay online even when your PC is off. Accounts and settings live in Postgres.'
          };
  }


  async migrate(): Promise<void> {
    await this.db.exec(this.db.dialect === 'sqlite' ? sqliteSchema : postgresSchema);
    await this.db.exec(this.db.dialect === 'sqlite' ? pluginSchemaSqlite : pluginSchemaPostgres);
  }

  users = {
    create: async (input: { id: string; email: string; displayName: string; passwordHash: string }): Promise<UserRecord> => {
      const createdAt = new Date().toISOString();
      await this.db.run(
        `INSERT INTO users (id, email, display_name, password_hash, plan, license_key, created_at)
         VALUES (?, ?, ?, ?, 'free', NULL, ?)`,
        [input.id, input.email.toLowerCase(), input.displayName, input.passwordHash, createdAt]
      );
      return {
        id: input.id,
        email: input.email.toLowerCase(),
        displayName: input.displayName,
        passwordHash: input.passwordHash,
        plan: 'free',
        licenseKey: null,
        createdAt
      };
    },
    findByEmail: async (email: string): Promise<UserRecord | null> => {
      const row = await this.db.get<UserRow>('SELECT * FROM users WHERE email = ? LIMIT 1', [email.toLowerCase()]);
      return row ? toUser(row) : null;
    },
    findById: async (id: string): Promise<UserRecord | null> => {
      const row = await this.db.get<UserRow>('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
      return row ? toUser(row) : null;
    },
    setPlan: async (id: string, plan: Plan, licenseKey: string | null): Promise<void> => {
      await this.db.run('UPDATE users SET plan = ?, license_key = ? WHERE id = ?', [plan, licenseKey, id]);
    },
    setPassword: async (id: string, passwordHash: string): Promise<void> => {
      await this.db.run('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, id]);
    },
    setDisplayName: async (id: string, displayName: string): Promise<void> => {
      await this.db.run('UPDATE users SET display_name = ? WHERE id = ?', [displayName, id]);
    }
  };

  bots = {
    listForUser: async (userId: string): Promise<BotRecord[]> => {
      const rows = await this.db.all<BotRow>(
        'SELECT * FROM mc_bots WHERE user_id = ? ORDER BY created_at ASC',
        [userId]
      );
      return rows.map(toBot);
    },
    findById: async (id: string): Promise<BotRecord | null> => {
      const row = await this.db.get<BotRow>('SELECT * FROM mc_bots WHERE id = ? LIMIT 1', [id]);
      return row ? toBot(row) : null;
    },
    create: async (record: BotRecord): Promise<BotRecord> => {
      const columns: string[] = ['id', 'created_at', 'updated_at'];
      const values: unknown[] = [record.id, record.createdAt, record.updatedAt];
      for (const [key, column] of Object.entries(BOT_COLUMNS)) {
        columns.push(column);
        values.push(toDbValue(record[key as keyof typeof BOT_COLUMNS]));
      }
      await this.db.run(
        `INSERT INTO mc_bots (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
        values
      );
      return record;
    },
    update: async (id: string, patch: Partial<BotRecord>): Promise<BotRecord | null> => {
      const sets: string[] = [];
      const values: unknown[] = [];
      for (const [key, column] of Object.entries(BOT_COLUMNS)) {
        if (!(key in patch)) continue;
        sets.push(`${column} = ?`);
        values.push(toDbValue(patch[key as keyof typeof BOT_COLUMNS]));
      }
      sets.push('updated_at = ?');
      values.push(new Date().toISOString(), id);
      if (sets.length > 1) {
        await this.db.run(`UPDATE mc_bots SET ${sets.join(', ')} WHERE id = ?`, values);
      }
      return this.bots.findById(id);
    },
    remove: async (id: string): Promise<void> => {
      await this.db.run('DELETE FROM mc_bots WHERE id = ?', [id]);
    },
    countByMode: async (userId: string, mode: BotRecord['runMode']): Promise<number> => {
      const row = await this.db.get<{ count: number | string }>(
        'SELECT COUNT(*) as count FROM mc_bots WHERE user_id = ? AND run_mode = ?',
        [userId, mode]
      );
      return Number(row?.count ?? 0);
    }
  };

  subscriptions = {
    create: async (record: SubscriptionRecord): Promise<void> => {
      await this.db.run(
        `INSERT INTO subscriptions (id, user_id, plan, status, provider, provider_ref, current_period_end, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.id,
          record.userId,
          record.plan,
          record.status,
          record.provider,
          record.providerRef,
          record.currentPeriodEnd,
          record.createdAt
        ]
      );
    },
    latestForUser: async (userId: string): Promise<SubscriptionRecord | null> => {
      const row = await this.db.get<SubscriptionRow>(
        'SELECT * FROM subscriptions WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
        [userId]
      );
      return row ? toSubscription(row) : null;
    },
    listForUser: async (userId: string): Promise<SubscriptionRecord[]> => {
      const rows = await this.db.all<SubscriptionRow>(
        'SELECT * FROM subscriptions WHERE user_id = ? ORDER BY created_at DESC',
        [userId]
      );
      return rows.map(toSubscription);
    }
  };

  usage = {
    add: async (userId: string, botId: string, mode: 'pc' | 'cloud', minutes: number, day: string): Promise<void> => {
      const existing = await this.db.get<UsageRow>(
        'SELECT * FROM usage_daily WHERE user_id = ? AND bot_id = ? AND mode = ? AND day = ?',
        [userId, botId, mode, day]
      );
      if (existing) {
        await this.db.run(
          'UPDATE usage_daily SET minutes = minutes + ? WHERE user_id = ? AND bot_id = ? AND mode = ? AND day = ?',
          [minutes, userId, botId, mode, day]
        );
      } else {
        await this.db.run(
          'INSERT INTO usage_daily (user_id, bot_id, mode, day, minutes) VALUES (?, ?, ?, ?, ?)',
          [userId, botId, mode, day, minutes]
        );
      }
    },
    minutesOnDay: async (userId: string, mode: 'pc' | 'cloud', day: string): Promise<number> => {
      const row = await this.db.get<{ total: number | string | null }>(
        'SELECT SUM(minutes) as total FROM usage_daily WHERE user_id = ? AND mode = ? AND day = ?',
        [userId, mode, day]
      );
      return Number(row?.total ?? 0);
    }
  };

  settings = {
    get: async (userId: string, key: string): Promise<string | null> => {
      const row = await this.db.get<{ value: string }>(
        'SELECT value FROM settings WHERE user_id = ? AND key = ? LIMIT 1',
        [userId, key]
      );
      return row?.value ?? null;
    },
    set: async (userId: string, key: string, value: string): Promise<void> => {
      const existing = await this.settings.get(userId, key);
      if (existing === null) {
        await this.db.run('INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)', [userId, key, value]);
      } else {
        await this.db.run('UPDATE settings SET value = ? WHERE user_id = ? AND key = ?', [value, userId, key]);
      }
    },
    all: async (userId: string): Promise<Record<string, string>> => {
      const rows = await this.db.all<{ key: string; value: string }>(
        'SELECT key, value FROM settings WHERE user_id = ?',
        [userId]
      );
      return Object.fromEntries(rows.map((row) => [row.key, row.value]));
    }
  };

  close = async (): Promise<void> => {
    await this.db.close();
  };
}

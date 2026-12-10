import type { SqlDriver } from './sqlDriver.js';

/**
 * Installation-wide settings + admin activity log.
 *
 * Both are plain tables so they work identically on SQLite and PostgreSQL.
 * Secrets (SMTP password) are stored encrypted; see `services/mailer.ts`.
 */

interface SettingRow {
  key: string;
  value: string;
  updated_at: string;
}

export interface AuditEntry {
  id: string;
  actorId: string;
  actorEmail: string;
  action: string;
  target: string | null;
  detail: string | null;
  createdAt: string;
}

interface AuditRow {
  id: string;
  actor_id: string;
  actor_email: string;
  action: string;
  target: string | null;
  detail: string | null;
  created_at: string;
}

export class AdminStore {
  constructor(private readonly db: SqlDriver) {}

  settings = {
    get: async (key: string): Promise<string | null> => {
      const row = await this.db.get<SettingRow>('SELECT * FROM app_settings WHERE key = ? LIMIT 1', [key]);
      return row?.value ?? null;
    },
    set: async (key: string, value: string): Promise<void> => {
      const updatedAt = new Date().toISOString();
      const existing = await this.db.get<SettingRow>('SELECT key FROM app_settings WHERE key = ? LIMIT 1', [key]);
      if (existing) {
        await this.db.run('UPDATE app_settings SET value = ?, updated_at = ? WHERE key = ?', [value, updatedAt, key]);
      } else {
        await this.db.run('INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)', [key, value, updatedAt]);
      }
    },
    all: async (): Promise<Record<string, string>> => {
      const rows = await this.db.all<SettingRow>('SELECT * FROM app_settings');
      return Object.fromEntries(rows.map((row) => [row.key, row.value]));
    },
    remove: async (key: string): Promise<void> => {
      await this.db.run('DELETE FROM app_settings WHERE key = ?', [key]);
    }
  };

  audit = {
    append: async (entry: Omit<AuditEntry, 'createdAt'>): Promise<void> => {
      await this.db.run(
        'INSERT INTO admin_audit (id, actor_id, actor_email, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
          entry.id,
          entry.actorId,
          entry.actorEmail,
          entry.action,
          entry.target,
          entry.detail,
          new Date().toISOString()
        ]
      );
    },
    list: async (limit = 100, before?: string): Promise<AuditEntry[]> => {
      const rows = before
        ? await this.db.all<AuditRow>(
            'SELECT * FROM admin_audit WHERE created_at < ? ORDER BY created_at DESC LIMIT ?',
            [before, limit]
          )
        : await this.db.all<AuditRow>('SELECT * FROM admin_audit ORDER BY created_at DESC LIMIT ?', [limit]);
      return rows.map((row) => ({
        id: row.id,
        actorId: row.actor_id,
        actorEmail: row.actor_email,
        action: row.action,
        target: row.target,
        detail: row.detail,
        createdAt: row.created_at
      }));
    }
  };
}

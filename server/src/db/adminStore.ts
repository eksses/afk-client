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

export interface LicenseKeyRecord {
  key: string;
  plan: string;
  note: string | null;
  issuedBy: string;
  issuedAt: string;
  redeemedBy: string | null;
  redeemedAt: string | null;
  revokedAt: string | null;
}

interface LicenseRow {
  key: string;
  plan: string;
  note: string | null;
  issued_by: string;
  issued_at: string;
  redeemed_by: string | null;
  redeemed_at: string | null;
  revoked_at: string | null;
}

const toLicense = (row: LicenseRow): LicenseKeyRecord => ({
  key: row.key,
  plan: row.plan,
  note: row.note,
  issuedBy: row.issued_by,
  issuedAt: row.issued_at,
  redeemedBy: row.redeemed_by,
  redeemedAt: row.redeemed_at,
  revokedAt: row.revoked_at
});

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


  /**
   * Issued keys: a sale you can point at.
   *
   * `redeem` is the only method that grants anything, and it refuses a key that
   * was never issued, already used, or revoked. That refusal is the whole point
   * of the table — the previous code granted Pro to any string shaped like a key.
   */
  licenses = {
    create: async (input: {
      key: string;
      plan: string;
      note: string | null;
      issuedBy: string;
    }): Promise<LicenseKeyRecord> => {
      const issuedAt = new Date().toISOString();
      await this.db.run(
        'INSERT INTO license_keys (key, plan, note, issued_by, issued_at) VALUES (?, ?, ?, ?, ?)',
        [input.key, input.plan, input.note, input.issuedBy, issuedAt]
      );
      return { ...input, issuedAt, redeemedBy: null, redeemedAt: null, revokedAt: null };
    },

    find: async (key: string): Promise<LicenseKeyRecord | null> => {
      const row = await this.db.get<LicenseRow>('SELECT * FROM license_keys WHERE key = ? LIMIT 1', [key]);
      return row ? toLicense(row) : null;
    },

    list: async (limit = 100): Promise<LicenseKeyRecord[]> => {
      const rows = await this.db.all<LicenseRow>(
        'SELECT * FROM license_keys ORDER BY issued_at DESC LIMIT ?',
        [limit]
      );
      return rows.map(toLicense);
    },

    /** Marks redeemed only if it is still unclaimed, so two people cannot race. */
    redeem: async (key: string, userId: string): Promise<boolean> => {
      const at = new Date().toISOString();
      await this.db.run(
        'UPDATE license_keys SET redeemed_by = ?, redeemed_at = ? WHERE key = ? AND redeemed_by IS NULL AND revoked_at IS NULL',
        [userId, at, key]
      );
      const row = await this.db.get<LicenseRow>('SELECT * FROM license_keys WHERE key = ? LIMIT 1', [key]);
      return row?.redeemed_by === userId;
    },

    revoke: async (key: string): Promise<void> => {
      await this.db.run('UPDATE license_keys SET revoked_at = ? WHERE key = ? AND revoked_at IS NULL', [
        new Date().toISOString(),
        key
      ]);
    }
  };}
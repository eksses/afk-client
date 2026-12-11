/**
 * Admin tables.
 *
 * `users` gains one boolean: `is_admin`. Everything else lives in its own table
 * so the customer-facing schema stays small and a migration is additive.
 *
 * `app_settings` is a single key/value row set for the whole installation
 * (SMTP credentials, ad units, site defaults). `admin_audit` keeps an honest
 * record of who changed what, because an admin panel without one is a liability.
 *
 * `license_keys` is the record of a sale. Payment on this product is manual —
 * a transfer, a message, a handshake — so the *key* is the only artefact that
 * proves one happened. Before this table, activation checked that a key looked
 * like a key and then granted Pro, which meant anyone who read the format off
 * the upgrade screen could type one and be Pro for free. A key now has to have
 * been issued here, by an administrator, and not be used or revoked.
 */

/** Adds a column only when it is missing, so an existing database upgrades. */
export async function ensureColumn(
  run: (sql: string, params?: unknown[]) => Promise<void>,
  get: <T>(sql: string, params?: unknown[]) => Promise<T | null>,
  table: string,
  column: string,
  definition: string
): Promise<void> {
  const probe = await get<{ name: string }>(
    `SELECT ${column} as name FROM ${table} LIMIT 1`,
    []
  ).catch(() => null);
  if (probe !== null) return;
  // The probe fails for both "no such column" and "no such table"; the second
  // would mean the base schema never ran, which is not a case we recover here.
  await run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`, []).catch(() => {});
}

export const adminSchemaSqlite = `
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_audit (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit(created_at);

CREATE TABLE IF NOT EXISTS license_keys (
  key TEXT PRIMARY KEY,
  plan TEXT NOT NULL,
  note TEXT,
  issued_by TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  redeemed_by TEXT,
  redeemed_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_license_redeemed ON license_keys(redeemed_by);
`;

export const adminSchemaPostgres = `
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_audit (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit(created_at);

CREATE TABLE IF NOT EXISTS license_keys (
  key TEXT PRIMARY KEY,
  plan TEXT NOT NULL,
  note TEXT,
  issued_by TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  redeemed_by TEXT,
  redeemed_at TEXT,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_license_redeemed ON license_keys(redeemed_by);
`;

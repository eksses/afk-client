/**
 * Schema definitions for both dialects.
 *
 * Types are deliberately portable: timestamps are ISO-8601 TEXT, booleans are
 * INTEGER 0/1 in both SQLite and PostgreSQL. This means a row read from Neon is
 * byte-for-byte the same shape as one read from the local SQLite file.
 */
export const sqliteSchema = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free',
  license_key TEXT,
  created_at TEXT NOT NULL,
  username TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  admin_password_changed_at TEXT,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS mc_bots (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  edition TEXT NOT NULL DEFAULT 'java',
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  username TEXT NOT NULL,
  run_mode TEXT NOT NULL DEFAULT 'pc',
  status TEXT NOT NULL DEFAULT 'offline',
  status_detail TEXT,
  version TEXT,
  auth_type TEXT NOT NULL DEFAULT 'offline',
  password_enc TEXT,
  join_command TEXT,
  proxy_url TEXT,
  afk_preset TEXT NOT NULL DEFAULT 'look_jump',
  auto_eat INTEGER NOT NULL DEFAULT 1,
  auto_auth INTEGER NOT NULL DEFAULT 1,
  auto_reconnect INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_seen_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_bots_user ON mc_bots(user_id);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  plan TEXT NOT NULL,
  status TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_ref TEXT,
  current_period_end TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_subs_user ON subscriptions(user_id);

CREATE TABLE IF NOT EXISTS settings (
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS usage_daily (
  user_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  day TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, bot_id, mode, day)
);

CREATE TABLE IF NOT EXISTS chat_lines (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  sender TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_bot ON chat_lines(bot_id, created_at);

CREATE TABLE IF NOT EXISTS session_events (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_bot ON session_events(bot_id, created_at);
`;

/** Same shape, PostgreSQL flavour. */
export const postgresSchema = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free',
  license_key TEXT,
  created_at TEXT NOT NULL,
  username TEXT,
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  admin_password_changed_at TEXT,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS mc_bots (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  edition TEXT NOT NULL DEFAULT 'java',
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  username TEXT NOT NULL,
  run_mode TEXT NOT NULL DEFAULT 'pc',
  status TEXT NOT NULL DEFAULT 'offline',
  status_detail TEXT,
  version TEXT,
  auth_type TEXT NOT NULL DEFAULT 'offline',
  password_enc TEXT,
  join_command TEXT,
  proxy_url TEXT,
  afk_preset TEXT NOT NULL DEFAULT 'look_jump',
  auto_eat INTEGER NOT NULL DEFAULT 1,
  auto_auth INTEGER NOT NULL DEFAULT 1,
  auto_reconnect INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_seen_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_bots_user ON mc_bots(user_id);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan TEXT NOT NULL,
  status TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_ref TEXT,
  current_period_end TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS usage_daily (
  user_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  day TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, bot_id, mode, day)
);
`;

/**
 * Phase 2: plugin tables. Appended as a separate export so the Phase 1 schema
 * string stays untouched, and both dialects share identical column shapes.
 */
export const pluginSchemaSqlite = `
CREATE TABLE IF NOT EXISTS plugins (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'community',
  repo_url TEXT,
  verified INTEGER NOT NULL DEFAULT 0,
  manifest_json TEXT NOT NULL,
  code TEXT NOT NULL,
  permissions_json TEXT NOT NULL DEFAULT '[]',
  ui_json TEXT NOT NULL DEFAULT '[]',
  checksum TEXT NOT NULL,
  owner_user_id TEXT,
  installed_at TEXT NOT NULL,
  UNIQUE (owner_user_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_plugins_slug ON plugins(slug);

CREATE TABLE IF NOT EXISTS plugin_repositories (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'community',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_synced_at TEXT,
  last_error TEXT,
  plugin_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (owner_user_id, url)
);

CREATE TABLE IF NOT EXISTS bot_plugins (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  plugin_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL DEFAULT '{}',
  runtime_state TEXT NOT NULL DEFAULT 'idle',
  last_error TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (bot_id, plugin_id),
  FOREIGN KEY (bot_id) REFERENCES mc_bots(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_bot_plugins_bot ON bot_plugins(bot_id);

CREATE TABLE IF NOT EXISTS plugin_storage (
  plugin_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (plugin_id, bot_id, key)
);
`;

export const pluginSchemaPostgres = `
CREATE TABLE IF NOT EXISTS plugins (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'community',
  repo_url TEXT,
  verified INTEGER NOT NULL DEFAULT 0,
  manifest_json TEXT NOT NULL,
  code TEXT NOT NULL,
  permissions_json TEXT NOT NULL DEFAULT '[]',
  ui_json TEXT NOT NULL DEFAULT '[]',
  checksum TEXT NOT NULL,
  owner_user_id TEXT,
  installed_at TEXT NOT NULL,
  UNIQUE (owner_user_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_plugins_slug ON plugins(slug);

CREATE TABLE IF NOT EXISTS plugin_repositories (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'community',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_synced_at TEXT,
  last_error TEXT,
  plugin_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (owner_user_id, url)
);

CREATE TABLE IF NOT EXISTS bot_plugins (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES mc_bots(id) ON DELETE CASCADE,
  plugin_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL DEFAULT '{}',
  runtime_state TEXT NOT NULL DEFAULT 'idle',
  last_error TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (bot_id, plugin_id)
);
CREATE INDEX IF NOT EXISTS idx_bot_plugins_bot ON bot_plugins(bot_id);

CREATE TABLE IF NOT EXISTS plugin_storage (
  plugin_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (plugin_id, bot_id, key)
);
`;

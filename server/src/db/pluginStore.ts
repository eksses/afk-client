import type { SqlDriver } from './sqlDriver.js';
import type { BotPluginRecord, PluginManifest, PluginRecord, PluginSourceType, RepositoryRecord } from '../plugins/types.js';

/**
 * Plugin persistence.
 *
 * Same portable-SQL approach as the rest of the store: `?` placeholders and
 * text timestamps, so SQLite (local) and PostgreSQL (cloud) behave identically.
 * `owner_user_id` is NULL for plugins that exist for the whole installation
 * (the official ones); community and uploaded plugins belong to one account.
 */

interface PluginRow {
  id: string;
  slug: string;
  name: string;
  version: string;
  source_type: string;
  repo_url: string | null;
  verified: number;
  manifest_json: string;
  code: string;
  permissions_json: string;
  ui_json: string;
  checksum: string;
  owner_user_id: string | null;
  installed_at: string;
}

interface RepositoryRow {
  id: string;
  owner_user_id: string | null;
  name: string;
  url: string;
  type: string;
  enabled: number;
  last_synced_at: string | null;
  last_error: string | null;
  plugin_count: number;
}

interface BotPluginRow {
  id: string;
  bot_id: string;
  plugin_id: string;
  enabled: number;
  config_json: string;
  runtime_state: string;
  last_error: string | null;
  updated_at: string;
}

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

const toPlugin = (row: PluginRow): PluginRecord => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  version: row.version,
  sourceType: row.source_type as PluginSourceType,
  repoUrl: row.repo_url,
  verified: Number(row.verified) === 1,
  manifest: parseJson<PluginManifest>(row.manifest_json, {} as PluginManifest),
  code: row.code,
  permissions: parseJson(row.permissions_json, []),
  ui: parseJson(row.ui_json, []),
  checksum: row.checksum,
  installedAt: row.installed_at,
  ownerUserId: row.owner_user_id
});

const toRepository = (row: RepositoryRow): RepositoryRecord => ({
  id: row.id,
  name: row.name,
  url: row.url,
  type: row.type === 'official' ? 'official' : 'community',
  enabled: Number(row.enabled) === 1,
  lastSyncedAt: row.last_synced_at,
  lastError: row.last_error,
  pluginCount: Number(row.plugin_count ?? 0),
  isBuiltIn: row.owner_user_id === null,
  ownerUserId: row.owner_user_id
});

const toBotPlugin = (row: BotPluginRow): BotPluginRecord => ({
  id: row.id,
  botId: row.bot_id,
  pluginId: row.plugin_id,
  enabled: Number(row.enabled) === 1,
  config: parseJson(row.config_json, {}),
  runtimeState: (row.runtime_state as BotPluginRecord['runtimeState']) ?? 'idle',
  lastError: row.last_error,
  updatedAt: row.updated_at
});

export class PluginStore {
  constructor(private readonly db: SqlDriver) {}

  plugins = {
    /** Plugins visible to an account: installed system-wide, plus their own. */
    listForUser: async (userId: string): Promise<PluginRecord[]> => {
      const rows = await this.db.all<PluginRow>(
        'SELECT * FROM plugins WHERE owner_user_id IS NULL OR owner_user_id = ? ORDER BY installed_at DESC',
        [userId]
      );
      return rows.map(toPlugin);
    },
    findById: async (id: string): Promise<PluginRecord | null> => {
      const row = await this.db.get<PluginRow>('SELECT * FROM plugins WHERE id = ? LIMIT 1', [id]);
      return row ? toPlugin(row) : null;
    },
    findBySlug: async (slug: string, ownerUserId: string | null): Promise<PluginRecord | null> => {
      const row = ownerUserId
        ? await this.db.get<PluginRow>('SELECT * FROM plugins WHERE slug = ? AND owner_user_id = ? LIMIT 1', [slug, ownerUserId])
        : await this.db.get<PluginRow>('SELECT * FROM plugins WHERE slug = ? AND owner_user_id IS NULL LIMIT 1', [slug]);
      return row ? toPlugin(row) : null;
    },
    create: async (record: PluginRecord): Promise<PluginRecord> => {
      await this.db.run(
        `INSERT INTO plugins
          (id, slug, name, version, source_type, repo_url, verified, manifest_json, code, permissions_json, ui_json, checksum, owner_user_id, installed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.id,
          record.slug,
          record.name,
          record.version,
          record.sourceType,
          record.repoUrl,
          record.verified ? 1 : 0,
          JSON.stringify(record.manifest),
          record.code,
          JSON.stringify(record.permissions),
          JSON.stringify(record.ui),
          record.checksum,
          record.ownerUserId,
          record.installedAt
        ]
      );
      return record;
    },
    /** Re-installing the same slug upgrades the bundle in place. */
    replace: async (record: PluginRecord): Promise<PluginRecord> => {
      await this.db.run(
        `UPDATE plugins SET name = ?, version = ?, source_type = ?, repo_url = ?, verified = ?, manifest_json = ?,
           code = ?, permissions_json = ?, ui_json = ?, checksum = ?, installed_at = ?
         WHERE slug = ? AND owner_user_id ${record.ownerUserId ? '= ?' : 'IS NULL'}`,
        [
          record.name,
          record.version,
          record.sourceType,
          record.repoUrl,
          record.verified ? 1 : 0,
          JSON.stringify(record.manifest),
          record.code,
          JSON.stringify(record.permissions),
          JSON.stringify(record.ui),
          record.checksum,
          record.installedAt,
          record.slug,
          ...(record.ownerUserId ? [record.ownerUserId] : [])
        ]
      );
      const row = await this.plugins.findBySlug(record.slug, record.ownerUserId);
      return row ?? record;
    },
    remove: async (id: string): Promise<void> => {
      await this.db.run('DELETE FROM plugins WHERE id = ?', [id]);
    },
    countBindings: async (pluginId: string): Promise<number> => {
      const row = await this.db.get<{ count: number | string }>('SELECT COUNT(*) as count FROM bot_plugins WHERE plugin_id = ?', [pluginId]);
      return Number(row?.count ?? 0);
    },
    /** Bound to a bot that no longer exists (e.g. deleted while offline). */
    pruneOrphans: async (): Promise<void> => {
      await this.db.run('DELETE FROM bot_plugins WHERE bot_id NOT IN (SELECT id FROM mc_bots)');
      await this.db.run('DELETE FROM plugin_storage WHERE bot_id NOT IN (SELECT id FROM mc_bots)');
    }
  };

  repositories = {
    listForUser: async (userId: string): Promise<RepositoryRecord[]> => {
      const rows = await this.db.all<RepositoryRow>(
        'SELECT * FROM plugin_repositories WHERE owner_user_id IS NULL OR owner_user_id = ? ORDER BY type ASC, name ASC',
        [userId]
      );
      return rows.map(toRepository);
    },
    findById: async (id: string): Promise<RepositoryRecord | null> => {
      const row = await this.db.get<RepositoryRow>('SELECT * FROM plugin_repositories WHERE id = ? LIMIT 1', [id]);
      return row ? toRepository(row) : null;
    },
    findByUrl: async (url: string, ownerUserId: string | null): Promise<RepositoryRecord | null> => {
      const row = ownerUserId
        ? await this.db.get<RepositoryRow>('SELECT * FROM plugin_repositories WHERE url = ? AND owner_user_id = ? LIMIT 1', [url, ownerUserId])
        : await this.db.get<RepositoryRow>('SELECT * FROM plugin_repositories WHERE url = ? AND owner_user_id IS NULL LIMIT 1', [url]);
      return row ? toRepository(row) : null;
    },
    create: async (input: {
      id: string;
      ownerUserId: string | null;
      name: string;
      url: string;
      type: 'official' | 'community';
    }): Promise<RepositoryRecord> => {
      await this.db.run(
        `INSERT INTO plugin_repositories (id, owner_user_id, name, url, type, enabled, last_synced_at, last_error, plugin_count)
         VALUES (?, ?, ?, ?, ?, 1, NULL, NULL, 0)`,
        [input.id, input.ownerUserId, input.name, input.url, input.type]
      );
      const record = await this.repositories.findById(input.id);
      if (!record) throw new Error('Could not save that repository.');
      return record;
    },
    setEnabled: async (id: string, enabled: boolean): Promise<void> => {
      await this.db.run('UPDATE plugin_repositories SET enabled = ? WHERE id = ?', [enabled ? 1 : 0, id]);
    },
    recordSync: async (id: string, result: { pluginCount?: number; error?: string | null }): Promise<void> => {
      await this.db.run(
        'UPDATE plugin_repositories SET last_synced_at = ?, last_error = ?, plugin_count = COALESCE(?, plugin_count) WHERE id = ?',
        [new Date().toISOString(), result.error ?? null, result.pluginCount ?? null, id]
      );
    },
    remove: async (id: string): Promise<void> => {
      await this.db.run('DELETE FROM plugin_repositories WHERE id = ? AND owner_user_id IS NOT NULL', [id]);
    }
  };

  botPlugins = {
    listForBot: async (botId: string): Promise<BotPluginRecord[]> => {
      const rows = await this.db.all<BotPluginRow>('SELECT * FROM bot_plugins WHERE bot_id = ? ORDER BY updated_at ASC', [botId]);
      return rows.map(toBotPlugin);
    },
    find: async (botId: string, pluginId: string): Promise<BotPluginRecord | null> => {
      const row = await this.db.get<BotPluginRow>(
        'SELECT * FROM bot_plugins WHERE bot_id = ? AND plugin_id = ? LIMIT 1',
        [botId, pluginId]
      );
      return row ? toBotPlugin(row) : null;
    },
    upsert: async (record: BotPluginRecord): Promise<BotPluginRecord> => {
      const existing = await this.botPlugins.find(record.botId, record.pluginId);
      if (existing) {
        await this.db.run(
          `UPDATE bot_plugins SET enabled = ?, config_json = ?, runtime_state = ?, last_error = ?, updated_at = ?
           WHERE bot_id = ? AND plugin_id = ?`,
          [
            record.enabled ? 1 : 0,
            JSON.stringify(record.config),
            record.runtimeState,
            record.lastError,
            record.updatedAt,
            record.botId,
            record.pluginId
          ]
        );
        return { ...record, id: existing.id };
      }
      await this.db.run(
        `INSERT INTO bot_plugins (id, bot_id, plugin_id, enabled, config_json, runtime_state, last_error, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.id,
          record.botId,
          record.pluginId,
          record.enabled ? 1 : 0,
          JSON.stringify(record.config),
          record.runtimeState,
          record.lastError,
          record.updatedAt
        ]
      );
      return record;
    },
    /** Used when a running bot hot-reports state, without changing config. */
    setRuntime: async (botId: string, pluginId: string, state: BotPluginRecord['runtimeState'], lastError: string | null): Promise<void> => {
      await this.db.run(
        'UPDATE bot_plugins SET runtime_state = ?, last_error = ?, updated_at = ? WHERE bot_id = ? AND plugin_id = ?',
        [state, lastError, new Date().toISOString(), botId, pluginId]
      );
    },
    remove: async (botId: string, pluginId: string): Promise<void> => {
      await this.db.run('DELETE FROM bot_plugins WHERE bot_id = ? AND plugin_id = ?', [botId, pluginId]);
    },
    removeAllForPlugin: async (pluginId: string): Promise<void> => {
      await this.db.run('DELETE FROM bot_plugins WHERE plugin_id = ?', [pluginId]);
    }
  };

  storage = {
    get: async (pluginId: string, botId: string, key: string): Promise<unknown> => {
      const row = await this.db.get<{ value_json: string }>(
        'SELECT value_json FROM plugin_storage WHERE plugin_id = ? AND bot_id = ? AND key = ? LIMIT 1',
        [pluginId, botId, key]
      );
      return row ? parseJson<unknown>(row.value_json, null) : null;
    },
    set: async (pluginId: string, botId: string, key: string, value: unknown): Promise<void> => {
      const json = JSON.stringify(value ?? null);
      const updatedAt = new Date().toISOString();
      const existing = await this.db.get<{ key: string }>(
        'SELECT key FROM plugin_storage WHERE plugin_id = ? AND bot_id = ? AND key = ? LIMIT 1',
        [pluginId, botId, key]
      );
      if (existing) {
        await this.db.run(
          'UPDATE plugin_storage SET value_json = ?, updated_at = ? WHERE plugin_id = ? AND bot_id = ? AND key = ?',
          [json, updatedAt, pluginId, botId, key]
        );
      } else {
        await this.db.run(
          'INSERT INTO plugin_storage (plugin_id, bot_id, key, value_json, updated_at) VALUES (?, ?, ?, ?, ?)',
          [pluginId, botId, key, json, updatedAt]
        );
      }
    },
    list: async (pluginId: string, botId: string): Promise<Record<string, unknown>> => {
      const rows = await this.db.all<{ key: string; value_json: string }>(
        'SELECT key, value_json FROM plugin_storage WHERE plugin_id = ? AND bot_id = ?',
        [pluginId, botId]
      );
      return Object.fromEntries(rows.map((row) => [row.key, parseJson<unknown>(row.value_json, null)]));
    },
    clear: async (pluginId: string, botId?: string): Promise<void> => {
      if (botId) {
        await this.db.run('DELETE FROM plugin_storage WHERE plugin_id = ? AND bot_id = ?', [pluginId, botId]);
      } else {
        await this.db.run('DELETE FROM plugin_storage WHERE plugin_id = ?', [pluginId]);
      }
    }
  };
}

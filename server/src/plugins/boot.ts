import crypto from 'node:crypto';
import type { Database } from '../db/index.js';
import { loadOfficialPlugins, builtinRepositoryUrl } from './registry.js';

/**
 * Boot-time plugin housekeeping.
 *
 * Official plugins are files in the repository, so the database is only a
 * cache of them: at startup we re-validate each one and write the current
 * bundle back. That way shipping a plugin update is a code change, and a fresh
 * install has something useful in the Plugins page without any setup.
 */
export async function syncOfficialPlugins(db: Database): Promise<{ installed: number; issues: string[] }> {
  const store = db.store.plugins;
  if (!store) return { installed: 0, issues: [] };

  const issues: string[] = [];

  // The built-in catalogue is a row too, so the repositories list is complete.
  try {
    const existing = await store.repositories.findByUrl(builtinRepositoryUrl(), null);
    if (!existing) {
      await store.repositories.create({
        id: crypto.randomUUID(),
        ownerUserId: null,
        name: 'AFK Studio Official',
        url: builtinRepositoryUrl(),
        type: 'official'
      });
    }
  } catch (error) {
    issues.push(`Official catalogue row: ${(error as Error).message}`);
  }

  const { plugins, errors } = await loadOfficialPlugins();
  for (const issue of errors) {
    // Warnings (not fatal) are recorded against the plugin for the dev drawer.
    issues.push(`${issue.slug}: ${issue.errors.join('; ')}`);
  }

  let installed = 0;
  for (const plugin of plugins) {
    try {
      const existing = await store.plugins.findBySlug(plugin.slug, null);
      if (existing) {
        await store.plugins.replace({ ...plugin, id: existing.id });
      } else {
        await store.plugins.create(plugin);
      }
      installed += 1;
    } catch (error) {
      issues.push(`${plugin.slug}: ${(error as Error).message}`);
    }
  }

  try {
    const row = await store.repositories.findByUrl(builtinRepositoryUrl(), null);
    if (row) {
      await store.repositories.recordSync(row.id, {
        pluginCount: installed,
        error: issues.length ? `${issues.length} plugin issue(s) at startup` : null
      });
    }
  } catch {
    /* repository bookkeeping is best-effort */
  }

  return { installed, issues };
}

import { Hono } from 'hono';
import { z } from 'zod';
import crypto from 'node:crypto';
import { requireUser, type AppEnv } from '../middleware.js';
import { getServices } from '../context.js';
import {
  evaluateArchive,
  evaluateBundle,
  fetchRemoteText,
  permissionSummary,
  LIMITS,
  type InstallCandidate
} from '../../plugins/installer.js';
import { sanitizeNodes } from '../../plugins/uiSchema.js';
import { validateConfig, withConfigDefaults } from '../../plugins/manifest.js';
import {
  bundledCatalogue,
  builtinRepositoryUrl,
  fetchRegistryIndex,
  fetchRegistryPlugin,
  isBuiltinRepo,
  loadOfficialPlugins,
  toPluginRecord
} from '../../plugins/registry.js';
import type { ConfigField, Permission, PluginRecord, UiBlockState } from '../../plugins/types.js';

/**
 * Plugin API.
 *
 * Everything here is scoped to one account. A plugin is installed once, then
 * switched on per bot. Nothing is attached to a running game session unless
 * the user enables it for that bot.
 */
export const pluginRoutes = new Hono<AppEnv>();

pluginRoutes.use('*', requireUser());

/* ── helpers ─────────────────────────────────────────────────────────── */

/** A plugin the caller can use: shared (official) or their own. */
async function visiblePlugin(userId: string, pluginId: string): Promise<PluginRecord | null> {
  const plugin = await getServices().db.store.plugins?.plugins.findById(pluginId);
  if (!plugin) return null;
  if (plugin.ownerUserId !== null && plugin.ownerUserId !== userId) return null;
  return plugin;
}

async function ownedBot(userId: string, botId: string) {
  const bot = await getServices().db.store.bots.findById(botId);
  if (!bot || bot.userId !== userId) return null;
  return bot;
}

function publicPlugin(plugin: PluginRecord, bindings: number) {
  return {
    id: plugin.id,
    slug: plugin.slug,
    name: plugin.name,
    version: plugin.version,
    author: plugin.manifest.author,
    description: plugin.manifest.description,
    icon: plugin.manifest.icon,
    sourceType: plugin.sourceType,
    verified: plugin.verified,
    installedAt: plugin.installedAt,
    owned: plugin.ownerUserId !== null,
    permissions: permissionSummary(plugin.permissions),
    config: plugin.manifest.config.map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
      hint: field.hint,
      placeholder: field.placeholder,
      min: field.min,
      max: field.max,
      step: field.step,
      options: field.options,
      required: field.required,
      default: field.default
    })),
    ui: plugin.manifest.ui,
    bindings
  };
}

/** The permission/scan review shown before anything is saved. */
function reviewOf(candidate: InstallCandidate) {
  return {
    manifest: candidate.manifest,
    permissions: permissionSummary(candidate.manifest!.permissions),
    warnings: candidate.warnings,
    checksum: candidate.checksum,
    size: Buffer.byteLength(candidate.code, 'utf8'),
    origin: candidate.sourceMeta
  };
}

/* ── catalogue ───────────────────────────────────────────────────────── */

pluginRoutes.get('/', async (c) => {
  const user = c.get('user');
  const store = getServices().db.store.plugins;
  if (!store) return c.json({ plugins: [], repositories: [] });

  const [plugins, repositories] = await Promise.all([store.plugins.listForUser(user.id), store.repositories.listForUser(user.id)]);
  const counts = await Promise.all(plugins.map((plugin) => store.plugins.countBindings(plugin.id)));

  return c.json({
    plugins: plugins.map((plugin, index) => publicPlugin(plugin, counts[index] ?? 0)),
    repositories: repositories.map((repo) => ({
      id: repo.id,
      name: repo.name,
      url: repo.url,
      type: repo.type,
      enabled: repo.enabled,
      lastSyncedAt: repo.lastSyncedAt,
      lastError: repo.lastError,
      pluginCount: repo.pluginCount,
      isBuiltIn: repo.isBuiltIn
    }))
  });
});

/** What the built-in catalogue offers, straight from the bundled files. */
pluginRoutes.get('/catalogue', async (c) => {
  const catalogue = await bundledCatalogue();
  return c.json(catalogue);
});

/* ── install ─────────────────────────────────────────────────────────── */

const installSchema = z.object({
  /** Base64 of a .zip, sent by the browser after a file pick. */
  archive: z.string().min(1).max(Math.ceil((LIMITS.archiveBytes * 4) / 3) + 16),
  /** Set when the user already reviewed the bundle and confirmed. */
  confirmPermissions: z.boolean().optional()
});

pluginRoutes.post('/install', async (c) => {
  const user = c.get('user');
  const store = getServices().db.store.plugins;
  if (!store) return c.json({ error: 'Plugins are not available on this installation.' }, 503);

  const body = await c.req.json().catch(() => null);
  const parsed = installSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'Choose a plugin .zip file first.' }, 400);

  const buffer = Buffer.from(parsed.data.archive, 'base64');
  if (buffer.byteLength > LIMITS.archiveBytes) {
    return c.json({ error: 'That file is larger than 2 MB.' }, 413);
  }

  const result = evaluateArchive(buffer);
  if (!result.ok) {
    return c.json({ error: result.errors[0] ?? 'That file is not a valid plugin.', issues: result.errors }, 400);
  }

  const candidate = result.candidate;
  const review = reviewOf(candidate);

  // First pass returns the review; the client asks again with a confirmation.
  if (!parsed.data.confirmPermissions) {
    return c.json({ review, needsConfirmation: true }, 200);
  }

  const existing = await store.plugins.findBySlug(candidate.manifest!.slug, user.id);
  if (existing?.sourceType === 'official') {
    return c.json({ error: 'A plugin with that name ships with the app. Pick a different slug in its manifest.' }, 409);
  }

  const record = toPluginRecord(candidate, { ownerUserId: user.id, sourceType: 'upload' });
  const saved = existing ? await store.plugins.replace({ ...record, id: existing.id }) : await store.plugins.create(record);

  return c.json({ plugin: publicPlugin(saved, 0), review, upgraded: Boolean(existing) }, existing ? 200 : 201);
});

const urlSchema = z.object({
  url: z.string().url().max(400),
  checksum: z.string().max(128).optional(),
  confirm: z.boolean().optional()
});

pluginRoutes.post('/install/url', async (c) => {
  const user = c.get('user');
  const store = getServices().db.store.plugins;
  if (!store) return c.json({ error: 'Plugins are not available on this installation.' }, 503);

  const body = await c.req.json().catch(() => null);
  const parsed = urlSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'Paste a link that starts with https://' }, 400);

  // A manifest URL is enough; a .zip URL is also accepted.
  const isArchive = /\.zip(?:$|\?)/i.test(parsed.data.url);
  let candidate: InstallCandidate | null = null;
  let issues: string[] = [];

  if (isArchive) {
    const downloaded = await fetchRemoteText(parsed.data.url);
    if (!downloaded.ok) return c.json({ error: downloaded.error }, 400);
    // Text fetch is for JSON/code; archives are binary, so use a dedicated read.
    const binary = await fetchBinary(parsed.data.url);
    if (!binary.ok) return c.json({ error: binary.error }, 400);
    const result = evaluateArchive(binary.buffer, parsed.data.checksum);
    if (result.ok) candidate = result.candidate;
    else issues = result.errors;
  } else {
    const manifestText = await fetchRemoteText(parsed.data.url);
    if (!manifestText.ok) return c.json({ error: manifestText.error }, 400);
    let manifestSource: { entry?: string } | null = null;
    try {
      manifestSource = JSON.parse(manifestText.text) as { entry?: string };
    } catch {
      return c.json({ error: 'That link does not point at a plugin manifest.' }, 400);
    }
    const entryFile = typeof manifestSource?.entry === 'string' ? manifestSource.entry : 'index.js';
    const entryUrl = new URL(entryFile, parsed.data.url).toString();
    const code = await fetchRemoteText(entryUrl);
    if (!code.ok) return c.json({ error: code.error }, 400);

    const result = evaluateBundle({
      manifestSource,
      files: [{ path: entryFile.replace(/^\.\//, ''), content: Buffer.from(code.text, 'utf8') }],
      expectedChecksum: parsed.data.checksum,
      origin: 'url',
      sourceUrl: parsed.data.url
    });
    if (result.ok) candidate = result.candidate;
    else issues = result.errors;
  }

  if (!candidate) return c.json({ error: issues[0] ?? 'That link did not give a usable plugin.', issues }, 400);

  // Same two-step review as an upload: nothing is saved until it is confirmed.
  if (!parsed.data.confirm) {
    return c.json({ review: reviewOf(candidate), needsConfirmation: true }, 200);
  }

  const existing = await store.plugins.findBySlug(candidate.manifest!.slug, user.id);
  if (existing?.sourceType === 'official') {
    return c.json({ error: 'A plugin with that name ships with the app. Pick a different slug in its manifest.' }, 409);
  }

  const record = toPluginRecord(candidate, {
    ownerUserId: user.id,
    sourceType: 'url',
    repoUrl: candidate.sourceMeta.url ?? null
  });
  const saved = existing ? await store.plugins.replace({ ...record, id: existing.id }) : await store.plugins.create(record);

  return c.json({ plugin: publicPlugin(saved, 0), review: reviewOf(candidate), upgraded: Boolean(existing) }, existing ? 200 : 201);
});

/** Small binary download used only for .zip installs (capped, HTTPS only). */
async function fetchBinary(url: string): Promise<{ ok: true; buffer: Buffer } | { ok: false; error: string }> {
  if (!/^https:\/\//i.test(url)) return { ok: false, error: 'Only https:// links can be downloaded.' };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LIMITS.downloadTimeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    if (!response.ok) return { ok: false, error: `The server answered ${response.status}.` };
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length && length > LIMITS.archiveBytes) return { ok: false, error: 'That file is larger than 2 MB.' };

    const reader = response.body?.getReader();
    if (!reader) return { ok: false, error: 'That server did not send a file.' };
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > LIMITS.archiveBytes) {
        await reader.cancel();
        return { ok: false, error: 'That file is larger than 2 MB.' };
      }
      chunks.push(value);
    }
    return { ok: true, buffer: Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))) };
  } catch (error) {
    return { ok: false, error: `Could not download that file: ${(error as Error).message}` };
  } finally {
    clearTimeout(timeout);
  }
}

/* ── repositories ────────────────────────────────────────────────────── */

pluginRoutes.get('/repositories', async (c) => {
  const user = c.get('user');
  const store = getServices().db.store.plugins;
  if (!store) return c.json({ repositories: [] });
  const repos = await store.repositories.listForUser(user.id);
  return c.json({
    repositories: repos.map((repo) => ({
      id: repo.id,
      name: repo.name,
      url: repo.url,
      type: repo.type,
      enabled: repo.enabled,
      lastSyncedAt: repo.lastSyncedAt,
      lastError: repo.lastError,
      pluginCount: repo.pluginCount,
      isBuiltIn: repo.isBuiltIn
    }))
  });
});

pluginRoutes.post('/repositories', async (c) => {
  const user = c.get('user');
  const store = getServices().db.store.plugins;
  if (!store) return c.json({ error: 'Plugins are not available on this installation.' }, 503);

  const body = await c.req.json().catch(() => null);
  const parsed = urlSchema.pick({ url: true }).safeParse(body);
  if (!parsed.success) return c.json({ error: 'Paste the address of a registry.json file.' }, 400);

  const existing = await store.repositories.findByUrl(parsed.data.url, user.id);
  if (existing) return c.json({ error: 'That repository is already in the list.' }, 409);

  const fetched = await fetchRegistryIndex(parsed.data.url);
  if (!fetched.ok || !fetched.index) {
    return c.json({ error: fetched.error ?? 'That repository could not be read.' }, 400);
  }

  const repo = await store.repositories.create({
    id: crypto.randomUUID(),
    ownerUserId: user.id,
    name: fetched.index.name,
    url: parsed.data.url,
    type: 'community'
  });
  await store.repositories.recordSync(repo.id, { pluginCount: fetched.index.plugins.length });

  return c.json({ repository: { ...repo, pluginCount: fetched.index.plugins.length }, preview: fetched.index.plugins }, 201);
});

pluginRoutes.post('/repositories/:id/sync', async (c) => {
  const user = c.get('user');
  const store = getServices().db.store.plugins;
  if (!store) return c.json({ error: 'Plugins are not available on this installation.' }, 503);

  const repo = await store.repositories.findById(c.req.param('id'));
  if (!repo || (repo.ownerUserId === null ? false : repo.ownerUserId !== user.id)) {
    return c.json({ error: 'Repository not found.' }, 404);
  }

  if (isBuiltinRepo(repo.url)) {
    const loaded = await loadOfficialPlugins();
    for (const plugin of loaded.plugins) {
      const existing = await store.plugins.findBySlug(plugin.slug, null);
      if (existing) await store.plugins.replace({ ...plugin, id: existing.id });
      else await store.plugins.create(plugin);
    }
    await store.repositories.recordSync(repo.id, { pluginCount: loaded.plugins.length, error: null });
    return c.json({ ok: true, plugins: loaded.plugins.length, issues: loaded.errors });
  }

  const fetched = await fetchRegistryIndex(repo.url);
  if (!fetched.ok || !fetched.index) {
    await store.repositories.recordSync(repo.id, { error: fetched.error ?? 'Could not read that repository.' });
    return c.json({ error: fetched.error ?? 'Could not read that repository.' }, 502);
  }
  await store.repositories.recordSync(repo.id, { pluginCount: fetched.index.plugins.length, error: null });
  return c.json({ ok: true, plugins: fetched.index.plugins.length, index: fetched.index });
});

pluginRoutes.delete('/repositories/:id', async (c) => {
  const user = c.get('user');
  const store = getServices().db.store.plugins;
  if (!store) return c.json({ error: 'Plugins are not available on this installation.' }, 503);

  const repo = await store.repositories.findById(c.req.param('id'));
  if (!repo || repo.ownerUserId !== user.id) return c.json({ error: 'Repository not found.' }, 404);
  await store.repositories.remove(repo.id);
  return c.json({ ok: true });
});

/** Installs one plugin from a known repository entry. */
pluginRoutes.post('/repositories/:id/install', async (c) => {
  const user = c.get('user');
  const store = getServices().db.store.plugins;
  if (!store) return c.json({ error: 'Plugins are not available on this installation.' }, 503);

  const repo = await store.repositories.findById(c.req.param('id'));
  if (!repo || (repo.ownerUserId !== null && repo.ownerUserId !== user.id)) {
    return c.json({ error: 'Repository not found.' }, 404);
  }

  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ slug: z.string().min(1).max(60) }).safeParse(body);
  if (!parsed.success) return c.json({ error: 'Pick a plugin from the list.' }, 400);

  // Built-in plugins are already on disk; ask for the catalogue instead.
  if (isBuiltinRepo(repo.url)) {
    const loaded = await loadOfficialPlugins();
    const found = loaded.plugins.find((plugin) => plugin.slug === parsed.data.slug);
    if (!found) return c.json({ error: 'That plugin is not in the official catalogue.' }, 404);
    return c.json({ plugin: publicPlugin(found, 0), builtIn: true });
  }

  const fetched = await fetchRegistryIndex(repo.url);
  if (!fetched.ok || !fetched.index) return c.json({ error: fetched.error ?? 'Could not read that repository.' }, 502);

  const entry = fetched.index.plugins.find((plugin) => plugin.slug === parsed.data.slug);
  if (!entry) return c.json({ error: 'That plugin is no longer in the repository.' }, 404);

  const result = await fetchRegistryPlugin(entry);
  if (!result.ok) return c.json({ error: result.errors[0] ?? 'That plugin could not be installed.', issues: result.errors }, 400);

  const candidate = result.candidate;
  const existing = await store.plugins.findBySlug(candidate.manifest!.slug, user.id);
  if (existing?.sourceType === 'official') {
    return c.json({ error: 'A plugin with that name ships with the app.' }, 409);
  }

  const record = toPluginRecord(candidate, {
    ownerUserId: user.id,
    sourceType: 'community',
    repoUrl: repo.url
  });
  const saved = existing ? await store.plugins.replace({ ...record, id: existing.id }) : await store.plugins.create(record);
  return c.json({ plugin: publicPlugin(saved, 0), review: reviewOf(candidate), upgraded: Boolean(existing) });
});

/* ── one plugin ──────────────────────────────────────────────────────── */

pluginRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  const plugin = await visiblePlugin(user.id, c.req.param('id'));
  if (!plugin) return c.json({ error: 'Plugin not found.' }, 404);
  const store = getServices().db.store.plugins;
  const bindings = (await store?.plugins.countBindings(plugin.id)) ?? 0;
  return c.json({ plugin: publicPlugin(plugin, bindings) });
});

pluginRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  const store = getServices().db.store.plugins;
  if (!store) return c.json({ error: 'Plugins are not available on this installation.' }, 503);

  const plugin = await visiblePlugin(user.id, c.req.param('id'));
  if (!plugin) return c.json({ error: 'Plugin not found.' }, 404);
  if (plugin.ownerUserId === null) {
    return c.json({ error: 'Official plugins are part of the app and cannot be removed. Turn it off on a bot instead.' }, 403);
  }

  const bindings = await store.plugins.countBindings(plugin.id);
  if (bindings > 0 && c.req.query('force') !== '1') {
    return c.json(
      {
        error: `This plugin is switched on for ${bindings} bot${bindings === 1 ? '' : 's'}. Turn it off there first.`,
        code: 'in_use',
        bindings
      },
      409
    );
  }

  await store.botPlugins.removeAllForPlugin(plugin.id);
  await store.storage.clear(plugin.id);
  await store.plugins.remove(plugin.id);
  return c.json({ ok: true });
});

/* ── per-bot bindings ────────────────────────────────────────────────── */

pluginRoutes.get('/bots/:botId', async (c) => {
  const user = c.get('user');
  const bot = await ownedBot(user.id, c.req.param('botId'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);

  const { db, manager } = getServices();
  const store = db.store.plugins;
  if (!store) return c.json({ plugins: [], running: false });

  const [bindings, available] = await Promise.all([store.botPlugins.listForBot(bot.id), store.plugins.listForUser(user.id)]);
  const byId = new Map(available.map((plugin) => [plugin.id, plugin]));
  const states = manager.plugins?.statesForBot(bot.id) ?? {};

  const rows = bindings
    .map((binding) => {
      const plugin = byId.get(binding.pluginId);
      if (!plugin) return null;
      const rawState = states[binding.pluginId] ?? null;
      const layout = manager.plugins?.nodesFor(bot.id, binding.pluginId) ?? null;
      return {
        id: binding.id,
        pluginId: binding.pluginId,
        slug: plugin.slug,
        name: plugin.name,
        version: plugin.version,
        icon: plugin.manifest.icon,
        description: plugin.manifest.description,
        sourceType: plugin.sourceType,
        verified: plugin.verified,
        enabled: binding.enabled,
        runtimeState: binding.runtimeState,
        lastError: binding.lastError,
        config: withConfigDefaults(plugin.manifest, binding.config),
        configFields: plugin.manifest.config,
        ui: plugin.manifest.ui,
        state: rawState,
        nodes: layout ? sanitizeNodes(layout, uiActionsOf(plugin)).nodes : []
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);

  return c.json({
    running: manager.isRunning(bot.id),
    plugins: rows,
    available: available.map((plugin) => ({
      id: plugin.id,
      slug: plugin.slug,
      name: plugin.name,
      description: plugin.manifest.description,
      icon: plugin.manifest.icon,
      version: plugin.version,
      permissions: permissionSummary(plugin.permissions),
      installed: bindings.some((binding) => binding.pluginId === plugin.id)
    }))
  });
});

function uiActionsOf(plugin: PluginRecord): Set<string> {
  const names = new Set<string>();
  for (const block of plugin.ui) {
    for (const action of block.actions ?? []) names.add(action.name);
  }
  return names;
}

const bindSchema = z.object({
  pluginId: z.string().min(1).max(80),
  enabled: z.boolean().optional(),
  config: z.record(z.unknown()).optional()
});

pluginRoutes.post('/bots/:botId', async (c) => {
  const user = c.get('user');
  const bot = await ownedBot(user.id, c.req.param('botId'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = bindSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'Choose a plugin first.' }, 400);

  const plugin = await visiblePlugin(user.id, parsed.data.pluginId);
  if (!plugin) return c.json({ error: 'Plugin not found.' }, 404);

  const store = getServices().db.store.plugins;
  const { manager } = getServices();
  if (!store) return c.json({ error: 'Plugins are not available on this installation.' }, 503);

  const existing = await store.botPlugins.find(bot.id, plugin.id);
  const config = parsed.data.config
    ? validateConfig(plugin.manifest, parsed.data.config)
    : { ok: true, config: withConfigDefaults(plugin.manifest, existing?.config ?? {}), errors: [] as string[] };
  if (!config.ok) return c.json({ error: config.errors[0], issues: config.errors }, 400);

  const enabled = parsed.data.enabled ?? existing?.enabled ?? true;
  const binding = await store.botPlugins.upsert({
    id: existing?.id ?? crypto.randomUUID(),
    botId: bot.id,
    pluginId: plugin.id,
    enabled,
    config: config.config,
    runtimeState: enabled ? 'active' : 'disabled',
    lastError: null,
    updatedAt: new Date().toISOString()
  });

  if (enabled) await manager.plugins?.enable(bot.id, plugin.id);
  else await manager.plugins?.disable(bot.id, plugin.id);

  return c.json({ binding }, existing ? 200 : 201);
});

pluginRoutes.delete('/bots/:botId/:pluginId', async (c) => {
  const user = c.get('user');
  const bot = await ownedBot(user.id, c.req.param('botId'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);

  const store = getServices().db.store.plugins;
  const { manager } = getServices();
  if (!store) return c.json({ error: 'Plugins are not available on this installation.' }, 503);

  await manager.plugins?.disable(bot.id, c.req.param('pluginId'));
  await store.botPlugins.remove(bot.id, c.req.param('pluginId'));
  manager.plugins?.forget(bot.id, c.req.param('pluginId'));
  return c.json({ ok: true });
});

const patchBinding = z.object({
  enabled: z.boolean().optional(),
  config: z.record(z.unknown()).optional()
});

pluginRoutes.patch('/bots/:botId/:pluginId', async (c) => {
  const user = c.get('user');
  const bot = await ownedBot(user.id, c.req.param('botId'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);

  const plugin = await visiblePlugin(user.id, c.req.param('pluginId'));
  if (!plugin) return c.json({ error: 'Plugin not found.' }, 404);

  const store = getServices().db.store.plugins;
  const { manager } = getServices();
  if (!store) return c.json({ error: 'Plugins are not available on this installation.' }, 503);

  const existing = await store.botPlugins.find(bot.id, plugin.id);
  if (!existing) return c.json({ error: 'That plugin is not on this bot yet.' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = patchBinding.safeParse(body);
  if (!parsed.success) return c.json({ error: 'Nothing to change.' }, 400);

  let config = existing.config;
  if (parsed.data.config) {
    const checked = validateConfig(plugin.manifest, parsed.data.config);
    if (!checked.ok) return c.json({ error: checked.errors[0], issues: checked.errors }, 400);
    config = checked.config;
  }

  const enabled = parsed.data.enabled ?? existing.enabled;
  const binding = await store.botPlugins.upsert({
    ...existing,
    enabled,
    config,
    runtimeState: enabled ? 'active' : 'disabled',
    lastError: enabled ? existing.lastError : null,
    updatedAt: new Date().toISOString()
  });

  if (parsed.data.config) await manager.plugins?.updateConfig(bot.id, plugin.id, binding.config);
  if (parsed.data.enabled !== undefined) {
    if (binding.enabled) await manager.plugins?.enable(bot.id, plugin.id);
    else await manager.plugins?.disable(bot.id, plugin.id);
  }

  return c.json({ binding });
});

/** Live UI state + the sanitized nodes the renderer draws. */
pluginRoutes.get('/bots/:botId/:pluginId/state', async (c) => {
  const user = c.get('user');
  const bot = await ownedBot(user.id, c.req.param('botId'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);

  const plugin = await visiblePlugin(user.id, c.req.param('pluginId'));
  if (!plugin) return c.json({ error: 'Plugin not found.' }, 404);

  const { manager } = getServices();
  const state: UiBlockState | null = manager.plugins?.stateFor(bot.id, plugin.id) ?? null;
  const layout = manager.plugins?.nodesFor(bot.id, plugin.id) ?? null;
  if (!state && !layout) return c.json({ state: null, nodes: [] });

  const { nodes, dropped } = sanitizeNodes(layout, uiActionsOf(plugin));
  return c.json({ state, nodes, dropped });
});

pluginRoutes.post('/bots/:botId/:pluginId/action', async (c) => {
  const user = c.get('user');
  const bot = await ownedBot(user.id, c.req.param('botId'));
  if (!bot) return c.json({ error: 'Bot not found.' }, 404);

  const plugin = await visiblePlugin(user.id, c.req.param('pluginId'));
  if (!plugin) return c.json({ error: 'Plugin not found.' }, 404);

  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({ action: z.string().min(1).max(40), payload: z.unknown().optional() })
    .safeParse(body);
  if (!parsed.success) return c.json({ error: 'That button is not available.' }, 400);

  // Only actions the manifest declared can ever be sent to a sandbox.
  const allowed = uiActionsOf(plugin);
  if (!allowed.has(parsed.data.action)) {
    return c.json({ error: 'That button is not part of this plugin.' }, 400);
  }

  try {
    const requestId = await getServices().manager.plugins!.runAction(bot.id, plugin.id, parsed.data.action, parsed.data.payload ?? null);
    return c.json({ ok: true, requestId });
  } catch (error) {
    return c.json({ error: (error as Error).message }, 409);
  }
});

/** Config validation for the form, so the user sees problems before saving. */
pluginRoutes.post('/:id/check-config', async (c) => {
  const user = c.get('user');
  const plugin = await visiblePlugin(user.id, c.req.param('id'));
  if (!plugin) return c.json({ error: 'Plugin not found.' }, 404);

  const body = await c.req.json().catch(() => ({}));
  const checked = validateConfig(plugin.manifest, (body ?? {}) as Record<string, unknown>);
  return c.json({ ok: checked.ok, errors: checked.errors, config: checked.config });
});

/** Types the settings form needs, exported so the client and server agree. */
export type PluginConfigField = ConfigField;
export type PluginPermission = Permission;

import path from 'node:path';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { evaluateBundle, fetchRemoteText, sha256, type InstallCandidate, type InstallResult } from './installer.js';
import type { PluginRecord, RegistryEntry, RegistryIndex } from './types.js';

/**
 * Where plugins come from.
 *
 * Built-in (official) plugins ship with the app as plain files, so a fresh
 * install works with no network at all. Community repositories are a single
 * `registry.json` that points at manifests; nothing is downloaded until the
 * user asks for a specific plugin.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUILTIN_URL = 'builtin:official';

/** Works both under tsx (src/) and after `tsc` (dist/). */
function officialDir(): string {
  const candidates = [path.join(HERE, 'official'), path.join(HERE, '..', '..', 'src', 'plugins', 'official')];
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, 'registry.json'))) return candidate;
  }
  return candidates[0];
}

interface OfficialRegistry {
  name: string;
  description: string;
  plugins: { dir: string; featured?: boolean }[];
}

const bundledIndex: RegistryIndex = {
  name: 'AFK Studio Official',
  description: 'Plugins that ship with the app. Reviewed, permission-scoped and updated with it.',
  plugins: []
};

/** Reads the bundled registry.json (a list of directories, not URLs). */
async function readOfficialIndex(): Promise<OfficialRegistry | null> {
  try {
    const text = await readFile(path.join(officialDir(), 'registry.json'), 'utf8');
    const parsed = JSON.parse(text) as OfficialRegistry;
    if (!Array.isArray(parsed.plugins)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function builtinRepositoryUrl(): string {
  return BUILTIN_URL;
}

export function isBuiltinRepo(url: string): boolean {
  return url === BUILTIN_URL;
}

export interface OfficialLoad {
  plugins: PluginRecord[];
  errors: { slug: string; errors: string[] }[];
}

/**
 * Loads and validates every bundled plugin. Runs on every boot so a shipped
 * plugin update is picked up without touching the database by hand.
 */
export async function loadOfficialPlugins(): Promise<OfficialLoad> {
  const index = await readOfficialIndex();
  if (!index) return { plugins: [], errors: [] };

  const root = officialDir();
  const plugins: PluginRecord[] = [];
  const errors: { slug: string; errors: string[] }[] = [];

  for (const entry of index.plugins) {
    const dir = path.join(root, entry.dir);
    const name = entry.dir;
    try {
      const manifestText = await readFile(path.join(dir, 'manifest.json'), 'utf8');
      const manifestSource = JSON.parse(manifestText) as { entry?: string; slug?: string };

      const entryPath = typeof manifestSource.entry === 'string' ? manifestSource.entry : 'index.js';
      // Bundled plugins are single-file today; read every .js next to the manifest.
      const code = await readFile(path.join(dir, path.basename(entryPath)), 'utf8');

      const result = evaluateBundle({
        manifestSource,
        files: [{ path: path.basename(entryPath), content: Buffer.from(code, 'utf8') }],
        origin: 'inline'
      });

      if (!result.ok) {
        errors.push({ slug: name, errors: result.errors });
        continue;
      }

      const candidate = result.candidate;
      if (candidate.warnings.length) {
        errors.push({ slug: name, errors: candidate.warnings });
      }

      const manifest = candidate.manifest!;
      plugins.push({
        id: `official:${manifest.slug}`,
        slug: manifest.slug,
        name: manifest.name,
        version: manifest.version,
        sourceType: 'official',
        repoUrl: BUILTIN_URL,
        verified: true,
        manifest,
        code: candidate.code,
        permissions: manifest.permissions,
        ui: manifest.ui,
        checksum: candidate.checksum,
        installedAt: new Date().toISOString(),
        ownerUserId: null
      });
    } catch (error) {
      errors.push({ slug: name, errors: [(error as Error).message] });
    }
  }

  return { plugins, errors };
}

/** The catalogue shown on the Plugins page: what ships in the box. */
export async function bundledCatalogue(): Promise<RegistryIndex> {
  const index = await readOfficialIndex();
  if (!index) return bundledIndex;

  const loaded = await loadOfficialPlugins();
  return {
    name: index.name,
    description: index.description,
    plugins: loaded.plugins.map((plugin) => ({
      slug: plugin.slug,
      name: plugin.name,
      version: plugin.version,
      author: plugin.manifest.author,
      description: plugin.manifest.description,
      icon: plugin.manifest.icon,
      manifest: `${BUILTIN_URL}/${plugin.slug}`,
      checksum: plugin.checksum
    }))
  };
}

/* ── Community repositories ───────────────────────────────────────────── */

export interface RegistryFetch {
  ok: boolean;
  index?: RegistryIndex;
  error?: string;
}

/** Downloads and validates a repository index. HTTPS only, small and capped. */
export async function fetchRegistryIndex(url: string): Promise<RegistryFetch> {
  const fetched = await fetchRemoteText(url);
  if (!fetched.ok) return { ok: false, error: fetched.error };

  let parsed: unknown;
  try {
    parsed = JSON.parse(fetched.text);
  } catch {
    return { ok: false, error: 'That repository index is not valid JSON.' };
  }

  const candidate = parsed as Partial<RegistryIndex>;
  if (!candidate || typeof candidate.name !== 'string' || !Array.isArray(candidate.plugins)) {
    return { ok: false, error: 'That repository index is missing a name or a plugins list.' };
  }

  const base = new URL(url);
  const plugins: RegistryEntry[] = [];
  for (const entry of candidate.plugins.slice(0, 200)) {
    const item = entry as Partial<RegistryEntry>;
    if (!item || typeof item.slug !== 'string' || typeof item.manifest !== 'string') continue;
    plugins.push({
      slug: item.slug,
      name: typeof item.name === 'string' ? item.name : item.slug,
      version: typeof item.version === 'string' ? item.version : '0.0.0',
      author: typeof item.author === 'string' ? item.author : 'Unknown',
      description: typeof item.description === 'string' ? item.description : '',
      icon: typeof item.icon === 'string' ? item.icon : 'puzzle',
      manifest: new URL(item.manifest, base).toString(),
      checksum: typeof item.checksum === 'string' ? item.checksum : undefined
    });
  }

  return {
    ok: true,
    index: {
      name: candidate.name,
      description: typeof candidate.description === 'string' ? candidate.description : undefined,
      plugins
    }
  };
}

/**
 * Downloads one plugin from a repository: its manifest, then the entry file it
 * names, then verifies the published checksum. Everything still goes through
 * the same validator as an upload.
 */
export async function fetchRegistryPlugin(entry: RegistryEntry): Promise<InstallResult> {
  const manifestText = await fetchRemoteText(entry.manifest);
  if (!manifestText.ok) return { ok: false, errors: [manifestText.error] };

  let manifestSource: { entry?: string };
  try {
    manifestSource = JSON.parse(manifestText.text) as { entry?: string };
  } catch {
    return { ok: false, errors: ['That plugin manifest is not valid JSON.'] };
  }

  const entryFile = typeof manifestSource.entry === 'string' ? manifestSource.entry : 'index.js';
  const entryUrl = new URL(entryFile, entry.manifest).toString();
  const code = await fetchRemoteText(entryUrl);
  if (!code.ok) return { ok: false, errors: [code.error] };

  const buffer = Buffer.from(code.text, 'utf8');

  // Prefer a checksum for the code file; fall back to checking what we got.
  if (entry.checksum) {
    const expected = entry.checksum.replace(/^sha256:/i, '').toLowerCase();
    const actual = sha256(buffer);
    if (expected !== actual) {
      return {
        ok: false,
        errors: [`The downloaded file does not match the published checksum. Expected ${expected.slice(0, 12)}…, got ${actual.slice(0, 12)}…`]
      };
    }
  }

  return evaluateBundle({
    manifestSource,
    files: [{ path: path.basename(entryFile), content: buffer }],
    origin: 'url',
    sourceUrl: entryUrl
  });
}

/** Converts a validated candidate into the row we persist. */
export function toPluginRecord(
  candidate: InstallCandidate,
  options: { ownerUserId: string | null; sourceType: PluginRecord['sourceType']; repoUrl?: string | null; verified?: boolean }
): PluginRecord {
  const manifest = candidate.manifest!;
  return {
    id: crypto.randomUUID(),
    slug: manifest.slug,
    name: manifest.name,
    version: manifest.version,
    sourceType: options.sourceType,
    repoUrl: options.repoUrl ?? null,
    verified: options.verified ?? false,
    manifest,
    code: candidate.code,
    permissions: manifest.permissions,
    ui: manifest.ui,
    checksum: candidate.checksum,
    installedAt: new Date().toISOString(),
    ownerUserId: options.ownerUserId
  };
}

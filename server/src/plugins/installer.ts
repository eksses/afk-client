import crypto from 'node:crypto';
import path from 'node:path';
import { unzipSync } from 'fflate';
import { validateManifest, type ManifestValidation } from './manifest.js';
import { scanPluginCode, crossCheckPermissions, type ScanReport } from './scanner.js';
import { PERMISSION_CATALOG, type Permission } from './types.js';

/**
 * Turns an upload, archive or URL into a validated plugin bundle.
 *
 * Every input path ends here, so the limits live in one place:
 *  - size and file-count caps before anything is decompressed
 *  - path normalisation, so `../` or absolute names cannot escape
 *  - executable files (and any non-JS asset) are dropped
 *  - code is statically scanned before it is ever stored
 */

export const LIMITS = {
  archiveBytes: 2 * 1024 * 1024,
  fileCount: 24,
  totalUncompressedBytes: 4 * 1024 * 1024,
  singleFileBytes: 512 * 1024,
  manifestBytes: 32 * 1024,
  downloadBytes: 2 * 1024 * 1024,
  downloadTimeoutMs: 10_000
} as const;

const ALLOWED_EXTENSIONS = new Set(['.js', '.mjs', '.json', '.md', '.txt', '.css', '.svg', '.png']);

/** Extensions that are never written to disk, whatever their content. */
const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.sh', '.bat', '.ps1', '.cmd', '.com', '.msi', '.dll', '.so', '.dylib', '.node',
  '.wasm', '.jar', '.bin', '.zip', '.tar', '.gz', '.py', '.rb', '.pl', '.php', '.scr', '.vbs', '.jsx.exe'
]);

export interface BundleFile {
  /** Normalised, relative path inside the plugin directory. */
  path: string;
  size: number;
  content: Buffer;
}

export interface InstallCandidate {
  manifest: ReturnType<typeof validateManifest>['manifest'];
  code: string;
  files: BundleFile[];
  checksum: string;
  scan: ScanReport;
  manifestErrors: string[];
  warnings: string[];
  sourceMeta: { origin: 'archive' | 'url' | 'inline'; url?: string };
}

export type InstallResult =
  | { ok: true; candidate: InstallCandidate }
  | { ok: false; errors: string[]; scan?: ScanReport; manifest?: ManifestValidation };

/**
 * Rejects any path that would land outside the plugin directory.
 * Returns the safe relative path, or null.
 */
export function safeRelativePath(input: string): string | null {
  const normalised = input.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!normalised || normalised.length > 200) return null;
  if (normalised.startsWith('/') || /^[a-zA-Z]:/.test(normalised)) return null;
  if (normalised.split('/').some((segment) => segment === '..' || segment === '' || segment === '.')) return null;
  if (/[\0\r\n]/.test(normalised)) return null;
  // Belt and braces: the resolved path must still sit under the root.
  const resolved = path.posix.normalize(normalised);
  if (resolved.startsWith('..') || path.posix.isAbsolute(resolved)) return null;
  return resolved;
}

export function fileExtension(name: string): string {
  return path.posix.extname(name).toLowerCase();
}

function isBlockedFile(name: string): boolean {
  const ext = fileExtension(name);
  if (BLOCKED_EXTENSIONS.has(ext)) return true;
  if (ALLOWED_EXTENSIONS.has(ext)) return false;
  // Anything unexpected (binaries, images with odd extensions) is dropped.
  return true;
}

interface ExtractResult {
  files: BundleFile[];
  errors: string[];
  dropped: string[];
}

/** Extracts a zip in memory with size, count and path checks. */
export function extractArchive(buffer: Buffer): ExtractResult {
  const errors: string[] = [];
  const dropped: string[] = [];
  const files: BundleFile[] = [];

  if (buffer.byteLength > LIMITS.archiveBytes) {
    return { files: [], dropped, errors: [`The archive is ${Math.round(buffer.byteLength / 1024)} KB. The limit is 2 MB.`] };
  }

  let entries: Record<string, Uint8Array>;
  try {
    // filter() sees every entry header *before* decompression, which is what
    // stops a decompression bomb: too many entries are refused up front.
    let seen = 0;
    let declaredTotal = 0;
    entries = unzipSync(new Uint8Array(buffer), {
      filter: (file) => {
        seen += 1;
        declaredTotal += file.originalSize ?? 0;
        if (seen > LIMITS.fileCount) return false;
        if (declaredTotal > LIMITS.totalUncompressedBytes) return false;
        return true;
      }
    });

    if (seen > LIMITS.fileCount) {
      errors.push(`The archive has ${seen} files. The limit is ${LIMITS.fileCount}.`);
      return { files: [], dropped, errors };
    }
    if (declaredTotal > LIMITS.totalUncompressedBytes) {
      errors.push('The archive expands to more than 4 MB. Unpacked size is limited.');
      return { files: [], dropped, errors };
    }
  } catch (error) {
    return { files: [], dropped, errors: [`That file is not a readable .zip: ${(error as Error).message}`] };
  }

  let total = 0;
  for (const [rawName, data] of Object.entries(entries)) {
    if (rawName.endsWith('/')) continue;

    const safe = safeRelativePath(rawName);
    if (!safe) {
      errors.push(`Skipped an unsafe path: ${rawName.slice(0, 80)}`);
      continue;
    }
    if (isBlockedFile(safe)) {
      dropped.push(safe);
      continue;
    }
    if (data.byteLength > LIMITS.singleFileBytes) {
      dropped.push(`${safe} (too large)`);
      continue;
    }
    total += data.byteLength;
    if (total > LIMITS.totalUncompressedBytes) {
      errors.push('The archive expands to more than 4 MB. Unpacked size is limited.');
      return { files: [], dropped, errors };
    }
    files.push({ path: safe, size: data.byteLength, content: Buffer.from(data) });
  }

  if (!files.length) errors.push('No usable plugin files were found in that archive.');
  return { files, dropped, errors };
}

export function sha256(buffer: Buffer | string): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/** Fetches a single manifest/JSON/code file over HTTPS only. */
export async function fetchRemoteText(url: string): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, error: 'That is not a valid address.' };
  }
  if (parsed.protocol !== 'https:') return { ok: false, error: 'Only https:// addresses can be fetched.' };
  if (/^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.)/i.test(parsed.hostname)) {
    return { ok: false, error: 'Addresses on your own machine or local network are blocked.' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LIMITS.downloadTimeoutMs);
  try {
    const response = await fetch(parsed, { signal: controller.signal, redirect: 'follow' });
    if (!response.ok) return { ok: false, error: `The server answered ${response.status}.` };

    // Read with a hard cap instead of trusting content-length.
    const reader = response.body?.getReader();
    if (!reader) {
      const text = await response.text();
      if (Buffer.byteLength(text) > LIMITS.downloadBytes) return { ok: false, error: 'That file is larger than 2 MB.' };
      return { ok: true, text };
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > LIMITS.downloadBytes) {
        await reader.cancel();
        return { ok: false, error: 'That file is larger than 2 MB.' };
      }
      chunks.push(value);
    }
    return { ok: true, text: Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8') };
  } catch (error) {
    return { ok: false, error: `Could not download that file: ${(error as Error).message}` };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Validates a candidate bundle: manifest shape, entry file, static scan and
 * checksum. Nothing is persisted unless this returns ok.
 */
export function evaluateBundle(input: {
  manifestSource: unknown;
  files: { path: string; content: Buffer }[];
  expectedChecksum?: string;
  origin: 'archive' | 'url' | 'inline';
  sourceUrl?: string;
}): InstallResult {
  const validation = validateManifest(input.manifestSource);
  if (!validation.ok || !validation.manifest) {
    return { ok: false, errors: validation.errors, manifest: validation };
  }
  const manifest = validation.manifest;

  const byPath = new Map(input.files.map((file) => [file.path.replace(/^\.\//, ''), file]));
  const entryFile = byPath.get(manifest.entry);
  if (!entryFile) {
    return { ok: false, errors: [`The bundle has no entry file at "${manifest.entry}".`], manifest: validation };
  }

  const code = entryFile.content.toString('utf8');
  const scan = scanPluginCode(code);
  const warnings = [
    ...scan.findings.filter((finding) => finding.severity === 'warn').map((finding) => finding.message),
    ...crossCheckPermissions(manifest.permissions, scan.impliedPermissions).map((finding) => finding.message)
  ];

  if (!scan.ok) {
    return { ok: false, errors: scan.findings.filter((f) => f.severity === 'block').map((f) => f.message), scan, manifest: validation };
  }

  // Checksums protect an unpacked bundle that someone downloaded by hand.
  const checksum = sha256(entryFile.content);
  if (input.expectedChecksum) {
    const expected = input.expectedChecksum.replace(/^sha256:/i, '').toLowerCase();
    if (expected !== checksum) {
      return {
        ok: false,
        errors: [`The file does not match the published checksum. Expected ${expected.slice(0, 12)}…, got ${checksum.slice(0, 12)}…`],
        scan,
        manifest: validation
      };
    }
  }

  return {
    ok: true,
    candidate: {
      manifest,
      code,
      files: input.files.map((file) => ({ path: file.path, size: file.content.byteLength, content: file.content })),
      checksum,
      scan,
      manifestErrors: [],
      warnings,
      sourceMeta: { origin: input.origin, url: input.sourceUrl }
    }
  };
}

/** Extracts an archive and evaluates it in one step (used by uploads). */
export function evaluateArchive(buffer: Buffer, expectedChecksum?: string): InstallResult {
  const extracted = extractArchive(buffer);
  if (extracted.errors.length && !extracted.files.length) {
    return { ok: false, errors: extracted.errors };
  }
  const manifestFile = extracted.files.find((file) => file.path === 'manifest.json' || file.path.endsWith('/manifest.json'));
  if (!manifestFile) {
    return { ok: false, errors: ['The archive has no manifest.json. Every plugin needs one.'] };
  }
  if (manifestFile.size > LIMITS.manifestBytes) {
    return { ok: false, errors: ['The manifest is larger than 32 KB.'] };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestFile.content.toString('utf8'));
  } catch {
    return { ok: false, errors: ['The manifest.json is not valid JSON.'] };
  }

  // Flatten a single top-level folder, which is how most zip tools build files.
  const manifestDir = manifestFile.path.replace(/\/?manifest\.json$/, '');
  const files = extracted.files.map((file) => ({
    path: manifestDir && file.path.startsWith(`${manifestDir}/`) ? file.path.slice(manifestDir.length + 1) : file.path,
    content: file.content
  }));

  const result = evaluateBundle({ manifestSource: parsed, files, expectedChecksum, origin: 'archive' });
  if (!result.ok) return result;
  if (extracted.errors.length) result.candidate.warnings.push(...extracted.errors);
  if (extracted.dropped.length) {
    result.candidate.warnings.push(`Skipped ${extracted.dropped.length} file(s) that are not plugin code.`);
  }
  return result;
}

/** Permission labels + a plain-language summary for the install review step. */
export function permissionSummary(permissions: Permission[]): { key: Permission; label: string; detail: string }[] {
  return permissions.map((permission) => {
    const entry = (PERMISSION_CATALOG as Record<string, { label: string; detail: string }>)[permission];
    return { key: permission, label: entry?.label ?? permission, detail: entry?.detail ?? '' };
  });
}

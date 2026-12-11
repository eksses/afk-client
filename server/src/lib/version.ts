/**
 * The version this build reports.
 *
 * Read from the package manifest beside the compiled file rather than baked in
 * at build time: a self-hosted copy is upgraded by replacing files, and the
 * number in that file is the truth about what is installed. A version string is
 * not worth a 500, so an unreadable manifest answers 'unknown'.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

let cached: string | null = null;

/** Framework-free so both /status and /auth/server-info can use it. */
export function readVersion(): string {
  if (cached) return cached;
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    // dist/lib -> server/  ·  or src/lib -> server/
    const manifest = JSON.parse(readFileSync(join(here, '..', '..', 'package.json'), 'utf8')) as {
      version?: string;
    };
    cached = manifest.version ?? 'unknown';
  } catch {
    cached = 'unknown';
  }
  return cached;
}

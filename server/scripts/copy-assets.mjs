/**
 * `tsc` only emits .ts output. The official plugins are plain files that ship
 * with the app, so they are copied next to the compiled code. Without this a
 * production build would start with an empty plugin library.
 */
import { cp, mkdir, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const from = path.join(root, 'src', 'plugins', 'official');
const to = path.join(root, 'dist', 'plugins', 'official');

if (!existsSync(from)) {
  console.warn('[copy-assets] no official plugin folder, skipping');
  process.exit(0);
}

await mkdir(path.dirname(to), { recursive: true });
await cp(from, to, { recursive: true });
console.log(`[copy-assets] official plugins -> ${path.relative(root, to)} (${(await readdir(to)).length} entries)`);

#!/usr/bin/env node
/**
 * Bundles the API + bot engine into a single Node sidecar binary for Tauri.
 *
 *   node desktop/build-sidecar.mjs
 *
 * Produces desktop/src-tauri/binaries/afk-server-<target-triple>[.exe]
 * Requires `@yao-pkg/pkg` (a maintained pkg fork) which handles native
 * addons such as the SQLite engine.
 */
import { execSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const outDir = path.join(root, 'desktop', 'src-tauri', 'binaries');
mkdirSync(outDir, { recursive: true });

const triple = execSync('rustc -vV')
  .toString()
  .split('\n')
  .find((line) => line.startsWith('host:'))
  ?.replace('host:', '')
  .trim();

if (!triple) {
  console.error('Could not read the Rust host target. Install Rust first: https://rustup.rs');
  process.exit(1);
}

const ext = process.platform === 'win32' ? '.exe' : '';
const target = path.join(outDir, `afk-server-${triple}${ext}`);

console.log('Building server bundle...');
execSync('npm --workspace server run build', { cwd: root, stdio: 'inherit' });

console.log(`Packaging sidecar -> ${target}`);
execSync(
  [
    'npx --yes @yao-pkg/pkg',
    'server/dist/index.js',
    '--targets host',
    `--output "${target}"`,
    '--public'
  ].join(' '),
  { cwd: root, stdio: 'inherit' }
);

if (!existsSync(target)) {
  console.error('Sidecar was not produced.');
  process.exit(1);
}
console.log('Done. Run `cd desktop && npm run tauri build` next.');

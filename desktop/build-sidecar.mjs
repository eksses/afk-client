#!/usr/bin/env node
/**
 * Local convenience wrapper: builds the sidecar for the machine you are on.
 *
 *   node desktop/build-sidecar.mjs
 *
 * All the work — and all the fragile parts — live in sidecar.mjs, which CI
 * calls with an explicit triple. This just asks Rust which triple that is.
 */
import { execSync } from 'node:child_process';
import path from 'node:path';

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
const root = path.resolve(import.meta.dirname, '..');
execSync(
  `node desktop/sidecar.mjs --target ${triple} --out desktop/src-tauri/binaries/afk-server-${triple}${ext}`,
  { cwd: root, stdio: 'inherit' }
);

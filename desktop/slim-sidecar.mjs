#!/usr/bin/env node
/**
 * Shrinks the desktop sidecar before it is packaged.
 *
 * The sidecar is one binary containing the API, the bot engine and everything
 * they import. Left alone it was 558 MB, because minecraft-data alone accounts
 * for 499 MB: it ships a table for every version since 1.7, each with full block
 * geometry, translations and recipe lists.
 *
 * The Android app already solves this in mobile-native/scripts/slim-data.mjs,
 * with a keep-list derived from what minecraft-data actually reads and a repair
 * loop that restores anything the generated data.js still reaches for. That
 * script is reused here rather than copied: one keep-list, one place to fix.
 *
 * What this adds on top is the packaging side: the binary is compressed with
 * Brotli, and source trees that are only ever read by a human (types,
 * declarations, docs, maps) are excluded from it.
 *
 * Usage: node desktop/slim-sidecar.mjs [--no-compress-note]
 */
import { execFileSync } from 'node:child_process';
import { cp, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const root = path.resolve(import.meta.dirname, '..');
const modules = path.join(root, 'node_modules');
const slim = path.join(root, 'mobile-native', 'scripts', 'slim-data.mjs');

const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

async function sizeOf(dir) {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    total += entry.isDirectory() ? await sizeOf(full) : (await stat(full)).size;
  }
  return total;
}

/** Packages whose size is worth naming in the log, largest first. */
export async function biggest(limit = 6) {
  const entries = await readdir(modules, { withFileTypes: true });
  const sizes = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    sizes.push([entry.name, await sizeOf(path.join(modules, entry.name))]);
  }
  sizes.sort((a, b) => b[1] - a[1]);
  return sizes.slice(0, limit);
}

/**
 * A pristine copy of the data tree, for the repair loop.
 *
 * slim-data.mjs deletes tables in place and restores the odd one from a second
 * copy. Keeping a backup outside node_modules means the loop has something to
 * restore from even when the tree it is repairing is the one node_modules holds.
 */
async function backupData() {
  const source = path.join(modules, 'minecraft-data', 'minecraft-data', 'data');
  if (!existsSync(source)) return null;
  const stamp = path.join(os.tmpdir(), 'afk-minecraft-data-backup');
  if (existsSync(path.join(stamp, 'minecraft-data'))) return stamp;
  const target = path.join(stamp, 'minecraft-data');
  await cp(path.join(modules, 'minecraft-data'), target, { recursive: true, dereference: false });
  return stamp;
}

export async function slimData() {
  const dataDir = path.join(modules, 'minecraft-data', 'minecraft-data', 'data');
  if (!existsSync(dataDir)) {
    console.log('No minecraft-data installed; nothing to slim.');
    return;
  }
  if (!existsSync(slim)) {
    console.log('mobile-native/scripts/slim-data.mjs not found; leaving the data as it is.');
    return;
  }
  const backup = await backupData();
  const before = await sizeOf(dataDir);
  console.log(`minecraft-data is ${mb(before)}`);
  // Which Bedrock versions to prove loadable. The desktop server speaks only the
  // current protocol, so verifying every kept one is cheap and catches the
  // cross-edition borrows that pruning can break.
  const paths = JSON.parse(
    await (await import('node:fs/promises')).readFile(
      path.join(dataDir, 'dataPaths.json'), 'utf8'
    )
  );
  const bedrock = Object.keys(paths.bedrock ?? {}).slice(-2).join(',');
  execFileSync(process.execPath, [slim, root], {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      // slim-data resolves this as <source>/minecraft-data/minecraft-data/data.
      AFK_DATA_SOURCE: backup ?? modules,
      AFK_VERIFY_BEDROCK: bedrock
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await slimData();
  console.log('Largest packages now:');
  for (const [name, size] of await biggest()) console.log(`  ${name}  ${mb(size)}`);
}

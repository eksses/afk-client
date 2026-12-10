#!/usr/bin/env node
/**
 * Says what the download is made of, in megabytes, in one screenful.
 *
 * Download size is a product decision here, not a build detail, so it gets a
 * number printed on every build instead of being discovered by whoever uploads
 * the release. If a figure jumps, one of the pruning steps stopped matching and
 * the report says which.
 *
 * Usage: node scripts/size-report.mjs
 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

async function sizeOf(target) {
  let total = 0;
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) total += (await stat(full)).size;
    }
  };
  await walk(target);
  return total;
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

async function main() {
  const parts = [
    ['Node runtime, arm64-v8a', 'node/libnode/bin/arm64-v8a/libnode.so'],
    ['Node runtime, armeabi-v7a', 'node/libnode/bin/armeabi-v7a/libnode.so'],
    ['Bot engine (pruned)', 'app/src/main/assets/nodejs-project'],
    ['App resources and code', 'app/src/main/res'],
    ['Engine source, shared', 'engine/src']
  ];

  const rows = [];
  for (const [label, relative] of parts) {
    try {
      const target = path.join(root, relative);
      const info = await stat(target);
      rows.push([label, info.isDirectory() ? await sizeOf(target) : info.size]);
    } catch {
      rows.push([label, null]);
    }
  }

  const width = Math.max(...rows.map(([label]) => label.length));
  console.log('Download size');
  for (const [label, bytes] of rows) {
    console.log(`  ${label.padEnd(width)}  ${bytes === null ? 'missing' : mb(bytes)}`);
  }

  const runtime = rows.filter(([label]) => label.startsWith('Node runtime')).reduce((sum, [, b]) => sum + (b ?? 0), 0);
  const engine = rows.find(([label]) => label.startsWith('Bot engine'))?.[1] ?? 0;
  const universal = runtime + engine;
  // A universal APK carries every ABI. Two runtime copies plus the engine is
  // what a person actually downloads, before APK compression of the JSON.
  console.log('');
  console.log(`  universal APK payload (before compression): ${mb(universal)}`);
  console.log(`  one-phone APK payload: ${mb(universal - Math.min(...rows.filter(([l]) => l.startsWith('Node runtime')).map(([, b]) => b ?? 0)))}`);
}

main().catch((error) => {
  console.error(`Could not measure: ${error.message}`);
  process.exitCode = 1;
});

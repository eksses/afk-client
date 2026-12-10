#!/usr/bin/env node
/**
 * Packs the bot engine into the app's assets.
 *
 * Three things make a naive copy unusable on a phone:
 *
 *   1. minecraft-data is ~500 MB, almost all of it Bedrock and old protocol
 *      dumps. A Java-only Minecraft session needs a fraction of that.
 *   2. node_modules contains tests, docs, TypeScript sources and native build
 *      leftovers that never run.
 *   3. nodejs-mobile expects the project at assets/nodejs-project with a
 *      package.json at its root.
 *
 * So: install into a scratch directory, prune it down to what a Java bot
 * actually reads, copy, and report the result. The script is boring on purpose;
 * it runs in CI and on a laptop.
 */
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const engineDir = path.join(root, 'engine');
const target = path.join(root, 'app', 'src', 'main', 'assets', 'nodejs-project');

const say = (line) => console.log(`  ${line}`);

async function sizeOf(dir) {
  let total = 0;
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await sizeOf(full);
    else total += (await stat(full)).size;
  }
  return total;
}

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/**
 * minecraft-data keeps one directory per game version per edition. A Java bot
 * only reads the version it connects to, plus the protocol definitions and the
 * small metadata files used to resolve versions.
 */
async function pruneMinecraftData(dir) {
  const dataDir = path.join(dir, 'minecraft-data', 'minecraft-data', 'data');
  const bedrockDir = path.join(dataDir, 'bedrock');
  if (existsSync(bedrockDir)) {
    // `supportsFeature.js` requires the Bedrock `common` folder at import time
    // even for a Java session — four small JSON files. Everything else Bedrock
    // (394 MB of versions) goes.
    for (const entry of await readdir(bedrockDir)) {
      if (entry !== 'common') await rm(path.join(bedrockDir, entry), { recursive: true, force: true });
    }
    const common = path.join(bedrockDir, 'common');
    // minecraft-data's index requires these four at import time, Java or not.
    const keepBedrock = new Set(['features.json', 'protocolVersions.json', 'versions.json', 'legacy.json']);
    for (const entry of await readdir(common).catch(() => [])) {
      if (!keepBedrock.has(entry)) await rm(path.join(common, entry), { recursive: true, force: true });
    }
  }

  // A Java session reads exactly one version's data — but `dataPaths.json`
  // points newer versions at older folders for anything that did not change
  // (1.21.8 still reads `pc/1.16.1` for windows and tints, for example). So the
  // keep set is computed from the paths, not guessed: every folder any kept
  // version references stays, everything else goes.
  const javaData = path.join(dir, 'minecraft-data', 'minecraft-data', 'data', 'pc');
  const pathsFile = path.join(dir, 'minecraft-data', 'minecraft-data', 'data', 'dataPaths.json');
  if (!existsSync(javaData)) return;

  let keep = new Set(['common']);
  try {
    const paths = JSON.parse(await readFile(pathsFile, 'utf8'));
    const versions = Object.keys(paths.pc ?? {});
    // The newest three cover servers that just updated; a few older ones cover
    // servers that pin a version on purpose.
    const wanted = new Set([...versions.slice(-3), '1.20.1', '1.20.4', '1.21.1', '1.21.4', '1.21.8']);
    for (const version of wanted) {
      for (const folder of Object.values(paths.pc[version] ?? {})) {
        keep.add(String(folder).replace(/^pc\//, ''));
      }
      keep.add(version);
    }
  } catch {
    // No paths file: keep everything rather than break the app.
    keep = null;
  }

  if (keep) {
    for (const version of await readdir(javaData)) {
      if (!keep.has(version)) await rm(path.join(javaData, version), { recursive: true, force: true });
    }
    say(`kept pc data for: ${[...keep].filter((v) => v !== 'common').sort().join(', ')}`);
  }
}

/** Remove the folders that only matter while developing a dependency. */
async function pruneNodeModules(dir) {
  const drop = new Set([
    'test',
    'tests',
    '__tests__',
    'examples',
    'example',
    'docs',
    'doc',
    'bench',
    'benchmark',
    'coverage',
    '.github',
    '.nyc_output',
    // Sample and fixture folders are the source of the asset-merger failure:
    // prismarine-nbt ships sample/bigtest.nbt and sample/bigtest.nbt.gz, and
    // AAPT2 sees the pair as the same asset twice. Nothing reads them.
    'sample',
    'samples',
    'fixtures'
  ]);
  // Binaries that are only test material. `.nbt` covers the same prismarine-nbt
  // samples; `.gz` next to a same-named file is what AAPT2 objects to.
  const extensions = ['.ts', '.map', '.md', '.markdown', '.flow', '.tgz', '.log', '.nbt'];

  // Type definitions and a cloud SDK are never loaded at runtime. `@azure` and
  // `rxjs` arrive through `prismarine-auth`; they cost 8 MB and are only used by
  // the Microsoft sign-in path, which this app does not offer.
  for (const folder of ['@types', '@azure', 'rxjs']) {
    const full = path.join(dir, folder);
    if (existsSync(full)) await rm(full, { recursive: true, force: true });
  }
  let removed = 0;

  async function walk(folder, depth) {
    if (depth > 12) return;
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (drop.has(entry.name)) {
          await rm(full, { recursive: true, force: true });
          removed += 1;
          continue;
        }
        await walk(full, depth + 1);
      } else if (extensions.some((extension) => entry.name.endsWith(extension))) {
        // Never delete a package's entry points; only its documentation and
        // source maps. .ts is safe here: nothing requires TypeScript at runtime.
        if (entry.name.endsWith('.d.ts')) continue;
        await rm(full, { force: true });
        removed += 1;
      }
    }
  }

  await walk(dir, 0);
  return removed;
}

async function main() {
  const enginePackage = JSON.parse(await readFile(path.join(engineDir, 'package.json'), 'utf8'));

  console.log('Packing the bot engine for Android');
  if (!existsSync(path.join(engineDir, 'node_modules'))) {
    console.log('  Installing engine dependencies…');
    await run('npm', ['install', '--omit=dev', '--no-audit', '--no-fund'], { cwd: engineDir });
  }

  console.log('  Emptying the asset folder…');
  await rm(target, { recursive: true, force: true });
  await mkdir(path.join(target, 'assets'), { recursive: true });

  console.log('  Copying engine source…');
  for (const entry of ['index.js', 'src', 'assets']) {
    await cp(path.join(engineDir, entry), path.join(target, entry), { recursive: true });
  }

  console.log('  Copying node_modules…');
  await cp(path.join(engineDir, 'node_modules'), path.join(target, 'node_modules'), {
    recursive: true,
    dereference: true,
    filter: (source) => !source.includes(`${path.sep}.bin${path.sep}`)
  });

  const before = await sizeOf(path.join(target, 'node_modules'));
  console.log(`  Pruning (${mb(before)})…`);
  await pruneMinecraftData(path.join(target, 'node_modules'));
  const files = await pruneNodeModules(path.join(target, 'node_modules'));
  const after = await sizeOf(path.join(target, 'node_modules'));

  // The phone starts this file; keep a package.json next to it so any library
  // that reads one finds plain CommonJS-era fields it understands.
  await writeFile(
    path.join(target, 'package.json'),
    JSON.stringify(
      {
        name: 'afk-studio-engine',
        version: enginePackage.version,
        private: true,
        type: 'module',
        main: 'index.js'
      },
      null,
      2
    ),
    'utf8'
  );

  // AAPT2 refuses an asset tree where two files resolve to the same resource
  // name (prismarine-nbt's sample/bigtest.nbt and bigtest.nbt.gz were the pair
  // that broke the first build). Catch it here, where the message is readable.
  const seen = new Map();
  async function checkAssets(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await checkAssets(full);
        continue;
      }
      // AAPT2 only collapses a compression suffix: `bigtest.nbt.gz` becomes an
      // asset named `bigtest.nbt`, which collides with the real one. Ordinary
      // extensions (index.js next to index.d.ts) are distinct and fine.
      const key = path.relative(target, full).replace(/\.(gz|bz2|xz|lz4|zst)$/, '');
      if (seen.has(key)) {
        throw new Error(`two assets resolve to ${key}: ${seen.get(key)} and ${full}`);
      }
      seen.set(key, full);
    }
  }
  await checkAssets(target);

  // minecraft-data is 60 MB of the download. Slim it here rather than in a
  // separate step nobody remembers: packing without slimming is the mistake
  // this guards.
  console.log('  Slimming minecraft-data…');
  await run(process.execPath, [path.join(here, 'slim-data.mjs'), target], { cwd: root }).then(
    (result) => result.stdout.trim().split('\n').forEach(say),
    (error) => {
      // A failed slim is fatal: shipping the fat tree is exactly what we are
      // trying to avoid, and the verifier inside explains what broke.
      throw new Error(error.stdout?.trim() || error.message);
    }
  );

  const total = await sizeOf(target);
  console.log('');
  console.log(`  node_modules ${mb(before)} → ${mb(after)} (${files} files removed)`);
  console.log(`  app/src/main/assets/nodejs-project ${mb(total)}`);
  // The APK lands around this plus two runtime libraries. A sudden jump means a
  // prune rule stopped matching, which is worth noticing before a release.
  if (total > 55 * 1024 * 1024) {
    console.log('  Larger than expected: check the prune rules in slim-data.mjs.');
  }
}

main().catch((error) => {
  console.error(`Could not pack the engine: ${error.message}`);
  process.exitCode = 1;
});

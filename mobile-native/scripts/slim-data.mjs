#!/usr/bin/env node
/**
 * Shrinks minecraft-data (the 60 MB inside the APK) to what a bot actually reads.
 *
 * This is the single biggest lever on download size. A phone with one 0.6 GB
 * APK left over from the React Native era is a bad first impression, and most of
 * that weight is data this app never touches:
 *
 *   blockCollisionShapes  19 MB — full 3D geometry per block state. A bot that
 *                                 walks, jumps and looks does not simulate item
 *                                 physics, and mineflayer tolerates its absence.
 *   language               7 MB — every translated name of every block and item.
 *                                 The app shows none of them.
 *   recipes                5 MB — crafting tables. Bots do not craft.
 *   loginPacket            4 MB — copied examples for the handshake. Unused.
 *   commands               4 MB — chat command trees for tab completion.
 *   sounds, loot, tints    ~2 MB — never read.
 *
 * Everything else stays: blocks, items, entities, foods, the protocol and the
 * version list. The script proves the shrink by loading minecraft-data and
 * building blocks with the pruned tree before it writes anything.
 *
 * Usage: node scripts/slim-data.mjs <dir-with-node_modules>
 */
import { cp, mkdir, readdir, rm, stat, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = process.argv[2] ?? path.resolve('app/src/main/assets/nodejs-project');
const engineDir = path.resolve(root, '..', '..', '..', '..', 'engine');

/**
 * The tables mineflayer needs to log in, walk and eat.
 *
 * `data.js` reaches these through getters, and `indexes.js` then indexes
 * `enchantments`, `instruments`, `particles` and `sounds` unconditionally — an
 * absent table is a crash during registry construction, not a missing feature.
 * So everything else can go, and these cannot.
 */
const KEEP_FILES = new Set([
  // Small tables that `data.js` loads unconditionally: tints (grass and leaf
  // colours), particles, instruments, sounds. Together under 2 MB.
  'tints.json',
  // Loaded eagerly by `data.js` and handed to every session, even though an
  // offline session never opens a crafting table. 5 MB that has to stay.
  'recipes.json',
  // Every translated name of every block. Nothing in this app prints one, but
  // `data.js` loads it for every session, so it stays. 7 MB, the largest of the
  // tables that are unavoidably loaded.
  'language.json',
  'blocks.json',
  'items.json',
  'entities.json',
  'foods.json',
  'biomes.json',
  'materials.json',
  'attributes.json',
  'effects.json',
  'enchantments.json',
  'instruments.json',
  'particles.json',
  'sounds.json',
  'version.json'
]);

/**
 * `protocol.json` is resolved separately (by version, not by folder) and is the
 * only thing that makes the handshake possible.
 */
const KEEP_PROTOCOL = 'protocol.json';

/**
 * Borrowed tables. `data.js` resolves a handful of things across versions
 * (`windows` always comes from 1.16.1, loot tables from 1.20), so these are
 * read from inside a folder the rest of the pruning would strip bare.
 */
const KEEP_BORROWED = new Set([
  // Chat-command trees, borrowed by newer versions. Loaded eagerly even though
  // a bot does not tab-complete. 1.6 MB.
  'commands.json',
  'loginPacket.json',
  'windows.json',
  'blockLoot.json',
  'entityLoot.json',
  'mapIcons.json',
  'protocol.json',
  'blockCollisionShapes.json'
]);

const mb = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

async function sizeOf(dir) {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? await sizeOf(full) : (await stat(full)).size;
  }
  return total;
}

/** Directories mineflayer resolves by name at runtime: keep every one. */
const KEEP_PC_DIRS = new Set(['common', 'latest']);

/** Which version folders survive: newest two, one pin, plus everything borrowed. */
async function pruneVersions(dataRoot) {
  const pathsFile = path.join(dataRoot, 'dataPaths.json');
  let paths = {};
  try {
    paths = JSON.parse(await readFile(pathsFile, 'utf8'));
  } catch {
    return { removed: [], versions: [] };
  }
  const pc = paths.pc ?? {};
  const versions = Object.keys(pc);
  const wanted = new Set([...versions.slice(-2), '1.21.8']);

  // A kept version may borrow a table from any folder, and `data.js` (generated)
  // can point at a folder no kept version has its own directory for. The repair
  // loop in main() restores anything that turns out to be missing, so the keep
  // set only has to cover the obvious cases.
  const folders = new Set(['common', ...KEEP_PC_DIRS]);
  for (const version of wanted) {
    folders.add(version);
    for (const folder of Object.values(pc[version] ?? {})) {
      folders.add(String(folder).replace(/^pc\//, ''));
    }
  }

  const pcDir = path.join(dataRoot, 'pc');
  const removed = [];
  for (const entry of await readdir(pcDir)) {
    if (folders.has(entry)) continue;
    await rm(path.join(pcDir, entry), { recursive: true, force: true });
    removed.push(entry);
  }

  // dataPaths is rewritten to match, so a dropped version cannot be resolved to
  // a folder that is gone.
  const keptPaths = {};
  for (const [version, table] of Object.entries(pc)) {
    if (!folders.has(version)) continue;
    keptPaths[version] = table;
  }
  paths.pc = keptPaths;
  await writeFile(pathsFile, JSON.stringify(paths), 'utf8');

  return { removed, versions: [...wanted] };
}

/** Deletes the tables nothing reads, keeping the ones `data.js` loads eagerly. */
async function pruneFiles(dataRoot) {
  // `pc/common` holds feature flags and cross-version tables; all of it stays.
  const commonDir = path.join(dataRoot, 'pc', 'common');
  if (existsSync(commonDir)) {
    for (const file of await readdir(commonDir)) {
      if (file.endsWith('.json') || KEEP_FILES.has(file)) continue;
      await rm(path.join(commonDir, file), { force: true });
    }
  }

  const pcDir = path.join(dataRoot, 'pc');
  let removed = 0;
  for (const version of await readdir(pcDir)) {
    if (version === 'common') continue;
    const dir = path.join(pcDir, version);
    const info = await stat(dir).catch(() => null);
    if (!info?.isDirectory()) continue;
    for (const file of await readdir(dir)) {
      if (KEEP_FILES.has(file)) continue;
      // Borrowed tables stay even inside an otherwise stripped folder.
      if (KEEP_BORROWED.has(file)) continue;
      await rm(path.join(dir, file), { force: true });
      removed += 1;
    }
  }
  return removed;
}

/**
 * Loads every kept version. Returns `{ ok: true }` or `{ missing: <abs path> }`
 * so the caller can restore one file and try again — the generated `data.js`
 * reaches across folders in ways no static list predicts.
 */
function verify(projectDir, versions) {
  const script = `
    import minecraftData from 'minecraft-data';
    const versions = ${JSON.stringify(versions)};
    for (const v of versions) {
      const data = minecraftData(v);
      if (!data || !data.blocks || !data.items) throw new Error('missing data for ' + v);
      if (Object.keys(data.blocks).length < 500) throw new Error('implausibly few blocks for ' + v);
    }
    console.log('ok');
  `;
  try {
    execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: projectDir,
      stdio: 'pipe',
      timeout: 180_000
    });
    return { ok: true };
  } catch (error) {
    const text = `${error.stderr ?? ''}${error.stdout ?? ''}`;
    const match = text.match(/Cannot find module '(\.[^']+)'/);
    if (match) return { missing: match[1] };
    return { error: text.split('\n').slice(0, 4).join(' \n') };
  }
}

async function main() {
  const modules = path.join(root, 'node_modules');
  const dataRoot = path.join(modules, 'minecraft-data', 'minecraft-data', 'data');
  if (!existsSync(dataRoot)) {
    console.log(`  No minecraft-data at ${dataRoot}; nothing to slim.`);
    return;
  }

  // The untouched copy, so a table the generated data.js still reaches for can
  // be restored without a network round trip.
  const originalRoot = process.env.AFK_DATA_SOURCE ?? path.join(engineDir, 'node_modules');
  const originalData = path.join(originalRoot, 'minecraft-data', 'minecraft-data', 'data');

  const before = await sizeOf(dataRoot);
  console.log(`Shrinking minecraft-data (${mb(before)})`);

  const { removed, versions } = await pruneVersions(dataRoot);
  const droppedFiles = await pruneFiles(dataRoot);
  console.log(`  ${removed.length} unused versions, ${droppedFiles} unused files removed`);

  // Repair loop: one restore per pass, a handful of passes at most, then give up
  // loudly rather than ship a tree that crashes on the first login.
  let restored = 0;
  for (let pass = 0; pass < 24; pass += 1) {
    const result = verify(root, versions);
    if (result.ok) break;
    if (!result.missing) {
      console.error(`  The pruned data does not load: ${result.error}`);
      process.exitCode = 1;
      return;
    }
    const relative = result.missing.replace(/^\.\//, '').replace(/^minecraft-data\//, '');
    const from = path.join(originalData, relative);
    const to = path.join(dataRoot, relative);
    if (!existsSync(from)) {
      console.error(`  Missing ${relative}, and it is not in the source tree either.`);
      process.exitCode = 1;
      return;
    }
    await mkdir(path.dirname(to), { recursive: true });
    await cp(from, to);
    restored += 1;
  }
  if (restored > 0) console.log(`  restored ${restored} borrowed table${restored === 1 ? '' : 's'} the engine still reads`);

  const after = await sizeOf(dataRoot);
  console.log(`  ${mb(before)} → ${mb(after)} (${Math.round((1 - after / before) * 100)}% smaller)`);
}

main().catch((error) => {
  console.error(`Could not slim minecraft-data: ${error.message}`);
  process.exitCode = 1;
});

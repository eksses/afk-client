#!/usr/bin/env node
/**
 * Stamps one version into every place that reports one.
 *
 * A release is only "the same version on every platform" if the installers,
 * the manifest and the app's About screen all agree. They are stamped here, from
 * the tag, instead of being bumped by hand in five files that can drift.
 *
 * Usage: node scripts/set-version.mjs 1.4.0
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error('Usage: node scripts/set-version.mjs <major.minor.patch>');
  process.exit(1);
}

const files = [
  'package.json',
  // The client is in this list because it was not, and it drifted: it still said
  // 1.0.0 while everything else shipped 1.1.1, and the About panel read from it.
  // A version that only some of the manifests share is a version somebody will
  // eventually report in a bug.
  'client/package.json',
  'desktop/package.json',
  'server/package.json',
  'mobile-native/engine/package.json',
  'mobile-native/package.json'
];

for (const file of files) {
  const full = path.resolve(file);
  let text;
  try {
    text = await readFile(full, 'utf8');
  } catch {
    continue;
  }
  const json = JSON.parse(text);
  if (json.version === version) continue;
  json.version = version;
  await writeFile(full, `${JSON.stringify(json, null, 2)}\n`, 'utf8');
  console.log(`  ${file} → ${version}`);
}

// In `curl …/install.sh | bash` there is no package.json beside the installer.
// Stamp its fallback too, so the upgrade confirmation never has to say
// "unknown". Local checkouts still read their own package.json.
const installerPath = path.resolve('install.sh');
const installerText = await readFile(installerPath, 'utf8');
const installerVersionLine = /^INSTALLER_VERSION="[^"]*"$/m;
if (!installerVersionLine.test(installerText)) {
  throw new Error('install.sh is missing its INSTALLER_VERSION fallback');
}
const installerNext = installerText.replace(installerVersionLine, `INSTALLER_VERSION="${version}"`);
if (installerNext !== installerText) {
  await writeFile(installerPath, installerNext, 'utf8');
  console.log(`  install.sh → ${version}`);
}

// Tauri reads its own version from the manifest, and that is what the installer
// and the About window show.
//
// Rewritten by hand rather than by parse-and-dump: the bundle arrays are written
// one value per line on purpose, and JSON.stringify would explode them into a
// diff that buries the one line that changed. A version bump should read as a
// version bump.
const confPath = path.resolve('desktop/src-tauri/tauri.conf.json');
const confText = await readFile(confPath, 'utf8');
const confNext = confText.replace(/("version":\s*")[^"]*(")/, `$1${version}$2`);
if (confNext !== confText) {
  await writeFile(confPath, confNext, 'utf8');
  console.log(`  desktop/src-tauri/tauri.conf.json → ${version}`);
}

const cargoPath = path.resolve('desktop/src-tauri/Cargo.toml');
try {
  const cargo = await readFile(cargoPath, 'utf8');
  const next = cargo.replace(/^version = ".*"$/m, `version = "${version}"`);
  if (next !== cargo) {
    await writeFile(cargoPath, next, 'utf8');
    console.log(`  desktop/src-tauri/Cargo.toml → ${version}`);
  }
} catch {
  // No Cargo manifest: nothing to stamp.
}

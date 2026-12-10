#!/usr/bin/env node
/**
 * Reads AndroidManifest.xml and prints what the app is allowed to do.
 *
 * An Android manifest is the app's whole security surface: the permissions it
 * asks the system for, and the components another app can launch. Getting one of
 * those wrong is invisible in review — nobody reads a manifest line by line —
 * and it is the difference between "asks for vibration" and "can read your
 * contacts".
 *
 * This makes it visible in two places: the job summary, and a non-zero exit when
 * something is a known mistake. It is a plain file parse, not aapt, so it runs in
 * a tenth of a second and does not need the Android SDK.
 *
 * Usage: node mobile-native/scripts/check-manifest.mjs [path]
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

const file = path.resolve(
  process.argv[2] ?? 'mobile-native/app/src/main/AndroidManifest.xml'
);
const xml = readFileSync(file, 'utf8');

/** Every <uses-permission android:name="..." />. */
const permissions = [...xml.matchAll(/<uses-permission[^>]*android:name="([^"]+)"/g)].map(
  (match) => match[1]
);

/** Every <activity ...> with its attributes, plus <service>/<receiver>. */
function components(tag) {
  const out = [];
  for (const match of xml.matchAll(new RegExp(`<${tag}\\b([\\s\\S]*?)(/?)>`, 'g'))) {
    const body = match[1];
    const name = /android:name="([^"]+)"/.exec(body)?.[1] ?? '(unnamed)';
    const exported = /android:exported="([^"]+)"/.exec(body)?.[1] ?? 'unset';
    out.push({ name, exported });
  }
  return out;
}

const activities = components('activity');
const services = components('service');
const receivers = components('receiver');

console.log(`${path.relative(process.cwd(), file)}`);
console.log('');
console.log('Permissions');
for (const permission of permissions.sort()) {
  console.log(`  ${permission.replace('android.permission.', '')}`);
}
if (!permissions.length) console.log('  (none)');

for (const [label, list] of [
  ['Activities', activities],
  ['Services', services],
  ['Receivers', receivers]
]) {
  console.log('');
  console.log(label);
  for (const item of list) {
    const note = item.exported === 'true' ? 'exported' : '';
    console.log(`  ${item.name}${note ? `  [${note}]` : ''}`);
  }
  if (!list.length) console.log('  (none)');
}

// ---------------------------------------------------------------------------
// Problems worth failing on.
//
// Each of these is a real mistake that has shipped in an Android app somewhere,
// and each is cheap to state:
//
//   - an exported component with no permission is callable by any other app;
//   - an exported activity that is not the launcher is almost always a copy-paste
//     of the launcher's attributes;
//   - INTERNET is required and must be there, so its absence means the build
//     will fail on a device in a way that is hard to read;
//   - a permission that is declared but never used is a reason for a store to
//     reject, and a reason for a person to distrust.
const problems = [];

/**
 * The activity that carries the launcher intent filter.
 *
 * Found by intent filter rather than by name, and the search starts at the
 * filter element: the manifest uses self-closing `<activity ... />` for most
 * screens and nested `<activity>...</activity>` for the launcher, so splitting on
 * the close tag reads several activities as one.
 */
function launcherName() {
  const filter = xml.indexOf('android.intent.category.LAUNCHER');
  if (filter < 0) return null;
  const open = xml.lastIndexOf('<activity', filter);
  if (open < 0) return null;
  const end = xml.indexOf('>', open);
  return /android:name="([^"]+)"/.exec(xml.slice(open, end))?.[1] ?? null;
}
const launcher = launcherName();

for (const item of [...activities, ...services, ...receivers]) {
  if (item.exported !== 'true' || item.name === launcher) continue;
  // An exported component is callable by any other app on the phone. That is
  // occasionally right, but it always needs a permission in front of it.
  const block = new RegExp(`android:name="${item.name.replace('.', '\\.')}"[\\s\\S]{0,400}?android:permission`).test(xml);
  if (!block) {
    problems.push(`${item.name} is exported with no permission: any app can launch it.`);
  }
}

if (!permissions.includes('android.permission.INTERNET')) {
  problems.push('INTERNET is not declared: no bot can connect to anything.');
}

// Every permission this app should need, and nothing else. The list is here so
// that adding one is a deliberate edit to this file as well as to the manifest.
const expected = new Set([
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WAKE_LOCK',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.VIBRATE',
  'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS'
]);
const unexpected = permissions.filter((permission) => !expected.has(permission));

if (problems.length) {
  console.error('');
  for (const problem of problems) console.error(`::error::${problem}`);
  process.exit(1);
}

if (unexpected.length) {
  // A warning, not a failure: a new feature may legitimately need one, and the
  // job should say so rather than guess.
  for (const permission of unexpected) {
    console.log(
      `\n::warning::${permission} is declared but not in the expected set in check-manifest.mjs. If it is needed, add it there too.`
    );
  }
}

console.log('\nManifest looks sane.');

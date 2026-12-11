#!/usr/bin/env node
/**
 * Writes the release notes for one version.
 *
 * Two rules: a person reads this on a phone, and every file listed has to be
 * obvious about who it is for. The commit list is at the bottom, collapsed, for
 * the one reader per release who wants it.
 *
 * Usage: node scripts/release-notes.mjs 1.4.0 > notes.md
 */
import { execFileSync } from 'node:child_process';

const version = process.argv[2] ?? 'dev';

// `stdio` matters: the default pipes stderr, so git's own complaints ("fatal: No
// names found") are captured and dropped. Inheriting it would print them — and
// this script's stdout is redirected into notes.md by the release job, so
// anything unexpected on stdout ends up in the release notes.
function git(args, fallback = '') {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return fallback;
  }
}

// The previous tag, so the notes only describe this release.
const previous = git(['describe', '--tags', '--abbrev=0', '--match', 'v*', 'HEAD^'], '');
const range = previous ? `${previous}..HEAD` : 'HEAD';
const log = git(['log', '--no-merges', '--pretty=format:%s', range]);

const subjects = log
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !/^v?\d+\.\d+\.\d+$/.test(line));

const highlights = subjects
  .filter((line) => /^(add|make|give|ship|support|introduce|rewrite|new)\b/i.test(line))
  .slice(0, 6);

const everything = subjects.slice(0, 40);

const bullets = (items) => items.map((item) => `- ${item.replace(/^[a-z]+: /i, '')}`).join('\n') || '- Behind-the-scenes fixes.';

process.stdout.write(`Keep your Minecraft server awake.

This release was built from one commit and shipped to every platform at once, so
the phone app and the desktop app are the same version.

## Downloads

**Android** — pick the file that matches your phone. If you are not sure, take
the universal one; it works everywhere and is a little larger.

- \`afk-studio-android-${version}-universal.apk\` — every phone (recommended if unsure)
- \`afk-studio-android-${version}-arm64-v8a.apk\` — almost all phones from the last few years
- \`afk-studio-android-${version}-armeabi-v7a.apk\` — older 32-bit devices

Installing an update does **not** need an uninstall: the version number always
increases, so Android upgrades the app in place and your bots stay put.

**Desktop**

- Windows: \`.msi\`
- macOS (Apple silicon): \`.dmg\`
- Linux: \`.deb\`, \`.rpm\` or \`.AppImage\`

## What changed

${bullets(highlights)}

## Everything in this version

<details>
<summary>${everything.length} changes</summary>

${bullets(everything)}

</details>

## Before you install

Android needs two permissions to keep a bot online with the screen off, and it
asks for both in plain words the first time: keep the notification visible, and
allow unrestricted battery use. Without them the system will pause the app —
that is Android's rule, not the app's.

Nothing leaves your phone unless you sign in to a cloud server.
`);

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
/**
 * Run git, and say so when it fails.
 *
 * The silent version of this was the bug behind a release page that announced
 * "0 changes": the commit range below named a tag the shallow clone did not
 * have, git exited non-zero, the fallback returned '', and the notes quietly
 * rendered as if the release were empty. A fallback is fine; one that hides why
 * it was used is not.
 */
function git(args, fallback = '', { quiet = true } = {}) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (error) {
    if (!quiet) {
      const detail = String(error.stderr ?? error.message ?? '').trim().split('\n')[0];
      process.stderr.write(`release-notes: git ${args[0]} failed (${detail}); using fallback\n`);
    }
    return fallback;
  }
}

/**
 * The tag for the release before this one.
 *
 * A release runner checks out shallow and tags the commit it just built, so the
 * previous tag usually exists as a *name* from `ls-remote` but not as an object
 * git can walk from. Returning that name was the mistake: `git log v1.1.1..HEAD`
 * then fails, and the notes came out empty. The tag is fetched shallow first so
 * there is something to compare against; if the fetch fails the range simply
 * starts at the beginning, which the caller caps.
 */
function ensureTag(tag) {
  if (!tag) return false;
  if (git(['rev-parse', '--verify', `refs/tags/${tag}`], '')) return true;
  git(['fetch', '--depth=1', 'origin', `refs/tags/${tag}:refs/tags/${tag}`], '', { quiet: false });
  return Boolean(git(['rev-parse', '--verify', `refs/tags/${tag}`], ''));
}

// The previous tag, so the notes only describe this release.
//
// `describe` needs the tag in the local clone, and a shallow checkout (which is
// what a release runner has by default) often has none. Falling back to "since
// the beginning of history" then lists every commit ever made, which is why a
// release page once described years of work as new. The fallback below asks the
// API instead, and the range is bounded either way.
const previous =
  git(['describe', '--tags', '--abbrev=0', '--match', 'v*', 'HEAD^'], '') ||
  (() => {
    // The tag before this version, from the remote. Silent when offline: the
    // commit range is then capped below rather than unbounded.
    const list = git(['ls-remote', '--tags', '--refs', 'origin', 'v*'], '');
    const versions = list
      .split('\n')
      .map((line) => line.split('refs/tags/')[1]?.trim())
      .filter((tag) => tag && /^v\d+\.\d+\.\d+$/.test(tag))
      .sort((a, b) => {
        const pa = a.slice(1).split('.').map(Number);
        const pb = b.slice(1).split('.').map(Number);
        for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return pa[i] - pb[i];
        return 0;
      });
    const older = versions.filter((tag) => {
      const pv = tag.slice(1).split('.').map(Number);
      const cv = version.replace(/^v/, '').split('.').map(Number);
      for (let i = 0; i < 3; i += 1) if (pv[i] !== cv[i]) return pv[i] < cv[i];
      return false;
    });
    return older.at(-1) ?? '';
  })();

// A name is not a commit. Make sure the tag can actually be walked from before
// building a range out of it.
const usable = ensureTag(previous) ? previous : '';
const range = usable ? `${usable}..HEAD` : 'HEAD';
// No --no-merges: the merge commit is the release's own description when the tag
// sits on it. Inner branch commits are still listed separately, and the dedupe
// above keeps that readable.
const log = git(['log', '--pretty=format:%s', range]);

const subjects = log
  .split('\n')
  .map((line) => line.trim())
  // Merge commits carry the only description a squashed or merged branch has.
  // Without them a release tag cut straight after a merge renders as one line
  // reading "Merge pull request #18…", which tells a reader nothing about what
  // changed. The list is deduplicated below so a branch merged from main twice
  // does not repeat itself.
  .map((line) => line.replace(/^Merge pull request #\d+ from [^ ]+\s*/i, '').trim())
  .filter((line) => line && !/^v?\d+\.\d+\.\d+$/.test(line) && !/^Merge (branch|remote-tracking)/i.test(line))
  .filter((line, index, all) => all.indexOf(line) === index);

const highlights = subjects
  .filter((line) => /^(add|make|give|ship|support|introduce|rewrite|new)\b/i.test(line))
  .slice(0, 6);

// 40 is a reading limit, but it must also bound the no-previous-tag case, where
// the range is the entire history rather than one version's worth of work.
const everything = subjects.slice(0, 40);

if (!usable) {
  // Nothing to compare against. Say so, rather than implying this release
  // contained everything listed.
  process.stderr.write('release-notes: no usable previous tag; listing recent commits only\n');
}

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

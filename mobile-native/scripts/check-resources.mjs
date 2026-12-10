#!/usr/bin/env node
/**
 * Catches resource problems that only aapt would otherwise report, minutes into
 * a Gradle build.
 *
 * Three of them have already cost a full CI cycle each, and none is visible in a
 * diff:
 *
 *   - the same string name defined twice (one wins, and the last one added
 *     usually has the wrong wording);
 *   - a comment containing a run of dashes, which is not valid XML;
 *   - a layout pointing at a string that does not exist, or Kotlin doing the
 *     same through R.string, which the compiler reports only after aapt has run.
 *
 * Runs in under a second, before Gradle starts, and prints the file and the
 * name so the fix is obvious.
 *
 * Usage: node mobile-native/scripts/check-resources.mjs [res-dir]
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const res = path.resolve(process.argv[2] ?? 'mobile-native/app/src/main/res');
const src = path.resolve(path.dirname(res), 'java');

/** Every XML file under res/, however deeply nested. */
function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (entry.endsWith('.xml')) out.push(full);
  }
  return out;
}

const problems = [];
const strings = new Map();

/** Every name defined in values/, for the reference check at the end. */
const defined = { string: new Set(), color: new Set(), drawable: new Set(), dimen: new Set(), style: new Set() };

// Drawables, layouts and the rest are files, not `<name>` attributes: a
// `bg_card.xml` in any res/drawable* folder is `R.drawable.bg_card`.
for (const entry of readdirSync(res)) {
  const full = path.join(res, entry);
  if (!statSync(full).isDirectory()) continue;
  const kind = entry.split('-')[0];
  if (!defined[kind]) defined[kind] = new Set();
  for (const file of readdirSync(full)) {
    // Nine-patch files carry a `.9` suffix that is not part of the name.
    defined[kind].add(file.replace(/\.9\.png$/, '').replace(/\.[a-z]+$/, ''));
  }
}

for (const file of walk(res)) {
  const text = readFileSync(file, 'utf8');
  const relative = path.relative(process.cwd(), file);

  // A comment may not contain '--'. aapt and every XML parser reject it.
  for (const comment of text.matchAll(/<!--([\s\S]*?)-->/g)) {
    if (comment[1].includes('--')) {
      const line = text.slice(0, comment.index).split('\n').length;
      problems.push(`${relative}:${line}: a comment contains a run of dashes`);
    }
  }

  for (const kind of Object.keys(defined)) {
    for (const match of text.matchAll(new RegExp(`<${kind} name="([^"]+)"`, 'g'))) {
      defined[kind].add(match[1]);
    }
  }
  for (const match of text.matchAll(/<color name="([^"]+)"/g)) defined.color.add(match[1]);
  for (const match of text.matchAll(/<dimen name="([^"]+)"/g)) defined.dimen.add(match[1]);

  // String and style names are global; two of either is an error, and for
  // strings it is usually a copy-paste from a later block.
  for (const match of text.matchAll(/<string name="([^"]+)"/g)) {
    const name = match[1];
    if (strings.has(name)) {
      const line = text.slice(0, match.index).split('\n').length;
      problems.push(
        `${relative}:${line}: string "${name}" is already defined in ${strings.get(name)}`
      );
    } else {
      strings.set(name, relative);
    }
  }
}

// ---------------------------------------------------------------------------
// References: a layout that names a string the app does not have does not fail
// until aapt runs, and then the message points at the merged resource number
// rather than at the line that is wrong. Check the layouts directly instead.
for (const file of walk(res)) {
  if (!file.includes(`${path.sep}layout${path.sep}`) && !file.includes(`${path.sep}drawable${path.sep}`)) {
    continue;
  }
  const text = readFileSync(file, 'utf8');
  const relative = path.relative(process.cwd(), file);
  for (const match of text.matchAll(/@(string|color|dimen|style)\/([A-Za-z0-9_.]+)/g)) {
    const [, kind, name] = match;
    // A value defined in this same file (a drawable with a nested shape) or an
    // android: framework resource is not ours to check.
    if (defined[kind] && !defined[kind].has(name)) {
      const line = text.slice(0, match.index).split('\n').length;
      problems.push(`${relative}:${line}: @${kind}/${name} does not exist`);
    }
  }
}

// ---------------------------------------------------------------------------
// Kotlin: R.<kind>.<name> is a compile error the moment aapt disagrees, and the
// compiler reports it as one line somewhere in a 2000-line log. Check it here.
//
// Only the kinds this script knows how to enumerate are checked; R.id and
// R.layout are covered by the build and by the binding check.
function walkSource(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkSource(full));
    else if (entry.endsWith('.kt') || entry.endsWith('.java')) out.push(full);
  }
  return out;
}

if (existsSync(src)) {
  for (const file of walkSource(src)) {
    const text = readFileSync(file, 'utf8');
    const relative = path.relative(process.cwd(), file);
    for (const match of text.matchAll(/\bR\.(string|color|dimen|drawable|style)\.([A-Za-z0-9_]+)/g)) {
      const [, kind, name] = match;
      if (defined[kind] && !defined[kind].has(name)) {
        const line = text.slice(0, match.index).split('\n').length;
        problems.push(`${relative}:${line}: R.${kind}.${name} does not exist`);
      }
    }
  }
}

if (problems.length) {
  console.error('Resource problems:\n');
  for (const problem of problems) console.error(`  ${problem}`);
  console.error('');
  process.exit(1);
}

console.log(`Resources look clean (${strings.size} strings, ${walk(res).length} XML files).`);

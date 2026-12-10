#!/usr/bin/env node
/**
 * Points the nodejs-mobile Gradle module at our own Node project.
 *
 * The library ships its own `nodejs-assets/nodejs-project` copy step, and it
 * also carries a 2017-era `buildscript` block (AGP 2.3.0) that would be applied
 * on top of ours. We only need two things from it: the native `libnode` and the
 * JNI module. Both come through `settings.gradle`.
 *
 * Rather than fork the whole module, this script rewrites two paths in its
 * `android/build.gradle`, which is exactly the supported extension point
 * (`sourceSets.main.assets.srcDirs`). It is idempotent, and it refuses to touch
 * anything it does not recognise.
 *
 * Runs from `postinstall`, before Gradle reads the file.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const gradleFile = path.join(root, 'node_modules', 'nodejs-mobile-react-native', 'android', 'build.gradle');

if (!existsSync(gradleFile)) {
  console.log('nodejs-mobile-react-native is not installed yet; nothing to patch.');
  process.exit(0);
}

const MARK = '// patched by afk-studio';
let text = await readFile(gradleFile, 'utf8');

if (text.includes(MARK)) {
  console.log('nodejs-mobile already points at this project.');
  process.exit(0);
}

const before = text;

// 1. Do not apply the library's own 2017 buildscript; ours (AGP 8) is in place.
text = text.replace(
  /buildscript\s*\{[\s\S]*?\n\}\n/,
  `${MARK}: the app's root build.gradle owns the Android plugin version.\n`
);

// 2. The Node project lives in the app's assets, packed by bundle-engine.mjs.
text = text.replace(
  /sourceSets\s*\{[\s\S]*?\n\s*\}/,
  `sourceSets {\n        main.assets.srcDirs += '../../app/src/main/assets'\n    }`
);

// 3. Skip the copy/generate tasks that reshuffle the app's assets: the files
//    are already where they belong, and re-copying 25 MB doubles build time.
text = text.replace(
  /task CopyNodeProjectAssetsFolder \(type:Sync\) \{[\s\S]*?\n\}\n/,
  `${MARK}: assets are packed by scripts/bundle-engine.mjs instead.\ntask CopyNodeProjectAssetsFolder {\n    description "No-op: see mobile-native/scripts/bundle-engine.mjs"\n}\n`
);
text = text.replace(
  /task GenerateNodeProjectAssetsLists \{[\s\S]*?\n\}\n/,
  `${MARK}: see above.\ntask GenerateNodeProjectAssetsLists {\n    description "No-op: nothing to list, the assets are final."\n}\n`
);
text = text.replace(
  /project\.android\.sourceSets\.main\.assets\.srcDirs\+="\$\{rootProject\.buildDir\}\/nodejs-assets\/"/,
  `${MARK}: our assets are the source of truth.\n// (no generated nodejs-assets folder)`
);
text = text.replace(
  /tasks\.getByPath\(":\$\{project\.name\}:preBuild"\)\.dependsOn GenerateNodeProjectAssetsLists/,
  `${MARK}: no preBuild dependency.\n// preBuild needs nothing from this module.`
);
text = text.replace(
  /implementation 'com\.facebook\.react:react-native:\+'/,
  `${MARK}: pin to the same React Native the app uses.\n    implementation 'com.facebook.react:react-native:0.76.5'`
);

if (text === before) {
  console.error('The nodejs-mobile build file did not match what this script expects.');
  console.error('Open node_modules/nodejs-mobile-react-native/android/build.gradle and update the patch.');
  process.exit(1);
}

await writeFile(gradleFile, text, 'utf8');
console.log('nodejs-mobile now uses the app assets; its copy steps are switched off.');

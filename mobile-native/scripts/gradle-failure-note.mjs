#!/usr/bin/env node
/**
 * Turns a Gradle log into a summary a person can read in the Actions tab.
 *
 * Gradle buries the actual cause under sixty lines of "What went wrong:" prose
 * and a build scan offer. This pulls out the lines that matter and groups the
 * rest, so a failed build says something instead of printing a wall.
 *
 * Usage: node gradle-failure-note.mjs /tmp/gradle.log >> "$GITHUB_STEP_SUMMARY"
 */
import { readFileSync } from 'node:fs';

const path = process.argv[2];
let log = '';
try {
  log = readFileSync(path, 'utf8');
} catch {
  console.log('No Gradle log was written.');
  process.exit(0);
}

const lines = log.split('\n');

const errors = [];
for (let i = 0; i < lines.length; i += 1) {
  const line = lines[i];
  if (/^e: |^\s*e: |error:|FAILURE: Build failed|Caused by:|^> Task .* FAILED|Execution failed for task/.test(line)) {
    errors.push(line.trim());
    // Kotlin and javac both put the explanation on the following lines.
    for (let j = i + 1; j < Math.min(i + 6, lines.length); j += 1) {
      const next = lines[j].trim();
      if (!next) break;
      if (/^e: |^error:|^Caused by:/.test(next)) break;
      errors.push(`   ${next}`);
    }
  }
}

const unique = [...new Set(errors)].slice(0, 60);

const out = [];
out.push('## Gradle failed');
out.push('');
if (unique.length === 0) {
  out.push('No error lines matched. Last 40 lines of the log:');
  out.push('');
  out.push('```');
  out.push(...lines.slice(-40));
  out.push('```');
} else {
  out.push('```');
  out.push(...unique);
  out.push('```');
}

const kotlin = unique.filter((line) => line.startsWith('e:')).length;
if (kotlin > 0) {
  out.push('');
  out.push(`${kotlin} Kotlin error${kotlin === 1 ? '' : 's'}. The first one is usually the only real one; the rest cascade from it.`);
}

process.stdout.write(out.join('\n'));

#!/usr/bin/env node
/**
 * Turns a Gradle failure into a short note for the workflow step summary.
 *
 * Why this exists: the raw build log is a separate archive that a restricted
 * network cannot fetch, while the step summary is part of the check run and can
 * be read with a single API call. The interesting part of a Gradle failure is
 * the "What went wrong" section; everything above it is noise.
 */
import { readFileSync } from 'node:fs';

const file = process.argv[2];
let text = '';
try {
  text = readFileSync(file, 'utf8');
} catch {
  console.log('### Build failed\n\nNo log was written.');
  process.exit(0);
}

// Strip ANSI colour codes, then keep the part that names a cause.
const plain = text.replace(/\u001b\[[0-9;]*m/g, '');
const at = plain.lastIndexOf('What went wrong');
const excerpt = at >= 0 ? plain.slice(at, at + 3000) : plain.slice(-3000);

console.log('### Gradle failed\n');
console.log('```text');
console.log(excerpt.trim());
console.log('```');

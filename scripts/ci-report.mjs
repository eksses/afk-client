#!/usr/bin/env node
/**
 * Posts a failed build's real error to the pull request.
 *
 * The raw log archive is not reachable from every network (locked-down CI
 * mirrors, phones), so the useful part is copied into a comment where it can be
 * read with an ordinary API call.
 *
 * Usage: node scripts/ci-report.mjs <logfile> <label>
 *   GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_EVENT_PATH are read from the env.
 */
import { readFileSync } from 'node:fs';

const [, , logPath = '', label = 'Build'] = process.argv;
const token = process.env.GITHUB_TOKEN;
const repo = process.env.GITHUB_REPOSITORY;

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

const event = readJson(process.env.GITHUB_EVENT_PATH ?? '');
const prNumber = event?.pull_request?.number ?? event?.issue?.number;
if (!token || !repo || !prNumber) {
  console.log('Nothing to report to: no pull request in this run.');
  process.exit(0);
}

let log = '';
try {
  log = readFileSync(logPath, 'utf8');
} catch {
  console.log(`No log at ${logPath}.`);
  process.exit(0);
}

const lines = log.split('\n');

// Gradle's interesting lines start with e:, error:, or > Task ... FAILED.
const errors = lines.filter((line) =>
  /^(e: |error:|FAILURE: Build failed|> Task .* FAILED|Caused by:|\* What went wrong:)/.test(line.trim())
);

// Always include the tail: a task name says nothing about why it failed.
const tail = lines.slice(-80).join('\n');
const body = [
  `### ${label} failed`,
  '',
  errors.length > 0
    ? ['The first error is usually the only real one:', '', '```', ...[...new Set(errors)].slice(0, 25), '```'].join('\n')
    : 'No recognised error lines above; the end of the log is below.',
  '',
  '<details><summary>End of the build log</summary>',
  '',
  '```',
  tail,
  '```',
  '',
  '</details>',
  '',
  `<sub>run ${process.env.GITHUB_RUN_ID ?? ''}</sub>`,
].join('\n');

const response = await fetch(`https://api.github.com/repos/${repo}/issues/${prNumber}/comments`, {
  method: 'POST',
  headers: {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'content-type': 'application/json',
  },
  body: JSON.stringify({ body: body.slice(0, 60000) }),
});

console.log(response.ok ? 'Posted the failure to the pull request.' : `Could not comment: ${response.status}`);

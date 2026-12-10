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
// A pull request, or the branch's open pull request when this is a tag push —
// a broken release build is worth a comment either way.
let prNumber = event?.pull_request?.number ?? event?.issue?.number;
if (!token || !repo) {
  console.log('No token or repository; nothing to report to.');
  process.exit(0);
}
if (!prNumber) {
  const branch = (event?.ref ?? '').replace('refs/heads/', '');
  const found = await fetch(
    `https://api.github.com/repos/${repo}/pulls?state=open&head=${encodeURIComponent(repo.split('/')[0])}:${encodeURIComponent(branch)}`,
    { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' } }
  )
    .then((r) => (r.ok ? r.json() : []))
    .catch(() => []);
  prNumber = Array.isArray(found) && found.length > 0 ? found[0].number : null;
}
if (!prNumber) {
  console.log('No open pull request for this ref.');
  process.exit(0);
}

let log = '';
try {
  log = logPath ? readFileSync(logPath, 'utf8') : '';
} catch {
  log = '';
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
  tail || 'The step failed before it printed anything. Open the run log for the full output.',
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

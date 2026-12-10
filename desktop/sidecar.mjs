#!/usr/bin/env node
/**
 * Builds the desktop sidecar: the API and bot engine packaged as one binary.
 *
 * Exists because the packaging step, not the app, is what actually breaks. Two
 * ways it does, both handled here:
 *
 *   1. `pkg` resolves `node22` to whatever the newest patch release is, then
 *      downloads that exact base binary from a GitHub release. On the day a new
 *      Node patch ships, upstream is out of step and the tag 404s. Pinning is
 *      the difference between a reproducible release and a lottery.
 *   2. If a download fails, `pkg` silently falls back to *compiling Node from
 *      source*, which takes twenty minutes and then fails anyway on a runner
 *      without a toolchain. So the base binary is fetched here, first, with
 *      retries; if it cannot be had, the build stops immediately with a message
 *      that says so instead of a mystery.
 *
 * Size is the other half. Left alone the binary was 558 MB, all but 60 of it
 * minecraft-data; slimSidecar() prunes that to what a bot reads, and pkg then
 * compresses the result.
 *
 * Usage:
 *   node desktop/sidecar.mjs --target aarch64-apple-darwin --out binaries/afk-server-…
 *   node desktop/sidecar.mjs --target <triple> --dry-run   # mapping only, no network
 *
 * The output path is what Tauri expects: `<name>-<target-triple>[.exe]`.
 */
import { execFileSync } from 'node:child_process';
import { slimData } from './slim-sidecar.mjs';
import { createWriteStream } from 'node:fs';
import { chmod, mkdir, rename, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * The Node build the sidecar is packaged against.
 *
 * Pinned to a patch release, and cross-checked against the release assets below
 * on every run: if this tag stops existing, the build says which one is wrong.
 */
const PKG_FETCH_TAG = 'v3.6';
const NODE_VERSION = '22.23.5';

/**
 * Tauri target triple → the platform and architecture pkg names its base
 * binaries by.
 *
 * `linuxstatic` for Linux, not `linux`: the AppImage runs on distributions whose
 * glibc predates the runner's, and a dynamically linked base binary turns that
 * into a startup failure nobody can diagnose from a desktop icon.
 *
 * The platform string has to match pkg's exactly, because it also forms the
 * cache filename that a fetched binary is looked up by.
 */
const TARGETS = {
  'x86_64-unknown-linux-gnu': { platform: 'linuxstatic', arch: 'x64' },
  'aarch64-unknown-linux-gnu': { platform: 'linuxstatic', arch: 'arm64' },
  'x86_64-pc-windows-msvc': { platform: 'win', arch: 'x64' },
  'aarch64-pc-windows-msvc': { platform: 'win', arch: 'arm64' },
  'x86_64-apple-darwin': { platform: 'macos', arch: 'x64' },
  'aarch64-apple-darwin': { platform: 'macos', arch: 'arm64' }
};

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const target = flag('target');
if (!target) {
  console.error('Usage: node desktop/sidecar.mjs --target <triple> --out <path>');
  process.exit(1);
}
const spec = TARGETS[target];
if (!spec) {
  console.error(`Unknown target triple '${target}'. Known: ${Object.keys(TARGETS).join(', ')}`);
  process.exit(1);
}
const { platform, arch } = spec;
const pkgTarget = `node${NODE_VERSION}-${platform}-${arch}`;

const isWindows = platform === 'win';
const out = path.resolve(flag('out', path.join('desktop', 'src-tauri', 'binaries',
  `afk-server-${target}${isWindows ? '.exe' : ''}`)));
const cache = path.resolve(process.env.PKG_CACHE_PATH || '.pkg-cache');
const baseName = `node-v${NODE_VERSION}-${platform}-${arch}`;
// pkg-fetch's own layout, so a later `pkg` run finds this download and does not
// fetch again: <cache>/<tag>/fetched-v<node>-<platform>-<arch>.
const basePath = path.join(cache, PKG_FETCH_TAG, `fetched-v${NODE_VERSION}-${platform}-${arch}`);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function size(file) {
  try {
    return (await stat(file)).size;
  } catch {
    return 0;
  }
}

/**
 * Fetch the base binary once, with retries.
 *
 * `pkg` caches a base binary it fetched itself, but only after a successful
 * hash check; a half-downloaded file is deleted and retried on the next run,
 * which is fine for a laptop and useless inside a 45-minute job. This is the
 * same file, from the same release, fetched deliberately.
 */
async function fetchBase() {
  if (await size(basePath)) {
    console.log(`Base binary already cached: ${path.relative(process.cwd(), basePath)}`);
    return;
  }
  await mkdir(path.dirname(basePath), { recursive: true });
  const url = `https://github.com/yao-pkg/pkg-fetch/releases/download/${PKG_FETCH_TAG}/${baseName}`;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    console.log(`Fetching ${baseName} (attempt ${attempt}/4)…`);
    try {
      const response = await fetch(url, { redirect: 'follow' });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      // Stream to a temporary name, then rename: an interrupted download must
      // never look like a cache hit.
      const temp = `${basePath}.part`;
      await pipeline(Readable.fromWeb(response.body), createWriteStream(temp));
      const written = await size(temp);
      if (written < 10 * 1024 * 1024) throw new Error(`only ${written} bytes`);
      await rename(temp, basePath);
      await chmod(basePath, 0o755).catch(() => {});
      console.log(`Cached ${(written / 1048576).toFixed(1)} MB at ${path.relative(process.cwd(), basePath)}`);
      return;
    } catch (error) {
      console.log(`  ${error.message}`);
      if (attempt < 4) await wait(attempt * 5000);
    }
  }
  throw new Error(
    `Could not download the Node ${NODE_VERSION} base binary from pkg-fetch ${PKG_FETCH_TAG}. ` +
    `If that release no longer has ${baseName}, update NODE_VERSION in desktop/sidecar.mjs.`
  );
}

/**
 * npm and npx are batch files on Windows, and execFile cannot launch a batch
 * file without going through the shell. This is the whole reason the Windows
 * job failed while Linux and macOS passed.
 */
const shell = process.platform === 'win32';

/** Compile the server, if it has not been built already. */
function buildServer() {
  execFileSync('npm', ['--workspace', 'server', 'run', 'build'], { stdio: 'inherit', shell });
}

/**
 * Package the app once, against the exact Node build fetched above.
 *
 * The target is the pinned version, not `node22`: with a range, pkg re-resolves
 * the newest 22.x on every run and downloads a fresh base binary for it.
 */
async function pack() {
  await mkdir(path.dirname(out), { recursive: true });
  execFileSync(
    'npx',
    [
      '--yes', '@yao-pkg/pkg', 'server/dist/index.js',
      '--targets', pkgTarget,
      // Brotli on the payload and `--public` on the top-level project: the
      // first roughly halves what is embedded, the second stops pkg from trying
      // to compile the whole app into V8 bytecode for no size benefit.
      '--compress', 'Brotli',
      '--public',
      '--output', out
    ],
    { stdio: 'inherit', shell, env: { ...process.env, PKG_CACHE_PATH: cache } }
  );
}

// A cheap way for CI to check the mapping without a network or a build: this is
// the part that silently picks the wrong base binary if it drifts.
if (args.includes('--dry-run')) {
  console.log(JSON.stringify({
    target,
    pkgTarget,
    baseName,
    baseUrl: `https://github.com/yao-pkg/pkg-fetch/releases/download/${PKG_FETCH_TAG}/${baseName}`,
    cacheFile: path.relative(process.cwd(), basePath),
    output: path.relative(process.cwd(), out)
  }, null, 2));
  process.exit(0);
}

try {
  buildServer();
  // Before packaging, not after: pkg embeds whatever is in node_modules at the
  // moment it runs, and minecraft-data is 89% waste.
  await slimData();
  await fetchBase();
  await pack();
  const bytes = await size(out);
  if (bytes < 10 * 1024 * 1024) {
    throw new Error(
      `The sidecar at ${out} is ${bytes} bytes. pkg did not write a usable binary; ` +
      'the base binary it was given may be wrong for this platform.'
    );
  }
  console.log(`Sidecar ready: ${out} (${(bytes / 1048576).toFixed(1)} MB)`);
} catch (error) {
  console.error(`\nSidecar build failed: ${error.message}`);
  process.exit(1);
}

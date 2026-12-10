#!/usr/bin/env node
/**
 * Fetches `libnode.so` (the Node runtime for Android) and its headers.
 *
 * A native app needs only the runtime library, not the React Native wrapper:
 * that is the difference between a ~25 MB APK and a ~200 MB one. This script
 * takes the smallest possible dependency for the job — the published package
 * contains prebuilt `libnode.so` for every ABI, plus `node.h`.
 *
 * Kept out of git: 60 MB per ABI is not repository material. CI runs this
 * before every build; a laptop runs it once.
 */
import { execFile } from 'node:child_process';
import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const target = path.join(root, 'node', 'libnode');
const PACKAGE = 'nodejs-mobile-react-native@18.20.4';

const say = (line) => console.log(`  ${line}`);

async function main() {
  if (existsSync(path.join(target, 'bin', 'arm64-v8a', 'libnode.so'))) {
    say('libnode is already here.');
    return;
  }

  console.log('Fetching the Node runtime for Android');
  const scratch = path.join(root, '.node-download');
  await rm(scratch, { recursive: true, force: true });
  await mkdir(scratch, { recursive: true });

  // `npm pack` rather than a tarball URL: it uses whatever registry the machine
  // is already configured for, and works behind a mirror.
  const { stdout } = await run('npm', ['pack', PACKAGE, '--silent'], { cwd: scratch });
  const archive = path.join(scratch, stdout.trim().split('\n').pop());
  await run('tar', ['-xzf', archive, '-C', scratch]);
  say(`unpacked ${path.basename(archive)}`);

  const libnode = path.join(scratch, 'package', 'android', 'libnode');
  if (!existsSync(libnode)) {
    throw new Error('The package did not contain android/libnode. Its layout changed.');
  }

  await mkdir(target, { recursive: true });
  await cp(path.join(libnode, 'bin'), path.join(target, 'bin'), { recursive: true });
  await cp(path.join(libnode, 'include'), path.join(target, 'include'), { recursive: true });

  // The two ABIs the app ships. Every extra ABI adds ~60 MB to the download.
  for (const abi of await readdir(path.join(target, 'bin'))) {
    if (abi !== 'arm64-v8a' && abi !== 'armeabi-v7a') {
      await rm(path.join(target, 'bin', abi), { recursive: true, force: true });
    }
  }

  // Strip the debug info and symbol tables: 25 MB of the two libraries that a
  // phone never reads. `llvm-strip` if an NDK happens to be installed, and the
  // repository's own ELF pass otherwise, so the result is the same everywhere.
  const llvmStrip = process.env.ANDROID_NDK_HOME
    ? path.join(process.env.ANDROID_NDK_HOME, 'toolchains', 'llvm', 'prebuilt', 'linux-x86_64', 'bin', 'llvm-strip')
    : null;
  if (llvmStrip && existsSync(llvmStrip)) {
    for (const abi of await readdir(path.join(target, 'bin'))) {
      try {
        await run(llvmStrip, ['--strip-unneeded', path.join(target, 'bin', abi, 'libnode.so')]);
        say(`stripped ${abi}`);
      } catch {
        // Fall through to the portable pass.
      }
    }
  }
  await run(process.execPath, [path.join(here, 'strip-node.mjs')], { cwd: root });

  await rm(scratch, { recursive: true, force: true });

  let bytes = 0;
  for (const abi of await readdir(path.join(target, 'bin'))) {
    const size = (await stat(path.join(target, 'bin', abi, 'libnode.so'))).size;
    bytes += size;
    say(`${abi}: ${(size / 1024 / 1024).toFixed(1)} MB`);
  }
  say(`total ${(bytes / 1024 / 1024).toFixed(1)} MB before APK compression`);
}

main().catch((error) => {
  console.error(`Could not fetch the Node runtime: ${error.message}`);
  process.exitCode = 1;
});

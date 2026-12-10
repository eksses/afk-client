#!/usr/bin/env node
/**
 * Removes what a device never needs from `libnode.so`.
 *
 * The runtime ships with symbols, string tables and DWARF debug info — about
 * 21 MB of the two libraries — that exist so crash reporters can symbolicate a
 * build. The Android Gradle Plugin strips native libraries during a release
 * build, but only those it compiles or packages from a `.jar`; the `libnode`
 * files are dropped in as prebuilt `.so` files and can arrive unstripped.
 *
 * Doing it here means the upload, the release and the download all carry the
 * smaller files. The transform is a plain truncation after the last allocated
 * section plus a zeroed section header table, which is what `strip` produces;
 * it is written out because no ARM-capable binutils or NDK is guaranteed to be
 * present where this runs.
 *
 * Usage: node scripts/strip-node.mjs [--check]
 */
import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const binDir = path.join(root, 'node', 'libnode', 'bin');
const checkOnly = process.argv.includes('--check');

const SHT_NOBITS = 8;
const SHF_ALLOC = 0x2;
const SHF_EXECINSTR = 0x4;

/** Parses just enough ELF to find where the loadable image ends. */
function analyse(buffer) {
  if (buffer[0] !== 0x7f || buffer[1] !== 0x45 || buffer[2] !== 0x4c || buffer[3] !== 0x46) {
    throw new Error('not an ELF file');
  }
  const is64 = buffer[4] === 2;
  const little = buffer[5] === 1;

  const u16 = (offset) => (little ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset));
  const u32 = (offset) => (little ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset));
  const u64 = (offset) => Number(little ? buffer.readBigUInt64LE(offset) : buffer.readBigUInt64BE(offset));

  const shoff = is64 ? u64(0x28) : u32(0x20);
  const shentsize = u16(is64 ? 0x3a : 0x2e);
  const shnum = u16(is64 ? 0x3c : 0x30);
  if (shoff === 0 || shnum === 0) throw new Error('no section headers');

  const sections = [];
  for (let index = 0; index < shnum; index += 1) {
    const at = shoff + index * shentsize;
    const section = is64
      ? {
          name: u32(at),
          type: u32(at + 4),
          flags: u64(at + 8),
          offset: u64(at + 24),
          size: u64(at + 32)
        }
      : {
          name: u32(at),
          type: u32(at + 4),
          flags: u32(at + 8),
          offset: u32(at + 16),
          size: u32(at + 20)
        };
    sections.push(section);
  }

  // Section header string table, to name the symbols/debug sections.
  const shstr = sections[u16(is64 ? 0x3e : 0x32)];
  const names = [];
  for (const section of sections) {
    let end = shstr.offset + section.name;
    const limit = shstr.offset + shstr.size;
    while (end < limit && buffer[end] !== 0) end += 1;
    names.push(buffer.subarray(shstr.offset + section.name, end).toString('utf8'));
  }

  const drop = new Set();
  let end = 0;
  sections.forEach((section, index) => {
    const name = names[index];
    const isDebugOrSymbols =
      name.startsWith('.debug') || name === '.symtab' || name === '.strtab' || name.startsWith('.zdebug');
    if (isDebugOrSymbols && (section.flags & SHF_ALLOC) === 0) drop.add(index);
    // Where the loader's image ends: the last byte of anything loadable.
    if ((section.flags & (SHF_ALLOC | SHF_EXECINSTR)) !== 0 && section.type !== SHT_NOBITS) {
      end = Math.max(end, section.offset + section.size);
    }
  });

  const shstrIndex = u16(is64 ? 0x3e : 0x32);
  return { is64, little, shoff, shentsize, shnum, sections, names, drop, end, shstrIndex };
}

async function strip(file) {
  const buffer = await readFile(file);
  const info = analyse(buffer);
  const original = buffer.length;

  // Nothing to do if there are no debug/symbol sections left.
  const shstrIndex = info.shstrIndex;
  const kept = [];
  info.sections.forEach((section, index) => {
    if (!info.drop.has(index)) kept.push(index);
  });
  if (info.drop.size === 0) {
    console.log(`  ${path.basename(file)} already stripped`);
    return { saved: 0 };
  }

  const shstr = info.sections[shstrIndex];
  const shstrBytes = buffer.subarray(shstr.offset, shstr.offset + shstr.size);

  // Layout: image | shstrtab | pad | section header table.
  const imageEnd = info.end;
  const shstrAt = imageEnd;
  const tableAt = align(shstrAt + shstrBytes.length, info.is64 ? 8 : 4);
  const tableSize = kept.length * info.shentsize;
  const out = Buffer.alloc(tableAt + tableSize);
  buffer.copy(out, 0, 0, imageEnd);
  shstrBytes.copy(out, shstrAt);

  kept.forEach((index, position) => {
    const source = info.shoff + index * info.shentsize;
    const target = tableAt + position * info.shentsize;
    buffer.copy(out, target, source, source + info.shentsize);
    if (index === shstrIndex) {
      // The string table moved; point its header at the new place.
      if (info.is64) out.writeBigUInt64LE(BigInt(shstrAt), target + 24);
      else out.writeUInt32LE(shstrAt, target + 16);
    }
  });

  // Header fields: new table location and size, same string table index.
  if (info.is64) {
    out.writeBigUInt64LE(BigInt(tableAt), 0x28);
    out.writeUInt16LE(kept.length, 0x3c);
    out.writeUInt16LE(kept.indexOf(shstrIndex), 0x3e);
  } else {
    out.writeUInt32LE(tableAt, 0x20);
    out.writeUInt16LE(kept.length, 0x30);
    out.writeUInt16LE(kept.indexOf(shstrIndex), 0x32);
  }

  if (checkOnly) {
    console.log(
      `  ${path.basename(file)}: ${(original / 1048576).toFixed(1)} MB would become ${(out.length / 1048576).toFixed(1)} MB`
    );
    return { saved: original - out.length };
  }

  await writeFile(file, out);
  console.log(
    `  ${path.basename(file)}: ${(original / 1048576).toFixed(1)} MB → ${(out.length / 1048576).toFixed(1)} MB`
  );
  return { saved: original - out.length };
}

const align = (value, to) => Math.ceil(value / to) * to;

async function main() {
  const abis = await readdir(binDir).catch(() => []);
  if (abis.length === 0) {
    console.log('No libnode/bin; run npm run node:fetch first.');
    return;
  }
  let saved = 0;
  for (const abi of abis) {
    const file = path.join(binDir, abi, 'libnode.so');
    try {
      const result = await strip(file);
      saved += result.saved;
    } catch (error) {
      console.log(`  ${abi}/libnode.so left alone: ${error.message}`);
    }
  }
  console.log(`  ${(saved / 1048576).toFixed(1)} MB not shipped`);
}

main().catch((error) => {
  console.error(`Could not strip the runtime: ${error.message}`);
  process.exitCode = 1;
});

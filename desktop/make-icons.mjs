#!/usr/bin/env node
/**
 * Builds the desktop icon set from `client/public/icon-512.png`.
 *
 *   node desktop/make-icons.mjs
 *
 * `tauri icon` does this too, but it needs a full Rust toolchain and the Tauri
 * CLI installed. This version only needs Node, so CI can produce icons before
 * Rust exists, and the repository does not have to carry generated PNGs.
 *
 * ICO is written by hand (PNG-compressed entries) and ICNS uses the modern
 * PNG chunk format, so both open on Windows 7+ and macOS 10.7+.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ICON_CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c;
  }
  return table;
})();

const here = import.meta.dirname;
const source = path.join(here, '..', 'client', 'public', 'icon-512.png');
const outDir = path.join(here, 'src-tauri', 'icons');

if (!existsSync(source)) {
  console.error(`Missing ${source}. Run: npm run icons --workspace client, or add a 512px PNG.`);
  process.exit(1);
}

/**
 * A tiny PNG reader for the one format we need: 8-bit RGBA, non-interlaced.
 * Every icon here is rendered by Vite from the app's own 512px source, so this
 * is enough and avoids pulling in an image library.
 */
function readPng(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[12] !== 0) throw new Error('Interlaced PNGs are not supported');
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error('Expected an 8-bit RGB or RGBA PNG');
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const pixels = Buffer.alloc(width * height * 4);
  const stride = width * channels;
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const current = Buffer.from(line);
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? current[x - channels] : 0;
      const up = previous[x] ?? 0;
      const upLeft = x >= channels ? previous[x - channels] : 0;
      switch (filter) {
        case 1: current[x] = (current[x] + left) & 0xff; break;
        case 2: current[x] = (current[x] + up) & 0xff; break;
        case 3: current[x] = (current[x] + ((left + up) >> 1)) & 0xff; break;
        case 4: {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          current[x] = (current[x] + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)) & 0xff;
          break;
        }
        default: break;
      }
    }
    previous = current;
    for (let x = 0; x < width; x += 1) {
      const from = x * channels;
      const to = (y * width + x) * 4;
      pixels[to] = current[from];
      pixels[to + 1] = current[from + 1];
      pixels[to + 2] = current[from + 2];
      pixels[to + 3] = channels === 4 ? current[from + 3] : 255;
    }
  }
  return { width, height, pixels };
}

/** Box filter downscale: accurate enough for icons and no dependencies. */
function resize(image, size) {
  const out = Buffer.alloc(size * size * 4);
  const scale = image.width / size;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0; let g = 0; let b = 0; let a = 0; let count = 0;
      const x0 = Math.floor(x * scale);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * scale));
      const y0 = Math.floor(y * scale);
      const y1 = Math.max(y0 + 1, Math.floor((y + 1) * scale));
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const i = (sy * image.width + sx) * 4;
          const alpha = image.pixels[i + 3] / 255;
          r += image.pixels[i] * alpha;
          g += image.pixels[i + 1] * alpha;
          b += image.pixels[i + 2] * alpha;
          a += alpha;
          count += 1;
        }
      }
      const o = (y * size + x) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
        out[o + 3] = Math.round((a / count) * 255);
      }
    }
  }
  return { width: size, height: size, pixels: out };
}

function writePng(image) {
  const { width, height, pixels } = image;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  // CRC table built once per process; the loop must not be nested inside the
  // table it is filling or the checksums come out wrong.
  const table = ICON_CRC_TABLE;
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    let crc = -1;
    for (const byte of Buffer.concat([Buffer.from(type, 'ascii'), data])) {
      crc = (crc >>> 8) ^ table[(crc ^ byte) & 0xff];
    }
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE((crc ^ -1) >>> 0, 0);
    return Buffer.concat([head, data, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/** ICO with PNG-compressed entries (Vista and later). */
function writeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const directory = Buffer.alloc(16 * entries.length);
  let offset = 6 + directory.length;
  entries.forEach((entry, index) => {
    const at = index * 16;
    directory[at] = entry.size >= 256 ? 0 : entry.size;
    directory[at + 1] = entry.size >= 256 ? 0 : entry.size;
    directory[at + 2] = 0;
    directory[at + 3] = 0;
    directory.writeUInt16LE(1, at + 4);
    directory.writeUInt16LE(32, at + 6);
    directory.writeUInt32LE(entry.png.length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += entry.png.length;
  });
  return Buffer.concat([header, directory, ...entries.map((entry) => entry.png)]);
}

/** ICNS with PNG chunks: ic07 (128), ic08 (256), ic09 (512), ic10 (1024), ic11 (32), ic12 (64). */
function writeIcns(entries) {
  const chunks = entries.map((entry) => {
    const head = Buffer.alloc(8);
    head.write(entry.type, 0, 'ascii');
    head.writeUInt32BE(entry.png.length + 8, 4);
    return Buffer.concat([head, entry.png]);
  });
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(8);
  head.write('icns', 0, 'ascii');
  head.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([head, body]);
}

const sourcePng = readPng(await import('node:fs').then((fs) => fs.readFileSync(source)));
await mkdir(outDir, { recursive: true });

const sizes = [32, 64, 128, 256, 512, 1024];
const rendered = new Map(sizes.map((size) => [size, resize(sourcePng, size)]));

const writes = [
  ['32x32.png', 32], ['128x128.png', 128], ['128x128@2x.png', 256], ['icon.png', 512],
  ['Square30x30Logo.png', 32], ['Square44x44Logo.png', 44], ['Square71x71Logo.png', 72],
  ['Square89x89Logo.png', 89], ['Square107x107Logo.png', 108], ['Square142x142Logo.png', 142],
  ['Square150x150Logo.png', 150], ['Square284x284Logo.png', 284], ['Square310x310Logo.png', 310],
  ['StoreLogo.png', 50]
];
for (const [name, size] of writes) {
  const image = rendered.get(size) ?? resize(sourcePng, size);
  await writeFile(path.join(outDir, name), writePng(image));
}

await writeFile(
  path.join(outDir, 'icon.ico'),
  writeIco([16, 32, 48, 64, 128, 256].map((size) => ({
    size,
    png: writePng(rendered.get(size) ?? resize(sourcePng, size))
  })))
);

await writeFile(
  path.join(outDir, 'icon.icns'),
  writeIcns([
    { type: 'ic11', png: writePng(resize(sourcePng, 32)) },
    { type: 'ic12', png: writePng(resize(sourcePng, 64)) },
    { type: 'ic07', png: writePng(rendered.get(128)) },
    { type: 'ic08', png: writePng(rendered.get(256)) },
    { type: 'ic09', png: writePng(rendered.get(512)) },
    { type: 'ic10', png: writePng(rendered.get(1024)) }
  ])
);

console.log(`Icons written to ${path.relative(process.cwd(), outDir)}`);

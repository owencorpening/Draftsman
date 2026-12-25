// The size in pixels of an image file on disk, read from its header.

import { open } from 'node:fs/promises';

export interface Pixels {
  width: number;
  height: number;
}

/** Enough for nearly every header; a JPEG can carry more than this before its size. */
const HEAD_BYTES = 128 * 1024;

/** The size of a PNG, JPEG, GIF or WebP file as it's shown, or undefined if it can't be read from it. */
export async function filePixels(file: string): Promise<Pixels | undefined> {
  const handle = await open(file).catch(() => undefined);
  if (!handle) return undefined;
  try {
    const { size } = await handle.stat();
    const head = Buffer.alloc(Math.min(size, HEAD_BYTES));
    await handle.read(head, 0, head.length, 0);
    return pixelsOf(head) ?? (size > HEAD_BYTES ? pixelsOf(await wholeFile(handle, size)) : undefined);
  } catch {
    return undefined;
  } finally {
    await handle.close();
  }
}

async function wholeFile(handle: Awaited<ReturnType<typeof open>>, size: number): Promise<Buffer> {
  const all = Buffer.alloc(size);
  await handle.read(all, 0, size, 0);
  return all;
}

/** The size in an image's first bytes. A photo stored on its side (EXIF orientation) is given as it's shown. */
export function pixelsOf(b: Buffer): Pixels | undefined {
  try {
    const p = png(b) ?? gif(b) ?? webp(b) ?? jpeg(b);
    return p && p.width > 0 && p.height > 0 ? p : undefined;
  } catch (e) {
    // The bytes end before the size does.
    if (e instanceof RangeError) return undefined;
    throw e;
  }
}

const text = (b: Buffer, start: number, end: number) => b.toString('latin1', start, end);

function png(b: Buffer): Pixels | undefined {
  if (text(b, 0, 8) !== '\x89PNG\r\n\x1a\n') return undefined;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

function gif(b: Buffer): Pixels | undefined {
  if (!/^GIF8[79]a$/.test(text(b, 0, 6))) return undefined;
  return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
}

function webp(b: Buffer): Pixels | undefined {
  if (text(b, 0, 4) !== 'RIFF' || text(b, 8, 12) !== 'WEBP') return undefined;
  const kind = text(b, 12, 16);
  if (kind === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  if (kind === 'VP8L') {
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (kind === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  return undefined;
}

function jpeg(b: Buffer): Pixels | undefined {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  let sideways = false;
  for (let i = 2; ; ) {
    if (b.readUInt8(i) !== 0xff) return undefined;
    const marker = b.readUInt8(i + 1);
    // Fill bytes before a marker.
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const height = b.readUInt16BE(i + 5);
      const width = b.readUInt16BE(i + 7);
      return sideways ? { width: height, height: width } : { width, height };
    }
    const end = i + 2 + b.readUInt16BE(i + 2);
    if (marker === 0xe1 && text(b, i + 4, i + 10) === 'Exif\0\0') sideways = exifSideways(b.subarray(i + 10, end));
    i = end;
  }
}

/** Whether EXIF says the picture is shown turned a quarter: orientation 5 to 8. */
function exifSideways(tiff: Buffer): boolean {
  try {
    const little = text(tiff, 0, 2) === 'II';
    const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
    const ifd = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
    for (let n = 0; n < u16(ifd); n++) {
      const entry = ifd + 2 + n * 12;
      if (u16(entry) === 0x0112) return u16(entry + 8) >= 5 && u16(entry + 8) <= 8;
    }
  } catch (e) {
    // Damaged EXIF doesn't make the size unreadable.
    if (!(e instanceof RangeError)) throw e;
  }
  return false;
}

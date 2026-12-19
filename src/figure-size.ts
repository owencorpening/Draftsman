// The size a figure is shown at in a document. A table figure is drawn as
// small or as wide as its table, and a document scaled each one to the page
// width, so a four-column table came out with tiny text and a two-column one
// with large text. Instead each table image carries its print size (a PNG
// pHYs chunk), chosen so its text is FIGURE_TEXT_PT tall, and the Word and
// Google Docs writers place a picture that has one at that size, no wider
// than the page's text.

import { crc32 } from 'node:zlib';

/** The size of a table figure's body text on the page, in points. */
export const FIGURE_TEXT_PT = 10;

/** The text width of a Letter page with 1-inch margins, in points: the cap when a document's own isn't known. */
export const TEXT_WIDTH_PT = 468;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const POINTS_PER_METRE = 72 / 0.0254;

const isPng = (bytes: Buffer) => bytes.length > 33 && bytes.subarray(0, 8).equals(PNG_SIGNATURE);

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

/** Each chunk of a PNG: its type and where it starts and ends. */
function chunks(bytes: Buffer): { type: string; start: number; end: number; data: Buffer }[] {
  const out = [];
  for (let i = 8; i + 12 <= bytes.length; ) {
    const length = bytes.readUInt32BE(i);
    const type = bytes.toString('latin1', i + 4, i + 8);
    const end = i + 12 + length;
    out.push({ type, start: i, end, data: bytes.subarray(i + 8, i + 8 + length) });
    i = end;
  }
  return out;
}

/** The PNG with its print size set: `pixelsPerPoint` pixels to a point. Anything that isn't a PNG comes back as it was. */
export function withPrintSize(png: Buffer, pixelsPerPoint: number): Buffer {
  if (!isPng(png) || !(pixelsPerPoint > 0)) return png;
  const perMetre = Math.round(pixelsPerPoint * POINTS_PER_METRE);
  const data = Buffer.alloc(9);
  data.writeUInt32BE(perMetre, 0);
  data.writeUInt32BE(perMetre, 4);
  data.writeUInt8(1, 8); // unit: metre
  const all = chunks(png);
  const ihdr = all.find((c) => c.type === 'IHDR');
  if (!ihdr) return png;
  const rest = all.filter((c) => c.type !== 'IHDR' && c.type !== 'pHYs').map((c) => png.subarray(c.start, c.end));
  return Buffer.concat([PNG_SIGNATURE, png.subarray(ihdr.start, ihdr.end), chunk('pHYs', data), ...rest]);
}

/** The print size a PNG carries, in points, or undefined if it has none (or isn't a PNG). */
export function printSize(bytes: Buffer): { width: number; height: number } | undefined {
  if (!isPng(bytes)) return undefined;
  const phys = chunks(bytes).find((c) => c.type === 'pHYs');
  if (!phys || phys.data.length < 9 || phys.data.readUInt8(8) !== 1) return undefined;
  const x = phys.data.readUInt32BE(0);
  const y = phys.data.readUInt32BE(4);
  if (!x || !y) return undefined;
  return { width: (bytes.readUInt32BE(16) / x) * POINTS_PER_METRE, height: (bytes.readUInt32BE(20) / y) * POINTS_PER_METRE };
}

/** A size no wider than `maxWidth`, keeping its shape, rounded to a tenth of a point. */
export function fitWidth(size: { width: number; height: number }, maxWidth: number): { width: number; height: number } {
  const k = size.width > maxWidth ? maxWidth / size.width : 1;
  const r = (n: number) => Math.round(n * k * 10) / 10;
  return { width: r(size.width), height: r(size.height) };
}

/** Pixels to a point for a table figure drawn at `scale` device pixels per CSS pixel, with body text `fontSize` CSS pixels. */
export function tablePixelsPerPoint(scale: number, fontSize: number): number {
  return (scale * fontSize) / FIGURE_TEXT_PT;
}

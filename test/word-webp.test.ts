// A WebP picture chosen for a Word file, which holds only PNG, JPEG or GIF.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import { loadSources } from '../src/config.js';
import { imageSize } from '../src/formats/docx-write.js';
import { docxAdapter } from '../src/formats/index.js';
import { ImageError, ImageService, type ImageServiceOptions } from '../src/images.js';
import { sourceProblem } from '../src/picture-source.js';
import { BrowserNotFoundError, convertWebp, renderHtml } from '../src/render/index.js';
import { Review } from '../src/review.js';
import { fakeKeys, workspace } from './helpers.js';
import { replayHttp } from './recordings.js';
import { testBrowserPath } from './test-browser.js';

/**
 * 24 by 12 pixels, made with Pillow 12.1.1. photo, turned, lossless and moving:
 * red on the left, blue on the right. turned also says, in its EXIF, that it is
 * shown a quarter turn clockwise. moving has a second, green frame. The
 * see-through ones are empty on the left and green on the right.
 */
const WEBP = {
  photo: 'UklGRmIAAABXRUJQVlA4IFYAAABwBACdASoYAAwAPjEUiEKiISEYBAAgAwSgC7LoB+AFGA/ACu/9wAAmZ2/w8AD++Ez/5rEn/87BmyseFm3y7+KPMrf//XmXkYWavEP62D+xW+EXAX04AA==',
  turned: 'UklGRpYAAABXRUJQVlA4WAoAAAAIAAAAFwAACwAAVlA4IFYAAABwBACdASoYAAwAPjEUiEKiISEYBAAgAwSgC7LoB+AFGA/ACu/9wAAmZ2/w8AD++Ez/5rEn/87BmyseFm3y7+KPMrf//XmXkYWavEP62D+xW+EXAX04AEVYSUYaAAAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAA=',
  seeThrough: 'UklGRigAAABXRUJQVlA4TBsAAAAvF8ACEA8woOMxPPMf8BASEP6v9UC3IKL/gQ0A',
  seeThroughLossy: 'UklGRoIAAABXRUJQVlA4WAoAAAAQAAAAFwAACwAAQUxQSBQAAAABDzD/ERFCSED4v9YD3YKI/gc2AFZQOCBIAAAAcAMAnQEqGAAMAD4xFIhCoiEhGAQAIAMEoAnRyAKv/3AADccAAP77XP//zuebyTndm+Sc7p//pv4enOn/5l+HpzfF7fEZFAAA',
  lossless: 'UklGRioAAABXRUJQVlA4TB0AAAAvF8ACAA8wHvfwvRD3/EcLhASEB/6v1S2I6H8kAwA=',
  moving: 'UklGRpQAAABXRUJQVlA4WAoAAAACAAAAFwAACwAAQU5JTQYAAAAAAAAAAABBTk1GNgAAAAAAAAAAABcAAAsAAGQAAAJWUDhMHQAAAC8XwAIADzAe9/C9EPf8RwuEBIQH/q+VPYjofyQfAEFOTUYqAAAAAAAAAAAAFwAACwAAZAAAAFZQOEwRAAAALxfAAgAHUO561KP/gYjofwAA',
};

/** A Word file with one image spot, and a picture for it in the user's own folder. */
async function setup(webp: string, options: Partial<ImageServiceOptions> = {}) {
  const ws = await workspace({
    config: { sources: { pixabay: false, local: { folder: 'pictures' } } },
    files: { 'pictures/harbor.json': JSON.stringify({ license: 'cc0', title: 'Harbor', creator: 'Kim' }) },
  });
  await writeFile(path.join(ws.dir, 'pictures', 'harbor.webp'), Buffer.from(webp, 'base64'));
  const article = path.join(ws.dir, 'post.docx');
  await copyFile(path.join(import.meta.dirname, 'fixtures', 'docx', 'demo.docx'), article);
  const { sources, config } = loadSources(ws.dir);
  const images = new ImageService({ sources, config, cwd: ws.dir, http: replayHttp([], []).http, keys: fakeKeys({}), cacheDir: ws.cacheDir, ...options });
  await images.search('harbor', 10);
  expect(images.check('local:harbor.webp').pass).toBe(true);
  const text = async () => (await docxAdapter.read(article, ws.dir)).text;
  const line = (await text()).split('\n').findIndex((l) => l.includes('(draftsman:pending)')) + 1;
  expect(line).toBeGreaterThan(0);
  const place = (file = 'post.docx') => images.place({ path: file, line, ref: 'local:harbor.webp', alt: 'A harbor' });
  return { ...ws, article, text, line, place, images };
}

/** Converts with the tests' own browser. */
const convert = (webp: Buffer) => convertWebp(webp, { executablePath: testBrowserPath(), noSandbox: true });
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const RED = [220, 30, 30];
const BLUE = [30, 30, 220];

/** The colors of some pixels of each picture, as Chrome reads them, so a JPEG can be checked too. One browser for all: starting it is the slow part. */
async function pixels(pictures: { bytes: Buffer; type: string; at: [number, number][] }[]): Promise<number[][][]> {
  const out: number[][][] = [];
  const html = `<!doctype html><html><head><style>body{margin:0;display:inline-block}canvas{display:block}</style></head><body><canvas id="c"></canvas></body></html>`;
  await renderHtml(html, {
    executablePath: testBrowserPath(),
    noSandbox: true,
    prepare: async (page) => {
      for (const { bytes, type, at } of pictures) {
        const got = await page.evaluate(
          async (src: string, list: string) => {
            const img = new Image();
            img.src = src;
            await img.decode();
            const canvas = document.querySelector('canvas')!;
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext('2d')!;
            ctx.drawImage(img, 0, 0);
            return (JSON.parse(list) as [number, number][]).map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
          },
          `data:${type};base64,${bytes.toString('base64')}`,
          JSON.stringify(at),
        );
        out.push(got);
      }
    },
  });
  return out;
}

function near(got: number[], want: number[], by = 8): void {
  want.forEach((v, i) => expect(Math.abs(got[i]! - v), `${got.join()} is near ${want.join()}`).toBeLessThanOrEqual(by));
}

describe('converting a WebP', () => {
  it('makes a photo a JPEG and a lossless or see-through picture a PNG, at the same size', async () => {
    const all = [];
    for (const [name, type] of [['photo', 'image/jpeg'], ['lossless', 'image/png'], ['seeThrough', 'image/png'], ['seeThroughLossy', 'image/png']] as const) {
      const made = (await convert(Buffer.from(WEBP[name], 'base64')))!;
      expect(made.type, name).toBe(type);
      expect(made.still, name).toBe(false);
      expect(imageSize(made.bytes), name).toMatchObject({ width: 24, height: 12 });
      all.push({ name, ...made, at: [[2, 6], [21, 6]] as [number, number][] });
    }
    const got = await pixels(all);
    for (const [i, { name }] of all.entries()) {
      const [left, right] = got[i]!;
      if (name.startsWith('see')) {
        expect(left![3], name).toBe(0);
        near(right!, [30, 160, 60, 255]);
      } else {
        near(left!, [...RED, 255]);
        near(right!, [...BLUE, 255]);
      }
    }
  });

  it('makes every turn and mirroring its EXIF asks for', async () => {
    // Black but for a white top left quarter, so all eight differ.
    const page = `<!doctype html><html><body></body></html>`;
    let stored = '';
    await renderHtml(page, {
      executablePath: testBrowserPath(),
      noSandbox: true,
      prepare: async (p) => {
        stored = await p.evaluate(() => {
          const c = document.createElement('canvas');
          c.width = 32;
          c.height = 16;
          const x = c.getContext('2d')!;
          x.fillRect(0, 0, 32, 16);
          x.fillStyle = '#fff';
          x.fillRect(0, 0, 16, 8);
          document.body.textContent = '.';
          return c.toDataURL('image/webp', 0.9).split(',')[1]!;
        });
      },
    });
    const plain = Buffer.from(stored, 'base64');
    const exif = (n: number) => {
      const tiff = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, n, 0, 0, 0, 0, 0, 0]);
      const body = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
      const head = Buffer.alloc(8);
      head.write('EXIF');
      head.writeUInt32LE(body.length, 4);
      return Buffer.concat([head, body]);
    };
    // The corner of the shown picture the white quarter is in.
    const corner = ['', 'top left', 'top right', 'bottom right', 'bottom left', 'top left', 'top right', 'bottom right', 'bottom left'];
    const all = [];
    for (let n = 1; n <= 8; n++) {
      const file = Buffer.concat([plain, exif(n)]);
      file.writeUInt32LE(file.length - 8, 4);
      const made = (await convert(file))!;
      const { width: w, height: h } = imageSize(made.bytes);
      expect([w, h]).toEqual(n >= 5 ? [16, 32] : [32, 16]);
      const [x, y] = [w / 4, h / 4];
      all.push({ ...made, at: [[x, y], [w - x, y], [w - x, h - y], [x, h - y]] as [number, number][] });
    }
    const got = await pixels(all);
    const white = got.map((colors) => ['top left', 'top right', 'bottom right', 'bottom left'].filter((_, i) => colors[i]![0]! > 128).join());
    expect(white).toEqual(corner.slice(1));
  }, 90_000); // Ten browser starts, on a machine that may be busy with the other tests.

  it('takes the first frame of a moving one and says so, and gives null for a damaged one', async () => {
    const made = (await convert(Buffer.from(WEBP.moving, 'base64')))!;
    expect(made.still).toBe(true);
    const [[left, right]] = (await pixels([{ ...made, at: [[2, 6], [21, 6]] }])) as [number[][]];
    near(left!, RED);
    near(right!, BLUE);
    expect(await convert(Buffer.from(WEBP.photo, 'base64').subarray(0, 40))).toBeNull();
  });
});

describe('a WebP picture for a Word file', () => {
  it('goes in as a copy, with both files kept and recorded, and review finds its source', async () => {
    const { place, article, text, dir } = await setup(WEBP.turned, { convert });
    const placed = await place();
    const file = placed.image.file!;
    const original = placed.image.convertedFrom!;
    expect([path.extname(file), path.extname(original)]).toEqual(['.jpg', '.webp']);
    expect(file.replace(/\.jpg$/, '')).toBe(original.replace(/\.webp$/, ''));
    const bytes = await readFile(file);
    expect((await readFile(original)).toString('base64')).toBe(WEBP.turned);

    const record = JSON.parse(await readFile(placed.provenance, 'utf8'));
    expect(record.image).toEqual({
      file: path.basename(file),
      sha256: sha(bytes),
      bytes: bytes.length,
      contentType: 'image/jpeg',
      convertedFrom: { file: path.basename(original), sha256: sha(await readFile(original)), bytes: (await readFile(original)).length, contentType: 'image/webp' },
      alt: 'A harbor',
    });

    // The Word file holds the copy, upright: 12 by 24 pixels at 96 to the inch.
    const zip = await JSZip.loadAsync(await readFile(article));
    const part = `word/media/draftsman-${sha(bytes).slice(0, 12)}.jpeg`;
    expect((await zip.file(part)!.async('nodebuffer')).equals(bytes)).toBe(true);
    expect(await zip.file('word/document.xml')!.async('string')).toContain(`<wp:extent cx="${12 * 9525}" cy="${24 * 9525}"/>`);
    expect(await zip.file('[Content_Types].xml')!.async('string')).not.toContain('webp');

    const line = (await text()).split('\n').findIndex((l) => l.includes(part)) + 1;
    const review = async () =>
      (await new Review({ cwd: dir, imagesFolder: 'images', http: replayHttp([], []).http }).review({ path: 'post.docx', checkLinks: false })).findings;
    expect((await review()).filter((f) => f.line === line)).toEqual([]);
    // It is the record that says so: without it, review can't tell.
    await writeFile(placed.provenance, JSON.stringify({ ...record, credit: 'Photo by someone else' }));
    expect((await review()).map((f) => f.kind)).toContain('credit-missing');
  });

  it('says when a moving picture became a still one', async () => {
    const { place } = await setup(WEBP.moving, { convert });
    const placed = await place();
    expect(placed.image.note).toBe('The original moves; the copy is its first frame.');
    expect(JSON.parse(await readFile(placed.provenance, 'utf8')).image.convertedFrom.note).toBe(placed.image.note);
  });

  it('stays a WebP in a markdown article', async () => {
    const { place } = await setup(WEBP.photo, { convert: () => Promise.reject(new Error('not needed')) });
    const placed = await place('post.md');
    expect(path.extname(placed.image.file!)).toBe('.webp');
    expect(placed.image.convertedFrom).toBeUndefined();
  });

  it.each([
    ['there is no browser', () => Promise.reject(new BrowserNotFoundError('No Chrome or Edge found to render images with. Install Google Chrome or Microsoft Edge.')), /Install Google Chrome or Microsoft Edge/],
    ['the file is damaged', () => Promise.resolve(null), /its file is damaged/],
  ])('says which formats work and what to do, and changes nothing, when %s', async (_, broken, why) => {
    const { place, article, dir } = await setup(WEBP.photo, { convert: broken });
    const before = await readFile(article);
    const error = await place().then(
      () => undefined,
      (e: Error) => e,
    );
    expect(error).toBeInstanceOf(ImageError);
    expect(error!.message).toMatch(/takes only PNG, JPEG or GIF/);
    expect(error!.message).toMatch(why);
    expect(error!.message).toMatch(/save the picture as a PNG or JPEG in your folder and search again\. Nothing was changed\.$/);
    expect((await readFile(article)).equals(before)).toBe(true);
    expect(existsSync(path.join(dir, 'images')) ? await readdir(path.join(dir, 'images')) : []).toEqual([]);
  });

  it('put in by hand through apply_change is refused, saying what to do', async () => {
    const { article, dir, text } = await setup(WEBP.photo);
    const view = await docxAdapter.read(article, dir);
    await expect(docxAdapter.write(view, (await text()).replace('(draftsman:pending)', '(pictures/harbor.webp)'))).rejects.toThrow(/PNG, JPEG or GIF.*Save it as a PNG or JPEG/);
  });
});

it('a record counts for the original as well as the copy', () => {
  const record = { image: { sha256: sha(Buffer.from('copy')), convertedFrom: { sha256: sha(Buffer.from('original')) } } };
  const problem = (bytes: string) => sourceProblem({ record, under: { credited: false }, own: false, bytes: Buffer.from(bytes) });
  expect([problem('copy'), problem('original'), problem('another')]).toEqual([undefined, undefined, 'other-file']);
});

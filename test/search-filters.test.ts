import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';

import { loadSources } from '../src/config.js';
import { filterBySize, pixelsOf, type SearchFilter, type SizeFilter } from '../src/imagelib/index.js';
import { ImageService } from '../src/images.js';
import type { Http } from '../src/http.js';
import { createServer } from '../src/server.js';
import { fakeKeys, workspace } from './helpers.js';
import { replayHttp } from './recordings.js';

const KEYS = { DRAFTSMAN_PIXABAY_KEY: 'test-pixabay-key-0000', DRAFTSMAN_PEXELS_KEY: 'test-pexels-key-0000' };

describe('search_images with no filter', () => {
  // The snapshot was written by the code as it was before the filters were added (commit 47d56db).
  it('sends the same requests and gives the same results as before there were filters', async () => {
    const ws = await workspace({
      config: { sources: { openverse: true, wikimedia: true, pexels: true, local: { folder: 'pictures' } } },
      files: { 'pictures/lighthouse.png': 'not really a png', 'pictures/lighthouse.json': JSON.stringify({ license: 'own', title: 'Lighthouse' }) },
    });
    const { sources, config } = loadSources(ws.dir);
    const replay = replayHttp(Object.values(KEYS));
    const images = new ImageService({ sources, config, cwd: ws.dir, http: replay.http, keys: fakeKeys(KEYS), cacheDir: ws.cacheDir });
    const result = await images.search('lighthouse', 5);
    const requests = replay.requests.map((r) => ({ url: r.url, ...r.request })).sort((a, b) => (a.url < b.url ? -1 : 1));
    const text = JSON.stringify({ requests, result }, null, 2).split(pathToFileURL(ws.dir).toString()).join('file:///WORKSPACE');
    await expect(text + '\n').toMatchFileSnapshot('fixtures/search-no-filter.json');
  });
});

/** A made-up answer from each source: one result per size, titled so it matches; no size where it's undefined. */
type Size = [number, number] | undefined;
const answers: Record<string, (sizes: Size[]) => object> = {
  'pixabay.com': (sizes) => ({
    hits: sizes.map((s, i) => ({ id: i, tags: 'lighthouse', pageURL: `https://pixabay.com/photos/${i}/`, largeImageURL: `https://pixabay.com/get/${i}.jpg`, imageWidth: s?.[0], imageHeight: s?.[1] })),
  }),
  'api.openverse.org': (sizes) => ({
    results: sizes.map((s, i) => ({ id: `o${i}`, title: 'Lighthouse', foreign_landing_url: 'https://x.test/', url: `https://x.test/${i}.jpg`, license: 'by', width: s?.[0] ?? null, height: s?.[1] ?? null })),
  }),
  'api.pexels.com': (sizes) => ({
    photos: sizes.map((s, i) => ({ id: i, alt: 'Lighthouse', url: `https://www.pexels.com/photo/${i}/`, src: { large2x: `https://x.test/${i}.jpg` }, width: s?.[0], height: s?.[1] })),
  }),
  'commons.wikimedia.org': (sizes) => ({
    query: {
      pages: sizes.map((s, i) => ({
        pageid: i,
        imageinfo: [{ thumburl: `https://x.test/${i}.jpg`, descriptionurl: 'https://x.test/', width: s?.[0], height: s?.[1], extmetadata: { ObjectName: { value: 'Lighthouse' }, LicenseShortName: { value: 'CC0' } } }],
      })),
    },
  }),
  'openaccess-api.clevelandart.org': (sizes) => ({
    data: sizes.map((s, i) => ({ id: i, title: 'Lighthouse', url: `https://clevelandart.org/art/${i}`, share_license_status: 'CC0', images: { print: { url: `https://x.test/${i}.jpg`, width: s ? String(s[0]) : '', height: s ? String(s[1]) : '' } } })),
  }),
};
const HOSTS: Record<string, string> = { cleveland: 'openaccess-api.clevelandart.org', pixabay: 'pixabay.com', openverse: 'api.openverse.org', pexels: 'api.pexels.com', wikimedia: 'commons.wikimedia.org' };

/** Searches one source that answers every request with the sizes given. */
async function searchOf(source: string, filter: SearchFilter | undefined, sizes: Size[] = [[1600, 900]], count = 10) {
  const off = { pixabay: false, wikimedia: false, local: false };
  const ws = await workspace({ config: { sources: { ...off, [source]: true } } });
  const { sources, config } = loadSources(ws.dir);
  const requests: URL[] = [];
  const http: Http = async (url) => {
    const u = new URL(url);
    expect(u.host).toBe(HOSTS[source]);
    requests.push(u);
    return { status: 200, contentType: 'application/json', body: Buffer.from(JSON.stringify(answers[u.host]!(sizes))) };
  };
  const images = new ImageService({ sources, config, cwd: ws.dir, http, keys: fakeKeys(KEYS), cacheDir: ws.cacheDir });
  const res = await images.search('lighthouse', count, undefined, filter);
  expect(res.errors).toEqual([]);
  return { res, params: requests[0]!.searchParams, requests, images };
}

describe('search_images with a filter: what each source is asked', () => {
  const asked = async (source: string, filter: SizeFilter, name: string) => (await searchOf(source, filter)).params.get(name);

  it('Pixabay: orientation, min_width and min_height, and still photos only', async () => {
    const { params } = await searchOf('pixabay', { shape: 'landscape', minWidth: 1200, minHeight: 630 });
    expect(Object.fromEntries(params)).toMatchObject({ q: 'lighthouse', orientation: 'horizontal', min_width: '1200', min_height: '630', image_type: 'photo', per_page: '10' });
    expect(await asked('pixabay', { shape: 'portrait' }, 'orientation')).toBe('vertical');
  });

  it('Openverse: aspect_ratio', async () => {
    expect(await asked('openverse', { shape: 'landscape' }, 'aspect_ratio')).toBe('wide');
    expect(await asked('openverse', { shape: 'portrait' }, 'aspect_ratio')).toBe('tall');
    expect(await asked('openverse', { shape: 'square' }, 'aspect_ratio')).toBe('square');
    expect(await asked('openverse', { shape: 'square' }, 'license_type')).toBe('commercial,modification');
  });

  it('Pexels: orientation', async () => {
    for (const shape of ['landscape', 'portrait', 'square'] as const) expect(await asked('pexels', { shape }, 'orientation')).toBe(shape);
  });

  it('Wikimedia Commons: filew and fileh inside the search text', async () => {
    expect(await asked('wikimedia', { minWidth: 1200, minHeight: 630 }, 'gsrsearch')).toBe('filetype:bitmap lighthouse filew:>1200 fileh:>630');
    expect(await asked('wikimedia', { minWidth: 1200 }, 'iiprop')).toBe('url|size|extmetadata');
  });

  it('asks for more results when the source can’t apply the whole filter, up to its limit', async () => {
    const square = (await searchOf('pixabay', { shape: 'square' })).params;
    expect([square.get('orientation'), square.get('per_page')]).toEqual([null, '50']);
    expect(await asked('pexels', { shape: 'landscape', minWidth: 1200 }, 'per_page')).toBe('50');
    expect(await asked('wikimedia', { shape: 'landscape' }, 'gsrlimit')).toBe('20');
    expect(await asked('cleveland', { minWidth: 1200 }, 'limit')).toBe('50');
  });

  it('a filtered search isn’t answered from the cache of an unfiltered one', async () => {
    const { images, requests } = await searchOf('pixabay', undefined);
    await images.search('lighthouse', 10, undefined, { shape: 'landscape' });
    await images.search('lighthouse', 10);
    expect(requests).toHaveLength(2);
  });
});

describe('search_images with a filter: what comes back', () => {
  const sizes: Size[] = [[1600, 900], [900, 1600], undefined, [800, 600], [1000, 1000], [1300, 800]];

  it.each(Object.keys(HOSTS))('%s: keeps what fits and says how many were left out, and why', async (source) => {
    const { res } = await searchOf(source, { shape: 'landscape', minWidth: 1200, minHeight: 630 }, sizes);
    expect(res.results.map((r) => [r.width, r.height])).toEqual([[1600, 900], [1300, 800]]);
    expect(res.leftOut).toEqual([
      { source, count: 1, reason: 'size not known, so it couldn’t be checked' },
      { source, count: 2, reason: 'not landscape' },
      { source, count: 1, reason: 'smaller than 1200 pixels wide and 630 pixels high' },
    ]);
  });

  it('fills the count from what fits, not from the first results', async () => {
    const { res } = await searchOf('pixabay', { shape: 'square' }, [[900, 1600], [900, 1600], [500, 500], [600, 600], [700, 700]], 2);
    expect(res.results.map((r) => r.width)).toEqual([500, 600]);
  });

  it('with no filter, or an empty one, has no leftOut and keeps results of unknown size', async () => {
    for (const filter of [undefined, {}]) {
      const { res } = await searchOf('openverse', filter, sizes);
      expect(res.results).toHaveLength(6);
      expect(res).not.toHaveProperty('leftOut');
    }
  });

  it('counts sides within 5% as square, and any difference as landscape or portrait', () => {
    const fits = (width: number, height: number, shape: SizeFilter['shape']) => filterBySize([{ width, height }], { shape }).kept.length === 1;
    expect([fits(1000, 950, 'square'), fits(1000, 940, 'square'), fits(950, 1000, 'square')]).toEqual([true, false, true]);
    expect([fits(1001, 1000, 'landscape'), fits(1000, 1000, 'landscape'), fits(1000, 1001, 'portrait'), fits(1001, 1000, 'portrait')]).toEqual([true, false, true, false]);
    // The smallest size is itself allowed.
    expect(filterBySize([{ width: 1200, height: 630 }], { minWidth: 1200, minHeight: 630 }).kept).toHaveLength(1);
  });
});

describe('search_images with a type', () => {
  /** Searches one source, answered from the recordings in test/fixtures/recordings/. */
  async function typed(source: string, filter: SearchFilter, setting: object | true = true, files: Record<string, string> = {}) {
    const ws = await workspace({ config: { sources: { pixabay: false, wikimedia: false, local: false, [source]: setting } }, files });
    const { sources, config } = loadSources(ws.dir);
    const replay = replayHttp(Object.values(KEYS));
    const images = new ImageService({ sources, config, cwd: ws.dir, http: replay.http, keys: fakeKeys(KEYS), cacheDir: ws.cacheDir });
    const res = await images.search('lighthouse', 5, undefined, filter);
    expect(res.errors).toEqual([]);
    return { res, images, params: replay.requests.map((r) => new URL(r.url).searchParams) };
  }

  it.each([
    ['pixabay', 'photo', { image_type: 'photo' }],
    ['pixabay', 'illustration', { image_type: 'illustration' }],
    ['pixabay', 'vector', { image_type: 'vector' }],
    ['openverse', 'photo', { category: 'photograph' }],
    // Many are SVG files, which can't be placed, so it is asked for the formats that can.
    ['openverse', 'illustration', { category: 'illustration', extension: 'jpg,jpeg,png,webp,gif' }],
    ['wikimedia', 'vector', { gsrsearch: 'filetype:drawing lighthouse' }],
    ['cleveland', 'photo', { type: 'Photograph' }],
    ['pexels', 'photo', {}],
  ] as const)('%s searches by %s itself', async (source, type, asked) => {
    const { res, params, images } = await typed(source, { type });
    expect(Object.fromEntries(params[0]!)).toMatchObject(asked);
    expect(res.results.length).toBeGreaterThan(0);
    expect(res.typeNotFiltered).toEqual([]);
    expect(res.skipped).toEqual([]);
    for (const r of res.results) {
      expect(r).not.toHaveProperty('typeUnknown');
      expect(new URL(r.imageUrl).pathname).not.toMatch(/\.svg$/);
    }
    // A type changes nothing about the license check.
    expect(images.passed(res.results[0]!.ref)).toEqual({ reason: 'It hasn’t been through check_license.' });
    expect(images.check(res.results[0]!.ref)).toHaveProperty('pass');
  });

  it.each([
    ['wikimedia', 'photo'],
    ['wikimedia', 'illustration'],
    ['openverse', 'vector'],
  ] as const)('%s can’t search by %s: the same search as with no type, and it says so', async (source, type) => {
    const { res, params } = await typed(source, { type });
    const plain = await typed(source, {});
    expect(params.map(String)).toEqual(plain.params.map(String));
    expect(res.typeNotFiltered).toEqual([{ source, reason: expect.stringMatching(`can’t search by type ${type}, so its results may be of any type`) as string }]);
    expect(res.results).toEqual(plain.res.results.map((r) => ({ ...r, typeUnknown: true })));
    expect(res).not.toHaveProperty('leftOut');
    expect(plain.res).not.toHaveProperty('typeNotFiltered');
  });

  it('a museum without illustrations as a type, and a local folder, say so too', async () => {
    expect((await typed('cleveland', { type: 'illustration' })).res.typeNotFiltered).toHaveLength(1);
    const files = { 'pictures/lighthouse.png': 'not really a png', 'pictures/lighthouse.json': JSON.stringify({ license: 'own' }) };
    const { res } = await typed('local', { type: 'photo' }, { folder: 'pictures' }, files);
    expect(res.typeNotFiltered).toEqual([{ source: 'local', reason: 'Local folder can’t search by type photo, so its results may be of any type.' }]);
    expect(res.results).toMatchObject([{ id: 'lighthouse.png', typeUnknown: true }]);
  });

  it('a source that has only photos isn’t searched for anything else', async () => {
    const { res, params } = await typed('pexels', { type: 'vector' });
    expect([params.length, res.results, res.typeNotFiltered]).toEqual([0, [], []]);
    expect(res.skipped).toEqual([{ source: 'pexels', reason: 'Pexels has no type vector to search for, so it wasn’t searched.' }]);
  });

  it('goes together with a shape and size', async () => {
    const { params, res } = await searchOf('wikimedia', { type: 'vector', shape: 'landscape', minWidth: 1200 }, [[1600, 900], [900, 1600]]);
    expect(params.get('gsrsearch')).toBe('filetype:drawing lighthouse filew:>1200');
    expect(res.leftOut).toEqual([{ source: 'wikimedia', count: 1, reason: 'not landscape' }]);
    // A type alone doesn't ask for more results than were wanted.
    expect((await searchOf('pixabay', { type: 'vector' })).params.get('per_page')).toBe('10');
  });
});

describe('the search_images tool', () => {
  it('takes the filters, says when to use them, and refuses a shape it doesn’t know', async () => {
    const ws = await workspace({ config: { sources: { pixabay: false } } });
    const requests: string[] = [];
    const http: Http = async (url) => {
      requests.push(new URL(url).searchParams.get('gsrsearch')!);
      return { status: 200, contentType: 'application/json', body: Buffer.from(JSON.stringify(answers['commons.wikimedia.org']!([[1600, 900], [900, 1600]]))) };
    };
    const server = createServer({ cwd: ws.dir, cacheDir: ws.cacheDir, http, keys: fakeKeys({}) });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(a);
    try {
      const tool = (await client.listTools()).tools.find((t) => t.name === 'search_images')!;
      expect(tool.description).toMatch(/for a cover, header or link-preview image use shape landscape and minWidth 1200/);
      const res = await client.callTool({ name: 'search_images', arguments: { query: 'lighthouse', shape: 'landscape', minWidth: 1200 } });
      expect(requests).toEqual(['filetype:bitmap lighthouse filew:>1200']);
      expect(res.structuredContent).toMatchObject({ results: [{ width: 1600, height: 900 }], leftOut: [{ source: 'wikimedia', count: 1, reason: 'not landscape' }] });
      expect((await client.callTool({ name: 'search_images', arguments: { query: 'lighthouse', shape: 'round' } })).isError).toBe(true);
      expect((await client.callTool({ name: 'search_images', arguments: { query: 'lighthouse', type: 'clipart' } })).isError).toBe(true);
      const typed = await client.callTool({ name: 'search_images', arguments: { query: 'lighthouse', type: 'photo' } });
      expect(typed.structuredContent).toMatchObject({ results: [{ typeUnknown: true }, { typeUnknown: true }], typeNotFiltered: [{ source: 'wikimedia' }] });
    } finally {
      await client.close();
    }
  });
});

// Image headers, made by hand: only what's needed to read the size.
const u16 = (n: number) => Buffer.from([n >> 8, n & 255]);
const png = (w: number, h: number) => {
  const b = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};
const gif = (w: number, h: number) => Buffer.concat([Buffer.from('GIF89a'), u16(w).swap16(), u16(h).swap16()]);
const segment = (marker: number, data: Buffer) => Buffer.concat([Buffer.from([0xff, marker]), u16(data.length + 2), data]);
const exif = (orientation: number, little: boolean) => {
  const t = Buffer.from(little ? '49492a00080000000100120103000100000000000000' : '4d4d002a000000080001011200030000000100000000', 'hex');
  if (little) t.writeUInt16LE(orientation, 18);
  else t.writeUInt16BE(orientation, 18);
  return segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), t]));
};
const jpeg = (w: number, h: number, ...before: Buffer[]) =>
  Buffer.concat([Buffer.from([0xff, 0xd8]), ...before, segment(0xc0, Buffer.concat([Buffer.from([8]), u16(h), u16(w), Buffer.alloc(10)]))]);
const webp = (kind: string, data: Buffer) => Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP'), Buffer.from(kind), Buffer.alloc(4), data]);

describe('reading an image file’s size', () => {
  it('reads PNG, GIF, JPEG and the three kinds of WebP', () => {
    const size = { width: 1600, height: 900 };
    expect(pixelsOf(png(1600, 900))).toEqual(size);
    expect(pixelsOf(gif(1600, 900))).toEqual(size);
    expect(pixelsOf(jpeg(1600, 900))).toEqual(size);
    const x = Buffer.alloc(10);
    x.writeUIntLE(1599, 4, 3);
    x.writeUIntLE(899, 7, 3);
    expect(pixelsOf(webp('VP8X', x))).toEqual(size);
    const l = Buffer.alloc(5, 0x2f);
    l.writeUInt32LE((1599 | (899 << 14)) >>> 0, 1);
    expect(pixelsOf(webp('VP8L', l))).toEqual(size);
    const lossy = Buffer.alloc(10);
    lossy.writeUInt16LE(1600, 6);
    lossy.writeUInt16LE(900, 8);
    expect(pixelsOf(webp('VP8 ', lossy))).toEqual(size);
  });

  it('gives a photo stored on its side as it’s shown', () => {
    for (const little of [true, false]) {
      expect(pixelsOf(jpeg(1600, 900, exif(6, little)))).toEqual({ width: 900, height: 1600 });
      expect(pixelsOf(jpeg(1600, 900, exif(3, little)))).toEqual({ width: 1600, height: 900 });
    }
  });

  it('gives nothing for a file that isn’t an image, is empty or is cut short', () => {
    for (const b of [Buffer.from('not really a png'), Buffer.alloc(0), png(1600, 900).subarray(0, 18), jpeg(1600, 900).subarray(0, 8)]) expect(pixelsOf(b)).toBeUndefined();
  });
});

describe('search_images with a filter: the local folder', () => {
  const setup = async () => {
    const files: Record<string, Buffer> = {
      'harbor-a.png': png(900, 1600),
      'harbor-b.jpg': jpeg(1600, 900),
      'harbor-c.jpg': jpeg(1600, 900, exif(6, true)), // a phone photo held upright
      'harbor-d.png': Buffer.from('not really a png'),
      'harbor-e.gif': gif(640, 480),
      // The size comes after more than the first read of the file.
      'harbor-f.jpg': jpeg(2000, 1000, ...Array.from({ length: 4 }, () => segment(0xe2, Buffer.alloc(60_000)))),
      'other.png': png(1600, 900),
    };
    const ws = await workspace({ config: { sources: { pixabay: false, wikimedia: false, local: { folder: 'pictures' } } }, files: { 'pictures/harbor-b.json': JSON.stringify({ license: 'own' }) } });
    for (const [name, bytes] of Object.entries(files)) await writeFile(path.join(ws.dir, 'pictures', name), bytes);
    const { sources, config } = loadSources(ws.dir);
    return new ImageService({ sources, config, cwd: ws.dir, http: replayHttp().http, keys: fakeKeys({}), cacheDir: ws.cacheDir });
  };

  it('filters by the size in each file, and says what was left out', async () => {
    const images = await setup();
    const res = await images.search('harbor', 10, undefined, { shape: 'landscape', minWidth: 1200 });
    expect(res.results.map((r) => [r.id, r.width, r.height])).toEqual([['harbor-b.jpg', 1600, 900], ['harbor-f.jpg', 2000, 1000]]);
    expect(res.leftOut).toEqual([
      { source: 'local', count: 1, reason: 'size not known, so it couldn’t be checked' },
      { source: 'local', count: 2, reason: 'not landscape' },
      { source: 'local', count: 1, reason: 'smaller than 1200 pixels wide' },
    ]);
    expect(images.check('local:harbor-b.jpg').pass).toBe(true);
    // The count is of images that fit: the first in the folder doesn't.
    expect((await images.search('harbor', 1, undefined, { shape: 'landscape' })).results.map((r) => r.id)).toEqual(['harbor-b.jpg']);
  });
});

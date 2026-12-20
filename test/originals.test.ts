import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import type { Http, HttpRequest } from '../src/http.js';
import { ImageError, ImageService } from '../src/images.js';
import { difference, Originals, pageLeads, pageTitle, searchWords } from '../src/originals.js';
import { fingerprintImages } from '../src/render/index.js';
import { loadSources } from '../src/sources/load.js';
import { fakeKeys, workspace } from './helpers.js';
import { testBrowserPath } from './test-browser.js';

const NOW = new Date('2026-12-20T12:00:00Z');
const SAVED_FROM = 'https://news.example/2026/harbor-story';

const PAGE = `<!doctype html><html><head>
<meta property="og:title" content="Harbor lighthouse at dusk &amp; the fishing fleet | Example News">
<title>ignored</title></head><body>
<img src="/pics/harbor.jpg" alt="">
<p>Photo: <a href="https://commons.wikimedia.org/wiki/File:Harbor_light.jpg">Wikimedia Commons</a>,
<a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.
<a href="https://news.example/about">About us</a>
<a href="https://commons.wikimedia.org/wiki/File:Harbor_light.jpg">again</a></p>
</body></html>`;

/** Pixabay's answer: one hit that's the same picture, one that isn't. */
const PIXABAY = {
  hits: [
    { id: 1, tags: 'harbor, lighthouse', pageURL: 'https://pixabay.com/photos/harbor-1/', largeImageURL: 'https://cdn.pixabay.com/1-large.jpg', previewURL: 'https://cdn.pixabay.com/1-preview.jpg', user: 'Kim', user_id: 7, imageWidth: 1200, imageHeight: 800 },
    { id: 2, tags: 'harbor, boats', pageURL: 'https://pixabay.com/photos/harbor-2/', largeImageURL: 'https://cdn.pixabay.com/2-large.jpg', previewURL: 'https://cdn.pixabay.com/2-preview.jpg', user: 'Lu', user_id: 8, imageWidth: 1200, imageHeight: 800 },
  ],
};

/** Fingerprints by content, so the test says which bytes are "the same picture". */
const PRINTS: Record<string, string> = {
  'the harbor picture': 'f0f0f0f0f0f0f0f0',
  'pixabay 1 preview': 'f0f0f0f0f0f0f0f1', // 1 bit off: the same picture, smaller
  'pixabay 2 preview': '0f0f0f0f0f0f0f0f', // every bit off
};
const fakeFingerprint = async (images: Buffer[]) => images.map((b) => PRINTS[b.toString()] ?? null);

function fakeHttp(page: string | null = PAGE): { http: Http; asked: string[] } {
  const asked: string[] = [];
  const http: Http = async (url: string, _req: HttpRequest) => {
    asked.push(url.replace(/key=[^&]+/, 'key=KEY'));
    const ok = (body: string, contentType: string) => ({ status: 200, contentType, body: Buffer.from(body) });
    if (url === SAVED_FROM) return page === null ? { status: 404, contentType: 'text/html', body: Buffer.from('') } : ok(page, 'text/html; charset=utf-8');
    if (url.startsWith('https://pixabay.com/api/')) return ok(JSON.stringify(PIXABAY), 'application/json');
    if (url === 'https://cdn.pixabay.com/1-preview.jpg') return ok('pixabay 1 preview', 'image/jpeg');
    if (url === 'https://cdn.pixabay.com/2-preview.jpg') return ok('pixabay 2 preview', 'image/jpeg');
    return { status: 404, contentType: 'text/plain', body: Buffer.from('') };
  };
  return { http, asked };
}

/** A local folder with one image saved by CreditLine from a page that doesn't state its license. */
async function setup(options: { page?: string | null; meta?: object } = {}) {
  const meta = options.meta ?? { name: 'harborStory', url: SAVED_FROM, photographer: 'UNKNOWN', license: 'MANUAL CHECK REQUIRED', imageSrc: 'https://news.example/pics/harbor.jpg' };
  const ws = await workspace({
    config: { sources: { pixabay: true, openverse: false, wikimedia: false, pexels: false, local: { folder: 'pictures' } } },
    files: { 'pictures/harborStory.jpg': 'the harbor picture', 'pictures/harborStory.meta.json': JSON.stringify(meta) },
  });
  const { sources, config } = loadSources(ws.dir);
  const { http, asked } = fakeHttp(options.page === undefined ? PAGE : options.page);
  const images = new ImageService({ sources, config, cwd: ws.dir, http, keys: fakeKeys({ DRAFTSMAN_PIXABAY_KEY: 'k' }), cacheDir: ws.cacheDir, now: () => NOW });
  await images.search('harbor', 10, ['local']);
  const originals = new Originals({ images, sources, http, fingerprint: fakeFingerprint, now: () => NOW });
  return { ...ws, images, originals, asked };
}

describe('find_original: reading the saved page', () => {
  it('takes og:title, without the site name, before <title>', () => {
    expect(pageTitle(PAGE)).toBe('Harbor lighthouse at dusk & the fishing fleet');
    expect(pageTitle('<title>Just a title – Blog</title>')).toBe('Just a title');
    expect(pageTitle('<p>no title</p>')).toBeUndefined();
  });

  it('lists links to pages that state a license, each once', () => {
    expect(pageLeads(PAGE, SAVED_FROM)).toEqual([
      { kind: 'Wikimedia Commons', url: 'https://commons.wikimedia.org/wiki/File:Harbor_light.jpg' },
      { kind: 'Creative Commons license', url: 'https://creativecommons.org/licenses/by-sa/4.0/' },
    ]);
  });

  it('makes search words from a title or a file name', () => {
    expect(searchWords('Harbor lighthouse at dusk & the fishing fleet')).toBe('harbor lighthouse dusk the fishing fleet');
    expect(searchWords('harborStory_2024-06.jpg')).toBe('harbor story');
  });

  it('counts differing fingerprint bits', () => {
    expect(difference('f0f0f0f0f0f0f0f0', 'f0f0f0f0f0f0f0f0')).toBe(0);
    expect(difference('f0f0f0f0f0f0f0f0', 'f0f0f0f0f0f0f0f1')).toBe(1);
    expect(difference('0000000000000000', 'ffffffffffffffff')).toBe(64);
  });
});

describe('find_original', () => {
  it('finds the same picture at a source whose license passes, with the page’s leads', async () => {
    const { originals, asked } = await setup();
    const r = await originals.find('local:harborStory.jpg');
    expect(r.savedFrom).toBe(SAVED_FROM);
    expect(r.searched).toEqual({ query: 'harbor lighthouse dusk the fishing fleet', results: 2 });
    expect(r.found).toEqual([
      { ref: 'pixabay:1', source: 'Pixabay', title: 'harbor, lighthouse', creator: 'Kim', pageUrl: 'https://pixabay.com/photos/harbor-1/', license: 'Pixabay Content License', difference: 1 },
    ]);
    expect(r.sameButNotUsable).toEqual([]);
    expect(r.leads.map((l) => l.kind)).toEqual(['Wikimedia Commons', 'Creative Commons license']);
    expect(r.next).toMatch(/Only if they say it is.*accept.*Never accept one on your own/);
    expect(asked[0]).toBe(SAVED_FROM);
  });

  it('writes nothing until accept, then writes the original’s record into the sidecar', async () => {
    const { originals, dir } = await setup();
    const sidecar = path.join(dir, 'pictures/harborStory.json');
    await originals.find('local:harborStory.jpg');
    await expect(readFile(sidecar, 'utf8')).rejects.toThrow();
    const accepted = await originals.accept('local:harborStory.jpg', 'pixabay:1');
    expect(accepted.license).toBe('Pixabay Content License');
    expect(JSON.parse(await readFile(sidecar, 'utf8'))).toEqual({
      license: 'pixabay',
      licenseUrl: 'https://pixabay.com/service/license-summary/',
      title: 'harbor, lighthouse',
      creator: 'Kim',
      creatorUrl: 'https://pixabay.com/users/Kim-7/',
      pageUrl: 'https://pixabay.com/photos/harbor-1/',
      foundBy: { tool: 'find_original', original: 'pixabay:1', savedFrom: SAVED_FROM, difference: 1, acceptedAt: NOW.toISOString() },
    });
  });

  it('after accepting, the image passes with the real license on its next search', async () => {
    const { originals, images } = await setup();
    await originals.find('local:harborStory.jpg');
    await originals.accept('local:harborStory.jpg', 'pixabay:1');
    await images.search('harbor', 10, ['local']);
    const v = images.check('local:harborStory.jpg');
    expect(v.pass).toBe(true);
    expect(v.license?.id).toBe('pixabay');
  });

  it('keeps an earlier sidecar inside the new one', async () => {
    const { dir } = await setup();
    await writeFile(path.join(dir, 'pictures/harborStory.json'), JSON.stringify({ license: 'unknown', creator: 'someone' }));
    // A fresh search reads the hand-written sidecar, which still says unknown.
    const s = await setupImages(dir);
    const o = new Originals({ images: s.images, sources: s.sources, http: s.http, fingerprint: fakeFingerprint, now: () => NOW });
    await o.find('local:harborStory.jpg');
    await o.accept('local:harborStory.jpg', 'pixabay:1');
    const written = JSON.parse(await readFile(path.join(dir, 'pictures/harborStory.json'), 'utf8'));
    expect(written.previous).toEqual({ license: 'unknown', creator: 'someone' });
    expect(written.license).toBe('pixabay');
  });

  it('refuses to accept a ref it didn’t find for this image', async () => {
    const { originals } = await setup();
    await originals.find('local:harborStory.jpg');
    await expect(originals.accept('local:harborStory.jpg', 'pixabay:2')).rejects.toBeInstanceOf(ImageError);
    await expect(originals.accept('local:harborStory.jpg', 'pixabay:9')).rejects.toThrow(/isn't an original find_original found/);
  });

  it('only looks for images whose license is unknown, and only in the local folder', async () => {
    const { originals, images } = await setup({ meta: { name: 'harborStory', url: SAVED_FROM, photographer: 'Kim', license: 'Pixabay Content License' } });
    await expect(originals.find('local:harborStory.jpg')).rejects.toThrow(/already has a license that passes/);
    await images.search('harbor', 10, ['pixabay']);
    await expect(originals.find('pixabay:1')).rejects.toThrow(/your own image folder/);
  });

  it('searches by the file name when the saved page can’t be read, and says so', async () => {
    const { originals } = await setup({ page: null });
    const r = await originals.find('local:harborStory.jpg');
    expect(r.problems).toContain(`${SAVED_FROM} answered 404`);
    expect(r.leads).toEqual([]);
    expect(r.searched?.query).toBe('harbor story');
    expect(r.found.map((f) => f.ref)).toEqual(['pixabay:1']);
  });
});

/** The service and sources for an existing workspace folder. */
async function setupImages(dir: string) {
  const { sources, config } = loadSources(dir);
  const { http } = fakeHttp();
  const images = new ImageService({ sources, config, cwd: dir, http, keys: fakeKeys({ DRAFTSMAN_PIXABAY_KEY: 'k' }), cacheDir: path.join(dir, '.cache'), now: () => NOW });
  await images.search('harbor', 10, ['local']);
  return { images, sources, http };
}

describe('fingerprintImages (Chrome)', () => {
  /** A smooth made-up scene, so a smaller copy of it is the same picture. */
  const scene = (w: number, h: number, mirror = false) => {
    const png = new PNG({ width: w, height: h });
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const u = (mirror ? w - 1 - x : x) / w;
        const v = y / h;
        const i = (y * w + x) * 4;
        png.data[i] = Math.round(255 * (0.5 + 0.5 * Math.sin(6 * u + 2 * v)));
        png.data[i + 1] = Math.round(255 * v * (1 - u));
        png.data[i + 2] = Math.round(255 * (0.5 + 0.5 * Math.cos(9 * u * v)));
        png.data[i + 3] = 255;
      }
    return PNG.sync.write(png);
  };

  it('gives a smaller copy nearly the same fingerprint, a mirrored one a different one, and junk none', async () => {
    const [big, small, mirrored, junk] = await fingerprintImages([scene(360, 240), scene(90, 60), scene(360, 240, true), Buffer.from('not a picture')], {
      executablePath: testBrowserPath(),
      noSandbox: true,
    });
    expect(big).toMatch(/^[0-9a-f]{16}$/);
    expect(difference(big!, small!)).toBeLessThanOrEqual(4);
    expect(difference(big!, mirrored!)).toBeGreaterThan(20);
    expect(junk).toBeNull();
  }, 60_000);
});

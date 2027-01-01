import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { ImageError, ImageService } from '../src/images.js';
import { loadSources } from '../src/config.js';
import { VERSION } from '../src/version.js';
import { fakeKeys, workspace } from './helpers.js';
import { loadRecording, replayHttp, type Recording } from './recordings.js';

const PIXABAY_KEY = 'test-pixabay-key-0000';
/** What Wikimedia Commons answered, with status 200, on 2026-12-23. */
const TOO_BUSY = JSON.stringify({ error: { code: 'cirrussearch-too-busy-error', info: 'Search is currently too busy. Please try again later.' }, servedby: 'mw-api-ext' });

async function setup(options: { config?: object; extra?: Recording[]; keys?: Record<string, string>; files?: Record<string, string>; article?: string; busyFirst?: number } = {}) {
  const ws = await workspace({
    config: options.config ?? { sources: { openverse: true, wikimedia: true } },
    ...(options.files ? { files: options.files } : {}),
    ...(options.article ? { article: options.article } : {}),
  });
  const keys = options.keys ?? { DRAFTSMAN_PIXABAY_KEY: PIXABAY_KEY };
  const replay = replayHttp(Object.values(keys), options.extra ?? []);
  const { sources, config } = loadSources(ws.dir);
  let now = new Date('2026-11-25T12:00:00Z');
  const logs: string[] = [];
  const waited: number[] = [];
  let busy = options.busyFirst ?? 0;
  const images = new ImageService({
    sources,
    config,
    cwd: ws.dir,
    http: async (url, req) => (busy-- > 0 ? { status: 200, contentType: 'application/json', body: Buffer.from(TOO_BUSY) } : replay.http(url, req)),
    keys: fakeKeys(keys),
    cacheDir: ws.cacheDir,
    log: (m) => logs.push(m),
    now: () => now,
    sleep: async (ms) => void waited.push(ms / 1000),
  });
  return { ...ws, images, replay, logs, waited, advance: (ms: number) => (now = new Date(now.getTime() + ms)) };
}

const openverseBy = () => {
  const r = loadRecording('openverse', 'search-lighthouse').response.body as { results: { id: string; license: string }[] };
  return `openverse:${r.results.find((x) => x.license === 'by')!.id}`;
};
/** Openverse's answer with its last result made non-commercial, as if one slipped past the license filter. */
const withNc = (): { recording: Recording; ref: string } => {
  const recording = loadRecording('openverse', 'search-lighthouse');
  const last = (recording.response.body as { results: { id: string; license: string }[] }).results.at(-1)!;
  last.license = 'by-nc';
  return { recording, ref: `openverse:${last.id}` };
};

const wikimediaError = (body: unknown): Recording => ({ ...loadRecording('wikimedia', 'search-lighthouse'), response: { status: 200, contentType: 'application/json', body } });

describe('search_images on a fresh install', () => {
  it('a title with HTML in it, as some Commons files have, is credited by its words alone', async () => {
    const recording = loadRecording('wikimedia', 'search-lighthouse');
    const pages = (recording.response.body as { query: { pages: { pageid: number; imageinfo: { extmetadata: { ObjectName: { value: string } } }[] }[] } }).query.pages;
    pages[0]!.imageinfo[0]!.extmetadata.ObjectName.value = '<div class="fn"> Lighthouse &amp; keeper\'s <i>house</i></div>';
    const { images } = await setup({ config: {}, keys: {}, extra: [recording] });
    const res = await images.search('lighthouse', 5);
    expect(res.results.find((r) => r.ref === `wikimedia:${pages[0]!.pageid}`)!.title).toBe("Lighthouse & keeper's house");
  });

  it('with no internet connection, says which source could not be reached and what to check', async () => {
    const offline: Recording = { ...loadRecording('wikimedia', 'search-lighthouse'), error: { kind: 'dns', message: "the host doesn't resolve (ENOTFOUND)" } };
    const { images } = await setup({ config: {}, keys: {}, extra: [offline] });
    expect((await images.search('lighthouse', 5)).errors).toEqual([
      { source: 'wikimedia', message: "Wikimedia Commons couldn't be reached: the host doesn't resolve (ENOTFOUND). Check your internet connection, then search again." },
    ]);
  });

  it('with no config and no keys, returns Wikimedia Commons results that can be checked and placed', async () => {
    const ws = await workspace(); // no .draftsman/config.json at all
    const { sources, config } = loadSources(ws.dir);
    const replay = replayHttp();
    const images = new ImageService({ sources, config, cwd: ws.dir, http: replay.http, keys: fakeKeys({}), cacheDir: ws.cacheDir });
    const res = await images.search('lighthouse', 5);
    expect(res.results).toHaveLength(5);
    expect(new Set(res.results.map((r) => r.sourceName))).toEqual(new Set(['Wikimedia Commons']));
    expect(res.errors).toEqual([]);
    // Pixabay is on too, and says how to add its key.
    expect(res.skipped.map((s) => s.source).sort()).toEqual(['local', 'pixabay']);
    expect(replay.requests.map((r) => new URL(r.url).host)).toEqual(['commons.wikimedia.org']);

    const ref = res.results[0]!.ref;
    await expect(images.place({ path: 'post.md', line: 5, ref })).rejects.toThrow(/hasn't been through check_license/);
    expect(images.check(ref).pass).toBe(true);
  });

  it('a config that turns Wikimedia Commons off still wins', async () => {
    for (const off of [false, { enabled: false }]) {
      const { images, replay } = await setup({ config: { sources: { wikimedia: off } }, keys: {} });
      const res = await images.search('lighthouse', 5);
      expect(res.results).toEqual([]);
      expect(res.skipped.map((s) => s.source).sort()).toEqual(['local', 'pixabay']);
      expect(replay.requests).toEqual([]);
    }
  });

  it('an error Wikimedia sends with a 200 is reported, not taken for no results, and not cached', async () => {
    const busy = wikimediaError(JSON.parse(TOO_BUSY));
    const { images, replay, waited } = await setup({ config: {}, keys: {}, extra: [busy] });
    const res = await images.search('lighthouse', 5);
    expect(res.errors).toEqual([{ source: 'wikimedia', message: 'Wikimedia Commons answered with an error: Search is currently too busy. Please try again later.' }]);
    expect(waited).toEqual([5, 10, 15]); // tried again, further apart each time, then gave up
    expect(replay.requests).toHaveLength(4);
    await images.search('lighthouse', 5);
    expect(replay.requests).toHaveLength(8);
  });

  it('a busy Wikimedia is tried again, and the search then works; another error is reported at once', async () => {
    const { images, replay, waited } = await setup({ config: {}, keys: {}, busyFirst: 2 });
    const res = await images.search('lighthouse', 5);
    expect(res.results).toHaveLength(5);
    expect(res.errors).toEqual([]);
    expect(waited).toEqual([5, 10]);
    expect(replay.requests).toHaveLength(1); // the two busy answers never reached the recordings

    const other = await setup({ config: {}, keys: {}, extra: [wikimediaError({ error: { code: 'badvalue', info: 'Unrecognized value' } })] });
    expect((await other.images.search('lighthouse', 5)).errors[0]!.message).toBe('Wikimedia Commons answered with an error: Unrecognized value');
    expect(other.waited).toEqual([]);
  });
});

describe('search_images', () => {
  it('searches every enabled source and says where each result is from', async () => {
    const { images, replay } = await setup({ config: { sources: { openverse: true, wikimedia: true } } });
    const res = await images.search('lighthouse', 5);
    const bySource = (id: string) => res.results.filter((r) => r.source === id);
    expect(bySource('pixabay')).toHaveLength(5);
    expect(bySource('openverse')).toHaveLength(5);
    expect(bySource('wikimedia')).toHaveLength(5);
    expect(res.results.every((r) => r.sourceName && r.ref.startsWith(`${r.source}:`) && r.pageUrl !== undefined)).toBe(true);
    expect(res.errors).toEqual([]);
    // The local folder isn't set up (not in the config at all), so the AI is told to ask about it.
    expect(res.skipped.map((s) => s.source)).toEqual(['local']);
    // Pixabay's key went in the query string; it's never in what the AI sees.
    expect(replay.requests.find((r) => r.url.startsWith('https://pixabay.com/api/'))!.url).toContain(`key=${PIXABAY_KEY}`);
    expect(JSON.stringify(res)).not.toContain(PIXABAY_KEY);
  });

  it('skips a source with no key, saying how to add one, and searches the rest', async () => {
    const { images } = await setup({ config: { sources: { openverse: true, pexels: true } }, keys: {} });
    const res = await images.search('lighthouse', 5);
    expect(res.skipped.map((s) => s.source).sort()).toEqual(['local', 'pexels', 'pixabay']);
    expect(res.skipped.find((s) => s.source === 'pexels')!.reason).toMatch(/Set the DRAFTSMAN_PEXELS_KEY environment variable/);
    expect(res.results.filter((r) => r.source === 'openverse')).toHaveLength(5);
  });

  it('tries the subject, then shorter phrases, until enough results match, and puts those first', async () => {
    const hit = (id: number, tags: string) => ({
      id,
      tags,
      pageURL: `https://pixabay.com/photos/${id}/`,
      largeImageURL: `https://pixabay.com/get/${id}.jpg`,
      user: 'someone',
      user_id: 1,
    });
    const pixabay = (q: string, hits: object[]): Recording => ({
      recordedAt: '2026-12-19',
      note: 'Stand-in for a Pixabay search: popular results that match one word come first.',
      request: { method: 'GET', url: `https://pixabay.com/api/?q=${q.replace(/ /g, '+')}&per_page=5&image_type=photo&safesearch=true&key=REDACTED` },
      response: { status: 200, contentType: 'application/json', body: { hits } },
    });
    const extra = [
      pixabay('small-town water tower', [hit(1, 'paris, eiffel-tower'), hit(2, 'small-town, water-tower')]),
      pixabay('small-town tower', [hit(3, 'tower, sunrise')]),
      pixabay('water tower', [hit(4, 'paris, eiffel-tower, fountain, water'), hit(5, 'lighthouse, tower'), hit(6, 'kansas, water tower'), hit(7, 'watertower, iowa')]),
    ];
    const { images, replay } = await setup({ config: { sources: { wikimedia: false } }, extra });
    const res = await images.search('a small-town water tower at sunrise', 5);
    expect(res.errors).toEqual([]);
    expect(replay.requests.map((r) => new URL(r.url).searchParams.get('q'))).toEqual(['small-town water tower', 'small-town tower', 'water tower']);
    expect(res.searched).toEqual([{ source: 'pixabay', queries: ['small-town water tower', 'small-town tower', 'water tower'], used: 'water tower', matched: 3 }]);
    expect(res.results.map((r) => r.id)).toEqual(['6', '7', '4', '5']);
  });

  it('stops at the first query with enough matching results', async () => {
    const { images, replay } = await setup({ config: { sources: { pixabay: true, wikimedia: false } } });
    await images.search('lighthouse', 5);
    expect(replay.requests).toHaveLength(1);
  });

  it('sends the Pexels key in the Authorization header', async () => {
    const { images, replay } = await setup({ config: { sources: { pixabay: false, wikimedia: false, pexels: true } }, keys: { DRAFTSMAN_PEXELS_KEY: 'test-pexels-key-0000' } });
    const res = await images.search('lighthouse', 5);
    expect(res.results).toHaveLength(2);
    expect(replay.requests[0]!.request.headers).toEqual({ Authorization: 'test-pexels-key-0000' });
  });

  it('keeps going when one source fails', async () => {
    const failing = { ...loadRecording('wikimedia', 'search-lighthouse'), response: { status: 503, contentType: 'text/plain', body: 'down for maintenance' } };
    const { images, logs } = await setup({ extra: [failing] });
    const res = await images.search('lighthouse', 5);
    expect(res.errors).toEqual([{ source: 'wikimedia', message: 'Wikimedia Commons answered 503: down for maintenance' }]);
    expect(res.results.some((r) => r.source === 'openverse')).toBe(true);
    expect(logs.join('\n')).toMatch(/search wikimedia: .*503/);
  });

  it('answers a repeated search from the cache within the source’s cache time', async () => {
    const { images, replay, advance } = await setup({ config: { sources: { openverse: true, wikimedia: false } } });
    await images.search('lighthouse', 5);
    expect(replay.requests).toHaveLength(2);
    advance(30 * 60 * 1000); // 30 minutes: both cached
    await images.search('lighthouse', 5);
    expect(replay.requests).toHaveLength(2);
    advance(60 * 60 * 1000); // 90 minutes: Openverse (1 hour) expired, Pixabay (24 hours) not
    await images.search('lighthouse', 5);
    expect(replay.requests.map((r) => new URL(r.url).host).sort()).toEqual(['api.openverse.org', 'api.openverse.org', 'pixabay.com']);
  });
});

describe('place_image', () => {
  it('refuses an image no search returned, one not yet checked, and one that failed the check', async () => {
    const nc = withNc();
    const { images, article } = await setup({ extra: [nc.recording] });
    const before = await readFile(article, 'utf8');
    await expect(images.place({ path: 'post.md', line: 5, ref: 'openverse:nope' })).rejects.toThrow(/No image "openverse:nope" from a search/);
    await images.search('lighthouse', 5);
    await expect(images.place({ path: 'post.md', line: 5, ref: openverseBy() })).rejects.toThrow(/hasn't been through check_license/);
    expect(images.check(nc.ref).pass).toBe(false);
    await expect(images.place({ path: 'post.md', line: 5, ref: nc.ref })).rejects.toThrow(/failed check_license: CC BY-NC: no commercial use/);
    expect(await readFile(article, 'utf8')).toBe(before);
  });

  it('downloads the image, replaces the placeholder, adds the credit and writes provenance', async () => {
    const { images, article, dir } = await setup();
    await images.search('lighthouse', 5);
    const ref = openverseBy();
    expect(images.check(ref).pass).toBe(true);
    const placed = await images.place({ path: 'post.md', line: 5, ref, alt: 'A white lighthouse on a rocky point' });

    // The image, byte for byte what the source sent.
    const recorded = Buffer.from(loadRecording('openverse', 'image-lighthouse-by').response.bodyBase64!, 'base64');
    // A path on disk, so with the OS's own separator; the article's link below always uses /.
    expect(path.dirname(placed.image.file!)).toBe(path.join(dir, 'images'));
    expect(path.basename(placed.image.file!)).toMatch(/^a-white-lighthouse-on-a-rocky-point-openverse-[0-9a-f-]+\.jpg$/);
    expect(await readFile(placed.image.file!)).toEqual(recorded);

    // The article: image in place of the placeholder, credit as its own paragraph.
    const text = await readFile(article, 'utf8');
    const lines = text.split('\n');
    expect(lines[4]).toBe(`![A white lighthouse on a rocky point](images/${path.basename(placed.image.file!)})`);
    expect(lines[5]).toBe('');
    expect(lines[6]).toBe(`*${placed.credit}*`);
    expect(lines[7]).toBe('');
    expect(lines[8]).toBe('More text.');
    expect(placed.credit).toMatch(/^\[.+\]\(https:\/\/www\.flickr\.com\/.+\) by \[.+\]\(.+\), \[CC BY 2\.0\]\(https:\/\/creativecommons\.org\/licenses\/by\/2\.0\/?\), via Openverse$/);

    // Provenance beside the image.
    expect(path.dirname(placed.provenance)).toBe(path.join(dir, 'images'));
    const p = JSON.parse(await readFile(placed.provenance, 'utf8'));
    expect(p).toMatchObject({
      draftsman: VERSION,
      placedAt: '2026-11-25T12:00:00.000Z',
      article: { file: '../post.md', line: 5 },
      image: { file: path.basename(placed.image.file!), contentType: 'image/jpeg', bytes: recorded.length, alt: 'A white lighthouse on a rocky point' },
      source: { id: 'openverse', name: 'Openverse', termsRead: '2026-12-23', use: 'download' },
      license: { pass: true, id: 'cc-by', name: 'CC BY', version: '2.0', asStated: 'by', checkedAt: '2026-11-25T12:00:00.000Z' },
      credit: placed.credit,
      search: { query: 'lighthouse' },
      onPick: null,
    });
    expect(p.image.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(p.source.terms).toContain('https://docs.openverse.org/terms_of_service.html');
    expect(p.original.pageUrl).toMatch(/^https:\/\/www\.flickr\.com\//);
  });

  it('leaves the article unchanged, and removes anything written, when a step fails', async () => {
    const broken = { ...loadRecording('pixabay', 'image-lighthouse-820431'), response: { status: 404, contentType: 'text/plain', body: 'gone' } };
    const { images, article, dir } = await setup({ extra: [broken] });
    const before = await readFile(article, 'utf8');
    await images.search('lighthouse', 5);
    images.check('pixabay:820431');
    await expect(images.place({ path: 'post.md', line: 5, ref: 'pixabay:820431' })).rejects.toThrow(/Downloading the image failed: HTTP 404/);
    expect(await readFile(article, 'utf8')).toBe(before);
    expect(existsSync(path.join(dir, 'images')) ? await readdir(path.join(dir, 'images')) : []).toEqual([]);
  });

  it('refuses a line with no placeholder', async () => {
    const { images } = await setup();
    await images.search('lighthouse', 5);
    images.check(openverseBy());
    await expect(images.place({ path: 'post.md', line: 3, ref: openverseBy() })).rejects.toThrow(/no image placeholder on line 3/);
  });

  it('hotlinks, and calls the on-pick URL, when a source says to', async () => {
    const def = {
      id: 'example',
      name: 'Example Images',
      kind: 'api',
      enabledByDefault: false,
      terms: { read: '2026-11-25', links: [{ url: 'https://img.example.test/terms', about: 'Terms' }], notes: ['A test source.'] },
      auth: { type: 'none' },
      search: { url: 'https://img.example.test/search?q={query}&n={count}', results: 'items', maxCount: 10 },
      fields: { id: 'id', title: 'title', pageUrl: 'page', imageUrl: 'image', creator: 'by' },
      license: { field: 'license', map: [{ match: '^cc0$', license: 'cc0' }] },
      use: { mode: 'hotlink', cacheSeconds: 0, onPick: { url: '{links.used}', method: 'GET' } },
      credit: '[{title}]({page}) by {creator}, {licenseName}',
    };
    const search: Recording = {
      recordedAt: '2026-11-25',
      note: 'test source',
      request: { method: 'GET', url: 'https://img.example.test/search?q=lighthouse&n=5' },
      response: {
        status: 200,
        contentType: 'application/json',
        body: { items: [{ id: 'e1', title: 'Light', page: 'https://img.example.test/e1', image: 'https://img.example.test/e1.jpg', by: 'Ann', license: 'cc0', links: { used: 'https://img.example.test/used/e1' } }] },
      },
    };
    const used: Recording = { recordedAt: '2026-11-25', note: 'test source', request: { method: 'GET', url: 'https://img.example.test/used/e1' }, response: { status: 204, contentType: '', body: '' } };
    const { images, article, dir, replay } = await setup({
      config: { sources: { pixabay: false, example: true }, extraSources: ['example.json'] },
      files: { 'example.json': JSON.stringify(def) },
      extra: [search, used],
    });
    await images.search('lighthouse', 5);
    images.check('example:e1');
    const placed = await images.place({ path: article, line: 5, ref: 'example:e1' });
    expect(placed.image).toEqual({ hotlink: 'https://img.example.test/e1.jpg' });
    expect((await readFile(article, 'utf8')).split('\n')[4]).toBe('![a lighthouse at dusk](https://img.example.test/e1.jpg)');
    expect(placed.credit).toBe('[Light](https://img.example.test/e1) by Ann, CC0');
    expect(replay.requests.map((r) => r.url)).toContain('https://img.example.test/used/e1');
    const p = JSON.parse(await readFile(placed.provenance, 'utf8'));
    expect(p.image).toEqual({ hotlink: 'https://img.example.test/e1.jpg', alt: 'a lighthouse at dusk' });
    expect(p.onPick).toEqual({ url: 'https://img.example.test/used/e1', method: 'GET', status: 204 });
    expect((await readdir(path.join(dir, 'images'))).filter((f) => !f.endsWith('.provenance.json'))).toEqual([]);
  });

  it('copies an image from a local folder, crediting its sidecar', async () => {
    const { images, article, dir } = await setup({
      config: { sources: { pixabay: false, local: { folder: 'pictures' } } },
      files: { 'pictures/harbor-light.png': 'not really a png', 'pictures/harbor-light.json': JSON.stringify({ license: 'own', title: 'Harbor light', creator: 'Me' }) },
    });
    const res = await images.search('harbor', 5);
    expect(res.results.map((r) => r.ref)).toEqual(['local:harbor-light.png']);
    images.check('local:harbor-light.png');
    const placed = await images.place({ path: 'post.md', line: 5, ref: 'local:harbor-light.png' });
    expect(await readFile(placed.image.file!, 'utf8')).toBe('not really a png');
    expect(placed.credit).toBe('Harbor light by Me, Your own work');
    expect((await readFile(article, 'utf8')).split('\n')[4]).toMatch(/^!\[a lighthouse at dusk\]\(images\/a-lighthouse-at-dusk-local-harbor-light-png\.png\)$/);
    expect(path.dirname(placed.image.file!)).toBe(path.join(dir, 'images'));
  });

  it('tells the AI to set the folder when the local source has none', async () => {
    const { images } = await setup({ config: { sources: { pixabay: false, local: true } } });
    const res = await images.search('harbor', 5);
    expect(res.skipped[0]!.reason).toMatch(/Ask the user where their image folder is, or whether they have one\. If they name a folder, call set_image_folder/);
  });

  it('rejects an empty search', async () => {
    const { images } = await setup();
    await expect(images.search('  ')).rejects.toBeInstanceOf(ImageError);
  });

  it('writes nothing outside the article’s folder and the cache', async () => {
    const { images, dir, cacheDir } = await setup();
    await images.search('lighthouse', 5);
    images.check(openverseBy());
    await images.place({ path: 'post.md', line: 5, ref: openverseBy() });
    const all = await readdir(dir, { recursive: true });
    expect(all.filter((f) => !f.startsWith('.cache') && !f.startsWith('.draftsman') && !f.startsWith('images') && f !== 'post.md')).toEqual([]);
    expect(existsSync(cacheDir)).toBe(true);
  });
});

// The Metropolitan Museum of Art as an image source: live recordings, and made-up answers for what can go wrong.
// Its search answers with record numbers only, so each record is looked up.

import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { loadSources } from '../src/config.js';
import type { HttpResponse } from '../src/http.js';
import { ImageService } from '../src/images.js';
import { parseDefinition, type SearchFilter } from '../src/imagelib/index.js';
import { fakeKeys, workspace } from './helpers.js';
import { loadRecording } from './recordings.js';

type Work = Record<string, unknown>;
const SEARCH = loadRecording('metmuseum', 'search-lighthouse');
const FARRER = 382738;
const SEURAT = 459360;
const COPYRIGHTED = 374483;
const GONE = 643467;
const recorded = (id: number) => loadRecording('metmuseum', `object-${id}`);
const work = (change: Work = {}): Work => ({ ...(structuredClone(recorded(FARRER).response.body) as Work), ...change });
const json = (body: unknown, status = 200): HttpResponse => ({ status, contentType: 'application/json', body: Buffer.from(JSON.stringify(body)) });
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==', 'base64');

/** A search of the museum only. `ids` is what its search finds (the recording's if left out); `record` answers for each. */
async function search({ ids, answer, record, count = 5, filter }: { ids?: number[] | null; answer?: HttpResponse; record?: (id: number) => HttpResponse; count?: number; filter?: SearchFilter } = {}) {
  const ws = await workspace({ config: { sources: { metmuseum: true, pixabay: false, wikimedia: false } } });
  const { sources, config } = loadSources(ws.dir);
  const requests: string[] = [];
  const images = new ImageService({
    sources,
    config,
    cwd: ws.dir,
    http: async (url) => {
      requests.push(url);
      const u = new URL(url);
      if (u.host === 'images.metmuseum.org') return { status: 200, contentType: 'image/jpeg', body: JPEG };
      expect(u.host).toBe('collectionapi.metmuseum.org');
      if (u.pathname.endsWith('/search')) return answer ?? json(ids === undefined ? SEARCH.response.body : { total: ids?.length ?? 0, objectIDs: ids });
      const id = Number(u.pathname.split('/').at(-1));
      if (record) return record(id);
      const r = recorded(id);
      expect(url).toBe(r.request.url);
      return json(r.response.body, r.response.status);
    },
    keys: fakeKeys({}),
    cacheDir: ws.cacheDir,
  });
  return { ...ws, images, requests, res: await images.search('lighthouse', count, undefined, filter) };
}

/** One work, changed, and what check_license says of it. */
async function check(change: Work) {
  const { images, res } = await search({ ids: [FARRER], record: () => json(work(change)) });
  expect(res.results).toHaveLength(1);
  return { result: res.results[0]!, verdict: images.check(res.results[0]!.ref) };
}

describe('The Metropolitan Museum of Art', () => {
  it('finds, checks and places a picture, and records where it came from', async () => {
    const { images, requests, res } = await search({ ids: [COPYRIGHTED, FARRER, GONE, SEURAT] });
    expect(requests[0]).toBe(SEARCH.request.url);
    expect(res.errors).toEqual([]);
    // The one still under copyright has no picture, and one record is gone.
    expect(res.results.map((r) => r.ref)).toEqual([`metmuseum:${FARRER}`, `metmuseum:${SEURAT}`]);
    const [farrer] = res.results;
    const verdict = images.check(farrer!.ref);
    expect(verdict).toMatchObject({ pass: true, license: { id: 'public-domain' }, raw: 'isPublicDomain' });
    expect(verdict.obligations.join(' ')).toMatch(/museum endorses/);

    const placed = await images.place({ path: 'post.md', line: 5, ref: farrer!.ref });
    expect(placed.credit).toBe(
      '[Lighthouse](https://www.metmuseum.org/art/collection/search/382738), Henry Farrer (American, London 1844–1903 New York), The Metropolitan Museum of Art, Public domain',
    );
    expect(requests.at(-1)).toBe('https://images.metmuseum.org/CRDImages/dp/original/DP818541.jpg');
    expect(await readFile(placed.image.file!)).toEqual(JPEG);
    const provenance = await readFile(placed.provenance, 'utf8');
    expect(provenance).toContain('https://www.metmuseum.org/art/collection/search/382738');
    expect(provenance).toContain('"asStated": "isPublicDomain"');
  });

  it('looks up a few records at a time, and only until it has enough', async () => {
    const ids = Array.from({ length: 40 }, (_, i) => i + 1);
    const record = (id: number) => json(work({ objectID: id }));
    const { requests, res } = await search({ ids, record, count: 3 });
    expect(res.results).toHaveLength(3);
    expect(requests).toHaveLength(1 + 5);
    // With nothing to offer, it stops at 40 records, even if the search sent more.
    const none = await search({ ids: [...ids, 41, 42], record: () => json(recorded(COPYRIGHTED).response.body), count: 3 });
    expect(none.res).toMatchObject({ results: [], errors: [] });
    expect(none.requests).toHaveLength(1 + 40);
  });

  it('asks again for nothing it has cached', async () => {
    const { images, requests } = await search({ ids: [FARRER, SEURAT] });
    const before = requests.length;
    expect((await images.search('lighthouse', 5)).results).toHaveLength(2);
    expect(requests).toHaveLength(before);
  });

  it('says it found nothing when nothing matches', async () => {
    const { res } = await search({ ids: null });
    expect(res).toMatchObject({ results: [], errors: [], searched: [{ source: 'metmuseum', matched: 0 }] });
  });

  it('keeps the record’s caution about who made a work, and credits one with no known maker', async () => {
    const by = async (artistPrefix: string, artistDisplayName: string, artistSuffix = '') => (await check({ artistPrefix, artistDisplayName, artistSuffix, artistDisplayBio: '' })).result.creator;
    expect(await by('In the Style of', 'Rembrandt')).toBe('In the Style of Rembrandt');
    expect(await by('', 'Rembrandt', 'and followers')).toBe('Rembrandt, and followers');
    expect(await by('Possibly by', '')).toBeUndefined();
  });

  it.each([
    ['public domain false', { isPublicDomain: false }, /the source gives no license/],
    ['no rights statement', { isPublicDomain: undefined }, /the source gives no license/],
    ['an unclear one', { isPublicDomain: 'pending' }, /"pending" isn’t one Draftsman knows/],
    ['public domain and a copyright line', { rightsAndReproduction: '© Someone' }, /has a copyright line/],
  ])('fails a record with %s, even if it has a picture', async (_, change, reason) => {
    const { verdict } = await check(change);
    expect(verdict.pass).toBe(false);
    expect(verdict.reasons.join('; ')).toMatch(reason);
  });

  it('asks for photographs by type, and leaves pictures out when a size is asked for, since it gives none', async () => {
    const photo = await search({ ids: [FARRER], filter: { type: 'photo' } });
    expect(new URL(photo.requests[0]!).searchParams.get('medium')).toBe('Photographs');
    const sized = await search({ ids: [FARRER], filter: { minWidth: 1200 } });
    expect(sized.res.results).toEqual([]);
    expect(sized.res.leftOut).toEqual([{ source: 'metmuseum', count: 1, reason: 'size not known, so it couldn’t be checked' }]);
  });

  it('reports a source that fails, and keeps what it found before that', async () => {
    const down = await search({ answer: json({ message: 'Too many requests' }, 429) });
    expect(down.res.errors).toEqual([{ source: 'metmuseum', message: 'The Metropolitan Museum of Art answered 429: {"message":"Too many requests"}' }]);
    const none = await search({ ids: [1, 2], record: () => json({}, 503) });
    expect(none.res).toMatchObject({ results: [], errors: [{ source: 'metmuseum', message: 'The Metropolitan Museum of Art answered 503: {}' }] });
    const partway = await search({ ids: [1, 2, 3], record: (id) => (id === 3 ? json({}, 503) : json(work({ objectID: id }))) });
    expect(partway.res.results).toHaveLength(2);
    expect(partway.res.errors[0]!.message).toMatch(/answered 503/);
  });

  it('a definition whose lookup has nowhere for the id is refused', async () => {
    const def = JSON.parse(await readFile('sources/metmuseum.json', 'utf8')) as { search: { lookup: { url: string } } };
    def.search.lookup.url = 'https://x.test/objects/';
    expect(() => parseDefinition('mine.json', JSON.stringify(def))).toThrow(/search\.lookup\.url: needs an \{id\} marker/);
  });
});

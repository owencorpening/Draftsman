// The Cleveland Museum of Art as an image source: a live recording, and made-up answers for what can go wrong.

import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { loadSources } from '../src/config.js';
import type { HttpResponse } from '../src/http.js';
import { ImageService } from '../src/images.js';
import { fakeKeys, workspace } from './helpers.js';
import { loadRecording } from './recordings.js';

type Work = Record<string, unknown> & { creators?: unknown };
const recorded = loadRecording('cleveland', 'search-lighthouse');
const works = () => (structuredClone(recorded.response.body) as { data: Work[] }).data;
const json = (body: unknown, status = 200): HttpResponse => ({ status, contentType: 'application/json', body: Buffer.from(JSON.stringify(body)) });
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==', 'base64');

/** A search of the museum only (and Wikimedia Commons too, if asked), answered with `answer`. */
async function search(answer: HttpResponse, { wikimedia = false, count = 5 } = {}) {
  const ws = await workspace({ config: { sources: { cleveland: true, pixabay: false, wikimedia } } });
  const { sources, config } = loadSources(ws.dir);
  const requests: string[] = [];
  const images = new ImageService({
    sources,
    config,
    cwd: ws.dir,
    http: async (url) => {
      requests.push(url);
      const host = new URL(url).host;
      if (host === 'commons.wikimedia.org') return json(loadRecording('wikimedia', 'search-lighthouse').response.body);
      if (host === 'openaccess-cdn.clevelandart.org') return { status: 200, contentType: 'image/jpeg', body: JPEG };
      expect(host).toBe('openaccess-api.clevelandart.org');
      return answer;
    },
    keys: fakeKeys({}),
    cacheDir: ws.cacheDir,
  });
  return { ...ws, images, requests, res: await images.search('lighthouse', count) };
}

/** One work, changed, and what check_license says of it. */
async function check(change: Work) {
  const { images, res } = await search(json({ data: [{ ...works()[0]!, ...change }] }));
  expect(res.results).toHaveLength(1);
  return { result: res.results[0]!, verdict: images.check(res.results[0]!.ref) };
}

describe('The Cleveland Museum of Art', () => {
  it('finds, checks and places a picture, with the credit the museum would like', async () => {
    const { images, requests, res } = await search(json(recorded.response.body));
    expect(requests).toEqual([recorded.request.url]);
    expect(res.errors).toEqual([]);
    expect(res.results).toHaveLength(5);
    const hopper = res.results.find((r) => r.creator?.startsWith('Edward Hopper'))!;
    expect(hopper).toMatchObject({ sourceName: 'The Cleveland Museum of Art', license: 'CC0', pageUrl: expect.stringMatching(/^https:\/\/clevelandart\.org\/art\//) as string });
    expect(Math.max(hopper.width!, hopper.height!)).toBe(3400);

    const verdict = images.check(hopper.ref);
    expect(verdict).toMatchObject({ pass: true, license: { id: 'cc0' } });
    expect(verdict.obligations.join(' ')).toMatch(/recognisable person, a logo or a brand/);

    const placed = await images.place({ path: 'post.md', line: 5, ref: hopper.ref });
    expect(placed.credit).toBe(
      `[${hopper.title}](${hopper.pageUrl}), Edward Hopper (American, 1882–1967), The Cleveland Museum of Art, [CC0](https://creativecommons.org/publicdomain/zero/1.0/)`,
    );
    expect(requests.at(-1)).toMatch(/^https:\/\/openaccess-cdn\.clevelandart\.org\/.*_print\.jpg$/);
    expect(await readFile(placed.image.file!)).toEqual(JPEG);
  });

  it('says it found nothing when nothing matches', async () => {
    const { res } = await search(json({ info: { total: 0 }, data: [] }));
    expect(res).toMatchObject({ results: [], errors: [], searched: [{ source: 'cleveland', matched: 0 }] });
  });

  it('keeps the record’s caution about who made a work, and credits one with no known maker', async () => {
    const by = async (creators: unknown) => (await check({ creators })).result.creator;
    expect(await by([{ description: 'Rembrandt van Rijn (Dutch, 1606–1669)', qualifier: 'studio of' }])).toBe('studio of Rembrandt van Rijn (Dutch, 1606–1669)');
    expect(await by([{ description: 'Edward Hopper (American, 1882–1967)', qualifier: null }])).toBe('Edward Hopper (American, 1882–1967)');
    expect(await by([])).toBeUndefined();
    expect(await by([{ description: null, qualifier: 'studio of' }])).toBeUndefined();
    // A value is text, never a template of its own.
    expect(await by([{ description: '[?x?]', qualifier: '{title}' }])).toBe('{title} [?x?]');
  });

  it.each([
    ['no rights statement', { share_license_status: undefined }, /the source gives no license/],
    ['an empty one', { share_license_status: null }, /the source gives no license/],
    ['an unclear one', { share_license_status: 'Other' }, /"Other" isn’t one Draftsman knows/],
    ['a restricted one', { share_license_status: 'Copyrighted', copyright: '© Estate of Pablo Picasso' }, /"Copyrighted" isn’t one Draftsman knows/],
    ['CC0 with words added', { share_license_status: 'CC0 pending review' }, /isn’t one Draftsman knows/],
    ['CC0 and a copyright line', { copyright: '© Someone' }, /has a copyright line/],
  ])('fails a record with %s', async (_, change, reason) => {
    const { verdict } = await check(change);
    expect(verdict.pass).toBe(false);
    expect(verdict.reasons.join('; ')).toMatch(reason);
  });

  it('a restricted record comes without a picture, so it isn’t offered at all', async () => {
    const { res } = await search(json({ data: [{ ...works()[0]!, share_license_status: 'Copyrighted', images: {} }] }));
    expect(res.results).toEqual([]);
  });

  it.each([
    ['an error with status 200', json({ detail: 'Search is unavailable' }), 'answered with an error: Search is unavailable'],
    ['a web page with status 200', { status: 200, contentType: 'text/html', body: Buffer.from('<html>') }, "sent a response that isn't JSON. Try again in a few minutes. On a network with a sign-in page, such as a hotel's, sign in there first."],
    ['too many requests', json({ detail: 'Too many requests' }, 429), 'answered 429: {"detail":"Too many requests"}'],
    ['a server error', { status: 500, contentType: 'text/plain', body: Buffer.from('Internal Server Error') }, 'answered 500: Internal Server Error'],
  ])('reports %s, not "nothing found"; the other sources still search and it isn’t cached', async (_, answer, message) => {
    const { images, requests, res } = await search(answer, { wikimedia: true });
    expect(res.errors).toEqual([{ source: 'cleveland', message: `The Cleveland Museum of Art ${message}` }]);
    expect(res.results).toHaveLength(5);
    const before = requests.length;
    await images.search('lighthouse', 5);
    expect(requests.length).toBe(before + 1); // Wikimedia's answer was cached; the error wasn't
  });
});

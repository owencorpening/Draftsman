// Long articles: an answer too long for an AI app comes in parts that add up
// to the whole, and hundreds of links are checked without flooding a site or
// outlasting the app. docs/long-articles.md has the times.

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { beforeAll, describe, expect, it } from 'vitest';

import { findLists } from '../src/lists.js';
import { NetworkError, type Http } from '../src/http.js';
import { ANSWER_CHARS, partFrom, shortExport, shortRenumbering } from '../src/parts.js';
import { findBlockquotes } from '../src/quotes.js';
import { askLinks, LINK_CONCURRENCY, LINKS_PER_SITE, Review } from '../src/review.js';
import { createServer } from '../src/server.js';
import { findSlots } from '../src/slots.js';
import { findTables } from '../src/tables.js';
import { longDocx, longMarkdown } from './long-article.js';

const WORDS = 30_000;
/** What an answer may hold beyond its lists: its path, its counts and the words that say it is a part. */
const AROUND = 1_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Out = Record<string, any>;
const ok: Http = async () => ({ status: 200, contentType: 'text/html', body: Buffer.alloc(0) });

async function connect(dir: string, http: Http = ok) {
  const server = createServer({ cwd: dir, env: {}, http, keys: async () => undefined, cacheDir: path.join(dir, '.cache'), builtinGoogleClient: null, log: () => undefined });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(b), client.connect(a)]);
  return async (name: string, args: Out): Promise<{ out: Out; chars: number }> => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; structuredContent: Out; isError?: boolean };
    expect(r.isError, r.content[0]?.text).toBeFalsy();
    return { out: r.structuredContent, chars: r.content[0]!.text.length };
  };
}

describe('answers on a long article', () => {
  const { text } = longMarkdown(WORDS, { pictures: false });
  let call: Awaited<ReturnType<typeof connect>>;
  beforeAll(async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-long-'));
    await writeFile(path.join(dir, 'report.md'), text);
    await mkdir(path.join(dir, 'pictures'));
    for (const [, name] of text.matchAll(/\((pictures\/[^)]+)\)/g)) await writeFile(path.join(dir, name!), 'a picture');
    await writeFile(path.join(dir, 'report.docx'), await longDocx(5_000));
    call = await connect(dir);
  });

  async function parts(name: string, args: Out = {}): Promise<Out[]> {
    const all: Out[] = [];
    let startLine: number | undefined;
    do {
      const { out, chars } = await call(name, { path: 'report.md', ...args, ...(startLine ? { startLine } : {}) });
      expect(chars).toBeLessThan(ANSWER_CHARS + AROUND);
      if (startLine !== undefined && out.nextLine !== undefined) expect(out.nextLine).toBeGreaterThan(startLine);
      if (out.nextLine !== undefined) expect(out.more).toContain(`startLine ${out.nextLine}`);
      all.push(out);
      startLine = out.nextLine;
    } while (startLine);
    return all;
  }

  it.each([
    ['find_slots', 'slots', findSlots],
    ['find_tables', 'tables', findTables],
    ['find_lists', 'lists', findLists],
    ['find_blockquotes', 'blockquotes', findBlockquotes],
  ] as const)('%s gives everything once, in parts that say so', async (name, list, find) => {
    const all = await parts(name);
    expect(all.flatMap((p) => p[list])).toEqual(JSON.parse(JSON.stringify(find(text))));
    if (name !== 'find_blockquotes') expect(all.length).toBeGreaterThan(1);
  });

  it('review_article gives every finding once, with the counts of all in each part', async () => {
    const all = await parts('review_article', { checkLinks: false });
    expect(all.length).toBeGreaterThan(1);
    const found = all.flatMap((p) => p.findings) as { kind: string }[];
    const counts: Record<string, number> = {};
    for (const f of found) counts[f.kind] = (counts[f.kind] ?? 0) + 1;
    for (const p of all) expect(p.counts).toEqual(counts);
  });

  it('a later part of a review doesn’t check the links again', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-long-'));
    await writeFile(path.join(dir, 'report.md'), text);
    const asked: string[] = [];
    const ask = await connect(dir, async (url) => (asked.push(url), { status: 404, contentType: '', body: Buffer.alloc(0) }));
    const first = (await ask('review_article', { path: 'report.md' })).out;
    const links = new Set(text.match(/https:\/\/[^)]+/g));
    expect(asked).toHaveLength(links.size);
    const second = (await ask('review_article', { path: 'report.md', startLine: first.nextLine })).out;
    expect(second.counts).toEqual(first.counts);
    expect(asked).toHaveLength(links.size);
    await ask('review_article', { path: 'report.md' }); // a new review asks again
    expect(asked).toHaveLength(links.size * 2);
  });

  it('a short answer is left as it is', async () => {
    const { out } = await call('find_slots', { path: 'report.docx' });
    expect(out.slots.length).toBeGreaterThan(3);
    expect(out).not.toHaveProperty('nextLine');
    expect(out).not.toHaveProperty('more');
  });
});

describe('partFrom', () => {
  it('cuts one thing that is too long by itself, says so, and goes on after it', () => {
    const rows = Array.from({ length: 2000 }, (_, i) => [`Town ${i}`, 'x'.repeat(50)]);
    const answer = { path: 'a.md', tables: [{ startLine: 3, endLine: 2004, rows }, { startLine: 2010, endLine: 2012, rows: [['a']] }] };
    const first = partFrom(answer, { tables: 'tables' });
    expect(JSON.stringify(first, null, 2).length).toBeLessThan(ANSWER_CHARS + AROUND);
    expect(first.tables[0]).toMatchObject({ startLine: 3, endLine: 2004, cut: expect.stringContaining('lines 3 to 2004') });
    expect(partFrom(answer, { tables: 'tables' }, first.nextLine ?? 2010).tables).toEqual([answer.tables[1]]);
  });

  it('says how many are left out when one line alone has too many', () => {
    const findings = [...Array.from({ length: 900 }, (_, i) => ({ line: 5, message: `The link ${i} is dead.` })), { line: 6, message: 'next' }];
    const first = partFrom({ findings }, { findings: 'findings' });
    expect(JSON.stringify(first, null, 2).length).toBeLessThan(ANSWER_CHARS + AROUND);
    const onFive = first.findings.filter((f) => f.line === 5).length;
    expect(first.more).toContain(`${900 - onFive} more on line 5 are left out`);
    // What comes after that line is still reached.
    expect(first.nextLine === 6 || first.findings.at(-1)!.line === 6).toBe(true);
  });

  it('keeps two lists in step, by line', () => {
    const pad = 'x'.repeat(6000);
    const answer = { tables: [{ startLine: 1, pad }, { startLine: 30, pad }], pictures: [{ line: 10, pad }, { line: 20, pad }] };
    const first = partFrom(answer, { tables: 'tables', pictures: 'pictures' });
    expect([first.tables.length, first.pictures.length, first.nextLine]).toEqual([1, 2, 30]);
  });
});

describe('answers about an edit or an export', () => {
  it('cut long lists, problems last, and say what isn’t shown', () => {
    const updated = Array.from({ length: 900 }, (_, i) => ({ line: i, from: `Figure ${i}`, to: `Figure ${i + 1}` }));
    const problems = [{ line: 4, reference: 'Figure 99', why: 'there’s no figure 99', kind: 'no-such-figure' }];
    const r = shortRenumbering({ updated, problems });
    expect(r.problems).toEqual(problems);
    expect(r.more).toContain(`${900 - r.updated.length} more references`);
    expect(JSON.stringify(r, null, 2).length).toBeLessThan(ANSWER_CHARS);
    const few = { updated: updated.slice(0, 3), problems };
    expect(shortRenumbering(few)).toBe(few);
  });

  it('an export keeps its warnings and names the file with everything', () => {
    const images = Array.from({ length: 300 }, (_, i) => ({ number: i, alt: 'x'.repeat(200) }));
    const r = shortExport({ warnings: ['MISSING IMAGE: one'], findings: [], images });
    expect(r.warnings).toEqual(['MISSING IMAGE: one']);
    expect(r.more).toContain(`${300 - r.images.length} more images`);
    expect(r.more).toContain('imageList');
  });
});

describe('checking hundreds of links', () => {
  const links = (site: string, n: number) => Array.from({ length: n }, (_, i) => `https://${site}.example.test/${i}`);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it(`asks at most ${LINK_CONCURRENCY} at once and ${LINKS_PER_SITE} at any one site, and a site with many doesn’t hold up the rest`, async () => {
    const now = new Map<string, number>();
    let most = 0;
    let mostAtOne = 0;
    const order: string[] = [];
    const http: Http = async (url) => {
      const site = new URL(url).host;
      order.push(site);
      now.set(site, (now.get(site) ?? 0) + 1);
      most = Math.max(most, [...now.values()].reduce((a, b) => a + b, 0));
      mostAtOne = Math.max(mostAtOne, now.get(site)!);
      await wait(2);
      now.set(site, now.get(site)! - 1);
      return { status: 200, contentType: '', body: Buffer.alloc(0) };
    };
    const urls = [...links('big', 100), ...Array.from({ length: 30 }, (_, i) => links(`small${i}`, 2)).flat()];
    const states = await askLinks(http, urls);
    expect(states.size).toBe(urls.length);
    expect(most).toBe(LINK_CONCURRENCY);
    expect(mostAtOne).toBe(LINKS_PER_SITE);
    expect(order.lastIndexOf('small29.example.test')).toBeLessThan(order.lastIndexOf('big.example.test'));
  });

  it('stops asking a site that never answers, or asks for fewer requests', async () => {
    const asked = new Map<string, number>();
    const http: Http = async (url) => {
      const site = new URL(url).host.split('.')[0]!;
      asked.set(site, (asked.get(site) ?? 0) + 1);
      await wait(1);
      if (site === 'silent') throw new NetworkError('timed out', 'timeout');
      if (site === 'gone') throw new NetworkError('the host doesn’t resolve', 'dns');
      return { status: site === 'busy' ? 429 : 200, contentType: '', body: Buffer.alloc(0) };
    };
    const states = await askLinks(http, ['silent', 'gone', 'busy', 'fine'].flatMap((s) => links(s, 50)));
    expect(states.size).toBe(200);
    for (const site of ['silent', 'gone', 'busy']) expect(asked.get(site), site).toBeLessThan(10);
    expect(asked.get('fine')).toBe(50);
    expect(states.get('https://silent.example.test/49')).toMatchObject({ state: 'unchecked', why: expect.stringContaining('didn’t answer') });
    expect(states.get('https://gone.example.test/49')).toMatchObject({ state: 'dead' });
    expect(states.get('https://busy.example.test/49')).toMatchObject({ state: 'unchecked', why: expect.stringContaining('fewer requests') });
  });

  it('stops when time is up and says how many are left; the next review checks those, and only those', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-long-'));
    const urls = links('slow', 20);
    await writeFile(path.join(dir, 'a.md'), `# T\n\n${urls.map((u) => `<${u}>`).join('\n')}\n`);
    const asked: string[] = [];
    const http: Http = async (url) => {
      asked.push(url);
      await wait(30);
      return { status: url.endsWith('/19') ? 404 : 200, contentType: '', body: Buffer.alloc(0) };
    };
    const review = new Review({ cwd: dir, imagesFolder: 'images', http, linkTimeMs: 50 });
    let r = await review.review({ path: 'a.md' });
    expect(r.linksLeft).toBeGreaterThan(0);
    expect(r.linksChecked + r.linksLeft!).toBe(20);
    expect(r.findings).toEqual([]); // a link not checked isn't called dead or uncheckable
    for (let i = 0; i < 20 && r.linksLeft; i++) r = await review.review({ path: 'a.md' });
    expect(r).not.toHaveProperty('linksLeft');
    expect(r.linksChecked).toBe(20);
    expect(r.findings.map((f) => f.kind)).toEqual(['link-dead']);
    expect([...asked].sort()).toEqual([...urls].sort());
  });
});

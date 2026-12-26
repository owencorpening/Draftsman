// Word in 1.0: the tools take a .docx article the way they take a markdown one.
// The demo article, saved from Word, goes through every job with the real
// tools and reviews clean; undo puts a Word edit back with its own look; the
// carousel and a batch plan take Word files too.

import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import { Carousel, type deckPdf } from '../src/carousel.js';
import { docxAdapter } from '../src/formats/index.js';
import { createServer, type ServerOptions } from '../src/server.js';
import { loadStyle } from '../src/styles.js';
import { fakeKeys, workspace } from './helpers.js';
import { loadRecording, replayHttp, type Recording } from './recordings.js';

const KEY = ['48151623', 'abcdef0123456789abcdef0123456789'].join('-');
const png = loadRecording('pixabay', 'image-lighthouse-820431');
// A rendered table or pull quote has to be a real picture: the Word writer reads its size.
const PNG = Buffer.from(png.response.bodyBase64!, 'base64');

async function wordWorkspace(files: Record<string, string> = {}, config?: object) {
  const ws = await workspace({ files, ...(config ? { config } : {}) });
  const article = path.join(ws.dir, 'post.docx');
  await copyFile('test/fixtures/docx/demo.docx', article);
  return { ...ws, article };
}

async function connect(options: ServerOptions) {
  const server = createServer({ env: {}, builtinGoogleClient: null, render: async () => PNG, ...options });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    expect(r.isError, `${name}: ${JSON.stringify(r.content)}`).toBeFalsy();
    return r.structuredContent as Record<string, unknown>;
  };
  const fails = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    expect(r.isError, `${name} should fail`).toBe(true);
    return (r.content as { text: string }[])[0]!.text;
  };
  return { client, call, fails };
}

const fakePdf: typeof deckPdf = async (deck) => ({ pdf: Buffer.from('%PDF fake'), pages: deck.split(/\n---\n/).length - 1 });

const view = async (file: string) => (await docxAdapter.read(file, process.cwd())).text;

describe('a Word article', () => {
  it('goes through every job and reviews clean, links checked', { timeout: 60_000 }, async () => {
    const search = loadRecording('pixabay', 'search-lighthouse').response.body as {
      hits: { id: number; user: string; user_id: number; pageURL: string; largeImageURL: string }[];
    };
    const hits = search.hits.slice(0, 3);
    // Made for this test, not live: each download answers the recorded PNG and each credit link answers 200.
    const extra: Recording[] = [
      ...hits.map((h) => ({ ...png, request: { method: 'GET' as const, url: h.largeImageURL } })),
      ...hits.flatMap((h) =>
        [h.pageURL, `https://pixabay.com/users/${h.user}-${h.user_id}/`, 'https://pixabay.com/'].map((url) => ({
          recordedAt: '2026-11-29',
          note: 'Made for the Word test, not a live response: the credit link answers 200.',
          request: { method: 'HEAD' as const, url },
          response: { status: 200, contentType: 'text/html', body: '' },
        })),
      ),
    ];
    const ws = await wordWorkspace();
    const { client, call } = await connect({
      cwd: ws.dir,
      cacheDir: ws.cacheDir,
      http: replayHttp([KEY], extra).http,
      keys: fakeKeys({ DRAFTSMAN_PIXABAY_KEY: KEY }),
    });

    const before = (await call('review_article', { path: 'post.docx' })) as { counts: Record<string, number> };
    expect(before.counts).toEqual({ placeholder: 3, 'table-not-figure': 2 });

    await call('search_images', { query: 'lighthouse', count: 5 });
    for (const h of hits) {
      const { slots } = (await call('find_slots', { path: 'post.docx' })) as { slots: { line: number }[] };
      await call('check_license', { ref: `pixabay:${h.id}` });
      await call('place_image', { path: 'post.docx', line: slots[0]!.line, ref: `pixabay:${h.id}`, caption: `Photo ${h.id}` });
    }
    for (const caption of ['Operators by town size', 'Where a small system’s budget goes']) {
      const { tables } = (await call('find_tables', { path: 'post.docx' })) as { tables: { startLine: number }[] };
      await call('render_table', { path: 'post.docx', line: tables[0]!.startLine, caption });
    }
    const { blockquotes } = (await call('find_blockquotes', { path: 'post.docx' })) as { blockquotes: { startLine: number }[] };
    await call('render_pullquote', { path: 'post.docx', line: blockquotes[0]!.startLine });

    const after = (await call('review_article', { path: 'post.docx' })) as { findings: unknown[]; linksChecked: number };
    await client.close();
    expect(after.findings).toEqual([]);
    expect(after.linksChecked).toBeGreaterThan(0);

    // The pictures are in the file itself, each once.
    const zip = await JSZip.loadAsync(await readFile(ws.article));
    const media = Object.keys(zip.files).filter((n) => n.startsWith('word/media/draftsman-'));
    expect(media.length).toBeGreaterThanOrEqual(1);
    const text = await view(ws.article);
    expect(text).not.toContain('draftsman:pending');
    expect(text).toMatch(/Figure 2\. Operators by town size/);
    expect(text).toMatch(/Figure 4\. Where a small system’s budget goes/);

    // The carousel finds the placed pictures again, by their files in the images folder.
    const carousel = new Carousel({ cwd: ws.dir, style: loadStyle('default', ws.dir), imagesFolder: 'images', pdf: fakePdf });
    const deck = await carousel.build({ path: 'post.docx' });
    expect(path.basename(deck.deck)).toBe('post-carousel.md');
    expect(deck.warnings ?? []).not.toContain('The article has no local images, so the slides have none.');
    expect(await readFile(deck.deck, 'utf8')).toMatch(/!\[[^\]]*\]\(images\/[^)]+\)/);
  });

  it('undoes a change and puts the Word blocks back as they were', { timeout: 30_000 }, async () => {
    const ws = await wordWorkspace();
    const original = await view(ws.article);
    const { client, call } = await connect({ cwd: ws.dir, cacheDir: ws.cacheDir, http: replayHttp([]).http, keys: fakeKeys({}) });

    // An edit through apply_change, then undo.
    const line = original.split('\n').findIndex((l) => l.startsWith('Most people never think')) + 1;
    const changed = await call('apply_change', {
      path: 'post.docx',
      startLine: line,
      endLine: line,
      original: original.split('\n')[line - 1]!,
      replacement: 'Nobody thinks about tap water.',
    });
    expect(changed.undoable).toBeTruthy();
    expect(await view(ws.article)).toContain('Nobody thinks about tap water.');
    await call('undo_change', { path: 'post.docx' });
    expect(await view(ws.article)).toBe(original);

    // A table made a figure, then undone: the Word table comes back.
    const { tables } = (await call('find_tables', { path: 'post.docx' })) as { tables: { startLine: number }[] };
    await call('render_table', { path: 'post.docx', line: tables[0]!.startLine, caption: 'Operators by town size' });
    expect(await view(ws.article)).not.toContain('| Town size |');
    await call('undo_change', { path: 'post.docx' });
    await client.close();
    expect(await view(ws.article)).toBe(original);
  });

  it('refuses an image source that links images instead of downloading them', async () => {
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
      use: { mode: 'hotlink', cacheSeconds: 0 },
      credit: '[{title}]({page}) by {creator}, {licenseName}',
    };
    const search: Recording = {
      recordedAt: '2026-11-29',
      note: 'test source',
      request: { method: 'GET', url: 'https://img.example.test/search?q=lighthouse&n=5' },
      response: {
        status: 200,
        contentType: 'application/json',
        body: { items: [{ id: 'e1', title: 'Light', page: 'https://img.example.test/e1', image: 'https://img.example.test/e1.jpg', by: 'Ann', license: 'cc0' }] },
      },
    };
    const ws = await wordWorkspace({ 'example.json': JSON.stringify(def) }, { sources: { pixabay: false, example: true }, extraSources: ['example.json'] });
    const { client, call, fails } = await connect({ cwd: ws.dir, cacheDir: ws.cacheDir, http: replayHttp([], [search]).http, keys: fakeKeys({}) });
    await call('search_images', { query: 'lighthouse', count: 5 });
    const { slots } = (await call('find_slots', { path: 'post.docx' })) as { slots: { line: number }[] };
    await call('check_license', { ref: 'example:e1' });
    const message = await fails('place_image', { path: 'post.docx', line: slots[0]!.line, ref: 'example:e1' });
    await client.close();
    expect(message).toMatch(/a Word file can only hold pictures saved on this computer/);
  });

  it('is picked up by a batch plan, and refused while it is open in Word', async () => {
    const ws = await wordWorkspace({ 'posts/a.md': '# A\n\nText.\n' });
    await copyFile('test/fixtures/docx/demo.docx', path.join(ws.dir, 'posts', 'closed.docx'));
    await copyFile('test/fixtures/docx/demo.docx', path.join(ws.dir, 'posts', 'article.docx'));
    // Word names its lock file for a long name like this: ~$ and the name without its first two letters.
    await writeFile(path.join(ws.dir, 'posts', '~$ticle.docx'), 'lock');
    const { client, call } = await connect({ cwd: ws.dir, cacheDir: ws.cacheDir, http: replayHttp([]).http, keys: fakeKeys({}) });
    const plan = (await call('plan_batch', { target: 'posts' })) as {
      articles: { path: string }[];
      refused: { path: string; reason: string }[];
      found: number;
    };
    await client.close();
    expect(plan.articles.map((a) => path.basename(a.path)).sort()).toEqual(['a.md', 'closed.docx']);
    expect(plan.refused).toHaveLength(1);
    expect(path.basename(plan.refused[0]!.path)).toBe('article.docx');
    expect(plan.refused[0]!.reason).toMatch(/open in Word or LibreOffice \(its lock file ~\$ticle\.docx is beside it\)/);
    expect(plan.found).toBe(3);
  });
});

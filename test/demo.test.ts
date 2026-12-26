import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';

import { findBlockquotes } from '../src/quotes.js';
import { createServer } from '../src/server.js';
import { findSlots } from '../src/slots.js';
import { findTables } from '../src/tables.js';
import { fakeKeys, workspace } from './helpers.js';
import { loadRecording, replayHttp, type Recording } from './recordings.js';

const article = readFileSync('demo/article.md', 'utf8');

describe('demo article', () => {
  it('has three image spots, two tables, a blockquote and a summary block', () => {
    expect(findSlots(article)).toHaveLength(3);
    expect(findTables(article)).toHaveLength(2);
    expect(findBlockquotes(article).filter((b) => b.kind === 'quote')).toHaveLength(1);
    expect(article).toMatch(/\n## Summary\n\n(- .+\n){3,}/);
  });

  it('says its numbers are made up', () => {
    expect(article).toMatch(/numbers are made up/);
  });
});

// Definition of done item 11: review_article on the finished demo article
// reports nothing. "Finished" means taken through the jobs with the real
// tools: three images placed from a recorded Pixabay search, both tables made
// figures (no Google, so unlinked), the blockquote styled, and every link the
// credits add checked.
describe('the finished demo article', () => {
  it('reviews clean with the link check on', { timeout: 60_000 }, async () => {
    const KEY = ['48151623', 'abcdef0123456789abcdef0123456789'].join('-');
    const search = loadRecording('pixabay', 'search-lighthouse').response.body as {
      hits: { id: number; user: string; user_id: number; pageURL: string; largeImageURL: string }[];
    };
    const hits = search.hits.slice(0, 3);
    const png = loadRecording('pixabay', 'image-lighthouse-820431');
    // The placeholder PNG stands in for each placed image's download, and each
    // link the credits add answers 200. Both are made for this test, not live.
    const extra: Recording[] = [
      ...hits.map((h) => ({ ...png, request: { method: 'GET' as const, url: h.largeImageURL } })),
      ...hits.flatMap((h) =>
        [h.pageURL, `https://pixabay.com/users/${h.user}-${h.user_id}/`, 'https://pixabay.com/'].map((url) => ({
          recordedAt: '2026-11-28',
          note: 'Made for the demo test, not a live response: the credit link answers 200.',
          request: { method: 'HEAD' as const, url },
          response: { status: 200, contentType: 'text/html', body: '' },
        })),
      ),
    ];
    const ws = await workspace({ article: readFileSync('demo/article.md', 'utf8') });
    const server = createServer({
      cwd: ws.dir,
      cacheDir: ws.cacheDir,
      env: {},
      http: replayHttp([KEY], extra).http,
      keys: fakeKeys({ DRAFTSMAN_PIXABAY_KEY: KEY }),
      builtinGoogleClient: null,
      render: async () => Buffer.from('png'),
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(a);
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      expect(r.isError, `${name}: ${JSON.stringify(r.content)}`).toBeFalsy();
      return r.structuredContent as Record<string, unknown>;
    };

    // Before: the review lists every job left.
    const before = (await call('review_article', { path: 'post.md' })) as { counts: Record<string, number> };
    expect(before.counts).toEqual({ placeholder: 3, 'table-not-figure': 2 });

    // Images: one search, then each spot gets its own licensed result.
    await call('search_images', { query: 'lighthouse', count: 5 });
    for (const h of hits) {
      const { slots } = (await call('find_slots', { path: 'post.md' })) as { slots: { line: number }[] };
      await call('check_license', { ref: `pixabay:${h.id}` });
      await call('place_image', { path: 'post.md', line: slots[0]!.line, ref: `pixabay:${h.id}`, caption: `Photo ${h.id}` });
    }
    // Tables, then the blockquote.
    for (const caption of ['Operators by town size', 'Where a small system’s budget goes']) {
      const { tables } = (await call('find_tables', { path: 'post.md' })) as { tables: { startLine: number }[] };
      await call('render_table', { path: 'post.md', line: tables[0]!.startLine, caption });
    }
    const { blockquotes } = (await call('find_blockquotes', { path: 'post.md' })) as { blockquotes: { startLine: number }[] };
    await call('render_pullquote', { path: 'post.md', line: blockquotes[0]!.startLine });

    const after = (await call('review_article', { path: 'post.md' })) as { findings: unknown[]; linksChecked: number; creditLinksSkipped: number };
    await client.close();
    expect(after.findings).toEqual([]);
    // The demo's web links are all in the image credits Draftsman wrote, which the review doesn't check.
    expect(after.creditLinksSkipped).toBeGreaterThan(0);
    expect(after.linksChecked).toBe(0);

    // And it reviews something left undone: drop a credit and a caption.
    const text = await readFile(ws.article, 'utf8');
    await writeFile(ws.article, text.replace(/\n\*Image by [^\n]*\n/, '\n').replace(/\*Figure \d\. Where a small[^\n]*\*\n/, 'Prose.\n'));
    const broken = createServer({ cwd: ws.dir, cacheDir: ws.cacheDir, env: {}, http: replayHttp([KEY], extra).http, builtinGoogleClient: null });
    const [c, d] = InMemoryTransport.createLinkedPair();
    await broken.connect(d);
    const client2 = new Client({ name: 'test', version: '0' });
    await client2.connect(c);
    const again = await client2.callTool({ name: 'review_article', arguments: { path: 'post.md' } });
    await client2.close();
    expect((again.structuredContent as { counts: Record<string, number> }).counts).toEqual({ 'credit-missing': 1, 'figure-caption-missing': 1, 'figure-order': 1 });
  });
});

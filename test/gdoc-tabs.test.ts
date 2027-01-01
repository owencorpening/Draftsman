// Google Docs with tabs (#138): an edit goes to the tab it was planned from,
// and a link to one tab never reads or changes another. The stand-in
// (test/fake-docs.ts) keeps the tabs apart and, as Google's reference says,
// applies a request that names no tab to the first one. No test reaches Google.

import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it } from 'vitest';

import { gdocLink, gdocViewOf, planGdocEdit, tabIdOf, writeGdoc, type GdocWriteOptions, type GoogleDocument } from '../src/formats/index.js';
import { DOCS_URL, DRIVE_UPLOAD_URL, DRIVE_URL, TOKEN_URL } from '../src/google.js';
import type { HttpRequest, HttpResponse } from '../src/http.js';
import { createServer } from '../src/server.js';
import { contentOf, FakeDocs, inTabs, tabOf } from './fake-docs.js';
import { fakeKeys } from './helpers.js';

const load = (name: string) => JSON.parse(readFileSync(path.join(import.meta.dirname, 'fixtures', 'gdoc', `${name}.json`), 'utf8')) as GoogleDocument;
const DEMO = load('demo');
const OTHER = load('features');
const options: GdocWriteOptions = { quoteStyles: ['HEADING_6'], imageUri: async (src) => `https://example.com/uploaded/${src}` };

/** Where the article is, the Doc around it, and the tabs beside it. */
const PLACES: { name: string; tab: string; doc: GoogleDocument; others: string[] }[] = [
  { name: 'a Doc with one tab', tab: 't.0', doc: inTabs(DEMO), others: [] },
  { name: 'the second of three tabs', tab: 't.b', doc: inTabs(DEMO, [tabOf('t.0', 'Notes', OTHER), tabOf('t.b', 'Draft', DEMO), tabOf('t.c', 'Old', OTHER)]), others: ['t.0', 't.c'] },
  { name: 'a child tab', tab: 't.kid', doc: inTabs(DEMO, [tabOf('t.0', 'Notes', OTHER, [tabOf('t.kid', 'Draft', DEMO)]), tabOf('t.c', 'Old', OTHER)]), others: ['t.0', 't.c'] },
];

const swap = (from: string, to: string) => (text: string) => {
  expect(text).toContain(from);
  return text.replace(from, to);
};
const TABLE = /\| Cost \|[\s\S]*?\| Saving for replacement \| 8% \|\n/;
/** One edit of each kind the writer makes. */
const EDITS: Record<string, (text: string) => string> = {
  'a changed sentence': swap('Towns that get through', 'Towns that **get through**'),
  'a new list item': swap('- Pairing a trainee', '- A new point.\n- Pairing a trainee'),
  'a table taken out': (text) => {
    expect(text).toMatch(TABLE);
    return text.replace(TABLE, 'No table here.\n');
  },
  'a new table, heading and nested list at the end': (text) => `${text}\n## More\n\n| a | b |\n| :--- | ---: |\n| 1 | 2 |\n\n1. One\n    1. Nested\n`,
  'a picture': swap('![a small-town water tower at sunrise](draftsman:pending)', '![a small-town water tower at sunrise](pic.png)'),
};

/** Every location and range in a request, wherever it sits. */
function places(v: unknown, key = ''): Record<string, unknown>[] {
  if (!v || typeof v !== 'object') return [];
  const own = ['location', 'range', 'tableStartLocation'].includes(key) ? [v as Record<string, unknown>] : [];
  return [...own, ...Object.entries(v).flatMap(([k, x]) => places(x, k))];
}
const withoutTab = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(withoutTab) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (k === 'tabId' ? [] : [[k, withoutTab(x)]]))) : v;
/** An element without what moves or is made anew by an edit and its undo: indices and Google's own IDs. */
const settled = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(settled) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (['startIndex', 'endIndex', 'listId', 'headingId', 'inlineObjectId'].includes(k) ? [] : [[k, settled(x)]]))) : v;

describe.each(PLACES)('an edit in $name', ({ tab, doc, others }) => {
  it.each(Object.entries(EDITS))('%s goes to that tab alone, and so does its undo', async (_name, edit) => {
    const docs = new FakeDocs(doc);
    const o = { ...options, tabId: tab };
    const view = gdocViewOf(doc, o);
    const wanted = edit(view.text);
    const plan = await planGdocEdit(view, doc, wanted, o);

    // The same requests as for the article alone in a Doc read without tabs, each naming its tab.
    const alone = await planGdocEdit(gdocViewOf(DEMO, options), DEMO, wanted, options);
    expect(withoutTab(plan.requests)).toEqual(alone.requests);
    for (const r of plan.requests) {
      expect(places(r), JSON.stringify(r)).not.toHaveLength(0);
      for (const p of places(r)) expect(p.tabId, JSON.stringify(r)).toBe(tab);
    }

    const done = await writeGdoc(view, wanted, docs, o);
    // A new picture has no alt text and an address of Google's.
    const plain = (t: string) => t.replace(/!\[[^\]]*\]\((pic\.png|gdoc:[^)]*)\)/g, 'PICTURE');
    expect(plain(done.view.text)).toBe(plain(wanted));
    for (const other of others) expect(contentOf(docs.document(), other)).toEqual(contentOf(doc, other));

    const back = await writeGdoc(done.view, view.text, docs, { ...o, restore: done.saved });
    expect(back.view.text).toBe(view.text);
    for (const other of others) expect(contentOf(docs.document(), other)).toEqual(contentOf(doc, other));
  });

  it('puts a paragraph back with its look', async () => {
    const docs = new FakeDocs(doc);
    const o = { ...options, tabId: tab };
    const view = gdocViewOf(doc, o);
    const done = await writeGdoc(view, EDITS['a changed sentence']!(view.text), docs, o);
    await writeGdoc(done.view, view.text, docs, { ...o, restore: done.saved });
    expect(settled(contentOf(docs.document(), tab).body)).toEqual(settled(contentOf(doc, tab).body));
  });
});

describe('the stand-in’s tabs', () => {
  const doc = PLACES[1]!.doc;
  const insert = (location: Record<string, unknown>) => ({ requests: [{ insertText: { location, text: 'X' } }], writeControl: { requiredRevisionId: doc.revisionId! } });

  it('give the Doc back as it was given', () => {
    for (const p of PLACES) expect(new FakeDocs(p.doc).document()).toEqual(p.doc);
  });

  it('a request that names no tab changes the first, and one naming a tab that isn’t there is refused', async () => {
    const docs = new FakeDocs(doc);
    await expect(docs.batchUpdate(doc.documentId!, insert({ index: 1, tabId: 't.none' }))).rejects.toThrow(/t\.none was not found/);
    expect(docs.document()).toEqual(doc);
    await docs.batchUpdate(doc.documentId!, insert({ index: 1 }));
    expect(contentOf(docs.document(), 't.0')).not.toEqual(contentOf(doc, 't.0'));
    expect(contentOf(docs.document(), 't.b')).toEqual(contentOf(doc, 't.b'));
  });
});

describe('which tab a link means', () => {
  const ID = 'a'.repeat(44);
  const LINK = `https://docs.google.com/document/d/${ID}/edit`;

  it('is the one it names; t.0, the tab every Doc is made with, goes by the plain link', () => {
    for (const plain of [LINK, ID, `${LINK}?tab=t.0`, `${LINK}?tab=t.0#heading=h.x`, `${LINK}#tab=t.b`]) expect(tabIdOf(plain), plain).toBeUndefined();
    for (const second of [`${LINK}?tab=t.b`, `${LINK}?pli=1&tab=t.b#heading=h.x`, `https://docs.google.com/document/u/1/d/${ID}/edit?tab=t.b&pli=1`]) expect(tabIdOf(second), second).toBe('t.b');
    expect(gdocLink(ID, 't.b')).toBe(`${LINK}?tab=t.b`);
    expect(gdocLink(ID, 't.0')).toBe(LINK);
  });

  it('a tab that isn’t there is refused, with the links of those that are', () => {
    const doc = PLACES[2]!.doc;
    expect(() => gdocViewOf(doc, { tabId: 't.gone' })).toThrow(`The Doc has no tab t.gone. Use the link of one of its tabs: "Notes" ${gdocLink(doc.documentId!)}, "Draft" ${gdocLink(doc.documentId!, 't.kid')}, "Old" ${gdocLink(doc.documentId!, 't.c')}.`);
  });

  it('a plain link means t.0 even when it was moved, the only tab when there is one, and is refused when it could be any', () => {
    const moved = inTabs(DEMO, [tabOf('t.b', 'Notes', OTHER), tabOf('t.0', 'Draft', DEMO)]);
    expect(gdocViewOf(moved, options)).toMatchObject({ text: gdocViewOf(DEMO, options).text, tab: { id: 't.0', title: 'Draft', count: 2 } });
    expect(gdocViewOf(inTabs(DEMO, [tabOf('t.b', 'Draft', DEMO)]), options).tab).toEqual({ id: 't.b', title: 'Draft', count: 1 });
    expect(() => gdocViewOf(inTabs(DEMO, [tabOf('t.b', 'Notes', OTHER), tabOf('t.c', 'Draft', DEMO)]), options)).toThrow(/first tab is gone.*"Draft" .*\?tab=t\.c/);
  });

  it('a view of one tab can’t be written to another', async () => {
    const doc = inTabs(DEMO, [tabOf('t.0', 'One', DEMO), tabOf('t.b', 'Copy', DEMO)]);
    const view = gdocViewOf(doc, options);
    await expect(planGdocEdit(view, doc, `${view.text}\nMore.\n`, { ...options, tabId: 't.b' })).rejects.toThrow(/changed since it was read/);
  });
});

describe('jobs on a tab, through the server', () => {
  const clients: Client[] = [];
  afterEach(async () => void (await Promise.all(clients.splice(0).map((c) => c.close()))));
  const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082', 'hex');
  const json = (status: number, body: unknown): HttpResponse => ({ status, contentType: 'application/json', body: Buffer.from(JSON.stringify(body)) });

  async function connect(given: GoogleDocument) {
    const doc = { ...given, documentId: 'd'.repeat(44) };
    const docs = new FakeDocs(doc);
    const http = async (url: string, req: HttpRequest): Promise<HttpResponse> => {
      if (url === TOKEN_URL) return json(200, { access_token: 'test-access-token', expires_in: 3600, token_type: 'Bearer' });
      if (url === `${DOCS_URL}/${doc.documentId}?includeTabsContent=true`) return json(200, docs.document());
      if (url === `${DOCS_URL}/${doc.documentId}:batchUpdate`) return json(200, await docs.batchUpdate(doc.documentId, JSON.parse(req.body!)));
      const u = url.split('?')[0]!;
      if (u === DRIVE_URL) return json(200, { files: [{ id: 'folder1' }] });
      if (u === DRIVE_UPLOAD_URL) return json(200, { id: 'file1' });
      if (/\/permissions$/.test(u)) return json(200, { id: 'anyoneWithLink' });
      if (/\/permissions\//.test(u)) return { status: 204, contentType: '', body: Buffer.alloc(0) };
      return json(404, { error: { code: 404, message: 'Not here', status: 'NOT_FOUND' } });
    };
    const cwd = await mkdtemp(path.join(tmpdir(), 'draftsman-gdoc-tabs-'));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createServer({
      cwd,
      cacheDir: await mkdtemp(path.join(tmpdir(), 'draftsman-cache-')),
      http,
      keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 'test-refresh-token' }),
      env: {},
      builtinGoogleClient: { clientId: '123456789012-test0client.apps.googleusercontent.com', clientSecret: 'test-client-secret' },
      render: async () => PNG,
    }).connect(serverSide);
    const client = new Client({ name: 'test', version: '0.0.0' });
    await client.connect(clientSide);
    clients.push(client);
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
      if (r.isError) throw new Error(r.content.map((c) => c.text).join('\n'));
      return r.structuredContent!;
    };
    return { cwd, doc, docs, call, link: (tab?: string) => gdocLink(doc.documentId, tab) };
  }

  it('reads, changes and undoes in the tab the link names, and says which one it was', async () => {
    const { doc, docs, call, link } = await connect(PLACES[1]!.doc);
    const read = await call('read_article', { path: `${link()}?pli=1&tab=t.b#heading=h.x` });
    expect(read).toMatchObject({ path: link('t.b'), tab: 'Draft', tabs: 3 });
    const at = (read.text as string).split('\n').find((l) => l.includes('The numbers show how thin'))!;
    const [, n, original] = /^(\d+): (.*)$/.exec(at)!;
    const done = await call('apply_change', { path: link('t.b'), startLine: Number(n), endLine: Number(n), original, replacement: `${original} Really.` });
    expect(JSON.stringify(done)).toContain('This Doc has 3 tabs. The change is in the tab \\"Draft\\" only.');
    expect(gdocViewOf(docs.document(), { tabId: 't.b' }).text).toContain(`${original} Really.`);
    for (const other of ['t.0', 't.c']) expect(contentOf(docs.document(), other)).toEqual(contentOf(doc, other));

    // The first tab has a history of its own: nothing to undo there.
    await expect(call('undo_change', { path: link() })).rejects.toThrow();
    await call('undo_change', { path: link('t.b') });
    expect(gdocViewOf(docs.document(), { tabId: 't.b' }).text).toBe(gdocViewOf(doc, { tabId: 't.b' }).text);
    for (const other of ['t.0', 't.c']) expect(contentOf(docs.document(), other)).toEqual(contentOf(doc, other));
  });

  it('a pull quote’s picture goes in that tab, and its file in the tab’s own folder', async () => {
    const { cwd, doc, docs, call, link } = await connect(PLACES[2]!.doc);
    await call('render_pullquote', { path: link('t.kid'), quote: "Small systems don't fail because the pipes are old." });
    expect(gdocViewOf(docs.document(), { tabId: 't.kid' }).text).toMatch(/gdoc:kix\.made/);
    expect(contentOf(docs.document(), 't.0')).toEqual(contentOf(doc, 't.0'));
    expect(existsSync(path.join(cwd, '.draftsman', 'gdocs', doc.documentId, 't.kid', 'images'))).toBe(true);
    expect(existsSync(path.join(cwd, '.draftsman', 'gdocs', doc.documentId, 'images'))).toBe(false);
  });

  it('a link to a tab that isn’t there changes nothing and lists the tabs', async () => {
    const { doc, docs, call, link } = await connect(PLACES[1]!.doc);
    await expect(call('read_article', { path: link('t.gone') })).rejects.toThrow(/no tab t\.gone.*"Draft"/);
    expect(docs.document()).toEqual(doc);
  });

  it('a Doc with one tab says nothing about tabs', async () => {
    const { call, link } = await connect(inTabs(DEMO));
    const read = await call('read_article', { path: `${link()}?tab=t.0` });
    expect(read.path).toBe(link());
    expect(read).not.toHaveProperty('tab');
  });
});

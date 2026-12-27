// Every job on a Google Doc (#22): where a Doc's own files go, the key its
// undo history and notes go by, plan_batch taking a Doc (part A), and each
// picture traced back to its file by the ID Google gives it (part B). The server
// talks to a stand-in for Google: documents.get and batchUpdate are answered
// by FakeDocs (test/fake-docs.ts), and Drive's upload and sharing calls by a
// few lines here. No test reaches Google.

import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it } from 'vitest';

import { Articles } from '../src/articles.js';
import { Carousel } from '../src/carousel.js';
import { gdocViewOf, insertedPictures, type GoogleDocument } from '../src/formats/index.js';
import { gdocAdapter, gdocFolder } from '../src/gdoc-adapter.js';
import type { HttpRequest, HttpResponse } from '../src/http.js';
import { DOCS_URL, DRIVE_UPLOAD_URL, DRIVE_URL, TOKEN_URL, type BuiltinClient } from '../src/google.js';
import { createServer } from '../src/server.js';
import { loadStyle } from '../src/styles.js';
import { FakeDocs } from './fake-docs.js';
import { fakeKeys } from './helpers.js';

const recorded = path.join(import.meta.dirname, 'fixtures', 'gdoc', 'recorded');
const DOC = JSON.parse(readFileSync(path.join(recorded, 'c2-paragraph-before.json'), 'utf8')) as GoogleDocument;
const ID = DOC.documentId!;
const LINK = `https://docs.google.com/document/d/${ID}/edit`;
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082', 'hex');
const CLIENT: BuiltinClient = { clientId: '123456789012-test0client.apps.googleusercontent.com', clientSecret: 'test-client-secret' };

const json = (status: number, body: unknown): HttpResponse => ({ status, contentType: 'application/json', body: Buffer.from(JSON.stringify(body)) });

/** Google, as far as the jobs reach it: a token, the Doc, and Drive's upload and sharing calls. Sheets isn't here, so render_table goes in unlinked. */
function fakeGoogle() {
  const docs = new FakeDocs(DOC);
  const calls: string[] = [];
  let files = 0;
  const http = async (url: string, req: HttpRequest): Promise<HttpResponse> => {
    const u = url.split('?')[0]!;
    calls.push(`${req.method} ${u}`);
    if (u === TOKEN_URL) return json(200, { access_token: 'test-access-token', expires_in: 3600, token_type: 'Bearer' });
    if (u === `${DOCS_URL}/${ID}` && req.method === 'GET') return json(200, docs.document());
    if (u === `${DOCS_URL}/${ID}:batchUpdate`) {
      try {
        return json(200, await docs.batchUpdate(ID, JSON.parse(req.body!)));
      } catch (e) {
        return json(400, { error: { code: 400, message: (e as Error).message, status: 'INVALID_ARGUMENT' } });
      }
    }
    if (u.startsWith(`${DOCS_URL}/`)) return json(404, { error: { code: 404, message: 'Requested entity was not found.', status: 'NOT_FOUND' } });
    if (u === DRIVE_URL && req.method === 'GET') return json(200, { files: [{ id: 'folder1' }] });
    if (u === DRIVE_UPLOAD_URL) return json(200, { id: `file${++files}` });
    if (/\/permissions$/.test(u)) return json(200, { id: 'anyoneWithLink' });
    if (/\/permissions\//.test(u) && req.method === 'DELETE') return { status: 204, contentType: '', body: Buffer.alloc(0) };
    return json(404, { error: { code: 404, message: 'Not here', status: 'NOT_FOUND' } });
  };
  return { docs, http, calls };
}

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

async function connect() {
  const cwd = await mkdtemp(path.join(tmpdir(), 'draftsman-gdoc-jobs-'));
  const google = fakeGoogle();
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({
    cwd,
    cacheDir: await mkdtemp(path.join(tmpdir(), 'draftsman-cache-')),
    http: google.http,
    keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 'test-refresh-token' }),
    env: {},
    builtinGoogleClient: CLIENT,
    render: async () => PNG,
  }).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  clients.push(client);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
    if (r.isError) throw new Error(r.content.map((c) => c.text).join('\n'));
    return r.structuredContent ?? (JSON.parse(r.content[0]!.text) as Record<string, unknown>);
  };
  return { cwd, google, call, folder: path.join(cwd, '.draftsman', 'gdocs', ID) };
}

/** The Doc's markdown view as the fake holds it now. */
const viewOf = (docs: FakeDocs) => gdocViewOf(docs.document()).text;

/** Adds markdown to the end of the Doc through apply_change, as the AI would. */
async function append(call: Awaited<ReturnType<typeof connect>>['call'], docs: FakeDocs, markdown: string, at = LINK) {
  const lines = viewOf(docs).split('\n');
  const last = lines.length - (lines.at(-1) === '' ? 1 : 0);
  return call('apply_change', { path: at, startLine: last, endLine: last, original: lines[last - 1]!, replacement: `${lines[last - 1]!}\n\n${markdown}` });
}

describe('a Doc’s one name', () => {
  it('every link and the bare ID go by the same link', () => {
    const articles = new Articles('/work', [gdocAdapter({ docs: new FakeDocs(DOC), folder: gdocFolder('/work') })]);
    for (const given of [LINK, `https://docs.google.com/document/d/${ID}/edit?tab=t.0`, `https://docs.google.com/document/u/1/d/${ID}/`, ID]) {
      expect(articles.path(given)).toBe(LINK);
    }
  });

  it('a Doc’s own folder is .draftsman/gdocs/<document ID> in the working folder', async () => {
    const articles = new Articles('/work', [gdocAdapter({ docs: new FakeDocs(DOC), folder: gdocFolder('/work') })]);
    expect((await articles.open(ID)).dir).toBe(path.join('/work', '.draftsman', 'gdocs', ID));
  });
});

describe('jobs on a Doc, through the server', () => {
  it('undo_change reverses a change made through another form of the Doc’s link', async () => {
    const { google, call } = await connect();
    const before = viewOf(google.docs);
    const done = await append(call, google.docs, 'A new closing paragraph.', `https://docs.google.com/document/d/${ID}/edit?tab=t.0`);
    expect(done.undoable).toBeTruthy();
    expect(viewOf(google.docs)).toContain('A new closing paragraph.');
    const undone = await call('undo_change', { path: ID });
    expect(undone.path).toBe(LINK);
    expect(viewOf(google.docs)).toBe(before);
  });

  it('render_pullquote writes its picture into the Doc’s folder, uploads it from there, and its note reaches the result', async () => {
    const { google, call, folder, cwd } = await connect();
    await append(call, google.docs, 'Water finds a way when people stop arguing about it. The rest is plumbing.');
    const res = await call('render_pullquote', { path: LINK, quote: 'Water finds a way when people stop arguing about it.' });

    const images = await readdir(path.join(folder, 'images'));
    expect(images.sort()).toEqual(['water-finds-a-way-when-people-stop-arguing-pullquote.png', 'water-finds-a-way-when-people-stop-arguing-pullquote.provenance.json']);
    const prov = JSON.parse(await readFile(path.join(folder, 'images', images[1]!), 'utf8')) as { article: { file: string } };
    expect(prov.article.file).toBe(LINK);
    // Nothing went anywhere but the Doc's folder.
    expect((await readdir(cwd)).filter((f) => f !== '.draftsman')).toEqual([]);
    expect(google.calls).toContain(`POST ${DRIVE_UPLOAD_URL}`);
    expect(viewOf(google.docs)).toMatch(/!\[\]\(gdoc:kix\.made\d+\)/);
    expect(res.notes).toEqual([expect.stringMatching(/^Google Docs doesn't take alt text through its API, so the picture images\/water-finds.*\.png went in without it\./)]);
    expect(res.undoable).toBeTruthy();
    // The undo entry went under the Doc's link, so undo_change finds it.
    await call('undo_change', { path: ID });
    expect(viewOf(google.docs)).not.toMatch(/gdoc:kix\.made/);
  });

  it('render_table writes its picture into the Doc’s folder', async () => {
    const { google, call, folder } = await connect();
    await append(call, google.docs, '| Basin | People |\n| --- | --- |\n| Indus | 268 |');
    const line = viewOf(google.docs).split('\n').findIndex((l) => l.startsWith('| Basin')) + 1;
    const res = await call('render_table', { path: LINK, line, caption: 'People in each basin' });
    expect(await readdir(path.join(folder, 'images'))).toEqual(['people-in-each-basin-table.png', 'people-in-each-basin-table.provenance.json']);
    expect(res.path).toBe(LINK);
    expect(viewOf(google.docs)).toMatch(/Figure 1\. People in each basin/);
  });

  it('plan_batch takes a Doc by its link and says undo_change is the only way back, without asking git', async () => {
    const { google, call } = await connect();
    // Two forms of the same link plan the Doc once.
    const plan = await call('plan_batch', { target: `${ID}, ${LINK}` });
    expect(plan.articles).toEqual([expect.objectContaining({ path: LINK, git: 'google doc' })]);
    expect(plan.refused).toEqual([]);
    expect(plan.warnings).toContain(`${LINK} is a Google Doc, so git has no copy of it to go back to. undo_change is the only way back for it.`);

    await append(call, google.docs, 'One more paragraph.');
    const summary = await call('summarize_batch', { batch: plan.batch });
    expect(summary.articles).toEqual([expect.objectContaining({ path: LINK, summary: '1 change: 1 text edit' })]);
  });

  it('plan_batch refuses a Doc it can’t open, with the reason', async () => {
    const { call } = await connect();
    const other = '1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const plan = await call('plan_batch', { target: `https://docs.google.com/document/d/${other}/edit` });
    expect(plan.articles).toEqual([]);
    expect(plan.refused).toEqual([{ path: `https://docs.google.com/document/d/${other}/edit`, reason: expect.stringMatching(/can only open a Google Doc you picked/) }]);
  });
});

describe('build_carousel on a Doc', () => {
  it('writes the deck and PDF into the Doc’s folder, named from its title', async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'draftsman-gdoc-carousel-'));
    const docs = new FakeDocs(DOC);
    const articles = new Articles(cwd, [gdocAdapter({ docs, folder: gdocFolder(cwd) })]);
    const a = await articles.open(ID);
    await articles.write(a, `${a.text}\n## Summary\n\n- Water is a security question.\n- Basins cross borders.\n`);
    const carousel = new Carousel({ cwd, articles, style: loadStyle('default', cwd), pdf: async () => ({ pdf: Buffer.from('%PDF-1.7'), pages: 4 }) });
    const res = await carousel.build({ path: LINK });
    const folder = path.join(cwd, '.draftsman', 'gdocs', ID);
    expect(res.deck).toBe(path.join(folder, 'draftsman-spike-carousel.md'));
    expect(res.pdf).toBe(path.join(folder, 'draftsman-spike-carousel.pdf'));
    expect(existsSync(res.deck) && existsSync(res.pdf)).toBe(true);
    expect(await readdir(cwd)).toEqual(['.draftsman']);
  });
});

// Part B: each picture Draftsman puts in a Doc is traced by the ID Google gives it.

/** The `gdoc:` IDs of the pictures in the Doc's view now. */
const pictureIds = (docs: FakeDocs) => [...viewOf(docs).matchAll(/\(gdoc:([^)]+)\)/g)].map((m) => m[1]!);

const QUOTE = 'Water finds a way when people stop arguing about it.';

async function withPullQuote() {
  const s = await connect();
  await append(s.call, s.google.docs, `${QUOTE} The rest is plumbing.`);
  const res = await s.call('render_pullquote', { path: LINK, quote: QUOTE });
  const provenance = res.provenance as string;
  const ids = () => (JSON.parse(readFileSync(provenance, 'utf8')) as { image: { gdocObjectIds?: string[] } }).image.gdocObjectIds;
  return { ...s, provenance, ids };
}

describe('tracing a Doc’s pictures', () => {
  it('reads the new picture’s ID from Google’s recorded batchUpdate answer', () => {
    const tries = JSON.parse(readFileSync(path.join(recorded, 'e3-insert.json'), 'utf8')) as { answer: unknown }[];
    // The spike's batch: an insertText, then the insertInlineImage.
    expect(insertedPictures({ pictures: [{ request: 1, src: 'images/light.png' }] }, tries[0]!.answer)).toEqual([{ src: 'images/light.png', objectId: 'kix.g2wqvgzgd1mv' }]);
    expect(insertedPictures({ pictures: [{ request: 1, src: 'images/light.png' }] }, {})).toEqual([]);
  });

  it('records the ID Google gave a picture in its provenance file', async () => {
    const { google, ids } = await withPullQuote();
    expect(pictureIds(google.docs)).toHaveLength(1);
    expect(ids()).toEqual(pictureIds(google.docs));
  });

  it('review_article finds a Doc picture’s provenance, and says when its pull quote no longer matches', async () => {
    const { google, call } = await withPullQuote();
    const clean = (await call('review_article', { path: LINK, checkLinks: false })) as { findings: { kind: string }[] };
    expect(clean.findings.map((f) => f.kind)).not.toContain('pullquote-changed');

    const lines = viewOf(google.docs).split('\n');
    const at = lines.findIndex((l) => l.startsWith(QUOTE)) + 1;
    await call('apply_change', { path: LINK, startLine: at, endLine: at, original: lines[at - 1]!, replacement: 'Water finds its way when people stop arguing. The rest is plumbing.' });
    const after = (await call('review_article', { path: LINK, checkLinks: false })) as { findings: { kind: string; line: number }[] };
    const picture = viewOf(google.docs).split('\n').findIndex((l) => l.includes('(gdoc:')) + 1;
    expect(after.findings).toContainEqual(expect.objectContaining({ kind: 'pullquote-changed', line: picture }));
  });

  it('review_article asks for a Doc picture’s alt text to be added by hand, quoting it, and offers no tool', async () => {
    const { google, call } = await withPullQuote();
    const [id] = pictureIds(google.docs);
    const line = viewOf(google.docs).split('\n').findIndex((l) => l.includes(`(gdoc:${id})`)) + 1;
    const before = (await call('review_article', { path: LINK, checkLinks: false })) as { findings: { kind: string; line: number; message: string; fix: string | null }[] };
    expect(before.findings.filter((f) => f.kind === 'alt-missing')).toEqual([
      {
        line,
        where: expect.stringMatching(/^under ".+", at "\[picture\]"$/) as string,
        kind: 'alt-missing',
        message: `A picture in the Doc has no alt text. Google Docs doesn't take alt text from Draftsman, so add it by hand in Docs: right-click the picture and choose Alt text, then paste: "${QUOTE}".`,
        fix: null,
      },
    ]);

    // The user adds it in Docs, which keeps it as the picture's description.
    const objects = (google.docs as unknown as { objects: Record<string, { inlineObjectProperties: { embeddedObject: { description?: string } } }> }).objects;
    objects[id!]!.inlineObjectProperties.embeddedObject.description = QUOTE;
    const after = (await call('review_article', { path: LINK, checkLinks: false })) as { findings: { kind: string }[] };
    expect(after.findings.map((f) => f.kind)).not.toContain('alt-missing');
  });

  it('undo puts a removed picture back from its file, and records the new ID beside the old', async () => {
    const { google, call, ids } = await withPullQuote();
    const [first] = pictureIds(google.docs);
    const lines = viewOf(google.docs).split('\n');
    const at = lines.findIndex((l) => l.includes(`(gdoc:${first})`)) + 1;
    await call('apply_change', { path: LINK, startLine: at, endLine: at, original: lines[at - 1]!, replacement: '' });
    expect(pictureIds(google.docs)).toEqual([]);

    await call('undo_change', { path: LINK });
    const [second] = pictureIds(google.docs);
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    // Uploaded again from the Doc's folder: Google's copy of the first is gone with it.
    expect(google.calls.filter((c) => c === `POST ${DRIVE_UPLOAD_URL}`)).toHaveLength(2);
    expect(ids()).toEqual([first, second]);
  });

  it('a picture Draftsman has no file for can’t be put back, and says so', async () => {
    const { google, call, provenance } = await withPullQuote();
    const [first] = pictureIds(google.docs);
    await rm(provenance);
    const lines = viewOf(google.docs).split('\n');
    const at = lines.findIndex((l) => l.includes(`(gdoc:${first})`)) + 1;
    await call('apply_change', { path: LINK, startLine: at, endLine: at, original: lines[at - 1]!, replacement: '' });
    await expect(call('undo_change', { path: LINK })).rejects.toThrow(`The picture gdoc:${first} isn't in the Doc any more, and Draftsman has no file it was made from, so it can't be put back.`);
  });

  it('build_carousel finds a Doc’s placed photo again as its file', async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'draftsman-gdoc-carousel-'));
    const folder = path.join(cwd, '.draftsman', 'gdocs', ID);
    await mkdir(path.join(folder, 'images'), { recursive: true });
    await writeFile(path.join(folder, 'images', 'lighthouse.png'), PNG);
    await writeFile(path.join(folder, 'images', 'lighthouse.provenance.json'), JSON.stringify({ kind: 'image', image: { file: 'lighthouse.png', alt: 'a lighthouse' }, credit: 'Photo: A. Keeper', license: { obligations: ['credit the photographer'] } }));
    const drive = { uploadImage: async () => ({ id: 'file1' }), shareByLink: async () => 'anyoneWithLink', unshare: async () => {} };
    const docs = new FakeDocs(DOC);
    const articles = new Articles(cwd, [gdocAdapter({ docs, drive, folder: gdocFolder(cwd) })]);
    const a = await articles.open(ID);
    await articles.write(a, `${a.text}\n![a lighthouse](images/lighthouse.png)\n\n## Summary\n\n- Water is a security question.\n- Basins cross borders.\n`);
    expect(viewOf(docs)).not.toContain('images/lighthouse.png');

    let deck = '';
    const carousel = new Carousel({ cwd, articles, style: loadStyle('default', cwd), pdf: async (d) => ((deck = d), { pdf: Buffer.from('%PDF-1.7'), pages: 4 }) });
    const res = await carousel.build({ path: LINK });
    expect(deck).toContain('](images/lighthouse.png)');
    // Its provenance came with it.
    expect(res.warnings).toContain('images/lighthouse.png: its license asks: credit the photographer');
  });
});

describe('save_table on a Doc', () => {
  it('saves a table, then its figure’s data, in the Doc’s own folder; the figure can’t link to a file on this computer', async () => {
    const { google, call, folder } = await connect();
    await append(call, google.docs, '| Item | Cost |\n| --- | --- |\n| Tank | -40 |');
    const { tables } = (await call('find_tables', { path: LINK })) as { tables: { startLine: number }[] };
    const line = tables.at(-1)!.startLine;
    const doc = viewOf(google.docs);
    expect(await call('save_table', { path: LINK, line })).toMatchObject({ from: 'table', file: path.join(folder, 'google-doc-table.csv') });
    expect(viewOf(google.docs)).toBe(doc);
    await call('render_table', { path: LINK, line, caption: 'Costs' });
    const figure = viewOf(google.docs).split('\n').findIndex((l) => /^\*?Figure \d+\. Costs/.test(l)) + 1;
    expect(figure).toBeGreaterThan(0);
    const r = await call('save_table', { path: LINK, line: figure });
    expect(r).toMatchObject({ from: 'figure', file: path.join(folder, 'costs-table.csv') });
    expect(await readFile(r.file as string, 'utf8')).toBe('\uFEFFItem,Cost\r\nTank,-40\r\n');
    await expect(call('save_table', { path: LINK, line: figure, link: true })).rejects.toThrow(/nobody else could open it/);
  });
});

describe('a table source in a Doc', () => {
  it('goes in with the figure, or later as one change undo_change reverses, link and all', async () => {
    const { google, call } = await connect();
    await append(call, google.docs, '| Item | Cost |\n| --- | --- |\n| Tank | 40 |');
    const { tables } = (await call('find_tables', { path: LINK })) as { tables: { startLine: number }[] };
    const line = tables.at(-1)!.startLine;
    const sourced = '*Source: [Town R&D \\[2024\\], Figure 9](https://example.org/a_%28b%29)*';
    const caption = () => viewOf(google.docs).split('\n').findIndex((l) => /^\*?Figure \d+\. Costs/.test(l)) + 1;

    await call('render_table', { path: LINK, line, caption: 'Costs', source: 'Town R&D [2024], Figure 9', sourceLink: 'https://example.org/a_(b)' });
    expect(viewOf(google.docs)).toContain(sourced);
    expect(((await call('review_article', { path: LINK, checkLinks: false })).suggestions as unknown[])).toEqual([]);
    await call('undo_change', { path: LINK });
    expect(viewOf(google.docs)).not.toContain('Source:');

    await call('render_table', { path: LINK, line, caption: 'Costs' });
    const before = viewOf(google.docs);
    expect((await call('review_article', { path: LINK, checkLinks: false })).suggestions).toEqual([expect.objectContaining({ fix: 'set_table_source', where: expect.any(String) })]);
    await call('set_table_source', { path: LINK, line: caption(), source: 'Town R&D [2024], Figure 9', sourceLink: 'https://example.org/a_(b)' });
    expect(viewOf(google.docs)).toContain(sourced);
    await call('undo_change', { path: LINK });
    expect(viewOf(google.docs)).toBe(before);
  });
});

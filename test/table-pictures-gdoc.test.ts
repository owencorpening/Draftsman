// The same as table-pictures.test.ts for a Google Doc: its pictures that may be
// tables are listed, view_picture gets one from the address Google gives for it,
// a typed table takes its place as a real Docs table, and undo uploads the kept
// copy again. The Doc is Google's recorded answer with a picture in it (the
// spike's e3-after.json); edits go through FakeDocs, and nothing reaches Google.

import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it } from 'vitest';

import { gdocViewOf, type GoogleDocument } from '../src/formats/index.js';
import { DOCS_URL, DRIVE_UPLOAD_URL, DRIVE_URL, TOKEN_URL } from '../src/google.js';
import type { HttpRequest, HttpResponse } from '../src/http.js';
import { createServer } from '../src/server.js';
import { FakeDocs } from './fake-docs.js';
import { fakeKeys } from './helpers.js';

const RECORDED = readFileSync('test/fixtures/gdoc/recorded/e3-after.json', 'utf8');
const SCREENSHOT = readFileSync('demo/before-after/tables/mulch-screenshot.png');
const PICTURE = 'kix.g2wqvgzgd1mv';
const ADDRESS = 'https://lh7-rt.googleusercontent.com/docsz/pasted?key=SECRETKEY';
const TYPED = '| Cover | Days until dry |\n| --- | ---: |\n| None | 2 |\n| Straw | 5 |';

interface Picture { line: number; picture: number; markdown: string; alt: string; file: string; exists: boolean; before: string }
interface Table { startLine: number; endLine: number; header: string[]; rows: string[][] }
type Embedded = { description?: string; imageProperties?: { contentUri?: string; sourceUri?: string; cropProperties?: Record<string, number> } };
type Element = { startIndex: number; endIndex: number; paragraph?: { elements: Record<string, unknown>[] } };

const json = (status: number, body: unknown): HttpResponse => ({ status, contentType: 'application/json', body: Buffer.from(JSON.stringify(body)) });

/** The recorded Doc with its picture as the user's own paste, which has no source; `change` alters it further. */
function pasted(change: (picture: Embedded, doc: GoogleDocument) => void = () => undefined): GoogleDocument {
  const doc = JSON.parse(RECORDED) as GoogleDocument;
  const picture = doc.inlineObjects![PICTURE]!.inlineObjectProperties!.embeddedObject as Embedded;
  picture.imageProperties = { ...picture.imageProperties, contentUri: ADDRESS, sourceUri: '' };
  change(picture, doc);
  return doc;
}

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

async function setup(doc = pasted(), answer: () => HttpResponse = () => ({ status: 200, contentType: 'image/png', body: SCREENSHOT })) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'draftsman-gdoc-pictures-'));
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'draftsman-cache-'));
  const id = doc.documentId!;
  const docs = new FakeDocs(doc);
  const asked: { url: string; req: HttpRequest }[] = [];
  const http = async (url: string, req: HttpRequest): Promise<HttpResponse> => {
    asked.push({ url, req });
    const u = url.split('?')[0]!;
    if (u === TOKEN_URL) return json(200, { access_token: 'test-access-token', expires_in: 3600 });
    if (u === `${DOCS_URL}/${id}`) return json(200, docs.document());
    if (u === `${DOCS_URL}/${id}:batchUpdate`) return json(200, await docs.batchUpdate(id, JSON.parse(req.body!)));
    if (new URL(url).host.endsWith('.googleusercontent.com')) return answer();
    if (u === DRIVE_URL) return json(200, { files: [{ id: 'folder1' }] });
    if (u === DRIVE_UPLOAD_URL) return json(200, { id: 'file1' });
    if (u.includes('/permissions')) return json(200, { id: 'anyoneWithLink' });
    return json(404, { error: { message: 'Not here' } });
  };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({
    cwd, cacheDir, http, env: {},
    keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 'test-refresh-token' }),
    builtinGoogleClient: { clientId: '123456789012-test0client.apps.googleusercontent.com', clientSecret: 'test-client-secret' },
    render: async () => SCREENSHOT,
    shrink: async (images) => images,
  }).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  clients.push(client);
  const link = `https://docs.google.com/document/d/${id}/edit`;
  const raw = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: { path: link, ...args } })) as { isError?: boolean; content: { type: string; text: string; data?: string }[]; structuredContent?: Record<string, unknown> };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await raw(name, args);
    if (r.isError) throw new Error(r.content[0]!.text);
    return r.structuredContent ?? (JSON.parse(r.content[0]!.text) as Record<string, unknown>);
  };
  /** The message of a refusal, which must send no edit. */
  const refused = async (args: Record<string, unknown>) => {
    const sent = docs.batches.length;
    const r = await raw('picture_to_table', args);
    expect(r.isError, r.content[0]!.text).toBe(true);
    expect(docs.batches).toHaveLength(sent);
    return r.content[0]!.text;
  };
  const find = async () => (await call('find_tables')) as unknown as { tables: Table[]; pictures: Picture[]; picturesNote?: string };
  const folder = path.join(cwd, '.draftsman', 'gdocs', id);
  return { docs, asked, raw, call, refused, find, folder, cacheDir, view: () => gdocViewOf(docs.document()).text };
}

/** The view with each picture's ID, which Google makes up anew, left out. */
const noIds = (text: string) => text.replace(/\(gdoc:[^)]+\)/g, '(gdoc:)');

describe('pictures in a Google Doc that may be tables', () => {
  it('lists the user’s own picture, and view_picture shows it without the token or its address getting out', async () => {
    const { find, raw, asked } = await setup();
    const { pictures, picturesNote } = await find();
    expect(pictures).toEqual([{ line: 57, picture: 1, markdown: `![](gdoc:${PICTURE})`, alt: '', file: `gdoc:${PICTURE}`, exists: true, before: expect.stringMatching(/^\| Spike/) as string, where: expect.any(String) as string }]);
    expect(picturesNote).toMatch(/may be a table.*can’t see/s);
    const seen = await raw('view_picture', { line: 57, picture: 1 });
    expect(seen.structuredContent).toMatchObject({ shown: true });
    expect(Buffer.from(seen.content.find((c) => c.type === 'image')!.data!, 'base64').equals(SCREENSHOT)).toBe(true);
    expect(asked.at(-1)!.url).toBe(ADDRESS);
    expect(JSON.stringify(asked.at(-1)!.req)).not.toContain('test-access-token');
    expect(JSON.stringify([pictures, seen.structuredContent])).not.toContain('SECRETKEY');
  });

  it('leaves out a picture with a record of its ID, and one Draftsman made whose record is gone', async () => {
    const traced = await setup();
    await mkdir(path.join(traced.folder, 'images'), { recursive: true });
    await writeFile(path.join(traced.folder, 'images', 'placed.provenance.json'), JSON.stringify({ image: { file: 'placed.png', gdocObjectIds: [PICTURE] } }));
    expect(await traced.find()).toMatchObject({ pictures: [] });
    expect(await traced.find()).not.toHaveProperty('picturesNote');

    // A table figure: it came from Draftsman's upload, and has a figure caption.
    const figure = await setup(pasted((p) => (p.imageProperties!.sourceUri = 'https://drive.google.com/uc?export=view&id=file9')));
    const line = figure.view().split('\n').findIndex((l) => l.includes(PICTURE)) + 1;
    expect((await figure.find()).pictures).toHaveLength(1);
    await figure.call('apply_change', { startLine: line - 2, endLine: line, original: figure.view().split('\n').slice(line - 3, line).join('\n'), replacement: `| Columns | 2 |\n\n![](gdoc:${PICTURE})\n\n*Figure 1. Its record is on another computer.*` });
    expect((await figure.find()).pictures).toHaveLength(0);
  });

  it('says why a picture can’t be shown: a drawing, a refusal, an address that isn’t Google’s', async () => {
    const drawing = await setup(pasted((p) => delete p.imageProperties));
    expect((await drawing.find()).pictures).toMatchObject([{ exists: false }]);
    expect(await drawing.call('view_picture', { line: 57 })).toMatchObject({ shown: false, message: expect.stringMatching(/no copy of this picture, as for a drawing.*Ask the user/) as string });
    const gone = await setup(pasted(), () => json(403, {}));
    expect(await gone.call('view_picture', { line: 57 })).toMatchObject({ shown: false, message: expect.stringMatching(/Google answered 403/) as string });
    for (const uri of ['https://evil.example/x.png', 'http://docs.google.com/x', 'https://googleusercontent.com.evil.example/x']) {
      const other = await setup(pasted((p) => (p.imageProperties!.contentUri = uri)));
      expect(await other.call('view_picture', { line: 57 })).toMatchObject({ shown: false, message: expect.stringMatching(/isn't one of Google's/) as string });
      expect(other.asked.map((a) => a.url)).not.toContain(uri);
    }
  });
});

describe('picture_to_table in a Google Doc', () => {
  it('puts a Docs table in the picture’s place in one batch, render_table makes it a figure, and undo goes all the way back', async () => {
    const { docs, asked, call, find, view, folder } = await setup();
    const before = view();
    const [p] = (await find()).pictures;
    const r = await call('picture_to_table', { line: p!.line, picture: p!.markdown, table: TYPED });
    expect(r).toMatchObject({ rows: 2, columns: 2, unread: [], picture: `gdoc:${PICTURE}`, undoable: 1 });
    expect(r).not.toHaveProperty('notes');
    expect(docs.batches).toHaveLength(1);
    expect(docs.batches[0]!.requests.some((q) => 'insertTable' in q)).toBe(true);
    expect(JSON.stringify(docs.document())).not.toContain(PICTURE);
    const found = await find();
    expect(found.pictures).toEqual([]);
    expect(found.tables).toHaveLength(4);
    expect(found.tables[3]).toMatchObject({ startLine: r['startLine'], endLine: r['endLine'], header: ['Cover', 'Days until dry'], rows: [['None', '2'], ['Straw', '5']] });

    const typed = view();
    await call('render_table', { line: r['startLine'], caption: 'Days until dry by cover' });
    expect(view()).toContain('Days until dry by cover');
    await call('undo_change');
    expect(view()).toBe(typed);

    const uploads = () => asked.filter((a) => a.url.startsWith(DRIVE_UPLOAD_URL));
    const already = uploads().length;
    const undone = await call('undo_change');
    expect(undone).toMatchObject({ tool: 'picture_to_table', note: expect.stringMatching(/picture is back/) as string });
    expect(undone).not.toHaveProperty('notes');
    expect(noIds(view())).toBe(noIds(before));
    // The same bytes, at the size it had, and no copy left in the Doc's folder.
    expect(uploads()).toHaveLength(already + 1);
    expect(Buffer.from(uploads().at(-1)!.req.bytes!).includes(SCREENSHOT)).toBe(true);
    const insert = docs.batches.at(-1)!.requests.find((q) => 'insertInlineImage' in q)!['insertInlineImage'];
    expect(insert).toMatchObject({ objectSize: { width: { magnitude: 180, unit: 'PT' }, height: { magnitude: 90, unit: 'PT' } } });
    expect((await readdir(path.join(folder, 'images'))).filter((f) => f.includes('pasted'))).toEqual([]);

    // It can be done again: the picture that came back is listed and has a copy kept like the first.
    const [again] = (await find()).pictures;
    await call('picture_to_table', { line: again!.line, picture: again!.markdown, table: TYPED });
    await call('undo_change');
    expect(noIds(view())).toBe(noIds(before));
  });

  it('after an undo, asks for the alt text and cropping Google Docs won’t take', async () => {
    const { call, find } = await setup(pasted((p) => {
      p.description = 'Days until dry';
      p.imageProperties!.cropProperties = { offsetTop: 0.1 };
    }));
    const [p] = (await find()).pictures;
    await call('picture_to_table', { line: p!.line, picture: p!.markdown, table: TYPED });
    const { notes } = (await call('undo_change')) as { notes: string[] };
    expect(notes).toEqual([expect.stringMatching(/without its cropping/), expect.stringMatching(/alt text.*"Days until dry"$/)]);
  });

  it('changes nothing when no copy of the picture can be kept', async () => {
    const at = { line: 57, picture: `![](gdoc:${PICTURE})`, table: TYPED };
    for (const [s, why] of [
      [await setup(pasted(), () => json(500, {})), /Google answered 500/],
      [await setup(pasted(), () => ({ status: 200, contentType: 'text/html', body: Buffer.from('<html>') })), /isn't a PNG, JPEG or GIF/],
      [await setup(pasted((p) => delete p.imageProperties)), /as for a drawing/],
    ] as const) {
      const message = await s.refused(at);
      expect(message).toMatch(/no copy could be kept.*Nothing was changed/);
      expect(message).toMatch(why);
      expect(message).not.toContain('SECRETKEY');
      // Nor is there anything to undo.
      await expect(s.call('undo_change')).rejects.toThrow(/no change to undo/);
    }
  });

  it('refuses a picture in a sentence, one with a line break in its paragraph, and one that isn’t there', async () => {
    const beside = (text: string) =>
      pasted((_p, doc) => {
        const content = doc.body!.content as unknown as Element[];
        const el = content.find((e) => JSON.stringify(e.paragraph ?? {}).includes(PICTURE))!;
        const at = el.paragraph!.elements.findIndex((e) => 'inlineObjectElement' in e);
        const from = (el.paragraph!.elements[at] as { endIndex: number }).endIndex;
        // The rest of the paragraph, and of the Doc, moves along.
        const along = (e: { startIndex: number; endIndex: number }) => {
          e.startIndex += text.length;
          e.endIndex += text.length;
        };
        (el.paragraph!.elements.slice(at + 1) as { startIndex: number; endIndex: number }[]).forEach(along);
        el.paragraph!.elements.splice(at + 1, 0, { startIndex: from, endIndex: from + text.length, textRun: { content: text, textStyle: {} } });
        el.endIndex += text.length;
        content.slice(content.indexOf(el) + 1).forEach(along);
      });
    const at = { line: 57, picture: `![](gdoc:${PICTURE})`, table: TYPED };
    expect(await (await setup()).refused({ ...at, picture: '![](gdoc:kix.other)' })).toMatch(/doesn't have that picture/);
    expect(await (await setup(beside(' as you see.'))).refused(at)).toMatch(/more on it than the picture/);
    expect(await (await setup(beside('\u000bThe beds in June.'))).refused(at)).toMatch(/Nothing was changed/);
  });
});

describe('other changes that take the user’s own picture out of a Doc', () => {
  const remove = { startLine: 57, endLine: 57, original: `![](gdoc:${PICTURE})`, replacement: '' };

  it('can be undone from the kept copy, which stays out of the working folder', async () => {
    const { call, view, folder, cacheDir } = await setup();
    const before = view();
    expect(await call('apply_change', remove)).not.toHaveProperty('notes');
    expect(view()).not.toContain('gdoc:');
    await expect(readdir(folder)).rejects.toThrow(/ENOENT/);
    const [history] = await readdir(path.join(cacheDir, 'changes'));
    const kept = await readFile(path.join(cacheDir, 'changes', history!), 'utf8');
    expect(kept).toContain(SCREENSHOT.toString('base64'));
    expect(kept).not.toContain('SECRETKEY');
    await call('undo_change');
    expect(noIds(view())).toBe(noIds(before));
  });

  it('go ahead with a note when no copy can be kept', async () => {
    const { call, view } = await setup(pasted(), () => json(500, {}));
    expect(await call('apply_change', remove)).toMatchObject({ notes: [expect.stringMatching(/undo_change can't bring it back: Google answered 500/)] });
    expect(view()).not.toContain('gdoc:');
  });
});

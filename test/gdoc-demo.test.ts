// Google Docs in 1.0, end to end: the demo article as a Doc goes through every
// job with the real tools and reviews clean once its alt text is added by hand,
// and undo puts an edit back. It's the Doc twin of test/word.test.ts. Google is
// the stand-in test/fake-docs.ts plus a few lines for the token and Drive;
// Pixabay and Sheets answer from recordings. No test reaches the network.

import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it } from 'vitest';

import { gdocViewOf, quoteStyleOf, type GoogleDocument } from '../src/formats/index.js';
import { NetworkError, type HttpRequest, type HttpResponse } from '../src/http.js';
import { DOCS_URL, DRIVE_UPLOAD_URL, DRIVE_URL, TOKEN_URL, type BuiltinClient } from '../src/google.js';
import { createServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { FakeDocs } from './fake-docs.js';
import { fakeKeys } from './helpers.js';
import { loadRecording, replayHttp, type Recording } from './recordings.js';

const DEMO = JSON.parse(readFileSync(path.join(import.meta.dirname, 'fixtures', 'gdoc', 'demo.json'), 'utf8')) as GoogleDocument;
const ID = DEMO.documentId!;
const LINK = `https://docs.google.com/document/d/${ID}/edit`;
const KEY = ['48151623', 'abcdef0123456789abcdef0123456789'].join('-');
const png = loadRecording('pixabay', 'image-lighthouse-820431');
const PNG = Buffer.from(png.response.bodyBase64!, 'base64');
const CLIENT: BuiltinClient = { clientId: '123456789012-test0client.apps.googleusercontent.com', clientSecret: 'test-client-secret' };
/** The data Sheet render_table makes, as the recorded Sheets answer names it. */
const SHEET = 'https://docs.google.com/spreadsheets/d/1SampleSheetIdForDraftsmanTests/edit';

const json = (status: number, body: unknown): HttpResponse => ({ status, contentType: 'application/json', body: Buffer.from(JSON.stringify(body)) });

const search = loadRecording('pixabay', 'search-lighthouse').response.body as {
  hits: { id: number; user: string; user_id: number; pageURL: string; largeImageURL: string }[];
};
const hits = search.hits.slice(0, 3);
// Made for this test, not live: each download answers the recorded PNG, and each credit link and the data Sheet's link answer 200.
const extra: Recording[] = [
  ...hits.map((h) => ({ ...png, request: { method: 'GET' as const, url: h.largeImageURL } })),
  ...[...hits.flatMap((h) => [h.pageURL, `https://pixabay.com/users/${h.user}-${h.user_id}/`, 'https://pixabay.com/']), SHEET].map((url) => ({
    recordedAt: '2026-12-06',
    note: 'Made for the Doc test, not a live response: the link answers 200.',
    request: { method: 'HEAD' as const, url },
    response: { status: 200, contentType: 'text/html', body: '' },
  })),
];

/** What liveHttp throws when a connection closes mid-answer. */
const CUT = () => new NetworkError('the connection closed before the whole answer arrived (terminated)', 'other');

/**
 * Google as far as the jobs reach it: a token, the Doc, and Drive's upload and sharing calls. Everything else answers from recordings.
 * `cut` names a request whose connection closes before its answer arrives; a cut batchUpdate is applied first, as Google may have.
 */
function standIn(cut?: (method: string, url: string) => boolean) {
  const docs = new FakeDocs(DEMO);
  const calls: string[] = [];
  const recorded = replayHttp([KEY], extra).http;
  let files = 0;
  const http = async (url: string, req: HttpRequest): Promise<HttpResponse> => {
    const u = url.split('?')[0]!;
    calls.push(`${req.method} ${u}`);
    if (cut?.(req.method, u)) {
      if (u === `${DOCS_URL}/${ID}:batchUpdate`) await docs.batchUpdate(ID, JSON.parse(req.body!));
      throw CUT();
    }
    if (u === TOKEN_URL) return json(200, { access_token: 'test-access-token', expires_in: 3600, token_type: 'Bearer' });
    if (u === `${DOCS_URL}/${ID}` && req.method === 'GET') return json(200, docs.document());
    if (u === `${DOCS_URL}/${ID}:batchUpdate`) {
      try {
        return json(200, await docs.batchUpdate(ID, JSON.parse(req.body!)));
      } catch (e) {
        return json(400, { error: { code: 400, message: (e as Error).message, status: 'INVALID_ARGUMENT' } });
      }
    }
    if (u === DRIVE_URL && req.method === 'GET') return json(200, { files: [{ id: 'folder1' }] });
    if (u === DRIVE_UPLOAD_URL) return json(200, { id: `file${++files}` });
    if (u.startsWith(`${DRIVE_URL}/`) && u.endsWith('/permissions')) return json(200, { id: 'anyoneWithLink' });
    if (u.startsWith(`${DRIVE_URL}/`) && u.includes('/permissions/') && req.method === 'DELETE') return { status: 204, contentType: '', body: Buffer.alloc(0) };
    return recorded(url, req);
  };
  return { docs, http, calls };
}

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

/** The server in a fresh working folder, with `config` as its .draftsman/config.json. */
async function connect(config?: object, cut?: (method: string, url: string) => boolean) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'draftsman-gdoc-demo-'));
  if (config) {
    await mkdir(path.join(cwd, '.draftsman'));
    await writeFile(path.join(cwd, '.draftsman', 'config.json'), JSON.stringify(config));
  }
  const google = standIn(cut);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({
    cwd,
    cacheDir: await mkdtemp(path.join(tmpdir(), 'draftsman-cache-')),
    http: google.http,
    keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 'test-refresh-token', DRAFTSMAN_PIXABAY_KEY: KEY }),
    env: {},
    builtinGoogleClient: CLIENT,
    render: async () => PNG,
  }).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  clients.push(client);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
    if (r.isError) throw new Error(`${name}: ${r.content.map((c) => c.text).join('\n')}`);
    return r.structuredContent ?? (JSON.parse(r.content[0]!.text) as Record<string, unknown>);
  };
  return { cwd, google, call, folder: path.join(cwd, '.draftsman', 'gdocs', ID) };
}

const viewOf = (docs: FakeDocs) => gdocViewOf(docs.document()).text;

interface Finding {
  kind: string;
  line: number;
  message: string;
  fix?: string | null;
}

type Objects = Record<string, { inlineObjectProperties: { embeddedObject: { description?: string } } }>;

describe('the demo article as a Google Doc', () => {
  it('goes through every job and reviews clean once the alt text is in, links checked', { timeout: 60_000 }, async () => {
    // The demo Doc sets its quote in Heading 6.
    const { google, call, folder, cwd } = await connect({ google: { quoteStyle: 'Heading 6' } });

    const before = (await call('review_article', { path: LINK, checkLinks: false })) as { counts: Record<string, number>; findings: { line: number; where?: string }[] };
    expect(before.counts).toEqual({ placeholder: 3, 'table-not-figure': 2 });
    // A Doc has no line numbers: every finding also says where it is in words.
    expect(before.findings.every((f) => f.where && !/^\d|#/.test(f.where))).toBe(true);
    const first = (await call('find_slots', { path: LINK })) as { slots: { where?: string }[] };
    expect(first.slots[0]!.where).toMatch(/^under ".+", at the image placeholder ".+"$/);

    await call('search_images', { query: 'lighthouse', count: 5 });
    for (const h of hits) {
      const { slots } = (await call('find_slots', { path: LINK })) as { slots: { line: number }[] };
      await call('check_license', { ref: `pixabay:${h.id}` });
      await call('place_image', { path: LINK, line: slots[0]!.line, ref: `pixabay:${h.id}`, caption: `Photo ${h.id}` });
    }
    for (const caption of ['Operators by town size', 'Where a small system’s budget goes']) {
      const { tables } = (await call('find_tables', { path: LINK })) as { tables: { startLine: number }[] };
      await call('render_table', { path: LINK, line: tables[0]!.startLine, caption });
    }
    const { blockquotes } = (await call('find_blockquotes', { path: LINK })) as { blockquotes: { startLine: number }[] };
    expect(blockquotes).toHaveLength(1);
    await call('render_pullquote', { path: LINK, line: blockquotes[0]!.startLine });

    // Docs takes no alt text through its API, so review asks for each picture's by hand, and finds nothing else.
    const missing = (await call('review_article', { path: LINK })) as { findings: Finding[] };
    const alts = missing.findings.filter((f) => f.kind === 'alt-missing');
    expect(alts).toHaveLength(6);
    expect(missing.findings.filter((f) => f.kind !== 'alt-missing')).toEqual([]);

    // The user pastes each quoted alt text into Docs, which keeps it as the picture's description.
    const objects = (google.docs as unknown as { objects: Objects }).objects;
    const lines = viewOf(google.docs).split('\n');
    for (const f of alts) {
      // The message doesn't name the picture by its ID; its line does.
      const id = /\(gdoc:([^)]+)\)/.exec(lines[f.line - 1]!)![1]!;
      objects[id]!.inlineObjectProperties.embeddedObject.description = /paste: "(.*)"\.$/.exec(f.message)![1]!;
    }
    const after = (await call('review_article', { path: LINK })) as { findings: Finding[]; linksChecked: number };
    expect(after.findings).toEqual([]);
    expect(after.linksChecked).toBeGreaterThan(0);

    const text = viewOf(google.docs);
    expect(text).not.toContain('draftsman:pending');
    expect(text).toMatch(/Figure 2\. Operators by town size/);
    expect(text).toMatch(/Figure 4\. Where a small system’s budget goes/);
    expect(text.match(/\(gdoc:/g)).toHaveLength(6);

    // Every file went into the Doc's own folder, and every picture shared by link for the upload was unshared.
    expect(await readdir(cwd)).toEqual(['.draftsman']);
    expect((await readdir(path.join(folder, 'images'))).filter((f) => f.endsWith('.png'))).toHaveLength(6);
    const pictures = (method: string) => google.calls.filter((c) => c.startsWith(`${method} ${DRIVE_URL}/file`) && c.includes('/permissions')).length;
    expect(pictures('POST')).toBe(6);
    expect(pictures('DELETE')).toBe(6);

    // The carousel goes in the Doc's folder and finds the pictures again by their files.
    const deck = (await call('build_carousel', { path: LINK })) as { deck: string; warnings?: string[] };
    expect(path.dirname(deck.deck)).toBe(folder);
    expect(deck.warnings ?? []).not.toContain('The article has no local images, so the slides have none.');

    // #31, as in the recorded run: a placed picture deleted, its caption and credit left behind. Review says so.
    const placed = viewOf(google.docs).split('\n');
    const picture = placed.findIndex((l, i) => l.includes('(gdoc:') && /Pixabay/.test(placed[i + 4] ?? '')) + 1;
    await call('apply_change', { path: LINK, startLine: picture, endLine: picture + 1, original: `${placed[picture - 1]}\n\n`, replacement: '' });
    const orphaned = (await call('review_article', { path: LINK, checkLinks: false })) as { findings: Finding[] };
    const credit = viewOf(google.docs).split('\n').findIndex((l) => l === placed[picture + 3]) + 1;
    expect(orphaned.findings.map((f) => [f.kind, f.line, f.fix])).toEqual([['credit-orphaned', credit, 'apply_change']]);
  });

  it('undoes an edit and puts the Doc back as it was', async () => {
    const { google, call } = await connect();
    const original = viewOf(google.docs);
    const lines = original.split('\n');
    const line = lines.findIndex((l) => l.startsWith('Most people never think')) + 1;
    const changed = await call('apply_change', { path: LINK, startLine: line, endLine: line, original: lines[line - 1]!, replacement: 'Nobody thinks about tap water.' });
    expect(changed.undoable).toBeTruthy();
    expect(viewOf(google.docs)).toContain('Nobody thinks about tap water.');
    await call('undo_change', { path: LINK });
    expect(viewOf(google.docs)).toBe(original);
  });
});

describe('the quote style for a Doc (#28)', () => {
  it('is set as Docs names it, or as the API does, and never as normal text', () => {
    expect(['Heading 6', 'heading 6', 'HEADING_6', ' Heading  6 '].map(quoteStyleOf)).toEqual(Array(4).fill('HEADING_6'));
    expect(quoteStyleOf('Subtitle')).toBe('SUBTITLE');
    for (const name of ['Normal text', 'NORMAL_TEXT', 'Heading 7', 'Quote', '']) expect(quoteStyleOf(name)).toBeUndefined();
  });

  it('is checked when the config is read, naming the styles it can be', async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), 'draftsman-gdoc-config-'));
    await mkdir(path.join(cwd, '.draftsman'));
    await writeFile(path.join(cwd, '.draftsman', 'config.json'), JSON.stringify({ google: { quoteStyle: 'Normal text' } }));
    expect(() => loadConfig(cwd)).toThrow(/google\.quoteStyle: must be one of "Title", "Subtitle", "Heading 1", .*"Heading 6"\. Normal text can't be the quote style\./);
  });

  it('without one, the demo’s quote is a heading, nothing in the Doc is a blockquote, and writing one is refused', async () => {
    const { google, call } = await connect();
    const { blockquotes } = (await call('find_blockquotes', { path: LINK })) as { blockquotes: unknown[] };
    expect(blockquotes).toEqual([]);
    // A quote written in is refused, saying how to name the style.
    const lines = viewOf(google.docs).split('\n');
    const line = lines.findIndex((l) => l.startsWith('Most people never think')) + 1;
    await expect(call('apply_change', { path: LINK, startLine: line, endLine: line, original: lines[line - 1]!, replacement: '> Nobody thinks about tap water.' })).rejects.toThrow(
      'no quote style is named, so the quote has nowhere to go. Name the paragraph style you set quotes in, in .draftsman/config.json: { "google": { "quoteStyle": "Heading 6" } }.',
    );
  });

  it('with one, the quote reads as a blockquote, and an edit to it keeps the quote style', async () => {
    const { google, call } = await connect({ google: { quoteStyle: 'HEADING_6' } });
    const lines = gdocViewOf(google.docs.document(), { quoteStyles: ['HEADING_6'] }).text.split('\n');
    const line = lines.findIndex((l) => l.startsWith('> The cheapest water system')) + 1;
    expect(line).toBeGreaterThan(0);
    await call('apply_change', { path: LINK, startLine: line, endLine: line, original: lines[line - 1]!, replacement: '> The cheapest water system is one someone wrote down.' });
    const doc = google.docs.document() as { body: { content: { paragraph?: { paragraphStyle?: { namedStyleType?: string }; elements?: { textRun?: { content?: string } }[] } }[] } };
    const edited = doc.body.content.find((el) => el.paragraph?.elements?.[0]?.textRun?.content?.startsWith('The cheapest water system is one'));
    expect(edited?.paragraph?.paragraphStyle?.namedStyleType).toBe('HEADING_6');
  });
});

describe('a connection that closes mid-answer while placing a picture in a Doc (#30)', () => {
  /** Searches, checks and places the first hit in the first slot; returns the error place_image gave. */
  async function placeFirst(cut: (method: string, url: string) => boolean) {
    const s = await connect(undefined, cut);
    await s.call('search_images', { query: 'lighthouse', count: 5 });
    const { slots } = (await s.call('find_slots', { path: LINK })) as { slots: { line: number }[] };
    await s.call('check_license', { ref: `pixabay:${hits[0]!.id}` });
    const before = viewOf(s.google.docs);
    const error = await s.call('place_image', { path: LINK, line: slots[0]!.line, ref: `pixabay:${hits[0]!.id}` }).then(
      () => '',
      (e: Error) => e.message,
    );
    return { ...s, before, error };
  }

  it('in the download: says which host, and that nothing changed', async () => {
    const host = new URL(hits[0]!.largeImageURL).host;
    const { google, before, error, folder } = await placeFirst((m, u) => m === 'GET' && u === hits[0]!.largeImageURL);
    expect(error).toBe(`place_image: Downloading the image from ${host} failed: the connection closed before the whole answer arrived (terminated). Nothing was changed, so it's safe to try again.`);
    expect(viewOf(google.docs)).toBe(before);
    expect(google.calls).not.toContain(`POST ${DRIVE_UPLOAD_URL}`);
    expect(existsSync(path.join(folder, 'images'))).toBe(false);
  });

  it('in the Drive upload: the Doc wasn’t changed, and a copy may be left in Drive', async () => {
    const { google, before, error } = await placeFirst((m, u) => u === DRIVE_UPLOAD_URL);
    expect(error).toMatch(/^place_image: Couldn't upload the picture images\/[^ ]+\.png to Google Drive, so the Doc wasn't changed: Google sent no full answer to the picture upload to Drive: the connection closed before the whole answer arrived \(terminated\)\.\nIt's safe to try again\. A copy of the picture may be left, unshared, in the "Draftsman images" folder in your Drive\.$/);
    expect(error).not.toContain('Nothing was changed');
    expect(viewOf(google.docs)).toBe(before);
  });

  it('in the Doc’s edit: says Google may have made it, and to read the Doc before trying again', async () => {
    const { google, before, error } = await placeFirst((m, u) => u === `${DOCS_URL}/${ID}:batchUpdate`);
    expect(error).toContain('Google sent no full answer to the edit to the Doc: the connection closed before the whole answer arrived (terminated).');
    expect(error).toContain('Google may have made the edit before the connection closed. Read the Doc again (find_slots or review_article) to see whether it went in before trying again');
    expect(error).not.toMatch(/Nothing was changed|wasn't changed/);
    // Here it did go in, and the share made for it was still taken off.
    expect(viewOf(google.docs)).not.toBe(before);
    expect(google.calls.filter((c) => c.startsWith('DELETE ') && c.includes('/permissions/'))).toHaveLength(1);
  });
});

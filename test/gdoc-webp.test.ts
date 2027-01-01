// A WebP picture chosen for a Google Doc, which takes only PNG, JPEG or GIF
// (#139). The server talks to a stand-in for Google: FakeDocs holds the Doc,
// and Drive's upload and sharing calls are answered here. No test reaches Google.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { gdocViewOf, type GoogleDocument } from '../src/formats/index.js';
import { DOCS_URL, DRIVE_UPLOAD_URL, DRIVE_URL, TOKEN_URL, type BuiltinClient } from '../src/google.js';
import type { HttpRequest, HttpResponse } from '../src/http.js';
import { imageType } from '../src/render/index.js';
import { createServer } from '../src/server.js';
import { FakeDocs } from './fake-docs.js';
import { fakeKeys } from './helpers.js';
import { loadRecording, replayHttp, type Recording } from './recordings.js';
import { testBrowserPath } from './test-browser.js';
import { WEBP } from './webp-samples.js';

const DOC = JSON.parse(readFileSync(path.join(import.meta.dirname, 'fixtures', 'gdoc', 'recorded', 'c2-paragraph-before.json'), 'utf8')) as GoogleDocument;
const ID = DOC.documentId!;
const LINK = `https://docs.google.com/document/d/${ID}/edit`;
const CLIENT: BuiltinClient = { clientId: '123456789012-test0client.apps.googleusercontent.com', clientSecret: 'test-client-secret' };
const KEY = ['48151623', 'abcdef0123456789abcdef0123456789'].join('-');
const hit = (loadRecording('pixabay', 'search-lighthouse').response.body as { hits: { id: number; largeImageURL: string }[] }).hits[0]!;
/** Made for this test, not live: Pixabay sends a WebP, though the address says .jpg. */
const download: Recording = {
  recordedAt: '2027-01-01',
  note: 'Made for the WebP test, not a live response.',
  request: { method: 'GET', url: hit.largeImageURL },
  response: { status: 200, contentType: 'image/jpeg', bodyBase64: WEBP.photo },
};

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const json = (status: number, body: unknown): HttpResponse => ({ status, contentType: 'application/json', body: Buffer.from(JSON.stringify(body)) });
const viewOf = (docs: FakeDocs) => gdocViewOf(docs.document()).text;

const clients: Client[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

/** The server with the Doc open to it, and `webp` as harbor.webp in the user's own picture folder. */
async function setup(webp: string, browser = true) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'draftsman-gdoc-webp-'));
  await mkdir(path.join(cwd, '.draftsman'));
  await writeFile(path.join(cwd, '.draftsman', 'config.json'), JSON.stringify({ sources: { wikimedia: false, local: { folder: 'pictures' } } }));
  await mkdir(path.join(cwd, 'pictures'));
  await writeFile(path.join(cwd, 'pictures', 'harbor.webp'), Buffer.from(webp, 'base64'));
  await writeFile(path.join(cwd, 'pictures', 'harbor.json'), JSON.stringify({ license: 'cc0', title: 'Lighthouse harbor', creator: 'Kim' }));

  const docs = new FakeDocs(DOC);
  /** Google's calls that change something, in order. */
  const calls: string[] = [];
  const uploads: Buffer[] = [];
  const recorded = replayHttp([KEY], [download]).http;
  const http = async (url: string, req: HttpRequest): Promise<HttpResponse> => {
    const u = url.split('?')[0]!;
    if (u === TOKEN_URL) return json(200, { access_token: 'test-access-token', expires_in: 3600, token_type: 'Bearer' });
    if (u === `${DOCS_URL}/${ID}` && req.method === 'GET') return json(200, docs.document());
    if (u === `${DOCS_URL}/${ID}:batchUpdate`) {
      calls.push('edit');
      return json(200, await docs.batchUpdate(ID, JSON.parse(req.body!)));
    }
    if (u === DRIVE_URL && req.method === 'GET') return json(200, { files: [{ id: 'folder1' }] });
    if (u === DRIVE_UPLOAD_URL) {
      calls.push('upload');
      uploads.push(Buffer.from(req.bytes ?? req.body ?? ''));
      return json(200, { id: `file${uploads.length}` });
    }
    if (u.startsWith(`${DRIVE_URL}/`) && u.endsWith('/permissions')) {
      calls.push('share');
      return json(200, { id: 'anyoneWithLink' });
    }
    if (u.startsWith(`${DRIVE_URL}/`) && u.includes('/permissions/') && req.method === 'DELETE') {
      calls.push('unshare');
      return { status: 204, contentType: '', body: Buffer.alloc(0) };
    }
    return recorded(url, req);
  };

  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({
    cwd,
    cacheDir: await mkdtemp(path.join(tmpdir(), 'draftsman-cache-')),
    http,
    keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 'test-refresh-token', DRAFTSMAN_PIXABAY_KEY: KEY }),
    env: {},
    builtinGoogleClient: CLIENT,
    renderOptions: browser ? { executablePath: testBrowserPath(), noSandbox: true } : {},
  }).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  clients.push(client);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
    if (r.isError) throw new Error(r.content.map((c) => c.text).join('\n'));
    return r.structuredContent ?? (JSON.parse(r.content[0]!.text) as Record<string, unknown>);
  };
  /** Searches, checks the license and places the picture in the Doc's first spot. */
  const place = async (ref: string) => {
    await call('search_images', { query: 'lighthouse', count: 5 });
    await call('check_license', { ref });
    const { slots } = (await call('find_slots', { path: LINK })) as { slots: { line: number }[] };
    return (await call('place_image', { path: LINK, line: slots[0]!.line, ref, alt: 'A harbor' })) as unknown as {
      image: { file: string; convertedFrom?: string; note?: string };
      provenance: string;
    };
  };
  return { docs, calls, uploads, call, place, images: path.join(cwd, '.draftsman', 'gdocs', ID, 'images') };
}

describe('a WebP picture for a Google Doc', () => {
  it.each([
    ['the local folder', 'local:harbor.webp', WEBP.turned, '.jpg', 'image/jpeg'],
    ['the local folder, see-through', 'local:harbor.webp', WEBP.seeThrough, '.png', 'image/png'],
    ['an image source', `pixabay:${hit.id}`, WEBP.photo, '.jpg', 'image/jpeg'],
  ])('from %s goes in as a copy, with both files kept and recorded, the share taken off, and undo', { timeout: 60_000 }, async (_, ref, webp, ext, type) => {
    const { docs, calls, uploads, call, place } = await setup(webp);
    const before = viewOf(docs);
    const placed = await place(ref);

    const original = placed.image.convertedFrom!;
    expect([path.extname(placed.image.file), path.extname(original)]).toEqual([ext, '.webp']);
    const bytes = await readFile(placed.image.file);
    expect(imageType(bytes)).toBe(type);
    expect((await readFile(original)).toString('base64')).toBe(webp);
    const record = JSON.parse(await readFile(placed.provenance, 'utf8')) as { image: Record<string, unknown> };
    expect(record.image).toMatchObject({
      file: path.basename(placed.image.file),
      sha256: sha(bytes),
      contentType: type,
      convertedFrom: { file: path.basename(original), sha256: sha(Buffer.from(webp, 'base64')), contentType: 'image/webp' },
    });

    // The copy is what went to Drive, and its share came off once it was in the Doc.
    expect(calls).toEqual(['upload', 'share', 'edit', 'unshare']);
    expect(uploads[0]!.includes(bytes)).toBe(true);
    expect(uploads[0]!.includes(Buffer.from('WEBP'))).toBe(false);

    // In the Doc, review finds nothing wrong with it, and one undo takes it out again.
    const { pictures } = (await call('read_article', { path: LINK })) as { pictures: { line: number }[] };
    expect(pictures).toHaveLength(1);
    const { findings } = (await call('review_article', { path: LINK, checkLinks: false })) as { findings: { line: number; kind: string }[] };
    // Google takes no alt text from Draftsman, so that one is always left for the user.
    expect(findings.filter((f) => f.line === pictures[0]!.line).map((f) => f.kind)).toEqual(['alt-missing']);
    await call('undo_change', { path: LINK });
    expect(viewOf(docs)).toBe(before);
  });

  it('says when a moving picture became a still one', { timeout: 60_000 }, async () => {
    const { place } = await setup(WEBP.moving);
    expect((await place('local:harbor.webp')).image.note).toBe('The original moves; the copy is its first frame.');
  });

  it('with no browser to convert with, says so and touches neither the Doc nor Drive', async () => {
    vi.stubEnv('DRAFTSMAN_BROWSER', path.join(tmpdir(), 'no-such-browser'));
    const { docs, calls, place, images } = await setup(WEBP.photo, false);
    const before = viewOf(docs);
    const error = await place('local:harbor.webp').then(
      () => '',
      (e: Error) => e.message,
    );
    expect(error).toMatch(/a Google Doc takes only PNG, JPEG or GIF.*Chrome or Edge.*Install Google Chrome or Microsoft Edge[\s\S]*save the picture as a PNG or JPEG in your folder and search again\. Nothing was changed\.$/);
    expect(viewOf(docs)).toBe(before);
    expect(calls).toEqual([]);
    expect(existsSync(images) ? await readdir(images) : []).toEqual([]);
  });
});

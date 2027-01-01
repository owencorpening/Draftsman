// The Drive image uploader and the Google Docs adapter that uses it: a new
// picture is uploaded, shared, inserted from its Drive address and unshared,
// on a stand-in Drive and the Docs stand-in. No test reaches Google.

import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { Articles } from '../src/articles.js';
import { pictureSession, viewUrl, type PictureDrive } from '../src/drive-pictures.js';
import { gdocAdapter } from '../src/gdoc-adapter.js';
import { DRIVE_UPLOAD_URL, DRIVE_URL, DOCS_URL, Google, IMAGES_FOLDER } from '../src/google.js';
import type { Http, HttpRequest } from '../src/http.js';
import { gdocViewOf, type GoogleDocument } from '../src/formats/index.js';
import { FakeDocs } from './fake-docs.js';
import { fakeKeys } from './helpers.js';

const recorded = path.join(import.meta.dirname, 'fixtures', 'gdoc', 'recorded');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a49f0000000049454e44ae426082', 'hex');

/** A stand-in Drive that logs each call, and fails the ones it's told to. */
class FakeDrive implements PictureDrive {
  readonly log: string[] = [];
  readonly shares = new Set<string>();
  private n = 0;
  constructor(private readonly fail: { upload?: boolean; share?: boolean; unshare?: boolean } = {}) {}
  async uploadImage(name: string, bytes: Uint8Array, mimeType: string) {
    this.log.push(`upload ${name} ${mimeType} ${bytes.length}`);
    if (this.fail.upload) throw new Error('Google answered 403: The user’s Drive storage quota has been exceeded.');
    return { id: `file${++this.n}` };
  }
  async shareByLink(fileId: string) {
    this.log.push(`share ${fileId}`);
    if (this.fail.share) throw new Error('Google answered 403: Sharing is restricted by the domain administrator.');
    this.shares.add(fileId);
    return 'anyoneWithLink';
  }
  async unshare(fileId: string, permissionId: string) {
    this.log.push(`unshare ${fileId} ${permissionId}`);
    if (this.fail.unshare) throw new Error('Google answered 500: Internal Error');
    this.shares.delete(fileId);
  }
}

/** A Doc Google wrote in the spike, a folder with a picture for it, and a Docs stand-in that logs its batches into the same log. */
async function setup(drive: FakeDrive) {
  const doc = JSON.parse(await readFile(path.join(recorded, 'c2-paragraph-before.json'), 'utf8')) as GoogleDocument;
  const root = await mkdtemp(path.join(tmpdir(), 'draftsman-gdoc-'));
  await mkdir(path.join(root, doc.documentId!, 'images'), { recursive: true });
  await writeFile(path.join(root, doc.documentId!, 'images', 'light.png'), PNG);
  const docs = new FakeDocs(doc);
  const batchUpdate = docs.batchUpdate.bind(docs);
  docs.batchUpdate = async (id, batch) => {
    drive.log.push('batchUpdate');
    return batchUpdate(id, batch);
  };
  const adapter = gdocAdapter({ docs, drive, folder: (id) => path.join(root, id), quoteStyles: ['HEADING_6'] });
  const view = gdocViewOf(doc, { quoteStyles: ['HEADING_6'] });
  return { doc, docs, adapter, view, root };
}

const insertedUris = (docs: FakeDocs) => docs.batches.flatMap((b) => b.requests).flatMap((r) => ('insertInlineImage' in r ? [(r['insertInlineImage'] as { uri: string }).uri] : []));

describe('the Drive image uploader', () => {
  it('uploads, shares, inserts from the Drive address, then takes the share off, and says alt text is added by hand', async () => {
    const drive = new FakeDrive();
    const { docs, adapter, view } = await setup(drive);
    const result = await adapter.write(view, `${view.text}\n![a lighthouse at dusk](images/light.png)\n`);

    expect(drive.log).toEqual([`upload light.png image/png ${PNG.length}`, 'share file1', 'batchUpdate', 'unshare file1 anyoneWithLink']);
    expect(drive.shares.size).toBe(0);
    expect(insertedUris(docs)).toEqual([viewUrl('file1')]);
    expect(viewUrl('file1')).toBe('https://drive.google.com/uc?export=view&id=file1');
    // The picture is in the Doc; the Doc keeps no alt text for it.
    expect(result.view.text).toMatch(/!\[\]\(gdoc:kix\.made\d+\)\n$/);
    expect(result.notes).toEqual([expect.stringMatching(/^Google Docs doesn't take alt text through its API, so the picture images\/light\.png went in without it\. .*"a lighthouse at dusk"$/)]);
  });

  it('a failed upload changes nothing: no batch is sent and no share is made', async () => {
    const drive = new FakeDrive({ upload: true });
    const { docs, adapter, view, doc } = await setup(drive);
    await expect(adapter.write(view, `${view.text}\n![a lighthouse](images/light.png)\n`)).rejects.toThrow(
      /^Couldn't upload the picture images\/light\.png to Google Drive, so the Doc wasn't changed: Google answered 403: The user’s Drive storage quota/,
    );
    expect(drive.log).toEqual([`upload light.png image/png ${PNG.length}`]);
    expect(docs.batches).toEqual([]);
    expect(gdocViewOf(docs.document(), { quoteStyles: ['HEADING_6'] }).text).toBe(gdocViewOf(doc, { quoteStyles: ['HEADING_6'] }).text);
  });

  it('a failed share changes nothing either', async () => {
    const drive = new FakeDrive({ share: true });
    const { docs, adapter, view } = await setup(drive);
    await expect(adapter.write(view, `${view.text}\n![a lighthouse](images/light.png)\n`)).rejects.toThrow(/couldn't share it so Docs can fetch it, so the Doc wasn't changed/);
    expect(docs.batches).toEqual([]);
  });

  it('a failed unshare still inserts the picture, and reports the share left on', async () => {
    const drive = new FakeDrive({ unshare: true });
    const { docs, adapter, view } = await setup(drive);
    const result = await adapter.write(view, `${view.text}\n![a lighthouse at dusk](images/light.png)\n`);
    expect(insertedUris(docs)).toEqual([viewUrl('file1')]);
    expect(result.view.text).toMatch(/!\[\]\(gdoc:kix\.made\d+\)\n$/);
    expect(drive.shares.has('file1')).toBe(true);
    expect(result.notes).toHaveLength(2);
    expect(result.notes![1]).toBe(
      'The picture images/light.png is in the Doc, but its copy in Drive\'s "Draftsman images" folder (file file1) is still shared with anyone ' +
        'who has the link, because taking the share off failed: Google answered 500: Internal Error. Ask the user to open it in Drive and turn link sharing off.',
    );
  });

  it('takes the shares off when Google refuses the batch, and the error says if one stayed on', async () => {
    for (const fail of [{}, { unshare: true }]) {
      const drive = new FakeDrive(fail);
      const { docs, adapter, view } = await setup(drive);
      docs.batchUpdate = async () => {
        drive.log.push('batchUpdate');
        throw new Error("Google answered 400: The required revision ID 'REV-x' does not match the latest revision.");
      };
      const write = adapter.write(view, `${view.text}\n![a lighthouse](images/light.png)\n`);
      await expect(write).rejects.toThrow(/changed since it was read/);
      expect(drive.log.at(-1)).toBe('unshare file1 anyoneWithLink');
      if ('unshare' in fail) await expect(write).rejects.toThrow(/still shared with anyone who has the link/);
    }
  });

  it('passes a web address (a hotlinking source) to Docs as it is, and refuses a file Docs can’t take before uploading', async () => {
    const drive = new FakeDrive();
    const { docs, adapter, view, root, doc } = await setup(drive);
    await adapter.write(view, `${view.text}\n![a hotlinked lighthouse](https://upload.wikimedia.org/light.jpg)\n`);
    expect(insertedUris(docs)).toEqual(['https://upload.wikimedia.org/light.jpg']);
    expect(drive.log).toEqual(['batchUpdate']);

    await writeFile(path.join(root, doc.documentId!, 'images', 'notes.txt'), 'not a picture');
    const again = gdocViewOf(docs.document(), { quoteStyles: ['HEADING_6'] });
    await expect(adapter.write(again, `${again.text}\n![notes](images/notes.txt)\n`)).rejects.toThrow(/isn't a PNG, JPEG or GIF/);
    expect(drive.log).toEqual(['batchUpdate']);
  });

  it('a session with nothing shared finishes with nothing to report', async () => {
    expect(await pictureSession(new FakeDrive(), tmpdir()).finish()).toEqual({ uploaded: [], leftoverShares: [] });
  });

  it('a job’s write through the Docs adapter hands its notes to the tool result (Articles.takeNotes)', async () => {
    const drive = new FakeDrive();
    const { adapter, doc } = await setup(drive);
    const articles = new Articles(tmpdir(), [adapter]);
    const link = `https://docs.google.com/document/d/${doc.documentId}/edit`;
    const article = await articles.open(link);
    await articles.write(article, `${article.text}\n![a lighthouse at dusk](images/light.png)\n`);
    expect(articles.takeNotes(link)).toEqual([expect.stringContaining('Ask the user to add it by hand')]);
    expect(articles.takeNotes(link)).toEqual([]);
  });
});

describe('Google’s Drive and Docs calls', () => {
  /** A stand-in for Google's endpoints that logs each request. Tokens are made up. */
  function fakeGoogle(answers: (url: string, r: HttpRequest) => { status: number; body: unknown } | undefined) {
    const requests: { url: string; request: HttpRequest }[] = [];
    const http: Http = async (url, request) => {
      requests.push({ url, request });
      const a = url.startsWith('https://oauth2.googleapis.com/token') ? { status: 200, body: { access_token: ACCESS, expires_in: 3599 } } : answers(url, request);
      if (!a) throw new Error(`unexpected ${request.method} ${url}`);
      return { status: a.status, contentType: 'application/json', body: Buffer.from(JSON.stringify(a.body)) };
    };
    const google = new Google({ http, keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: REFRESH }), client: { id: '123456789012-test0client.apps.googleusercontent.com', from: 'config' } });
    return { google, requests };
  }
  const ACCESS = 'ya29.test-access-' + 'a'.repeat(20);
  const REFRESH = 'test-refresh-' + 'r'.repeat(20);

  it('uploads into the "Draftsman images" folder (made once), shares by link and takes the share off', async () => {
    const { google, requests } = fakeGoogle((url, r) => {
      if (r.method === 'GET' && url.startsWith(`${DRIVE_URL}?q=`)) return { status: 200, body: { files: [] } };
      if (r.method === 'POST' && url === `${DRIVE_URL}?fields=id`) return { status: 200, body: { id: 'folder1' } };
      if (r.method === 'POST' && url.startsWith(DRIVE_UPLOAD_URL)) return { status: 200, body: { id: `pic${requests.length}` } };
      if (r.method === 'POST' && url.endsWith('/permissions?fields=id')) return { status: 200, body: { id: 'anyoneWithLink' } };
      if (r.method === 'DELETE') return { status: 204, body: '' };
      return undefined;
    });
    const first = await google.uploadImage('light.png', PNG, 'image/png');
    await google.uploadImage('dark.png', PNG, 'image/png');
    expect(await google.shareByLink(first.id)).toBe('anyoneWithLink');
    await google.unshare(first.id, 'anyoneWithLink');

    const calls = requests.filter((q) => !q.url.includes('oauth2')).map((q) => `${q.request.method} ${q.url.replace(/\?.*/, '')}`);
    expect(calls).toEqual([
      `GET ${DRIVE_URL}`,
      `POST ${DRIVE_URL}`,
      `POST ${DRIVE_UPLOAD_URL}`,
      `POST ${DRIVE_UPLOAD_URL}`, // the folder is looked up once
      `POST ${DRIVE_URL}/${first.id}/permissions`,
      `DELETE ${DRIVE_URL}/${first.id}/permissions/anyoneWithLink`,
    ]);
    expect(decodeURIComponent(requests.find((q) => q.url.includes('?q='))!.url)).toContain(`name = '${IMAGES_FOLDER}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
    const upload = requests.find((q) => q.url.startsWith(DRIVE_UPLOAD_URL))!;
    expect(upload.url).toContain('uploadType=multipart');
    expect(upload.request.headers['Content-Type']).toMatch(/^multipart\/related; boundary=draftsman-[0-9a-f]+$/);
    const body = Buffer.from(upload.request.bytes!);
    expect(body.toString('latin1')).toContain(JSON.stringify({ name: 'light.png', parents: ['folder1'] }));
    expect(body.includes(PNG)).toBe(true);
    expect(JSON.parse(requests.find((q) => q.url.includes('/permissions?'))!.request.body!)).toEqual({ type: 'anyone', role: 'reader' });
    // The token goes only in the Authorization header.
    for (const q of requests.filter((q) => !q.url.includes('oauth2'))) {
      expect(q.request.headers['Authorization']).toBe(`Bearer ${ACCESS}`);
      expect(q.url).not.toContain(ACCESS);
    }
  });

  it('reads and edits a Doc through the Docs API, and an error carries Google’s message, not the token', async () => {
    const { google, requests } = fakeGoogle((url, r) => {
      if (r.method === 'GET' && url === `${DOCS_URL}/doc1?includeTabsContent=true`) return { status: 200, body: { documentId: 'doc1', revisionId: 'REV-1' } };
      if (r.method === 'POST' && url === `${DOCS_URL}/doc1:batchUpdate`) return { status: 400, body: { error: { message: "The required revision ID 'REV-0' does not match the latest revision." } } };
      return undefined;
    });
    expect(await google.docs().get('doc1')).toEqual({ documentId: 'doc1', revisionId: 'REV-1' });
    const refused = google.docs().batchUpdate('doc1', { requests: [], writeControl: { requiredRevisionId: 'REV-0' } });
    await expect(refused).rejects.toThrow("Google answered 400: The required revision ID 'REV-0' does not match the latest revision.");
    await refused.catch((e: Error) => {
      expect(e.message).not.toContain(ACCESS);
      expect(e.message).not.toContain(REFRESH);
    });
    expect(JSON.parse(requests.at(-1)!.request.body!)).toEqual({ requests: [], writeControl: { requiredRevisionId: 'REV-0' } });
  });
});

// A writing folder and a server for test/tools-page.test.ts: the demo article
// as markdown, a Word file or a Google Doc, a few pictures of the user's own,
// and stand-ins for every web service. It keeps a list of the addresses asked
// for, and can say what changed in the folder, the Doc and the cache.

import { readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';

import type { GoogleDocument } from '../src/formats/index.js';
import { DOCS_URL, DRIVE_UPLOAD_URL, DRIVE_URL, TOKEN_URL } from '../src/google.js';
import type { HttpRequest, HttpResponse } from '../src/http.js';
import { createServer } from '../src/server.js';
import { UI_EXTENSION, UI_MIME } from '../src/ui/image-grid.js';
import { FakeDocs } from './fake-docs.js';
import { loadRecording, replayHttp } from './recordings.js';
import { testBrowserPath } from './test-browser.js';

const DOC = JSON.parse(readFileSync(path.resolve('test/fixtures/gdoc/demo.json'), 'utf8')) as GoogleDocument;
export const DOC_LINK = `https://docs.google.com/document/d/${DOC.documentId!}/edit`;
const PNG = readFileSync(path.resolve('test/fixtures/sample-table.png'));
const NOW = new Date('2026-12-25T09:00:00Z');

/** The page the picture with no license was saved from. Made up. */
const SAVED_FROM = 'https://news.example/pump-station';
const SAVED_PAGE = '<html><head><title>Pump station at dawn | Example News</title></head><body><a href="https://commons.wikimedia.org/wiki/File:Pump_station.jpg">Photo</a></body></html>';
/** Pixabay's answer to any search. Made up, in its documented shape. */
const HIT = {
  id: 77,
  tags: 'pump station, dawn',
  pageURL: 'https://pixabay.com/photos/pump-station-77/',
  largeImageURL: 'https://cdn.pixabay.com/77-large.png',
  previewURL: 'https://cdn.pixabay.com/77-preview.png',
  user: 'Kim',
  user_id: 7,
  imageWidth: 1600,
  imageHeight: 900,
};

export type Kind = 'markdown' | 'word' | 'doc';
export type Result = Record<string, unknown>;

export interface Sandbox {
  /** What the tools take as the article's path. */
  article: string;
  dir: string;
  cacheDir: string;
  /** "GET host" for every web request made. */
  asked: string[];
  /** The full address of each. */
  urls: string[];
  docs: FakeDocs;
  call(name: string, args: Result): Promise<Result>;
  text(): Promise<string>;
  /** Every file under the folder and its content; with `times`, when it was last written too. */
  files(times?: boolean): Promise<Record<string, string>>;
  cached(): Promise<string[]>;
  close(): Promise<void>;
}

async function listFiles(dir: string): Promise<string[]> {
  const all = await readdir(dir, { recursive: true, withFileTypes: true });
  return all.filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort();
}

const json = (status: number, body: unknown): HttpResponse => ({ status, contentType: 'application/json', body: Buffer.from(JSON.stringify(body)) });

export interface SandboxOptions {
  kind?: Kind;
  signedIn?: boolean;
  folderSet?: boolean;
  article?: string;
  /** Image sources on or off, over the usual: Pixabay only. 'as it comes' sets none. */
  sources?: Record<string, boolean> | 'as it comes';
  /** Keys the user has; by default Pixabay's. */
  keys?: Record<string, string>;
  /** Answers a request before the usual stand-ins do; undefined leaves it to them. */
  answer?: (url: string, req: HttpRequest) => HttpResponse | undefined;
}

export async function sandbox(o: SandboxOptions = {}): Promise<Sandbox> {
  const kind = o.kind ?? 'markdown';
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-tools-'));
  const cacheDir = await mkdtemp(path.join(tmpdir(), 'draftsman-tools-cache-'));

  const article = { markdown: 'article.md', word: 'article.docx', doc: DOC_LINK }[kind];
  if (kind === 'word') await cp('demo/article.docx', path.join(dir, article));
  if (kind === 'markdown') await writeFile(path.join(dir, article), o.article ?? readFileSync('demo/article.md', 'utf8').replace(/\r\n/g, '\n'));

  // The user's own pictures: one with its license noted, one saved from a page that gives none.
  await mkdir(path.join(dir, 'pictures'));
  await writeFile(path.join(dir, 'pictures', 'water-tower.png'), PNG);
  await writeFile(path.join(dir, 'pictures', 'water-tower.json'), JSON.stringify({ license: 'cc0', title: 'Water tower at sunrise', creator: 'Sam Lee' }));
  await writeFile(path.join(dir, 'pictures', 'pump-station.png'), PNG);
  await writeFile(path.join(dir, 'pictures', 'pump-station.json'), JSON.stringify({ license: 'unknown', title: 'Pump station', pageUrl: SAVED_FROM }));
  await mkdir(path.join(dir, '.draftsman'));
  const local = o.folderSet === false ? {} : { local: { folder: 'pictures' } };
  await writeFile(path.join(dir, '.draftsman', 'config.json'), JSON.stringify({ sources: { ...(o.sources === 'as it comes' ? {} : (o.sources ?? { wikimedia: false })), ...local }, google: { quoteStyle: 'Heading 6' } }, null, 2));

  const docs = new FakeDocs(DOC);
  const asked: string[] = [];
  const urls: string[] = [];
  const recorded = replayHttp().http;
  let uploads = 0;
  const http = async (url: string, req: HttpRequest): Promise<HttpResponse> => {
    asked.push(`${req.method} ${new URL(url).host}`);
    urls.push(url);
    const given = o.answer?.(url, req);
    if (given) return given;
    const u = url.split('?')[0]!;
    const id = DOC.documentId!;
    if (u === TOKEN_URL) return json(200, { access_token: 'test-access-token', refresh_token: 'test-refresh-token', expires_in: 3600, token_type: 'Bearer', scope: 'https://www.googleapis.com/auth/drive.file' });
    if (u === `${DOCS_URL}/${id}`) return json(200, docs.document());
    if (u === `${DOCS_URL}/${id}:batchUpdate`) return json(200, await docs.batchUpdate(id, JSON.parse(req.body!)));
    if (u === DRIVE_URL && req.method === 'GET') return json(200, { files: [{ id: 'folder1' }] });
    if (u === DRIVE_UPLOAD_URL) return json(200, { id: `file${++uploads}` });
    if (u.startsWith(`${DRIVE_URL}/file`)) return req.method === 'DELETE' ? { status: 204, contentType: '', body: Buffer.alloc(0) } : json(200, { id: 'anyoneWithLink' });
    if (u === 'https://pixabay.com/api/') return json(200, { hits: [HIT] });
    if (u.startsWith('https://cdn.pixabay.com/')) return { status: 200, contentType: 'image/png', body: PNG };
    if (new URL(url).host.endsWith('.googleusercontent.com')) return { status: 200, contentType: 'image/png', body: PNG }; // a picture in the Doc
    if (u === SAVED_FROM) return { status: 200, contentType: 'text/html', body: Buffer.from(SAVED_PAGE) };
    if (req.method === 'HEAD') return { status: 200, contentType: 'text/html', body: Buffer.alloc(0) };
    return recorded(url, req); // Google Sheets
  };

  // The keychain: what the sign-in stores is what the next lookup finds.
  let token = o.signedIn || kind === 'doc' ? 'test-refresh-token' : undefined;
  const keys = async ({ env }: { id: string; env: string }) => {
    const known: Record<string, string> = { ...(o.keys ?? { DRAFTSMAN_PIXABAY_KEY: 'test-key' }), ...(token ? { DRAFTSMAN_GOOGLE_REFRESH_TOKEN: token } : {}) };
    return known[env] ? { key: known[env]!, from: 'env' as const } : undefined;
  };
  // Plays the user in the browser: picks the demo Doc and is sent back to Draftsman.
  const open = (url: string) => {
    const u = new URL(url);
    const back = new URL(u.searchParams.get('redirect_uri')!);
    back.search = new URLSearchParams({ state: u.searchParams.get('state')!, code: 'test-code', scope: 'https://www.googleapis.com/auth/drive.file', picked_file_ids: DOC.documentId! }).toString();
    void fetch(back).catch(() => undefined);
  };

  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({
    cwd: dir,
    cacheDir,
    http,
    keys,
    env: {},
    now: () => NOW,
    log: () => undefined,
    render: async () => Buffer.from(loadRecording('pixabay', 'image-lighthouse-820431').response.bodyBase64!, 'base64'),
    renderOptions: { executablePath: testBrowserPath(), noSandbox: true },
    builtinGoogleClient: { clientId: '123456789012-test0client.apps.googleusercontent.com', clientSecret: 'test-client-secret' },
    googleSignIn: { open, store: async (t) => void (token = t) },
  }).connect(serverSide);
  const client = new Client({ name: 'tools-page', version: '0.0.0' }, { capabilities: { extensions: { [UI_EXTENSION]: { mimeTypes: [UI_MIME] } } } });
  await client.connect(clientSide);

  return {
    article,
    dir,
    cacheDir,
    asked,
    urls,
    docs,
    async call(name, args) {
      const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[]; structuredContent?: Result };
      if (r.isError) throw new Error(`${name}: ${r.content.map((c) => c.text).join('\n')}`);
      return r.structuredContent!;
    },
    text: () => readFile(path.join(dir, article), 'utf8'),
    async files(times = false) {
      const out: Record<string, string> = {};
      for (const f of await listFiles(dir)) {
        const name = path.relative(dir, f).split(path.sep).join('/');
        out[name] = (await readFile(f)).toString('base64') + (times ? ` ${(await stat(f)).mtimeMs}` : '');
      }
      return out;
    },
    cached: async () => (await listFiles(cacheDir)).map((f) => path.relative(cacheDir, f).split(path.sep).join('/')),
    close: () => client.close(),
  };
}

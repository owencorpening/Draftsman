// The Google spike (piece 4): runs the Google Docs reader and writer against
// real Google, one step at a time, and records what Google answered.
//
//   npx tsx scripts/spike-gdoc.ts <step>
//
// Steps, in order: pick (A), get (B), fill (C1), edit <name> (C2-C4; names:
// paragraph, list-item, before-table, add-table, undo), stale (D), image (E),
// unshare (E4), link (F), alt (G), lists (H).
//
// Secrets: the client secret is read from the keychain (service draftsman,
// account google-client-secret). The spike's own refresh token is kept in the
// keychain under account google-spike, apart from a real sign-in. Tokens are
// never printed or written; every recording is scrubbed of them, of the
// sign-in code and of the git user's name and email before it is saved.
// Non-secret state (the Doc's ID, saved blocks, file IDs) is kept in
// ~/.cache/draftsman-spike/state.json, outside the repo.

import { execFile, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';

import { PNG } from 'pngjs';

import { gdocViewOf, writeGdoc, type DocsBatch, type DocsClient, type GoogleDocument, type SavedBlock } from '../src/formats/index.js';
import { FakeDocs } from '../test/fake-docs.js';

const ROOT = path.join(import.meta.dirname, '..');
const RECORDED = path.join(ROOT, 'test', 'fixtures', 'gdoc', 'recorded');
const STATE_DIR = path.join(homedir(), '.cache', 'draftsman-spike');
const STATE_FILE = path.join(STATE_DIR, 'state.json');
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const DOCS = 'https://docs.googleapis.com/v1/documents';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const OPTIONS = { quoteStyles: ['HEADING_6' as const] };

// ---------------------------------------------------------------------------
// Secrets and scrubbing

const secrets = new Set<string>();
const personal: string[] = [];
for (const key of ['user.name', 'user.email']) {
  try {
    const v = execFileSync('git', ['config', key], { encoding: 'utf8' }).trim();
    if (v) personal.push(v);
  } catch {
    // no git identity: nothing to scrub
  }
}

function scrub(text: string): string {
  let out = text;
  for (const s of secrets) if (s.length >= 8) out = out.split(s).join('REDACTED');
  for (const p of personal) out = out.split(p).join('REDACTED');
  // Bearer tokens and Google's access-token shape, in case one wasn't seen.
  out = out.replace(/ya29\.[A-Za-z0-9._-]+/g, 'REDACTED').replace(/1\/\/[A-Za-z0-9._-]{20,}/g, 'REDACTED');
  // Revision IDs are long enough to look like keys to the no-keys scan; each
  // becomes a short stand-in that is the same in every recording.
  const rev = (id: string) => `REV-${createHash('sha256').update(id).digest('hex').slice(0, 12)}`;
  out = out
    .replace(/"(revisionId|requiredRevisionId)": "([^"]+)"/g, (_m, k: string, id: string) => `"${k}": "${rev(id)}"`)
    .replace(/(required revision ID '|requiredRevisionId'?:? ?)([A-Za-z0-9_-]{40,})/g, (_m, p: string, id: string) => `${p}${rev(id)}`);
  // A picture's contentUri is a signed address that opens the image to anyone holding it.
  out = out.replace(/"(contentUri|sourceUri)": "(https:\/\/[^/"]+)\/[^"]*"/g, '"$1": "$2/REDACTED"');
  return out;
}

function record(name: string, data: unknown): void {
  mkdirSync(RECORDED, { recursive: true });
  const file = path.join(RECORDED, `${name}.json`);
  writeFileSync(file, scrub(JSON.stringify(data, null, 2)) + '\n');
  console.log(`  recorded ${path.relative(ROOT, file)}`);
}

function keychain(account: string): string | undefined {
  try {
    const v = execFileSync('secret-tool', ['lookup', 'service', 'draftsman', 'account', account], { encoding: 'utf8' }).trim();
    return v || undefined;
  } catch {
    return undefined;
  }
}

function keychainStore(account: string, value: string): void {
  execFileSync('secret-tool', ['store', `--label=Draftsman ${account}`, 'service', 'draftsman', 'account', account], { input: value });
}

// ---------------------------------------------------------------------------
// State

interface State {
  docId?: string;
  revisions?: string[];
  saved?: Record<string, { saved: SavedBlock[]; before: string; after: string }>;
  imageFileId?: string;
  permissionId?: string;
  imageUri?: string;
}
const loadState = (): State => {
  try {
    return JSON.parse(readFileSync(STATE_FILE, 'utf8')) as State;
  } catch {
    return {};
  }
};
const saveState = (s: State) => {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
};

// ---------------------------------------------------------------------------
// Google

function client(): { id: string; secret: string } {
  const id = process.env['DRAFTSMAN_GOOGLE_CLIENT_ID']?.trim();
  if (!id) throw new Error('Set DRAFTSMAN_GOOGLE_CLIENT_ID to the Draftsman Desktop client ID.');
  const secret = keychain('google-client-secret');
  if (!secret) throw new Error('The client secret is not in the keychain (service draftsman, account google-client-secret).');
  secrets.add(secret);
  return { id, secret };
}

async function tokenRequest(values: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(values).toString(),
  });
  const json = (await res.json()) as Record<string, unknown>;
  for (const k of ['access_token', 'refresh_token', 'id_token']) if (typeof json[k] === 'string') secrets.add(json[k] as string);
  if (!res.ok) throw new Error(`token endpoint answered ${res.status}: ${scrub(JSON.stringify(json))}`);
  return json;
}

let access: string | undefined;
async function token(): Promise<string> {
  if (access) return access;
  const c = client();
  const refresh = keychain('google-spike');
  if (!refresh) throw new Error('No spike sign-in yet: run the pick step first.');
  secrets.add(refresh);
  const json = await tokenRequest({ client_id: c.id, client_secret: c.secret, refresh_token: refresh, grant_type: 'refresh_token' });
  access = String(json['access_token']);
  return access;
}

interface Answer {
  status: number;
  json: unknown;
}

async function call(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${await token()}`, ...(body !== undefined && !(body instanceof Uint8Array) ? { 'Content-Type': 'application/json' } : {}), ...headers },
    ...(body === undefined ? {} : { body: body instanceof Uint8Array ? (body as unknown as BodyInit) : JSON.stringify(body) }),
  });
  const text = await res.text();
  let json: unknown = text;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    // not JSON
  }
  return { status: res.status, json };
}

function ok(a: Answer, what: string): Record<string, unknown> {
  if (a.status < 200 || a.status > 299) throw new Error(`${what}: Google answered ${a.status}: ${scrub(JSON.stringify(a.json))}`);
  return a.json as Record<string, unknown>;
}

/**
 * Ways round refusals the spike found in the writer's batches, applied only
 * after Google refuses the batch as written, so the refusal is on record.
 * Each is a finding for gdoc-write.ts, not a fix.
 */
const SHIMS: { name: string; matches: RegExp; apply: (batch: DocsBatch, doc: GoogleDocument) => DocsBatch }[] = [
  {
    // Google won't set or clear pageBreakBefore on a paragraph in a table.
    name: 'no pageBreakBefore in table cells',
    matches: /Cannot update page-break-before when the range contains paragraphs in a table/,
    apply: (batch) => ({
      ...batch,
      requests: batch.requests.map((r) => {
        const u = r['updateParagraphStyle'] as { fields: string; paragraphStyle: Record<string, unknown> } | undefined;
        if (!u || u.paragraphStyle['pageBreakBefore'] !== undefined) return r;
        return { updateParagraphStyle: { ...u, fields: u.fields.split(',').filter((f) => f !== 'pageBreakBefore').join(',') } };
      }),
    }),
  },
];

/** A DocsClient on fetch that keeps every Doc it read and every batch it sent. */
class LiveDocs implements DocsClient {
  readonly reads: GoogleDocument[] = [];
  /** The batches Google applied (after any shims). */
  readonly batches: DocsBatch[] = [];
  readonly refusals: { batch: DocsBatch; status: number; answer: unknown }[] = [];
  readonly shimsUsed: string[] = [];
  readonly replies: unknown[] = [];
  async get(documentId: string): Promise<GoogleDocument> {
    const doc = ok(await call('GET', `${DOCS}/${documentId}`), 'documents.get') as GoogleDocument;
    this.reads.push(doc);
    return doc;
  }
  async batchUpdate(documentId: string, batch: DocsBatch): Promise<unknown> {
    let sending = batch;
    for (;;) {
      const a = await call('POST', `${DOCS}/${documentId}:batchUpdate`, sending);
      if (a.status === 200) {
        this.batches.push(sending);
        this.replies.push(a.json);
        return a.json;
      }
      this.refusals.push({ batch: sending, status: a.status, answer: a.json });
      const message = JSON.stringify(a.json);
      const shim = SHIMS.find((s) => s.matches.test(message) && !this.shimsUsed.includes(s.name));
      if (!shim) return ok(a, 'documents.batchUpdate');
      console.log(`  Google refused: ${scrub(message).slice(0, 200)}\n  retrying with shim "${shim.name}"`);
      this.shimsUsed.push(shim.name);
      sending = shim.apply(sending, this.reads.at(-1)!);
    }
  }
}

function docId(): string {
  const id = loadState().docId;
  if (!id) throw new Error('No Doc picked yet: run the pick step first.');
  return id;
}

function noteRevision(doc: GoogleDocument): void {
  const s = loadState();
  s.revisions = [...(s.revisions ?? []), doc.revisionId!];
  saveState(s);
}

// ---------------------------------------------------------------------------
// Comparing JSON

/** Every path where a and b differ, with both values. */
function diff(a: unknown, b: unknown, at = '$', out: string[] = []): string[] {
  if (JSON.stringify(a) === JSON.stringify(b)) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], Array.isArray(a) ? `${at}[${k}]` : `${at}.${k}`, out);
    return out;
  }
  out.push(`${at}: ${JSON.stringify(a)?.slice(0, 160)} | ${JSON.stringify(b)?.slice(0, 160)}`);
  return out;
}

/** The body, lists and pictures: the parts the reader and writer use. */
const parts = (d: GoogleDocument) => ({ body: d.body, lists: d.lists, inlineObjects: d.inlineObjects });

/** List IDs differ between Google and the stand-in; give each the order it first appears in. */
function sameListIds(d: GoogleDocument): GoogleDocument {
  const ids = new Map<string, string>();
  const text = JSON.stringify(d).replace(/"(kix\.[A-Za-z0-9]+)"/g, (m, id: string) => {
    if (!ids.has(id)) ids.set(id, `id${ids.size + 1}`);
    return `"${ids.get(id)}"`;
  });
  return JSON.parse(text) as GoogleDocument;
}

async function compareWithFake(name: string, before: GoogleDocument, batch: DocsBatch, google: GoogleDocument): Promise<void> {
  const fake = new FakeDocs(before);
  let differences: string[];
  try {
    await fake.batchUpdate(before.documentId!, batch);
    differences = diff(parts(sameListIds(google)), parts(sameListIds(fake.document())));
  } catch (e) {
    differences = [`the stand-in refused the batch: ${(e as Error).message}`];
  }
  record(`${name}-vs-fake`, { note: 'Each line: path: Google | FakeDocs. List and object IDs renumbered in order of appearance.', differences });
  console.log(`  ${differences.length} difference(s) between Google and FakeDocs`);
}

// ---------------------------------------------------------------------------
// The demo text

function demoText(): string {
  const raw = readFileSync(path.join(ROOT, 'demo', 'article.md'), 'utf8');
  return raw.replace(/^<!--[\s\S]*?-->\n+/, '');
}

// ---------------------------------------------------------------------------
// Steps

async function pick(): Promise<void> {
  const c = client();
  const verifier = randomBytes(48).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(16).toString('base64url');

  let resolve!: (q: URLSearchParams) => void;
  const reply = new Promise<URLSearchParams>((r) => (resolve = r));
  const server = createServer((req, res) => {
    const url = new URL(`http://127.0.0.1${req.url ?? '/'}`);
    if (url.pathname !== '/') return void res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Draftsman spike: got it. You can close this tab.');
    resolve(url.searchParams);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  auth.search = new URLSearchParams({
    client_id: c.id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPE,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    access_type: 'offline',
    prompt: 'consent',
    trigger_onepick: 'true',
    mimetypes: 'application/vnd.google-apps.document',
  }).toString();
  console.log(`Opening the Picker. If no browser opens, visit:\n${auth}\n`);
  execFile('xdg-open', [auth.toString()], () => undefined);

  const q = await reply;
  server.close();
  const code = q.get('code');
  if (code) secrets.add(code);
  const returned = Object.fromEntries([...q.entries()].map(([k, v]) => [k, k === 'code' ? 'REDACTED' : k === 'state' ? (v === state ? 'MATCHES' : 'DIFFERS') : v]));
  console.log('Redirect parameters:', scrub(JSON.stringify(returned)));
  if (!code) {
    record('a-picker-redirect', { returned });
    throw new Error(`No code came back: ${q.get('error') ?? 'unknown error'}`);
  }

  const tokens = await tokenRequest({ client_id: c.id, client_secret: c.secret, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri });
  const shape = Object.fromEntries(Object.entries(tokens).map(([k, v]) => [k, /token/.test(k) ? 'REDACTED' : v]));
  record('a-picker-redirect', { redirectParameters: returned, tokenResponse: shape });
  if (typeof tokens['refresh_token'] !== 'string') throw new Error('No refresh token came back.');
  keychainStore('google-spike', tokens['refresh_token']);

  const picked = q.get('picked_file_ids')?.split(',').filter(Boolean) ?? [];
  console.log(`Picked: ${picked.length ? picked.join(', ') : 'nothing'}; scope granted: ${String(tokens['scope'])}`);
  if (picked.length) saveState({ ...loadState(), docId: picked[0]! });
}

async function get(): Promise<void> {
  const id = docId();
  const a = await call('GET', `${DOCS}/${id}`);
  record('b-get', { status: a.status, document: a.json });
  console.log(`documents.get answered ${a.status}`);
  if (a.status === 200) {
    const doc = a.json as GoogleDocument;
    noteRevision(doc);
    console.log(`  title "${doc.title}", revision present: ${!!doc.revisionId}, view: ${JSON.stringify(gdocViewOf(doc, OPTIONS).text)}`);
  }
}

async function fill(): Promise<void> {
  const docs = new LiveDocs();
  const before = await docs.get(docId());
  const view = gdocViewOf(before, OPTIONS);
  const wanted = demoText();
  let result;
  try {
    result = await writeGdoc(view, wanted, docs, OPTIONS);
  } finally {
    await recordRefusals('c1-fill', docs, before);
  }
  const after = docs.reads.at(-1)!;
  noteRevision(after);
  const fixture = JSON.parse(readFileSync(path.join(ROOT, 'test', 'fixtures', 'gdoc', 'demo.json'), 'utf8')) as GoogleDocument;
  const fresh = gdocViewOf(after, OPTIONS).text;
  record('c1-fill-before', before);
  record('c1-fill-batch', docs.batches[0]);
  record('c1-fill-after', after);
  record('c1-fill-vs-demo-fixture', { note: 'Each line: path: Google | demo.json. List and object IDs renumbered.', differences: diff(parts(sameListIds(after)), parts(sameListIds(fixture))) });
  console.log(`  read back equals the demo text: ${fresh === wanted}; equals writeGdoc's view: ${fresh === result.view.text}`);
  if (fresh !== wanted) console.log(lineDiff(wanted, fresh));
  await compareWithFake('c1-fill', before, docs.batches[0]!, after);
}

/** Records any batch Google refused, and whether the stand-in accepts it. */
async function recordRefusals(name: string, docs: LiveDocs, before: GoogleDocument): Promise<void> {
  if (!docs.refusals.length) return;
  const out = [];
  for (const r of docs.refusals) {
    let fake = 'accepted';
    try {
      await new FakeDocs(before).batchUpdate(before.documentId!, r.batch);
    } catch (e) {
      fake = `refused: ${(e as Error).message}`;
    }
    out.push({ status: r.status, answer: r.answer, fakeDocs: fake, batch: r.batch });
  }
  record(`${name}-refused`, { shimsUsed: docs.shimsUsed, refusals: out });
}

function lineDiff(a: string, b: string): string {
  const x = a.split('\n');
  const y = b.split('\n');
  const out: string[] = [];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) out.push(`  line ${i + 1}:\n    want ${JSON.stringify(x[i])}\n    got  ${JSON.stringify(y[i])}`);
  return out.slice(0, 20).join('\n');
}

/** The C2 edits, each a change to the view's text. */
const EDITS: Record<string, (text: string, s: State) => string> = {
  paragraph: (t) => replaceOnce(t, 'Most people never think about where their tap water comes from until it stops.', 'Few people think about their tap water until the day it stops.'),
  'list-item': (t) => replaceOnce(t, '- Pairing a trainee, writing things down and sharing operators help most.', '- Pairing a trainee and writing things down help most.'),
  'before-table': (t) => {
    const lines = t.split('\n');
    const table = lines.findIndex((l) => l.startsWith('|'));
    let p = table - 1;
    while (p >= 0 && !lines[p]!.trim()) p--;
    // The paragraph and the blank line after it.
    lines.splice(p, table - p);
    return lines.join('\n');
  },
  'add-table': (t) => `${t.replace(/\n*$/, '\n')}\n| Spike | Value |\n| :--- | ---: |\n| Rows | 2 |\n| Columns | 2 |\n`,
  undo: (t, s) => {
    const first = s.saved?.['paragraph'];
    if (!first) throw new Error('Run edit paragraph first.');
    return replaceOnce(t, first.after, first.before);
  },
};

function replaceOnce(t: string, from: string, to: string): string {
  if (t.split(from).length !== 2) throw new Error(`Expected exactly one "${from.slice(0, 50)}" in the Doc.`);
  return t.replace(from, to);
}

async function edit(name: string): Promise<void> {
  const make = EDITS[name];
  if (!make) throw new Error(`No edit ${name}; one of ${Object.keys(EDITS).join(', ')}`);
  const s = loadState();
  const docs = new LiveDocs();
  const before = await docs.get(docId());
  const view = gdocViewOf(before, OPTIONS);
  const wanted = make(view.text, s);
  const restore = name === 'undo' ? s.saved!['paragraph']!.saved : undefined;
  let result;
  try {
    result = await writeGdoc(view, wanted, docs, { ...OPTIONS, ...(restore ? { restore } : {}) });
  } finally {
    await recordRefusals(`c2-${name}`, docs, before);
  }
  const after = docs.reads.at(-1)!;
  noteRevision(after);
  record(`c2-${name}-before`, before);
  record(`c2-${name}-batch`, docs.batches[0]);
  record(`c2-${name}-after`, after);
  const fresh = gdocViewOf(after, OPTIONS).text;
  console.log(`  Google accepted the batch (${docs.batches[0]?.requests.length} requests)`);
  console.log(`  read back equals writeGdoc's view: ${fresh === result.view.text}; equals the wanted text: ${fresh === wanted}`);
  if (fresh !== wanted) console.log(lineDiff(wanted, fresh));
  if (name === 'paragraph') {
    const line = (t: string) => t.split('\n').find((l) => l.startsWith('Most people') || l.startsWith('Few people'))!;
    s.saved = { ...s.saved, paragraph: { saved: result.saved, before: line(view.text), after: line(wanted) } };
    saveState({ ...loadState(), saved: s.saved });
  }
  await compareWithFake(`c2-${name}`, before, docs.batches[0]!, after);
}

async function stale(): Promise<void> {
  const s = loadState();
  const old = s.revisions?.[0];
  if (!old) throw new Error('No earlier revision noted.');
  const a = await call('POST', `${DOCS}/${docId()}:batchUpdate`, { requests: [{ insertText: { location: { index: 1 }, text: 'stale ' } }], writeControl: { requiredRevisionId: old } });
  record('d-stale-revision', { sentRevision: 'the revision read before the fill', status: a.status, answer: a.json });
  console.log(`  Google answered ${a.status}: ${scrub(JSON.stringify(a.json))}`);
}

function smallPng(): Buffer {
  const png = new PNG({ width: 240, height: 120 });
  for (let y = 0; y < 120; y++)
    for (let x = 0; x < 240; x++) {
      const i = (y * 240 + x) * 4;
      const band = Math.floor(x / 60);
      png.data[i] = [196, 64, 40, 230][band]!;
      png.data[i + 1] = [120, 140, 90, 180][band]!;
      png.data[i + 2] = [40, 200, 160, 60][band]!;
      png.data[i + 3] = 255;
    }
  return PNG.sync.write(png);
}

async function image(): Promise<void> {
  const s = loadState();
  const id = docId();
  // 1. Upload.
  const bytes = smallPng();
  const boundary = `spike${randomBytes(8).toString('hex')}`;
  const meta = JSON.stringify({ name: 'Draftsman spike picture.png', mimeType: 'image/png' });
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: image/png\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  const up = ok(await call('POST', `${UPLOAD}?uploadType=multipart&fields=id,name,mimeType`, new Uint8Array(body), { 'Content-Type': `multipart/related; boundary=${boundary}` }), 'upload');
  const fileId = String(up['id']);
  record('e1-upload', up);
  // 2. Anyone with the link can view.
  const perm = ok(await call('POST', `${DRIVE}/${fileId}/permissions?fields=id,type,role`, { type: 'anyone', role: 'reader' }), 'permission');
  record('e2-permission', perm);
  saveState({ ...s, imageFileId: fileId, permissionId: String(perm['id']) });
  // 3. Insert, trying the usual public addresses for a Drive file in turn.
  const candidates = [`https://drive.google.com/uc?export=view&id=${fileId}`, `https://lh3.googleusercontent.com/d/${fileId}`, `https://drive.google.com/thumbnail?id=${fileId}&sz=w1000`];
  const tries: unknown[] = [];
  for (const uri of candidates) {
    const doc = ok(await call('GET', `${DOCS}/${id}`), 'documents.get') as GoogleDocument;
    const a = await call('POST', `${DOCS}/${id}:batchUpdate`, {
      requests: [{ insertText: { endOfSegmentLocation: {}, text: '\n' } }, { insertInlineImage: { endOfSegmentLocation: {}, uri } }],
      writeControl: { requiredRevisionId: doc.revisionId },
    });
    tries.push({ uri, status: a.status, answer: a.json });
    console.log(`  insertInlineImage with ${uri}: ${a.status}`);
    if (a.status === 200) {
      saveState({ ...loadState(), imageUri: uri });
      break;
    }
  }
  record('e3-insert', tries);
  const after = ok(await call('GET', `${DOCS}/${id}`), 'documents.get') as GoogleDocument;
  record('e3-after', after);
  console.log('  Now run the unshare step to remove the permission (E4).');
}

async function unshare(): Promise<void> {
  const s = loadState();
  if (!s.imageFileId || !s.permissionId) throw new Error('Run the image step first.');
  const del = await call('DELETE', `${DRIVE}/${s.imageFileId}/permissions/${s.permissionId}`);
  record('e4-unshare', { status: del.status, answer: del.json });
  console.log(`  permission removed: ${del.status}`);
  const doc = ok(await call('GET', `${DOCS}/${docId()}`), 'documents.get') as GoogleDocument;
  record('e4-after', doc);
  for (const [oid, o] of Object.entries(doc.inlineObjects ?? {})) {
    const uri = o.inlineObjectProperties?.embeddedObject?.imageProperties?.contentUri;
    if (!uri) {
      console.log(`  ${oid}: no contentUri`);
      continue;
    }
    secrets.add(uri);
    const res = await fetch(uri);
    console.log(`  ${oid}: contentUri host ${new URL(uri).host}, fetch without sign-in: ${res.status} ${res.headers.get('content-type')}`);
  }
}

/** The index of each picture in the body. */
function pictures(doc: GoogleDocument): { index: number; id: string; link?: string }[] {
  const out: { index: number; id: string; link?: string }[] = [];
  for (const el of doc.body?.content ?? [])
    for (const e of el.paragraph?.elements ?? [])
      if (e.inlineObjectElement?.inlineObjectId)
        out.push({ index: e.startIndex ?? 0, id: e.inlineObjectElement.inlineObjectId, ...(e.inlineObjectElement.textStyle?.link?.url ? { link: e.inlineObjectElement.textStyle.link.url } : {}) });
  return out;
}

async function link(): Promise<void> {
  const id = docId();
  const doc = ok(await call('GET', `${DOCS}/${id}`), 'documents.get') as GoogleDocument;
  const pic = pictures(doc)[0];
  if (!pic) throw new Error('No picture in the Doc.');
  const url = 'https://example.com/draftsman-spike';
  const a = await call('POST', `${DOCS}/${id}:batchUpdate`, {
    requests: [{ updateTextStyle: { range: { startIndex: pic.index, endIndex: pic.index + 1 }, textStyle: { link: { url } }, fields: 'link' } }],
    writeControl: { requiredRevisionId: doc.revisionId },
  });
  record('f-link-batch', { status: a.status, answer: a.json });
  const after = ok(await call('GET', `${DOCS}/${id}`), 'documents.get') as GoogleDocument;
  record('f-link-after', after);
  console.log(`  batch ${a.status}; picture now: ${JSON.stringify(pictures(after)[0])}`);
  console.log(`  view: ${gdocViewOf(after, OPTIONS).text.split('\n').filter((l) => l.includes('gdoc:')).join(' / ')}`);
}

async function alt(): Promise<void> {
  const doc = ok(await call('GET', `${DOCS}/${docId()}`), 'documents.get') as GoogleDocument;
  record('g-alt-after', doc);
  for (const [oid, o] of Object.entries(doc.inlineObjects ?? {})) {
    const e = o.inlineObjectProperties?.embeddedObject;
    console.log(`  ${oid}: title ${JSON.stringify(e?.title)}, description ${JSON.stringify(e?.description)}`);
  }
  console.log(`  view: ${gdocViewOf(doc, OPTIONS).text.split('\n').filter((l) => l.includes('gdoc:')).join(' / ')}`);
}

async function lists(): Promise<void> {
  const id = docId();
  const find = (doc: GoogleDocument, text: string) => {
    const el = (doc.body?.content ?? []).find((e) => (e.paragraph?.elements ?? []).map((x) => x.textRun?.content ?? '').join('') === text);
    if (!el) throw new Error(`No paragraph ${JSON.stringify(text)}`);
    return { start: el.startIndex!, end: el.endIndex! };
  };
  const send = async (name: string, requests: unknown[]) => {
    const doc = ok(await call('GET', `${DOCS}/${id}`), 'documents.get') as GoogleDocument;
    const a = await call('POST', `${DOCS}/${id}:batchUpdate`, { requests, writeControl: { requiredRevisionId: doc.revisionId } });
    record(name, { requests, status: a.status, answer: a.json });
    console.log(`  ${name}: ${a.status}`);
    if (a.status !== 200) throw new Error(scrub(JSON.stringify(a.json)));
  };
  // The paragraphs: two numbered items, a nested item, a third numbered item.
  await send('h-1-text', [{ insertText: { endOfSegmentLocation: {}, text: '\nSpike one\nSpike two\n\tSpike nested\nSpike three' } }]);
  let doc = ok(await call('GET', `${DOCS}/${id}`), 'documents.get') as GoogleDocument;
  const one = find(doc, 'Spike one\n');
  const three = find(doc, 'Spike three\n');
  // All four as one numbered list; the tab makes the nested one level 1.
  await send('h-2-numbered', [{ createParagraphBullets: { range: { startIndex: one.start, endIndex: three.end }, bulletPreset: 'NUMBERED_DECIMAL_ALPHA_ROMAN' } }]);
  doc = ok(await call('GET', `${DOCS}/${id}`), 'documents.get') as GoogleDocument;
  const nested = find(doc, 'Spike nested\n');
  // The workaround: take the nested item off the numbered list and make it a one-item bulleted list, with one leading tab.
  await send('h-3-bulleted-nested', [
    { deleteParagraphBullets: { range: { startIndex: nested.start, endIndex: nested.end } } },
    { insertText: { location: { index: nested.start }, text: '\t' } },
    { createParagraphBullets: { range: { startIndex: nested.start, endIndex: nested.end + 1 }, bulletPreset: 'BULLET_DISC_CIRCLE_SQUARE' } },
  ]);
  doc = ok(await call('GET', `${DOCS}/${id}`), 'documents.get') as GoogleDocument;
  record('h-after', doc);
  for (const t of ['Spike one\n', 'Spike two\n', 'Spike nested\n', 'Spike three\n']) {
    const el = (doc.body?.content ?? []).find((e) => (e.paragraph?.elements ?? []).map((x) => x.textRun?.content ?? '').join('') === t)!;
    const b = el.paragraph?.bullet;
    const level = doc.lists?.[b?.listId ?? '']?.listProperties?.nestingLevels?.[b?.nestingLevel ?? 0];
    console.log(`  ${t.trim()}: list ${b?.listId}, level ${b?.nestingLevel ?? 0}, glyph ${level?.glyphType ?? level?.glyphSymbol}, indentStart ${JSON.stringify(el.paragraph?.paragraphStyle?.['indentStart'])}`);
  }
  const view = gdocViewOf(doc, OPTIONS).text.split('\n');
  console.log(`  view:\n${view.slice(view.findIndex((l) => l.includes('Spike one'))).map((l) => `    ${JSON.stringify(l)}`).join('\n')}`);
}

// ---------------------------------------------------------------------------

const [step, arg] = process.argv.slice(2);
const steps: Record<string, () => Promise<void>> = { pick, get, fill, edit: () => edit(arg ?? ''), stale, image, unshare, link, alt, lists };
const run = steps[step ?? ''];
if (!run) {
  console.error(`Usage: npx tsx scripts/spike-gdoc.ts <${Object.keys(steps).join('|')}> [edit name]`);
  process.exit(2);
}
run().catch((e: Error) => {
  console.error(`Failed: ${scrub(e.message)}`);
  process.exit(1);
});

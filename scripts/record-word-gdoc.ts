// Records what Google does with a Doc made from a Word file (#50): the Doc
// as Google reads it, then the writer taking its first table out and putting
// it back, each batch with the Doc before and after.
//
//   DRAFTSMAN_GOOGLE_CLIENT_ID=<client ID> npx tsx scripts/record-word-gdoc.ts
//
// It uploads demo/article.docx to Drive as a new Google Doc, records, and
// moves the Doc to the trash. The client secret and sign-in come from the
// keychain, as at run time. Tokens are never printed or written; every
// recording is scrubbed as the spike's are (scripts/spike-gdoc.ts): tokens,
// the git user's name and email, revision IDs (as short stand-ins) and
// picture addresses. Recordings go in test/fixtures/gdoc/recorded/.

import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { gdocViewOf, writeGdoc, type DocsBatch, type DocsClient, type GoogleDocument } from '../src/formats/index.js';
import { DRIVE_UPLOAD_URL, DRIVE_URL, Google, googleClient } from '../src/google.js';
import { liveHttp } from '../src/http.js';
import { keyLookup } from '../src/keys.js';

const ROOT = path.join(import.meta.dirname, '..');
const RECORDED = path.join(ROOT, 'test', 'fixtures', 'gdoc', 'recorded');
const options = { quoteStyles: ['HEADING_6' as const] };

const google = new Google({ http: liveHttp, keys: keyLookup(), client: googleClient(process.env, undefined, undefined) });
// The class keeps its one HTTP call private; this script needs it for an upload, a trash and nothing else.
const call = (method: 'POST' | 'PATCH', url: string, body?: unknown, raw?: { bytes: Uint8Array; contentType: string }) =>
  (google as unknown as { call: (m: string, u: string, b?: unknown, r?: unknown) => Promise<Record<string, unknown>> }).call(method, url, body, raw);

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
  for (const s of google.secrets) if (s.length >= 8) out = out.split(s).join('REDACTED');
  for (const p of personal) out = out.split(p).join('REDACTED');
  out = out.replace(/ya29\.[A-Za-z0-9._-]+/g, 'REDACTED').replace(/1\/\/[A-Za-z0-9._-]{20,}/g, 'REDACTED');
  const rev = (id: string) => `REV-${createHash('sha256').update(id).digest('hex').slice(0, 12)}`;
  out = out.replace(/"(revisionId|requiredRevisionId)": "([^"]+)"/g, (_m, k: string, id: string) => `"${k}": "${rev(id)}"`);
  out = out.replace(/"(contentUri|sourceUri)": "(https:\/\/[^/"]+)\/[^"]*"/g, '"$1": "$2/REDACTED"');
  return out;
}

function record(name: string, data: unknown): void {
  mkdirSync(RECORDED, { recursive: true });
  const file = path.join(RECORDED, `${name}.json`);
  writeFileSync(file, scrub(JSON.stringify(data, null, 2)) + '\n');
  console.log(`  recorded ${path.relative(ROOT, file)}`);
}

/** The Docs client, keeping each batch it sends. */
function recording(docs: DocsClient): DocsClient & { batches: DocsBatch[] } {
  const batches: DocsBatch[] = [];
  return { batches, get: (id) => docs.get(id), batchUpdate: (id, batch) => (batches.push(batch), docs.batchUpdate(id, batch)) };
}

async function uploadDocx(name: string): Promise<string> {
  const bytes = readFileSync(path.join(ROOT, 'demo', 'article.docx'));
  const b = `draftsman-${randomBytes(12).toString('hex')}`;
  const multipart = Buffer.concat([
    Buffer.from(`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, mimeType: 'application/vnd.google-apps.document' })}\r\n`),
    Buffer.from(`--${b}\r\nContent-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n`),
    bytes,
    Buffer.from(`\r\n--${b}--\r\n`),
  ]);
  const made = await call('POST', `${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id`, undefined, { bytes: multipart, contentType: `multipart/related; boundary=${b}` });
  return String(made['id']);
}

const id = await uploadDocx('Draftsman Word-file fixture');
console.log('Uploaded demo/article.docx as a Google Doc.');
try {
  const docs = recording(google.docs());
  const before: GoogleDocument = await docs.get(id);
  record('w-get', before);

  // w1: the first table taken out, a line of text in its place.
  const view = gdocViewOf(before, options);
  const lines = view.text.split('\n');
  const start = lines.findIndex((l) => l.startsWith('|'));
  let end = start;
  while (lines[end + 1]?.startsWith('|')) end++;
  const removedText = [...lines.slice(0, start), 'The table was here.', ...lines.slice(end + 1)].join('\n');
  const removed = await writeGdoc(view, removedText, docs, options);
  record('w1-remove-before', before);
  record('w1-remove-batch', docs.batches.at(-1));
  const afterRemove = await docs.get(id);
  record('w1-remove-after', afterRemove);
  record('w1-remove-saved', removed.saved);

  // w2: the table put back from what w1 saved.
  await writeGdoc(removed.view, view.text, docs, { ...options, restore: removed.saved });
  record('w2-restore-batch', docs.batches.at(-1));
  record('w2-restore-after', await docs.get(id));
} finally {
  await call('PATCH', `${DRIVE_URL}/${encodeURIComponent(id)}?fields=id`, { trashed: true });
  console.log('Moved the Doc to the trash.');
}

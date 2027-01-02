// Word files other programs make (other-word-files.ts): each goes through every
// job with the real tools, undo takes each step back, and LibreOffice opens the
// result and finds the same words. Files Draftsman can't use are refused with
// what to do about them, and are left as they were.

import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import { docxAdapter, docxPicture, readDocx } from '../src/formats/index.js';
import { createServer } from '../src/server.js';
import { fakeKeys, workspace } from './helpers.js';
import { macros, PICTURE, strict, WORKS } from './other-word-files.js';
import { loadRecording, replayHttp, type Recording } from './recordings.js';

const KEY = ['48151623', 'abcdef0123456789abcdef0123456789'].join('-');
const png = loadRecording('pixabay', 'image-lighthouse-820431');
const hit = (loadRecording('pixabay', 'search-lighthouse').response.body as { hits: { id: number; largeImageURL: string }[] }).hits[0]!;
// Made for this test, not live: the download answers the recorded PNG.
const extra: Recording[] = [{ ...png, request: { method: 'GET', url: hit.largeImageURL } }];

const view = async (file: string) => (await docxAdapter.read(file, process.cwd())).text;

async function setup(bytes: Buffer) {
  const ws = await workspace({ files: {} });
  const file = path.join(ws.dir, 'post.docx');
  await writeFile(file, bytes);
  const server = createServer({ env: {}, builtinGoogleClient: null, render: async () => PICTURE, cwd: ws.dir, cacheDir: ws.cacheDir, http: replayHttp([KEY], extra).http, keys: fakeKeys({ DRAFTSMAN_PIXABAY_KEY: KEY }) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: { path: 'post.docx', ...args } });
    expect(r.isError, `${name}: ${JSON.stringify(r.content)}`).toBeFalsy();
    return r.structuredContent as Record<string, unknown>;
  };
  return { dir: ws.dir, file, client, call };
}

/** Every relationship leads to a part, every id in the text to a relationship, and every part has a content type. */
async function holdsTogether(file: string): Promise<void> {
  const zip = await JSZip.loadAsync(await readFile(file));
  const rels = Object.keys(zip.files).find((n) => /^word\/_rels\/document\d*\.xml\.rels$/.test(n))!;
  const tags = [...(await zip.file(rels)!.async('string')).matchAll(/<(?:\w+:)?Relationship\s[^>]*>/g)].map((m) => m[0]);
  const value = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];
  for (const tag of tags.filter((t) => value(t, 'TargetMode') !== 'External')) {
    const target = value(tag, 'Target')!;
    expect(zip.file(target.startsWith('/') ? target.slice(1) : path.posix.join('word', target)), target).toBeTruthy();
  }
  const ids = tags.map((t) => value(t, 'Id'));
  expect(new Set(ids).size).toBe(ids.length);
  const text = await zip.file(rels.replace('_rels/', '').replace('.rels', ''))!.async('string');
  for (const m of text.matchAll(/\br:(?:embed|link|id)="([^"]+)"/g)) expect(ids).toContain(m[1]);
  const types = await zip.file('[Content_Types].xml')!.async('string');
  for (const m of types.matchAll(/PartName="\/([^"]*)"/g)) expect(zip.file(m[1]!), m[1]).toBeTruthy();
  for (const name of Object.keys(zip.files).filter((n) => !zip.files[n]!.dir && n !== '[Content_Types].xml')) {
    const typed = types.includes(`PartName="/${name}"`) || types.toLowerCase().includes(`extension="${name.split('.').pop()!.toLowerCase()}"`);
    expect(typed, `a content type for ${name}`).toBe(true);
  }
}

/** The view's words, without what markdown adds or a picture's place and name. */
const words = (text: string) =>
  text
    .split('\n')
    .filter((l) => !/^\|[ :|-]+\|$/.test(l))
    .map((l) => l.replace(/!\[([^\]]*)\]\(docx:[^)]*\)/g, '').replace(/[*_]/g, '').trim())
    .filter(Boolean);

const run = promisify(execFile);
const office = await run('soffice', ['--version'], { timeout: 60_000 }).then(
  () => true,
  () => false,
);
if (!office && process.env['DRAFTSMAN_REQUIRE_LIBREOFFICE']) throw new Error('LibreOffice is needed here, and soffice did not run.');

async function throughLibreOffice(file: string, dir: string): Promise<string> {
  const out = path.join(dir, 'resaved');
  await mkdir(out, { recursive: true });
  await run('soffice', [`-env:UserInstallation=file://${dir}/profile`, '--headless', '--convert-to', 'docx:MS Word 2007 XML', '--outdir', out, file], { timeout: 120_000 });
  return view(path.join(out, path.basename(file)));
}

describe.each(WORKS)('a Word file with the insides of: %s', (name, bytes) => {
  it('goes through every job, and back', { timeout: 300_000 }, async () => {
    const { dir, file, client, call } = await setup(await bytes());
    const original = await view(file);
    const styled = name !== 'Google Docs’ habits'; // Google Docs has no style for quotes.
    expect(original).toContain(`\n${styled ? '> ' : ''}A tower is a battery made of water.\n`);
    expect(original).toContain('| Power & pumps | 40% |');
    expect(original).toMatch(/- They keep pressure steady\.\n {4}- Even at night\./);
    const own = /\(docx:(word\/media\/image1\.\w+)\)/.exec(original)?.[1];
    if (own) expect((await docxPicture(file, `docx:${own}`))?.equals(PICTURE)).toBe(true);
    const states: string[] = [];
    const step = async (name: string, args: Record<string, unknown> = {}) => {
      states.push(await view(file));
      await call(name, args);
      await holdsTogether(file);
    };

    await call('search_images', { path: undefined, query: 'lighthouse', count: 5 });
    await call('check_license', { path: undefined, ref: `pixabay:${hit.id}` });
    const { slots } = (await call('find_slots')) as { slots: { line: number }[] };
    await step('place_image', { line: slots[0]!.line, ref: `pixabay:${hit.id}`, caption: 'A tower at dawn' });
    const { tables } = (await call('find_tables')) as { tables: { startLine: number }[] };
    await step('render_table', { line: tables[0]!.startLine, caption: 'What towers cost' });
    const { blockquotes } = (await call('find_blockquotes')) as { blockquotes: { startLine: number }[] };
    await step('render_pullquote', styled ? { line: blockquotes[0]!.startLine } : { quote: 'A tower is a battery made of water.' });
    const lines = (await view(file)).split('\n');
    const at = lines.findIndex((l) => l.startsWith('Last words')) + 1;
    await step('apply_change', { startLine: at, endLine: at, original: lines[at - 1]!, replacement: 'The **last** words.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n- One more\n- And another' });
    // Two figures out of order, as the writer left them.
    const before = await view(file);
    const caption = before.split('\n').findIndex((l) => l.startsWith('Figure 7.') || l.startsWith('Figure 3.')) + 1;
    if (caption) {
      const text = before.split('\n')[caption - 1]!;
      await step('apply_change', { startLine: caption, endLine: caption, original: text, replacement: text.replace(/Figure \d+/, 'Figure 9') });
      await step('renumber_figures');
    }

    const done = await view(file);
    expect(done).not.toContain('draftsman:pending');
    expect(done).not.toContain('Figure 9');
    expect(done).toContain('The **last** words.');
    expect(done).toContain('| 1 | 2 |');
    expect(done).toMatch(/- One more\n- And another/);
    const review = (await call('review_article', { checkLinks: false })) as { counts: Record<string, number> };
    expect(review.counts['placeholder']).toBeUndefined();
    const synced = path.join(dir, 'synced.docx');
    await copyFile(file, synced);
    await call('sync_panel', { path: 'synced.docx' });
    await holdsTogether(synced);
    expect(await view(synced)).toBe(done);
    if (office) expect(words(await throughLibreOffice(synced, dir))).toEqual(words(done));

    for (const state of states.reverse()) {
      await call('undo_change');
      await holdsTogether(file);
      expect(await view(file)).toBe(state);
    }
    expect(await view(file)).toBe(original);
    await client.close();
  });
});

describe('a Word file Draftsman does not use', () => {
  const fixture = (name: string) => readFile(path.join(import.meta.dirname, 'fixtures', 'docx', 'other', name));
  it.each([
    ['one with a password', () => fixture('password.docx'), /has a password.*save a copy without the password/],
    ['an old .doc renamed', () => fixture('old-doc-renamed.docx'), /is an old Word document \(\.doc\).*save it as a Word Document \(\.docx\)/],
    ['Strict Open XML', strict, /is saved as Strict Open XML.*Save As/],
    ['a .docm renamed', macros, /with macros \(\.docm\).*Rename it to \.docm/],
    ['no Word file at all', () => Buffer.from('hello'), /isn't a valid \.docx zip/],
  ])('%s is refused with what to do, and left alone', async (_, make, why) => {
    const bytes = await make();
    const { file, client } = await setup(bytes);
    for (const name of ['read_article', 'review_article', 'sync_panel']) {
      const r = await client.callTool({ name, arguments: { path: 'post.docx' } });
      expect(r.isError, name).toBe(true);
      expect((r.content as { text: string }[])[0]!.text).toMatch(why);
    }
    expect((await readFile(file)).equals(bytes)).toBe(true);
    await client.close();
  });

  it.each(['post.docm', 'post.doc', 'post.dotx', 'post.rtf', 'post.odt'])('%s is refused by its name, with what to save it as', async (name) => {
    const { client } = await setup(await macros());
    const r = await client.callTool({ name: 'read_article', arguments: { path: name } });
    await client.close();
    expect((r.content as { text: string }[])[0]!.text).toMatch(/save it as a Word Document \(\.docx\)/);
    await expect(readDocx(name, '/')).rejects.toThrow(/save it as a Word Document/);
  });
});

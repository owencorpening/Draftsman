// The same as table-pictures.test.ts for a Word file: its pictures that may be
// tables are listed, a typed table takes one's place as a real Word table, and
// undo brings the picture back, even after Word has saved the file without it.

import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import JSZip from 'jszip';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { docxAdapter } from '../src/formats/index.js';
import { createServer } from '../src/server.js';

const DEMO = 'demo/before-after/tables';
const FIGURE = await readFile('test/fixtures/sample-table.png');
const TYPED = [
  '| Cover | Depth | Moisture, day 1 | Moisture, day 3 | Days until dry |',
  '| --- | --- | ---: | ---: | ---: |',
  '| None | 0 cm | 38% | 14% | 2 |',
  '| Grass clippings | 3 cm | 41% | 22% | 3 |',
  '| Wood chips | 5 cm | 40% | 27% | 4 |',
  '| Straw | 8 cm | 42% | 31% | 5 |',
].join('\n');
const SMALL = '| a |\n|---|\n| 1 |';

interface Picture { line: number; picture: number; markdown: string; alt: string; file: string; exists: boolean; caption?: { line: number; text: string }; before: string }
interface Table { startLine: number; endLine: number; header: string[]; rows: string[][] }

function picture(shade: number): Buffer {
  const png = new PNG({ width: 40, height: 30 });
  png.data.fill(shade);
  return PNG.sync.write(png);
}

const view = async (file: string) => (await docxAdapter.read(file, process.cwd())).text;
const media = async (file: string) => Object.keys((await JSZip.loadAsync(await readFile(file))).files).filter((n) => /^word\/media\/./.test(n)).sort();
const part = async (file: string, name: string) => (await JSZip.loadAsync(await readFile(file))).file(name)!.async('nodebuffer');
async function edit(file: string, change: (zip: JSZip) => Promise<void>): Promise<void> {
  const zip = await JSZip.loadAsync(await readFile(file));
  await change(zip);
  await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }));
}
const editPart = (file: string, name: string, change: (xml: string) => string) =>
  edit(file, async (zip) => {
    const was = await zip.file(name)!.async('string');
    const now = change(was);
    expect(now).not.toBe(was);
    zip.file(name, now);
  });

async function setup(from = `${DEMO}/before.docx`) {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-word-pictures-'));
  const file = path.join(dir, 'post.docx');
  await copyFile(from, file);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({ cwd: dir, cacheDir: path.join(dir, '.cache'), env: {}, keys: async () => undefined, builtinGoogleClient: null, render: async () => FIGURE }).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  const raw = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: { path: 'post.docx', ...args } })) as { isError?: boolean; content: { type: string; text: string; data?: string }[]; structuredContent?: Record<string, unknown> };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await raw(name, args);
    if (r.isError) throw new Error(r.content[0]!.text);
    return r.structuredContent ?? (JSON.parse(r.content[0]!.text) as Record<string, unknown>);
  };
  /** The message of a refusal, which must leave the file as it was. */
  const refused = async (args: Record<string, unknown>) => {
    const before = await readFile(file);
    const r = await raw('picture_to_table', args);
    expect(r.isError, r.content[0]!.text).toBe(true);
    expect((await readFile(file)).equals(before)).toBe(true);
    return r.content[0]!.text;
  };
  const find = async () => (await call('find_tables')) as unknown as { tables: Table[]; pictures: Picture[]; picturesNote?: string };
  /** Puts `replacement` where the line that starts with `start` is. */
  const change = async (start: string, replacement: string) => {
    const lines = (await view(file)).split('\n');
    const at = lines.findIndex((l) => l.startsWith(start)) + 1;
    await call('apply_change', { startLine: at, endLine: at, original: lines[at - 1]!, replacement });
  };
  return { dir, file, raw, call, refused, find, change };
}

/** What Word does with a picture the text no longer shows: the next save leaves it out, with its relationship. */
const savedByWord = (file: string, name: string) =>
  edit(file, async (zip) => {
    zip.remove(name);
    const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
    zip.file('word/_rels/document.xml.rels', rels.replace(new RegExp(`<Relationship\\b[^>]*Target="${name.replace('word/', '')}"[^>]*/>`), ''));
  });

describe('pictures in a Word file that may be tables', () => {
  it('lists the demo’s screenshot with what view_picture needs, and no longer says it wasn’t checked', async () => {
    const { find, raw, file } = await setup();
    const r = await find();
    expect(r.tables).toHaveLength(1);
    expect(r.pictures).toHaveLength(1);
    const [p] = r.pictures;
    expect(p).toMatchObject({ picture: 1, alt: '', exists: true, before: 'This is the picture the members passed around at the time:' });
    expect(p!.file).toMatch(/^docx:word\/media\//);
    expect(p!.markdown).toBe(`![](${p!.file})`);
    expect(r.picturesNote).toMatch(/may be a table.*can’t see/s);
    const seen = await raw('view_picture', { line: p!.line, picture: p!.picture });
    expect(seen.structuredContent).toMatchObject({ shown: true });
    expect(Buffer.from(seen.content.find((c) => c.type === 'image')!.data!, 'base64').equals(await part(file, p!.file.slice('docx:'.length)))).toBe(true);
  });

  it('leaves out what Draftsman placed or made, and lists the user’s own even when Draftsman put it in the file', async () => {
    const { dir, find, change } = await setup();
    await mkdir(path.join(dir, 'images'));
    await writeFile(path.join(dir, 'images', 'placed.png'), picture(40));
    await writeFile(path.join(dir, 'images', 'placed.provenance.json'), '{"kind":"image"}');
    await writeFile(path.join(dir, 'images', 'lost-table.png'), picture(80));
    await writeFile(path.join(dir, 'own.png'), picture(120));
    await change('This is the picture', '![placed](images/placed.png)\n\n![a figure](images/lost-table.png)\n\n*Figure 1. Its record is gone.*\n\n![own](own.png)');
    expect((await find()).pictures.map((p) => p.alt)).toEqual(['own', '']);
  });

  it('agrees with review_article on which pictures have no known source, but still lists a credited one', async () => {
    const { find, call, change } = await setup();
    const unknown = async () => ((await call('review_article', { checkLinks: false }))['findings'] as { line: number; kind: string }[]).filter((f) => f.kind === 'source-unknown').map((f) => f.line);
    const [p] = (await find()).pictures;
    expect(await unknown()).toEqual([p!.line]);
    await change('![](', `${p!.markdown}\n\nSource: State water board`);
    expect(await unknown()).toEqual([]);
    expect((await find()).pictures).toHaveLength(1);
  });
});

describe('picture_to_table in a Word file', () => {
  it('makes a real Word table of the demo’s screenshot, render_table makes it a figure, and undo goes all the way back', { timeout: 180_000 }, async (t) => {
    const { dir, file, call, find } = await setup();
    const before = { text: await view(file), media: await media(file) };
    const [p] = (await find()).pictures;
    const r = await call('picture_to_table', { line: p!.line, picture: p!.markdown, table: TYPED });
    expect(r).toMatchObject({ startLine: p!.line, endLine: p!.line + 5, rows: 4, columns: 5, unread: [], picture: p!.file, undoable: 1 });

    const found = await find();
    expect(found.pictures).toEqual([]);
    expect(found.tables).toHaveLength(2);
    expect(found.tables[1]).toMatchObject({ startLine: r['startLine'], endLine: r['endLine'] });
    expect(found.tables[1]!.rows).toEqual(found.tables[0]!.rows);
    expect((await part(file, 'word/document.xml')).toString().match(/<w:tbl>/g)).toHaveLength(2);
    // The writer's own picture leaves the text, not the file.
    expect(await media(file)).toEqual(before.media);

    const office = await soffice();
    if (!office && process.env.DRAFTSMAN_REQUIRE_LIBREOFFICE) throw new Error('LibreOffice is required for this test (DRAFTSMAN_REQUIRE_LIBREOFFICE) but not installed.');
    if (office) {
      const out = path.join(dir, 'libreoffice');
      await promisify(execFile)(office, [`-env:UserInstallation=file://${path.join(dir, 'profile')}`, '--headless', '--convert-to', 'docx:MS Word 2007 XML', '--outdir', out, file], { timeout: 120_000 });
      // It writes out "left" where the file says nothing, in the writer's own table too.
      expect((await view(path.join(out, 'post.docx'))).replaceAll(':---', '---')).toBe(await view(file));
    } else t.annotate('LibreOffice is not installed, so it was not asked to open the file.');

    const typed = await view(file);
    await call('render_table', { line: r['startLine'], caption: 'Soil moisture by cover' });
    expect(await view(file)).toContain('Figure 1. Soil moisture by cover.');
    expect((await find()).tables).toHaveLength(1);
    await call('undo_change');
    expect(await view(file)).toBe(typed);
    expect(await call('undo_change')).toMatchObject({ tool: 'picture_to_table', note: expect.stringMatching(/picture is back/) as string });
    expect({ text: await view(file), media: await media(file) }).toEqual(before);
  });

  it('brings the picture back after Word has saved the file without it, even if its name went to another picture', async () => {
    for (const reuse of [false, true]) {
      const { file, call, find, raw } = await setup();
      const [p] = (await find()).pictures;
      const name = p!.file.slice('docx:'.length);
      const bytes = await part(file, name);
      await call('picture_to_table', { line: p!.line, picture: p!.markdown, table: TYPED });
      await savedByWord(file, name);
      if (reuse) await edit(file, async (zip) => void zip.file(name, picture(7)));
      expect(await media(file)).toEqual(reuse ? [name] : []);
      await call('undo_change');
      const [back] = (await find()).pictures;
      expect(back!.line).toBe(p!.line);
      expect((await part(file, back!.file.slice('docx:'.length))).equals(bytes)).toBe(true);
      expect((await raw('view_picture', { line: back!.line })).structuredContent).toMatchObject({ shown: true });
      if (reuse) expect((await part(file, name)).equals(picture(7))).toBe(true);
    }
  });

  it('takes a wide table with empty and unreadable cells, and refuses one with a cell too many or too few', async () => {
    const { refused, call, find } = await setup();
    const row = (f: (i: number) => string, n = 14) => `| ${Array.from({ length: n }, (_, i) => f(i)).join(' | ')} |`;
    const wide = (rows: string[]) => [row((i) => `Month ${i}`), row(() => '---:'), ...rows].join('\n');
    const [p] = (await find()).pictures;
    const at = { line: p!.line, picture: p!.markdown };
    expect(await refused({ ...at, table: wide([row(String), row(String, 13)]) })).toMatch(/Row 2 has 13 cells and the header has 14/);
    expect(await refused({ ...at, table: wide([row(String, 15)]) })).toMatch(/Row 1 has 15 cells and the header has 14/);
    const cell = (i: number) => (i === 3 ? '' : i === 5 ? '4[?]' : i === 6 ? 'a \\| b' : String(i));
    const r = await call('picture_to_table', { ...at, table: wide([row(String), row(cell)]) });
    expect(r).toMatchObject({ rows: 2, columns: 14, unread: [{ row: 2, column: 'Month 5' }] });
    const table = (await find()).tables.at(-1)!;
    expect(table.startLine).toBe(r['startLine']);
    expect(table.header).toEqual(Array.from({ length: 14 }, (_, i) => `Month ${i}`));
    expect(table.rows[0]).toEqual(Array.from({ length: 14 }, (_, i) => String(i)));
    expect(table.rows[1]![3]).toBe('');
    expect(table.rows[1]![5]!.replace(/\\/g, '')).toBe('4[?]');
    expect(table.rows[1]![6]!.replace(/\\/g, '')).toBe('a | b');
  });

  it('refuses a picture in a sentence, one with text after a line break in its paragraph, and one that isn’t there', async () => {
    const { refused, find, file } = await setup();
    const [p] = (await find()).pictures;
    expect(await refused({ line: p!.line, picture: '![](docx:word/media/other.png)', table: SMALL })).toMatch(/doesn't have that picture/);
    const beside = (extra: string) => editPart(file, 'word/document.xml', (xml) => xml.replace('</w:drawing></w:r>', `</w:drawing></w:r>${extra}`));
    await beside('<w:r><w:br/></w:r><w:r><w:t>The beds in June.</w:t></w:r>');
    const [broken] = (await find()).pictures;
    expect(await refused({ line: broken!.line, picture: broken!.markdown, table: SMALL })).toMatch(/Nothing was changed/);
    await beside('<w:r><w:t xml:space="preserve"> as you see.</w:t></w:r>');
    const [inline] = (await find()).pictures;
    expect(await refused({ line: inline!.line, picture: inline!.markdown, table: SMALL })).toMatch(/more on it than the picture/);
  });

  it('keeps an empty paragraph between the new table and one right beside it, so Word doesn’t join them', async () => {
    const { find, call, file } = await setup();
    const lines = (await view(file)).split('\n');
    const { tables, pictures } = await find();
    // Take out what stands between the first table and the picture.
    const from = tables[0]!.endLine + 1;
    const to = pictures[0]!.line - 2;
    await call('apply_change', { startLine: from + 1, endLine: to, original: lines.slice(from, to).join('\n'), replacement: '' });
    const [p] = (await find()).pictures;
    const before = await view(file);
    await call('picture_to_table', { line: p!.line, picture: p!.markdown, table: SMALL });
    expect((await find()).tables).toHaveLength(2);
    expect((await part(file, 'word/document.xml')).toString()).not.toMatch(/<\/w:tbl>\s*<w:tbl>/);
    await call('undo_change');
    expect(await view(file)).toBe(before);
  });
});

async function soffice(): Promise<string | undefined> {
  for (const name of ['soffice', 'libreoffice']) {
    if (await promisify(execFile)(name, ['--version'], { timeout: 60_000 }).then(() => true, () => false)) return name;
  }
  return undefined;
}

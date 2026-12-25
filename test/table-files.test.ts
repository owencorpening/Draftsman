// save_table: a table's data as CSV or Excel beside the article.

import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import { docxAdapter } from '../src/formats/index.js';
import { createServer } from '../src/server.js';
import { couldRun, numberCell, TableFiles, toCsv, toXlsx } from '../src/table-files.js';
import { workspace } from './helpers.js';
import { loadRecording } from './recordings.js';

const TABLE = ['| Region | Change | Note |', '| :--- | ---: | --- |', '| **North** basin | -12% | dry, "very" |', '| São Paulo | -4 | =1+1 |'].join('\n');
const ARTICLE = ['# Storage', '', TABLE, '', 'After.', ''].join('\n');
const CSV = '\uFEFFRegion,Change,Note\r\nNorth basin,-12%,"dry, ""very"""\r\nSão Paulo,-4,\'=1+1\r\n';
const PNG = Buffer.from(loadRecording('pixabay', 'image-lighthouse-820431').response.bodyBase64!, 'base64');

async function setup(article = ARTICLE) {
  const ws = await workspace({ article });
  const server = createServer({ cwd: ws.dir, cacheDir: ws.cacheDir, env: {}, builtinGoogleClient: null, render: async () => PNG });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  const raw = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: { path: 'post.md', ...args } });
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await raw(name, args);
    expect(r.isError, `${name}: ${JSON.stringify(r.content)}`).toBeFalsy();
    return r.structuredContent as Record<string, unknown>;
  };
  const fails = async (args: Record<string, unknown>) => {
    const before = (await readdir(ws.dir)).sort();
    const r = await raw('save_table', args);
    expect(r.isError, 'save_table should fail').toBe(true);
    expect((await readdir(ws.dir)).sort()).toEqual(before);
    return (r.content as { text: string }[])[0]!.text;
  };
  const read = (name: string) => readFile(path.join(ws.dir, name), 'utf8');
  return { ...ws, call, fails, read };
}

describe('CSV', () => {
  it('quotes what needs it, and starts with the mark Excel needs to read UTF-8', () => {
    expect(toCsv([['a', 'b'], ['x,y', 'say "hi"'], ['', 'é']])).toBe('\uFEFFa,b\r\n"x,y","say ""hi"""\r\n,é\r\n');
  });

  it('stops formulas and leaves numbers and dashes alone', () => {
    for (const bad of ['=1+1', '+SUM(A1)', '-SUM(A1)', '@SUM(A1)', '-2+3', "-2+cmd|' /C calc'!A0", '＝1+1', '- n/a', '@name', "+1,2'!A1", '-5(1)']) expect(couldRun(bad), bad).toBe(true);
    for (const fine of ['-12', '-1,240.50', '-12%', '+3%', '-$5', '-5 €', '-.5', '-1.2e-5', '-12 kg', '-5 °C', '-', '--', '−12%', 'a=b', '', '1-2']) expect(couldRun(fine), fine).toBe(false);
  });
});

describe('Excel', () => {
  it('takes for a number only what plainly is one, shown as the article shows it', () => {
    expect(numberCell('1,240')).toEqual({ value: 1240, format: '#,##0' });
    expect(numberCell('-12.50')).toEqual({ value: -12.5, format: '0.00' });
    expect(numberCell('−7%')).toEqual({ value: -0.07, format: '0%' });
    for (const text of ['007', '1,24', '0,125', '12 kg', '$5', '1.2.3', '', '1234567890123456', '2026-12-24', '+3']) expect(numberCell(text), text).toBeUndefined();
  });

  it('is a workbook with text as text, no formulas, and a header row', async () => {
    const zip = await JSZip.loadAsync(await toXlsx([['H & 1', '2011'], ['=1+1', '1,240'], ['a_x000D_b\u0001', '-5%']]));
    const sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    expect(sheet).not.toContain('<f>');
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">H &amp; 1</t></is></c><c r="B1" s="1" t="inlineStr">');
    expect(sheet).toContain('<t xml:space="preserve">=1+1</t>');
    expect(sheet).toContain('<c r="B2" s="2"><v>1240</v></c>');
    expect(sheet).toContain('a_x005F_x000D_b<');
    expect(sheet).toContain('<c r="B3" s="3"><v>-0.05</v></c>');
    expect(await zip.file('xl/styles.xml')!.async('string')).toContain('formatCode="#,##0"');
  });

  it('names columns past Z, and refuses a cell longer than Excel holds', async () => {
    const zip = await JSZip.loadAsync(await toXlsx([Array.from({ length: 28 }, (_, i) => `c${i}`)]));
    expect(await zip.file('xl/worksheets/sheet1.xml')!.async('string')).toMatch(/r="Z1".*r="AA1".*r="AB1"/);
    await expect(toXlsx([['a'], ['x'.repeat(32_768)]])).rejects.toThrow(/Save the table as CSV/);
  });
});

describe('save_table', () => {
  it('writes the table beside the article and doesn’t change the article', async () => {
    const { call, read, dir } = await setup();
    const r = await call('save_table', { line: 5 });
    expect(r).toMatchObject({ file: path.join(dir, 'post-table.csv'), format: 'csv', from: 'table', rows: 2, columns: 3, apostrophes: ['=1+1'], overwritten: false, linked: false });
    expect(await read('post-table.csv')).toBe(CSV);
    expect(await read('post.md')).toBe(ARTICLE);
    expect(r).not.toHaveProperty('undoable');
  });

  it('never writes over a file unless asked', async () => {
    const { call, fails, read, dir } = await setup();
    await writeFile(path.join(dir, 'post-table.csv'), 'mine');
    expect((await call('save_table', { line: 3 })).file).toBe(path.join(dir, 'post-table-2.csv'));
    expect(await fails({ line: 3, file: 'post-table.csv' })).toMatch(/already exists/);
    expect(await fails({ line: 3, overwrite: true })).toMatch(/name it in `file`/);
    expect(await read('post-table.csv')).toBe('mine');
    expect(await call('save_table', { line: 3, file: 'post-table.csv', overwrite: true })).toMatchObject({ overwritten: true });
    expect(await read('post-table.csv')).toBe(CSV);
    await mkdir(path.join(dir, 'folder.csv'));
    expect(await fails({ line: 3, file: 'folder.csv', overwrite: true })).toMatch(/isn't an ordinary file/);
  });

  it('takes a name only: no folder, no other kind of file', async () => {
    const { fails, call } = await setup();
    for (const file of ['../x.csv', '/tmp/x.csv', 'a\\b.csv', '.x.csv', 'C:x.csv']) expect(await fails({ line: 3, file }), file).toMatch(/without a folder/);
    expect(await fails({ line: 3, file: 'post.md', overwrite: true })).toMatch(/should end in \.csv/);
    expect(await fails({ line: 3, file: 'x.csv', format: 'xlsx' })).toMatch(/should end in \.xlsx/);
    expect((await call('save_table', { line: 3, file: 'Data (1).XLSX' })).format).toBe('xlsx');
  });

  it.skipIf(process.platform === 'win32')('stays inside the working folder, links to folders included', async () => {
    const { fails, dir } = await setup();
    const outside = await mkdtemp(path.join(tmpdir(), 'draftsman-out-'));
    await writeFile(path.join(outside, 'post.md'), ARTICLE);
    await symlink(outside, path.join(dir, 'sub'));
    expect(await fails({ path: path.join(outside, 'post.md'), line: 3 })).toMatch(/outside the working folder/);
    expect(await fails({ path: 'sub/post.md', line: 3 })).toMatch(/outside the working folder/);
    expect(await readdir(outside)).toEqual(['post.md']);
    // A link standing where the file would go is replaced, not followed.
    await writeFile(path.join(outside, 'target.csv'), 'mine');
    await symlink(path.join(outside, 'target.csv'), path.join(dir, 'x.csv'));
    expect(await fails({ line: 3, file: 'x.csv', overwrite: true })).toMatch(/isn't an ordinary file/);
    expect(await readFile(path.join(outside, 'target.csv'), 'utf8')).toBe('mine');
  });

  it('works from a figure’s image or caption, and links it if asked, as one change to undo', async () => {
    const { call, read, dir } = await setup();
    await call('render_table', { line: 3, caption: 'Storage by region' });
    const figure = await read('post.md');
    const at = figure.split('\n').findIndex((l) => l.startsWith('![')) + 1;
    expect(await call('save_table', { line: at })).toMatchObject({ from: 'figure', linked: false });
    expect(await read('storage-by-region-table.csv')).toBe(CSV);
    expect(await read('post.md')).toBe(figure);

    const r = await call('save_table', { line: at + 2, format: 'xlsx', link: true });
    expect(r).toMatchObject({ from: 'figure', linked: true, undoable: 2 });
    const line = (await read('post.md')).split('\n')[at - 1]!;
    expect(line).toBe(`[${figure.split('\n')[at - 1]}](storage-by-region-table.xlsx)`);
    expect(await call('review_article', { checkLinks: false })).toMatchObject({ findings: [] });
    expect(await call('undo_change', {})).toMatchObject({ tool: 'save_table', note: expect.stringMatching(/still beside the article/) });
    expect(await read('post.md')).toBe(figure);
    expect(existsSync(path.join(dir, 'storage-by-region-table.xlsx'))).toBe(true);
  });

  it('puts the file’s link where the Sheet’s was, and says so', async () => {
    const { call, read, dir } = await setup();
    await call('render_table', { line: 3, caption: 'Storage' });
    const sheet = 'https://docs.google.com/spreadsheets/d/x/edit';
    const text = (await read('post.md')).replace(/^(!\[.*)\.\](\(.*\))$/m, `See [$1; the data is in the linked sheet.]$2](${sheet}) here`);
    expect(text).toContain(sheet);
    await writeFile(path.join(dir, 'post.md'), text);
    expect(await call('save_table', { line: 3, file: 'my data #1 (é).csv', link: true })).toMatchObject({ replacedLink: sheet });
    const line = (await read('post.md')).split('\n')[2]!;
    expect(line).toMatch(/^See \[!\[.*; the data is in the linked file\.\]\(images\/storage-table\.png\)\]\(my%20data%20%231%20%28%C3%A9%29\.csv\) here$/);
    expect(await call('review_article', { checkLinks: false })).toMatchObject({ findings: [] });
  });

  it('says when it can’t: no table, a figure whose data is gone, or a link from a table that isn’t a figure', async () => {
    const { call, fails, dir } = await setup();
    expect(await fails({ line: 1 })).toMatch(/no table or table figure at line 1/);
    expect(await fails({ line: 3, link: true })).toMatch(/render_table first/);
    await call('render_table', { line: 3, caption: 'Storage' });
    const provenance = path.join(dir, 'images', 'storage-table.provenance.json');
    await writeFile(provenance, '{"kind":"table","table":{"header":["a"],"rows":"?"}}');
    expect(await fails({ line: 3 })).toMatch(/isn't available, so it can't be saved/);
    await rm(provenance);
    expect(await fails({ line: 3 })).toMatch(/isn't available, so it can't be saved/);
  });

  it('leaves no new file, and puts a replaced one back, when the article can’t be written', async () => {
    const { call, dir } = await setup();
    await call('render_table', { line: 3, caption: 'Storage' });
    const { Articles } = await import('../src/articles.js');
    const articles = new Articles(dir);
    articles.write = async () => {
      throw new Error('the file is open');
    };
    const files = new TableFiles({ cwd: dir, articles, imagesFolder: 'images' });
    await writeFile(path.join(dir, 'old.csv'), 'old');
    const before = (await readdir(dir)).sort();
    await expect(files.save({ path: 'post.md', line: 3, link: true })).rejects.toThrow(/is open/);
    await expect(files.save({ path: 'post.md', line: 3, link: true, file: 'old.csv', overwrite: true })).rejects.toThrow(/is open/);
    expect((await readdir(dir)).sort()).toEqual(before);
    expect(await readFile(path.join(dir, 'old.csv'), 'utf8')).toBe('old');
  });

  it('works on a Word file: its table, then its figure, linked and undone', async () => {
    const { call, dir } = await setup();
    await copyFile('test/fixtures/docx/demo.docx', path.join(dir, 'post.docx'));
    const view = async () => (await docxAdapter.read(path.join(dir, 'post.docx'), dir)).text;
    const { tables } = (await call('find_tables', { path: 'post.docx' })) as { tables: { startLine: number; rows: unknown[] }[] };
    const before = await view();
    const fromTable = await call('save_table', { path: 'post.docx', line: tables[0]!.startLine });
    expect(await view()).toBe(before);
    await call('render_table', { path: 'post.docx', line: tables[0]!.startLine, caption: 'Operators' });
    const figure = await view();
    const line = figure.split('\n').findIndex((l) => l.includes('docx:word/media/draftsman-')) + 1;
    const r = await call('save_table', { path: 'post.docx', line, link: true });
    expect(r).toMatchObject({ from: 'figure', rows: tables[0]!.rows.length, linked: true });
    expect(await readFile(r.file as string)).toEqual(await readFile(fromTable.file as string));
    expect((await view()).split('\n')[line - 1]).toMatch(/\]\(operators-table\.csv\)$/);
    await call('undo_change', { path: 'post.docx' });
    expect(await view()).toBe(figure);
  });
});

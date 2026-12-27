// Whose data a table figure shows (#101): render_table's source,
// set_table_source on a figure already there, and what the other tools do with
// the line. The tables are the ones in demo/before-after/tables. A Google Doc
// is in test/gdoc-jobs.test.ts.

import { copyFile, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';

import { renumberFigures } from '../src/figures.js';
import { docxAdapter } from '../src/formats/index.js';
import { createServer } from '../src/server.js';
import { dataSource, sourceLine } from '../src/table-source.js';
import { workspace } from './helpers.js';
import { loadRecording } from './recordings.js';

const DEMO = path.resolve('demo/before-after/tables');
// A real picture: the Word writer reads its size.
const PNG = Buffer.from(loadRecording('pixabay', 'image-lighthouse-820431').response.bodyBase64!, 'base64');

async function start(name: 'before.md' | 'before.docx') {
  const { dir } = await workspace();
  const file = path.join(dir, name);
  await copyFile(path.join(DEMO, name), file);
  await copyFile(path.join(DEMO, 'mulch-screenshot.png'), path.join(dir, 'mulch-screenshot.png'));
  let drawn = 0;
  const server = createServer({ cwd: dir, cacheDir: path.join(dir, '.cache'), env: {}, builtinGoogleClient: null, render: async () => (drawn++, PNG) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  const raw = (tool: string, args: Record<string, unknown> = {}) => client.callTool({ name: tool, arguments: { path: name, ...args } });
  const call = async (tool: string, args?: Record<string, unknown>) => {
    const r = await raw(tool, args);
    expect(r.isError, `${tool}: ${JSON.stringify(r.content)}`).toBeFalsy();
    return r.structuredContent as Record<string, unknown>;
  };
  const fails = async (tool: string, args: Record<string, unknown>) => {
    const r = await raw(tool, args);
    expect(r.isError, `${tool} should fail`).toBe(true);
    return (r.content as { text: string }[])[0]!.text;
  };
  const text = async () => (name === 'before.md' ? await readFile(file, 'utf8') : (await docxAdapter.read(file, dir)).text);
  const lineOf = async (start: string) => (await text()).split('\n').findIndex((l) => l.startsWith(start)) + 1;
  const suggestions = async () => (await call('review_article', { checkLinks: false }))['suggestions'];
  const render = async (more: Record<string, unknown> = {}) => call('render_table', { line: await lineOf('| Cover'), caption: 'Days until each bed was dry', ...more });
  return { dir, file, call, fails, text, lineOf, suggestions, render, drawn: () => drawn };
}

const CAPTION = '*Figure 1. Days until each bed was dry.*';
const AWKWARD = { source: 'R&D <lab> *notes* [draft] a_b | Figure 7', sourceLink: 'https://example.org/a_(b) c?x=*1*&y=2' };
const AWKWARD_LINE = '*Source: [R&D \\<lab\\> \\*notes\\* \\[draft\\] a\\_b \\| Figure 7](https://example.org/a_%28b%29%20c?x=%2A1%2A&y=2)*';

describe('the source line', () => {
  it('is written like a photo credit, with or without a link', () => {
    expect(sourceLine(dataSource('Garden club', undefined)!)).toBe('*Source: Garden club*');
    expect(sourceLine(dataSource(' Source: Garden club ', 'https://example.org/data')!)).toBe('*Source: [Garden club](https://example.org/data)*');
    expect(sourceLine(dataSource(AWKWARD.source, AWKWARD.sourceLink)!)).toBe(AWKWARD_LINE);
    expect(dataSource(undefined, undefined)).toBeNull();
  });

  it('refuses a link with no name, two lines, and an address that isn’t on the web', () => {
    expect(() => dataSource(undefined, 'https://example.org')).toThrow(/A link alone isn’t enough/);
    expect(() => dataSource('a\nb', undefined)).toThrow(/one line/);
    expect(() => dataSource('a', 'example.org/data')).toThrow(/isn’t a web address/);
    expect(() => dataSource('a', 'javascript:alert(1)')).toThrow(/must be a web address/);
  });
});

describe.each(['before.md', 'before.docx'] as const)('%s', (name) => {
  it('has no source line unless one is given, and the review suggests one without calling it a problem', async () => {
    const s = await start(name);
    const r = await s.render();
    expect(r['source']).toBeNull();
    expect(await s.text()).not.toContain('Source:');
    const review = await s.call('review_article', { checkLinks: false });
    expect(review['suggestions']).toEqual([{ line: await s.lineOf('![Table'), message: expect.stringMatching(/where its numbers come from/), fix: 'set_table_source' }]);
    const figure = (review['suggestions'] as { line: number }[])[0]!.line;
    expect((review['findings'] as { line: number }[]).filter((f) => f.line === figure)).toEqual([]);
  });

  it('gets the source under the caption, and the review is content', async () => {
    const s = await start(name);
    await s.render({ source: 'Garden club' });
    expect(await s.text()).toContain(`${CAPTION}\n\n*Source: Garden club*\n\nA moisture meter`);
    expect(await s.suggestions()).toEqual([]);
  });

  it('keeps awkward characters and a link, and one undo brings the table back', async () => {
    const s = await start(name);
    const before = await s.text();
    await s.render(AWKWARD);
    const written = (await s.text()).split('\n').find((l) => l.startsWith('*Source:'))!;
    // Word's view doesn't escape "|", which means nothing there.
    expect(written.replace(' | ', ' \\| ')).toBe(AWKWARD_LINE);
    await s.call('undo_change');
    expect(await s.text()).toBe(before);
  });

  it('takes a source later without drawing the image again, as one change to undo', async () => {
    const s = await start(name);
    await s.render();
    const before = await s.text();
    const image = path.join(s.dir, 'images', (await readdir(path.join(s.dir, 'images'))).find((f) => f.endsWith('.png'))!);
    const { mtimeMs } = await stat(image);

    const r = await s.call('set_table_source', { line: await s.lineOf('*Figure 1.'), source: 'Garden club' });
    expect((await s.text()).split('\n')[(r['line'] as number) - 1]).toBe('*Source: Garden club*');
    expect(await s.text()).toBe(before.replace(CAPTION, `${CAPTION}\n\n*Source: Garden club*`));
    expect([s.drawn(), (await stat(image)).mtimeMs]).toEqual([1, mtimeMs]);

    // From the image's line this time, in place of the first.
    const again = await s.call('set_table_source', { line: await s.lineOf('![Table'), ...AWKWARD });
    expect(again['replaced']).toBe('*Source: Garden club*');
    expect((await s.text()).match(/Source:/g)).toHaveLength(1);
    await s.call('undo_change');
    expect(await s.text()).toContain('*Source: Garden club*');
    await s.call('undo_change');
    expect(await s.text()).toBe(before);
  });

  it('is left alone, and not suggested again, when the user says it needs no source', async () => {
    const s = await start(name);
    await s.render();
    const before = await s.text();
    expect(await s.call('set_table_source', { line: await s.lineOf('*Figure 1.'), none: true })).toMatchObject({ source: null });
    expect(await s.text()).toBe(before);
    expect(await s.suggestions()).toEqual([]);
    // A source after all.
    await s.call('set_table_source', { line: await s.lineOf('*Figure 1.'), source: 'Garden club' });
    expect(await s.fails('set_table_source', { line: await s.lineOf('*Figure 1.'), none: true })).toMatch(/already names a source, on line \d+: \*Source: Garden club\*/);
  });

  it('keeps the line when the figures are renumbered or the data is saved', async () => {
    const s = await start(name);
    await s.render(AWKWARD);
    const line = (await s.text()).split('\n').find((l) => l.startsWith('*Source:'))!;
    expect((await s.call('renumber_figures'))['problems']).toEqual([]);
    const saved = await s.call('save_table', { line: await s.lineOf('*Source:'), link: true });
    expect(saved).toMatchObject({ from: 'figure', rows: 4, columns: 5, linked: true });
    expect(await s.text()).toContain(`${CAPTION}\n\n${line}\n`);
  });
});

describe('set_table_source', () => {
  it('refuses a line that isn’t a table figure, and asks for a source or none, not both', async () => {
    const s = await start('before.md');
    expect(await s.fails('set_table_source', { line: 1, source: 'x' })).toMatch(/no table figure made by Draftsman at line 1/);
    expect(await s.fails('set_table_source', { line: await s.lineOf('![]'), source: 'x' })).toMatch(/no table figure made by Draftsman/);
    await s.render();
    const line = await s.lineOf('*Figure 1.');
    expect(await s.fails('set_table_source', { line })).toMatch(/Give either the source, or none/);
    expect(await s.fails('set_table_source', { line, source: 'x', none: true })).toMatch(/Give either the source, or none/);
  });
});

describe('the other tools', () => {
  it('export_article gives the source as the image’s credit, in the page, the copy and the list', async () => {
    const s = await start('before.md');
    await s.render({ source: 'Garden club, Figure 7', sourceLink: 'https://example.org/data' });
    const r = await s.call('export_article');
    expect((r['images'] as { caption: string; credit: string }[])[0]).toMatchObject({ caption: 'Figure 1. Days until each bed was dry.', credit: 'Source: [Garden club, Figure 7](https://example.org/data)' });
    const read = async (key: string) => readFile(r[key] as string, 'utf8');
    expect(await read('page')).toContain('<em>Source: <a href="https://example.org/data">Garden club, Figure 7</a></em>');
    expect(await read('markdown')).toContain('*Source: [Garden club, Figure 7](https://example.org/data)*');
    expect(await read('imageList')).toMatch(/Credit: Source: Garden club, Figure 7\n.*links to https:\/\/example\.org\/data/);
  });

  it('renumber_figures doesn’t take a figure named in a source for one of the article’s, but still reads other lines', () => {
    const text = '![a](a.png)\n\n*Figure 3. One.*\n\n*Source: The report, Figure 3*\n\nSee Figure 3.\n\n*Source: Figure 3 is not under a caption*\n';
    const r = renumberFigures(text);
    expect(r.text).toBe('![a](a.png)\n\n*Figure 1. One.*\n\n*Source: The report, Figure 3*\n\nSee Figure 1.\n\n*Source: Figure 1 is not under a caption*\n');
    expect(r.problems).toEqual([]);
  });
});

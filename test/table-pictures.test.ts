// find_tables' list of pictures that may be tables, and picture_to_table,
// which puts a typed one in a picture's place.

import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { Articles } from '../src/articles.js';
import { createServer } from '../src/server.js';
import { TableFigures } from '../src/table-figures.js';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';

const PNG = await readFile('test/fixtures/sample-table.png');
const DEMO = 'demo/before-after/tables';
const TYPED = [
  '| Cover | Depth | Moisture, day 1 | Moisture, day 3 | Days until dry |',
  '| --- | --- | ---: | ---: | ---: |',
  '| None | 0 cm | 38% | 14% | 2 |',
  '| Grass clippings | 3 cm | 41% | 22% | 3 |',
  '| Wood chips | 5 cm | 40% | 27% | 4 |',
  '| Straw | 8 cm | 42% | 31% | 5 |',
].join('\n');

interface Picture { line: number; picture: number; markdown: string; alt: string; file: string; exists: boolean; caption?: { line: number; text: string }; before: string }

async function setup(files: Record<string, string | Buffer> = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-pictures-'));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), content);
  }
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({
    cwd: dir,
    cacheDir: await mkdtemp(path.join(tmpdir(), 'draftsman-pictures-cache-')),
    env: {},
    keys: async () => undefined,
    builtinGoogleClient: null,
    render: async () => PNG,
  }).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(clientSide);
  const raw = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: { path: 'post.md', ...args } })) as { isError?: boolean; content: { text: string }[] };
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await raw(name, args);
    if (r.isError) throw new Error(r.content[0]!.text);
    return JSON.parse(r.content[0]!.text) as Record<string, unknown>;
  };
  /** The message of a refusal, which must leave the article as it was. */
  const refused = async (args: Record<string, unknown>) => {
    const before = await readFile(path.join(dir, 'post.md'), 'utf8');
    const r = await raw('picture_to_table', args);
    expect(r.isError, r.content[0]!.text).toBe(true);
    expect(await readFile(path.join(dir, 'post.md'), 'utf8')).toBe(before);
    return r.content[0]!.text;
  };
  return { dir, call, refused, read: (f = 'post.md') => readFile(path.join(dir, f), 'utf8'), pictures: async () => (await call('find_tables'))['pictures'] as Picture[] };
}

const demo = async () => {
  const s = await setup({ 'post.md': await readFile(`${DEMO}/before.md`) });
  await cp(`${DEMO}/mulch-screenshot.png`, path.join(s.dir, 'mulch-screenshot.png'));
  return s;
};

describe('pictures that may be tables', () => {
  it('lists the demo’s screenshot apart from its real table, and says it can’t know', async () => {
    const { call, dir } = await demo();
    const r = await call('find_tables');
    expect(r['tables']).toHaveLength(1);
    expect(r['pictures']).toEqual([
      { line: 22, picture: 1, markdown: '![](mulch-screenshot.png)', alt: '', file: path.join(dir, 'mulch-screenshot.png'), exists: true, before: 'This is the picture the members passed around at the time:' },
    ]);
    expect(r['picturesNote']).toMatch(/may be a table.*can’t see/s);
  });

  it('can’t tell a picture that isn’t a table, so lists it too, and says when its file is missing', async () => {
    const { pictures } = await setup({ 'post.md': 'Text.\n\n![a barn](barn.jpg)\n\n![](gone.png) and ![](https://example.org/x.png)\n', 'barn.jpg': PNG });
    expect((await pictures()).map((p) => [p.alt, path.basename(p.file), p.exists, p.line, p.picture])).toEqual([['a barn', 'barn.jpg', true, 3, 1], ['', 'gone.png', false, 5, 1], ['', 'x.png', true, 5, 2]]);
  });

  it('leaves out Draftsman’s own, pictures with a record, image spots and code', async () => {
    const lines = ['![a](images/own-table.png)', '![b](sidecar.jpg)', '![c](creditline.jpg)', '![d](https://example.org/placed.jpg)', '![e](draftsman:pending)', '![f](data:image/png;base64,AAAA)', '`![g](code.png)`', '```\n![h](fence.png)\n```'];
    const { call } = await setup({
      'post.md': lines.join('\n\n') + '\n',
      'images/own-table.png': PNG,
      'images/own-table.provenance.json': '{"kind":"table"}',
      'images/placed.provenance.json': '{"image":{"hotlink":"https://example.org/placed.jpg"}}',
      'images/broken.provenance.json': 'not json',
      'sidecar.jpg': PNG,
      'sidecar.json': '{}',
      'creditline.jpg': PNG,
      'creditline.meta.json': '{}',
    });
    const r = await call('find_tables');
    expect(r['pictures']).toEqual([]);
    expect(r).not.toHaveProperty('picturesNote');
  });

  it('says a Google Doc’s pictures weren’t checked, and why', async () => {
    const text = '![](gdoc:kix.1)\n';
    const articles = { open: async () => ({ path: 'https://docs.google.com/document/d/x', kind: 'gdoc', view: { kind: 'gdoc', text }, text, dir: '.' }) } as unknown as Articles;
    const r = await new TableFigures({ cwd: '.', imagesFolder: 'images', articles } as unknown as ConstructorParameters<typeof TableFigures>[0]).find('x');
    expect(r.pictures).toEqual([]);
    expect(r.picturesNote).toMatch(/markdown and Word files only.*Google Doc’s pictures weren’t checked/);
    const { call } = await setup();
    await expect(call('picture_to_table', { path: 'https://docs.google.com/document/d/abcdefghijklmnopqrstuvwxyz0123456789/edit', line: 1, picture: '![](x)', table: TYPED })).rejects.toThrow(/markdown and Word files only.*Nothing was changed/);
  });
});

describe('picture_to_table', () => {
  it('puts the typed table where the demo’s screenshot was, render_table makes it a figure, and undo goes all the way back', async () => {
    const { call, read, pictures, dir } = await demo();
    const before = await read();
    const hash = async () => createHash('sha256').update(await readFile(path.join(dir, 'mulch-screenshot.png'))).digest('hex');
    const file = await hash();
    const [p] = await pictures();
    const r = await call('picture_to_table', { line: p!.line, picture: p!.markdown, table: TYPED });
    expect(r).toMatchObject({ startLine: 22, endLine: 27, rows: 4, columns: 5, unread: [], picture: path.join(dir, 'mulch-screenshot.png'), undoable: 1 });
    expect(await read()).toBe(before.replace('![](mulch-screenshot.png)', TYPED));
    expect(await hash()).toBe(file);

    const found = (await call('find_tables')) as { tables: { rows: string[][] }[]; pictures: unknown[] };
    expect(found.pictures).toEqual([]);
    expect(found.tables[1]!.rows).toEqual(found.tables[0]!.rows);

    const typed = await read();
    await call('render_table', { line: 22, caption: 'Soil moisture by cover' });
    expect(await read()).toContain('*Figure 1. Soil moisture by cover.*');
    await call('undo_change');
    expect(await read()).toBe(typed);
    expect(await call('undo_change')).toMatchObject({ tool: 'picture_to_table', note: expect.stringMatching(/picture is back/) as string });
    expect(await read()).toBe(before);
  });

  it('takes a wide table, and refuses one with a cell too many or too few, naming the row', async () => {
    const row = (f: (i: number) => string, n = 14) => `| ${Array.from({ length: n }, (_, i) => f(i)).join(' | ')} |`;
    const wide = (rows: string[]) => [row((i) => `Month ${i}`), row(() => '---:'), ...rows].join('\n');
    const { call, refused, read } = await setup({ 'post.md': '![](wide.png)\n' });
    const at = { line: 1, picture: '![](wide.png)' };
    expect(await refused({ ...at, table: wide([row(String), row(String, 13)]) })).toMatch(/Row 2 has 13 cells and the header has 14/);
    expect(await refused({ ...at, table: wide([row(String, 15), row(String)]) })).toMatch(/Row 1 has 15 cells and the header has 14/);
    expect(await call('picture_to_table', { ...at, table: wide([row(String), row((i) => (i === 3 ? '' : String(i)))]) })).toMatchObject({ rows: 2, columns: 14 });
    expect(await read()).toBe(wide([row(String), row((i) => (i === 3 ? '' : String(i)))]) + '\n');
  });

  it('lists the cells marked as unreadable', async () => {
    const { call } = await setup({ 'post.md': '![](t.png)\n' });
    const r = await call('picture_to_table', { line: 1, picture: '![](t.png)', table: '| Bed | [?] |\n|---|---|\n| Straw | 4[?] |\n| None | 38% |' });
    expect(r['unread']).toEqual([{ row: 0, column: '[?]' }, { row: 1, column: '[?]' }]);
  });

  it('keeps the text around it apart from the table, line endings too, and gives back the picture’s caption', async () => {
    const { call, read } = await setup({ 'post.md': 'Above.\r\n[![t](t.png)](https://example.org/a_(b))\r\nFigure 1. The beds.\r\n' });
    const table = '| a |\n|---|\n| 1 |';
    expect(await call('picture_to_table', { line: 2, picture: '![t](t.png)', table: `\n${table}\n` })).toMatchObject({ startLine: 3, endLine: 5, caption: 'Figure 1. The beds.' });
    expect(await read()).toBe(['Above.', '', ...table.split('\n'), '', 'Figure 1. The beds.', ''].join('\r\n'));
    await call('undo_change');
    expect(await read()).toContain('Above.\r\n[![t](t.png)](https://example.org/a_(b))\r\nFigure 1.');
  });

  it('refuses a picture that isn’t there, one inside text, and what isn’t one whole table', async () => {
    const { refused } = await setup({ 'post.md': '![](t.png)\n\nSee ![](u.png) here.\n\n- ![](v.png)\n\n![w](draftsman:pending)\n' });
    const table = '| a |\n|---|\n| 1 |';
    expect(await refused({ line: 1, picture: '![](other.png)', table })).toMatch(/doesn't have that picture/);
    expect(await refused({ line: 7, picture: '![w](draftsman:pending)', table })).toMatch(/doesn't have that picture/);
    expect(await refused({ line: 3, picture: '![](u.png)', table })).toMatch(/more on it than the picture/);
    expect(await refused({ line: 5, picture: '![](v.png)', table })).toMatch(/more on it than the picture/);
    const at = { line: 1, picture: '![](t.png)' };
    for (const bad of ['just words', `Here it is:\n${table}`, `${table}\n\nDone.`, `${table}\n\n${table}`]) expect(await refused({ ...at, table: bad })).toMatch(/one markdown table and nothing else/);
    expect(await refused({ ...at, table: '| a |\n|---|' })).toMatch(/no rows/);
  });
});

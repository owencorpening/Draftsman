// Photos numbered as table figures are (#100): place_image with a caption,
// in markdown, Word and Google Docs, and the review of an article where some
// pictures are numbered and others aren't.

import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';

import { Articles } from '../src/articles.js';
import { captionsOf, captionWords, newCaption } from '../src/figures.js';
import { ImageService, placeInArticle } from '../src/images.js';
import { createServer } from '../src/server.js';
import { fakeKeys, workspace } from './helpers.js';

const demo = path.resolve('demo/before-after/one-prompt');

/** A small picture of one color, so each is a different file. */
function picture(shade: number): Buffer {
  const png = new PNG({ width: 40, height: 30 });
  png.data.fill(shade);
  return PNG.sync.write(png);
}

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

/** A project whose image sources are two pictures of its own: a barrel and some straw. */
async function setup(article: string | { copy: string; as: string }) {
  const config = { sources: { pixabay: false, wikimedia: false, local: { folder: 'pictures' } } };
  const ws = await workspace({ config, ...(typeof article === 'string' ? { article } : {}) });
  await mkdir(path.join(ws.dir, 'pictures'));
  for (const [i, name] of ['barrel', 'straw'].entries()) {
    await writeFile(path.join(ws.dir, 'pictures', `${name}.png`), picture(60 + 60 * i));
    await writeFile(path.join(ws.dir, 'pictures', `${name}.json`), JSON.stringify({ license: 'cc0', title: `The ${name}`, creator: 'Kim' }));
  }
  const file = typeof article === 'string' ? 'post.md' : article.as;
  if (typeof article !== 'string') {
    await copyFile(article.copy, path.join(ws.dir, file));
    await copyFile(path.join(demo, 'garden-plan.png'), path.join(ws.dir, 'garden-plan.png'));
  }
  const server = createServer({ cwd: ws.dir, cacheDir: ws.cacheDir, env: {}, builtinGoogleClient: null, keys: fakeKeys({}), render: async () => picture(200), http: async () => Promise.reject(new Error('no network here')) });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  clients.push(client);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: { path: file, ...args } });
    if (r.isError) throw new Error((r.content as { text: string }[])[0]!.text);
    return r.structuredContent as Record<string, unknown>;
  };
  const text = async () => (await new Articles(ws.dir).open(file)).text;
  const place = async (name: string, spot: string, caption?: string) => {
    await client.callTool({ name: 'search_images', arguments: { query: name } });
    await client.callTool({ name: 'check_license', arguments: { ref: `local:${name}.png` } });
    const line = (await text()).split('\n').findIndex((l) => l.includes(`![${spot}](draftsman:pending)`)) + 1;
    return call('place_image', { line, ref: `local:${name}.png`, ...(caption === undefined ? {} : { caption }) });
  };
  const review = async () => ((await call('review_article', { checkLinks: false })) as { findings: { line: number; kind: string; message: string; fix: string }[] }).findings;
  const captions = async () => (await text()).split('\n').flatMap((l) => /^\*?(Figure .*?)\*?$/.exec(l)?.[1] ?? []);
  return { ...ws, file, call, text, place, review, captions };
}

const ARTICLE = `# Rain

Text above. See Figure 1 for the numbers.

![a barrel](draftsman:pending)

More text.

*Figure 1. The numbers.*

![straw](draftsman:pending)

The end.
`;

describe.each([
  ['before.md', 'article.md'],
  ['before.docx', 'article.docx'],
])('the demo draft %s with two photos and a table', (from, as) => {
  it('comes out as Figures 1 to 3, whatever order they go in, each in one change undo_change reverses', { timeout: 60_000 }, async () => {
    const s = await setup({ copy: path.join(demo, from), as });
    // A spot under each of the first two parts, and a table and a mention of it in the last.
    const add = async (start: string, more: string) => {
      const lines = (await s.text()).split('\n');
      const at = lines.findIndex((l) => l.startsWith(start)) + 1;
      await s.call('apply_change', { startLine: at, endLine: at, original: lines[at - 1]!, replacement: `${lines[at - 1]!}\n\n${more}` });
    };
    await add('What they would do differently', '![a barrel](draftsman:pending)');
    await add('Straw has its costs', '![straw](draftsman:pending)');
    await add('The members bought', 'Figure 1 has the costs.\n\n| Part | Share |\n| --- | --- |\n| Barrels | 60% |\n| Straw | 40% |');

    const texts = [await s.text()];
    const table = (await s.text()).split('\n').findIndex((l) => l.startsWith('| Part')) + 1;
    expect(await s.call('render_table', { line: table, caption: 'What it cost' })).toMatchObject({ figure: 1 });
    texts.push(await s.text());
    // The later photo first: the table moves to 2, and the mention of it with it.
    expect(await s.place('straw', 'straw', 'Straw on the beds')).toMatchObject({ figure: 1, caption: 'Straw on the beds', renumbered: { updated: [{ from: 'Figure 1', to: 'Figure 2' }], problems: [] } });
    texts.push(await s.text());
    expect(await s.place('barrel', 'a barrel', 'A barrel on blocks')).toMatchObject({ figure: 1 });

    expect(await s.captions()).toEqual(['Figure 1. A barrel on blocks.', 'Figure 2. Straw on the beds.', 'Figure 3 has the costs.', 'Figure 3. What it cost.']);
    // Under the picture: the caption, then the credit.
    const lines = (await s.text()).split('\n');
    const at = lines.findIndex((l) => l.startsWith('![a barrel]'));
    expect(lines.slice(at + 1, at + 5)).toEqual(['', '*Figure 1. A barrel on blocks.*', '', expect.stringMatching(/^\*.*The barrel.*Kim.*\*$/)]);

    // The writer's own picture is the only one with no number, and the review says so.
    expect((await s.review()).filter((f) => f.kind.startsWith('figure'))).toEqual([
      { line: lines.findIndex((l) => l.startsWith('![Plan of the garden')) + 1, kind: 'figure-caption-missing', message: 'This picture has no "Figure N." caption, and other pictures in the article have one.', fix: 'apply_change' },
    ]);

    for (const before of texts.reverse()) {
      await s.call('undo_change');
      expect(await s.text()).toBe(before);
    }
  });
});

describe('place_image', () => {
  it('without a caption adds none, renumbers nothing and gives no figure', async () => {
    const s = await setup(ARTICLE);
    const r = await s.place('barrel', 'a barrel');
    expect(r).not.toHaveProperty('figure');
    expect(r).not.toHaveProperty('renumbered');
    expect(await s.captions()).toEqual(['Figure 1. The numbers.']);
    expect(await s.text()).toContain('See Figure 1 for the numbers.');
  });

  it('with one, records it, and reports a mention it can’t follow without changing it', async () => {
    const s = await setup(ARTICLE.replace('See Figure 1', 'See Figure 7'));
    const r = await s.place('barrel', 'a barrel', 'Figure 3: A barrel.');
    expect(r).toMatchObject({ figure: 1, caption: 'A barrel', renumbered: { updated: [], problems: [{ line: 3, reference: 'Figure 7' }] } });
    expect(await s.text()).toContain('See Figure 7 for the numbers.');
    expect(await s.captions()).toEqual(['Figure 1. A barrel.', 'Figure 2. The numbers.']);
    expect(JSON.parse(await readFile(r.provenance as string, 'utf8'))).toMatchObject({ figure: { number: 1, caption: 'A barrel' } });
  });

  it('refuses a caption with no words or two lines, and changes nothing', async () => {
    const s = await setup(ARTICLE);
    for (const caption of ['', ' ', 'Figure 2.', 'One\ntwo']) await expect(s.place('barrel', 'a barrel', caption)).rejects.toThrow(/caption must be one line of text/);
    expect(await s.text()).toBe(ARTICLE);
  });

  it('shows the caption in the exported copy', async () => {
    const s = await setup(ARTICLE);
    await s.place('barrel', 'a barrel', 'A barrel on blocks');
    const out = (await s.call('export_article')) as { images: { caption: string | null; credit: string | null }[]; page: string };
    expect(out.images[0]).toMatchObject({ caption: 'Figure 1. A barrel on blocks.', credit: expect.stringContaining('Kim') });
    expect(await readFile(out.page, 'utf8')).toContain('Figure 1. A barrel on blocks.');
  });
});

describe('the review of figure numbers on pictures', () => {
  const missing = async (article: string) => {
    const s = await setup(article);
    return (await s.review()).filter((f) => f.kind === 'figure-caption-missing').map((f) => f.line);
  };
  const A = '![a](https://x.test/a.png)';
  const B = '![b](https://x.test/b.png)';

  it('reports the ones without, and nothing when none or all have one', async () => {
    expect(await missing(`# T\n\nText.\n\n${A}\n\n*Figure 1. A.*\n\n${B}\n\n*Photo by Kim*\n`)).toEqual([9]);
    expect(await missing(`# T\n\nText.\n\n${A}\n\n${B}\n`)).toEqual([]);
    expect(await missing(`# T\n\nText.\n\n${A}\n*Figure 1. A.*\n\n${B}\n\n*Photo by Kim*\n\n*Figure 2. B.*\n`)).toEqual([]);
    expect(await missing(`# T\n\nText.\n\nFigure 1. A.\n\n${A}\n\nFigure 2. B.\n\n${B}\n`)).toEqual([]);
  });

  it('leaves out a cover, a picture above the first paragraph, and one in a line of text or a table', async () => {
    const numbered = `${B}\n\n*Figure 1. B.*\n`;
    expect(await missing(`---\ntitle: T\n---\n\n# T\n\n${A}\n\nText.\n\n${numbered}`)).toEqual([]);
    expect(await missing(`# T\n\nText.\n\n![T](images/t-cover.png)\n\n${numbered}`)).toEqual([]);
    expect(await missing(`# T\n\nText with ${A} in it.\n\n| A | B |\n| --- | --- |\n| ${A} | b |\n\n${numbered}`)).toEqual([]);
  });

  it('counts pictures side by side as one figure', async () => {
    expect(await missing(`# T\n\nText.\n\n${A}\n${B}\n\n*Figure 1. Both.*\n`)).toEqual([]);
  });
});

it('a caption’s words lose their own number and final period, and a question keeps its mark', () => {
  expect(['A barrel.', 'Figure 2. A barrel', 'Fig. 3: A barrel', 'Wait...', 'Why?'].map(captionWords)).toEqual(['A barrel', 'A barrel', 'A barrel', 'Wait...', 'Why?']);
  expect(newCaption('A *barrel*')).toBe('*Figure ?. A \\*barrel\\*.*');
  expect(newCaption('Why?')).toBe('*Figure ?. Why?*');
});

it('a caption belongs to one picture only', () => {
  const lines = ['![a](a.png)', '', 'Figure 1. A.', '', '![b](b.png)', '', 'Text.'];
  expect([...captionsOf(lines, [1, 5])]).toEqual([[1, 3]]);
});

it('ImageService places with the caption between the picture and its credit', () => {
  expect(ImageService).toBeDefined();
  expect(placeInArticle('![x](draftsman:pending)\nNext.\n', 1, 1, '![x](draftsman:pending)', '![x](x.png)', ['cap', 'credit'])).toEqual({ text: '![x](x.png)\nNext.\n\ncap\n\ncredit\n', line: 4 });
});

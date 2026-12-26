// read_article and view_picture (issue #105): an AI with nothing but
// Draftsman's tools can read a Word file and look at the pictures in it, and
// neither tool opens a file it shouldn't.

import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import JSZip from 'jszip';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it } from 'vitest';

import { Articles } from '../src/articles.js';
import { PICTURE_SIDE, readArticlePart, viewPicture, type ArticlePart, type PictureInfo } from '../src/read-article.js';
import { createServer, type ServerOptions } from '../src/server.js';
import { imageSize } from '../src/formats/index.js';
import { testBrowserPath } from './test-browser.js';

const BEFORE = 'demo/before-after/tables/before.docx';
const SMALL = await readFile('test/fixtures/sample-table.png');
const blank = (width: number, height: number) => PNG.sync.write(new PNG({ width, height, fill: true }));

type Block = { type: string; text?: string; data?: string; mimeType?: string };

const open: Client[] = [];
afterEach(async () => void (await Promise.all(open.splice(0).map((c) => c.close()))));

async function folder(files: Record<string, string | Buffer> = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-read-'));
  for (const [name, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), body);
  }
  return dir;
}

async function connect(cwd: string, options: ServerOptions = {}) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer({
    cwd,
    cacheDir: path.join(cwd, '.cache'),
    env: {},
    builtinGoogleClient: null,
    http: async () => {
      throw new Error('used the network');
    },
    ...options,
  }).connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  open.push(client);
  return async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    return { error: !!r.isError, content: r.content as Block[], out: r.structuredContent as Record<string, unknown> };
  };
}

/** The text without the numbers, as the tool's description says to read it. */
const bare = (numbered: string) => numbered.split('\n').map((l) => l.replace(/^\d+: /, ''));

describe('a Word file', () => {
  it('gives its text and its picture, and changes nothing', async () => {
    const dir = await folder();
    await copyFile(BEFORE, path.join(dir, 'before.docx'));
    const call = await connect(dir);
    const { out } = await call('read_article', { path: 'before.docx' });
    const part = out as unknown as ArticlePart;
    const whole = (await new Articles(dir).open('before.docx')).text;
    expect(bare(part.text).join('\n') + '\n').toBe(whole);
    expect(part).toMatchObject({ kind: 'docx', startLine: 1, endLine: part.lines });
    expect(part.nextLine).toBeUndefined();
    expect(part.pictures).toHaveLength(1);
    expect(part.pictures[0]).toMatchObject({ picture: 1, alt: '' });

    const seen = await call('view_picture', { path: 'before.docx', line: part.pictures[0]!.line });
    expect(seen.out).toMatchObject({ shown: true, width: 979, height: 229 });
    const image = seen.content.find((c) => c.type === 'image')!;
    expect(image.mimeType).toBe('image/png');
    expect(Buffer.from(image.data!, 'base64')).toEqual(await readFile('demo/before-after/tables/mulch-screenshot.png'));
    // An app that drops the image still passes this on.
    expect(JSON.parse(seen.content[0]!.text!)).toEqual(seen.out);
    expect(seen.out['message']).toMatch(/If you can’t see it[\s\S]*ask what the picture shows/);

    expect(await readdir(dir)).toEqual(['before.docx']);
    expect(await readFile(path.join(dir, 'before.docx'))).toEqual(await readFile(BEFORE));
  });

  it('has the line numbers find_tables and apply_change use', async () => {
    const dir = await folder();
    await copyFile(BEFORE, path.join(dir, 'before.docx'));
    const call = await connect(dir);
    const lines = bare((await call('read_article', { path: 'before.docx' })).out['text'] as string);
    const [table] = (await call('find_tables', { path: 'before.docx' })).out['tables'] as { startLine: number; endLine: number; header: string[] }[];
    expect(lines[table!.startLine - 1]).toContain(table!.header[0]);
    expect(lines[table!.endLine - 1]).toMatch(/^\|/);
    expect(lines[table!.endLine] ?? '').toBe('');

    const at = lines.findIndex((l) => /^[A-Z].{40,}/.test(l)) + 1;
    const changed = await call('apply_change', { path: 'before.docx', startLine: at, endLine: at, original: lines[at - 1], replacement: 'A new sentence.' });
    expect(changed.error, JSON.stringify(changed.content)).toBe(false);
    expect((await call('read_article', { path: 'before.docx', startLine: at })).out['text']).toMatch(new RegExp(`^${at}: A new sentence\\.\n`));
  });

  it('that is damaged gives a clear message', async () => {
    const good = await readFile(BEFORE);
    const flip = async (name: string) => {
      // The bytes of one part, spoiled where they are stored.
      const bytes = Buffer.from(good);
      const at = bytes.indexOf(name) + name.length;
      bytes.fill(0xff, at + 40, at + 400);
      return bytes;
    };
    const dir = await folder({
      'cut.docx': good.subarray(0, 4000),
      'text.docx': 'Not a Word file.',
      'spoiled.docx': await flip('word/document.xml'),
      'picture.docx': await flip('word/media/image1.png'),
      'gone.docx': await (async () => {
        const zip = await JSZip.loadAsync(good);
        zip.remove('word/media/image1.png');
        return zip.generateAsync({ type: 'nodebuffer' });
      })(),
    });
    const call = await connect(dir);
    for (const f of ['cut.docx', 'text.docx']) {
      const r = await call('read_article', { path: f });
      expect(r.error).toBe(true);
      expect(r.content[0]!.text).toMatch(/isn't a Word file Draftsman can open/);
    }
    const spoiled = await call('read_article', { path: 'spoiled.docx' });
    expect(spoiled.error).toBe(true);
    expect(spoiled.content[0]!.text).toMatch(/The Word file is damaged: its word\/document\.xml can't be read/);

    // A damaged picture leaves the text readable.
    for (const [f, says] of [['picture.docx', /damaged/], ['gone.docx', /missing from the Word file/]] as const) {
      const { pictures } = (await call('read_article', { path: f })).out as unknown as ArticlePart;
      const r = await call('view_picture', { path: f, line: pictures[0]!.line });
      expect(r.content[0]!.text).toMatch(says);
      expect(r.content.some((c) => c.type === 'image')).toBe(false);
    }
    expect((await call('read_article', { path: 'none.docx' })).content[0]!.text).toMatch(/does not exist/);
  });
});

describe('a long article', () => {
  it('comes in parts that join up to the whole', async () => {
    const text = Array.from({ length: 900 }, (_, i) => (i % 2 ? '' : `Line ${i + 1} ${'word '.repeat(20)}`)).join('\n') + '\n';
    const dir = await folder({ 'long.md': text });
    const articles = new Articles(dir);
    const lines: string[] = [];
    let next: number | undefined = 1;
    let parts = 0;
    while (next) {
      const part: ArticlePart = await readArticlePart(articles, 'long.md', next);
      expect(part.startLine).toBe(next);
      expect(part.text.length).toBeLessThanOrEqual(20_000);
      lines.push(...bare(part.text));
      next = part.nextLine;
      parts++;
    }
    expect(parts).toBeGreaterThan(1);
    expect(lines.join('\n') + '\n').toBe(text);
  });

  it('gets past a line longer than a part, and shortens a picture written into the text', async () => {
    const data = `![dot](data:image/png;base64,${SMALL.toString('base64')})`;
    const dir = await folder({ 'a.md': `${'x'.repeat(500)}\nshort\n\n${data}\n` });
    const articles = new Articles(dir);
    const first = await readArticlePart(articles, 'a.md', 1, 100);
    expect(first).toMatchObject({ endLine: 1, nextLine: 2 });
    const rest = await readArticlePart(articles, 'a.md', 2);
    expect(rest.text).toBe('2: short\n3: \n4: ![dot](data:image/png;base64,…)');
    expect(rest.pictures).toEqual([{ line: 4, picture: 1, alt: 'dot' }]);
    const { image } = await viewPicture({ articles, cwd: dir, shrink: async () => [] }, { path: 'a.md', line: 4 });
    expect(image!.data).toEqual(SMALL);
  });

  it('says when a line isn’t there, and reads an empty article', async () => {
    const dir = await folder({ 'a.md': 'One.\n', 'empty.md': '' });
    await expect(readArticlePart(new Articles(dir), 'a.md', 5)).rejects.toThrow('The article has 1 lines, so there is no line 5.');
    expect(await readArticlePart(new Articles(dir), 'empty.md')).toMatchObject({ lines: 0, text: '', pictures: [] });
  });
});

describe('a picture', () => {
  const look = async (dir: string, line: number, extra: { picture?: number; shrink?: (b: Buffer[], w: number, h: number) => Promise<(Buffer | null)[]>; article?: string } = {}) =>
    viewPicture({ articles: new Articles(dir), cwd: dir, shrink: extra.shrink ?? (async () => Promise.reject(new Error('no browser'))) }, { path: extra.article ?? 'a.md', line, ...(extra.picture ? { picture: extra.picture } : {}) });

  it('is found by its line, and its place on the line', async () => {
    const dir = await folder({ 'a.md': 'Text.\n\n![one](one.png) ![two](<my two.png>)\n\n![spot](draftsman:pending)\n', 'one.png': SMALL, 'my two.png': blank(9, 7) });
    expect((await readArticlePart(new Articles(dir), 'a.md')).pictures).toEqual([
      { line: 3, picture: 1, alt: 'one' },
      { line: 3, picture: 2, alt: 'two' },
    ]);
    expect((await look(dir, 3, { picture: 2 })).info).toMatchObject({ alt: 'two', shown: true, width: 9, height: 7 });
    await expect(look(dir, 3, { picture: 3 })).rejects.toThrow('Line 3 has 2 pictures, so there is no picture 3.');
    await expect(look(dir, 5)).rejects.toThrow('There is no picture on line 5. Pictures are on line 3.');
  });

  it('that is large is made smaller, and one that can’t be is explained', async () => {
    const dir = await folder({ 'a.md': '![wide](wide.png)\n', 'wide.png': blank(8000, 20) });
    const asked: number[][] = [];
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const small = await look(dir, 1, { shrink: async (_b, w, h) => (asked.push([w, h]), [jpeg]) });
    expect(asked).toEqual([[PICTURE_SIDE, PICTURE_SIDE]]);
    expect(small).toMatchObject({ info: { shown: true, width: 8000, height: 20 }, image: { data: jpeg, mimeType: 'image/jpeg' } });
    const none = await look(dir, 1);
    expect(none.image).toBeUndefined();
    expect(none.info).toMatchObject({ shown: false, message: expect.stringMatching(/too large to show[\s\S]*Ask the user/) as string });
    expect((await look(dir, 1, { shrink: async () => [null] })).info.message).toMatch(/damaged/);
  });

  it.skipIf(!existsSync(testBrowserPath()))('that is large comes back small enough from Chrome', { timeout: 60_000 }, async () => {
    const dir = await folder({ 'a.md': '![wide](wide.png)\n', 'wide.png': blank(2400, 600) });
    const call = await connect(dir, { renderOptions: { executablePath: testBrowserPath(), noSandbox: true } });
    const { out, content } = await call('view_picture', { path: 'a.md', line: 1 });
    expect(out).toMatchObject({ shown: true, width: 2400, height: 600 });
    expect(imageSize(Buffer.from(content.find((c) => c.type === 'image')!.data!, 'base64'))).toEqual({ type: 'jpeg', width: 1200, height: 300 });
  });

  it('is opened only beside the article or in the working folder, wherever a link leads', async () => {
    const secret = await folder({ 'secret.png': SMALL });
    const dir = await folder({
      'posts/a.md': `![up](../../${path.basename(secret)}/secret.png)\n\n![full](<${path.join(secret, 'secret.png')}>)\n\n![link](link.png)\n\n![shared](../images/ok.png)\n\n![text](notes.png)\n\n![web](https://example.org/x.png)\n\n![gone](gone.png)\n\n![odd](file:///etc/passwd)\n\n![folder](sub.png)\n`,
      'images/ok.png': SMALL,
      'posts/notes.png': 'root:x:0:0 is no picture',
      'posts/sub.png/x': '',
    });
    let linked = true;
    await symlink(path.join(secret, 'secret.png'), path.join(dir, 'posts/link.png')).catch(() => (linked = false)); // Windows may not allow it
    const says = async (line: number): Promise<PictureInfo> => {
      const { info, image } = await look(dir, line, { article: 'posts/a.md' });
      expect(!!image).toBe(info.shown);
      return info;
    };
    for (const line of [1, 3, ...(linked ? [5] : [])]) expect((await says(line)).message).toMatch(/outside the article’s folder and the working folder/);
    expect((await says(7)).shown).toBe(true);
    const text = await says(9);
    expect(text.message).toMatch(/format that can’t be shown/);
    expect(JSON.stringify(text)).not.toContain('root:x');
    expect((await says(11)).message).toMatch(/on the web, at https:\/\/example\.org\/x\.png/);
    expect((await says(13)).message).toMatch(/isn’t there/);
    expect((await says(15)).shown).toBe(false);
    expect((await says(17)).message).toMatch(/isn’t a file/);
  });
});

// export_article: a publish-ready copy of a markdown or Word article, in a folder beside it.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import JSZip from 'jszip';
import puppeteer from 'puppeteer-core';
import { describe, expect, it } from 'vitest';

import { findArticles } from '../src/batch.js';
import { EXPORT_RECORD, pictureType, type ExportResult } from '../src/export.js';
import { createServer } from '../src/server.js';
import { workspace } from './helpers.js';
import { loadRecording } from './recordings.js';
import { testBrowserPath } from './test-browser.js';

const PNG = Buffer.from(loadRecording('pixabay', 'image-lighthouse-820431').response.bodyBase64!, 'base64');
const SHEET = 'https://docs.google.com/spreadsheets/d/abc/edit?usp=sharing&x=1';
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><script>window.top.pwned = 1</script><rect width="4" height="4"/></svg>');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

// The pictures are PNGs with names ending in .jpg: a copy gets the ending its bytes call for.

/** A record as place_image writes it, for these bytes. */
const placed = (bytes: Buffer, credit: string, license: object = { pass: true, id: 'cc-by', name: 'CC BY', version: '4.0' }) => JSON.stringify({ image: { file: 'x', sha256: sha(bytes) }, credit, license });
const drawn = (kind: string, bytes: Buffer) => JSON.stringify({ kind, image: { file: 'x', sha256: sha(bytes) } });

async function setup(article: string, files: Record<string, string | Buffer> = {}, folder = '') {
  const ws = await workspace();
  const dir = path.join(ws.dir, folder);
  const write = async (name: string, content: string | Buffer) => {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), content);
  };
  await write('post.md', article);
  for (const [name, content] of Object.entries(files)) await write(name, content);
  const asked: string[] = [];
  const http = async (url: string) => {
    asked.push(url);
    throw new Error('no network here');
  };
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer({ cwd: ws.dir, cacheDir: ws.cacheDir, env: {}, builtinGoogleClient: null, http }).connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  const raw = (p = 'post.md') => client.callTool({ name: 'export_article', arguments: { path: path.join(folder, p) } });
  const run = async (p?: string) => {
    const r = await raw(p);
    expect(r.isError, JSON.stringify(r.content)).toBeFalsy();
    expect(asked).toEqual([]);
    return r.structuredContent as unknown as ExportResult;
  };
  const read = (name: string) => readFile(path.join(dir, 'post-export', name), 'utf8');
  const all = async () => {
    const out: Record<string, string> = {};
    for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) if (e.isFile()) out[path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/')] = (await readFile(path.join(e.parentPath, e.name))).toString('base64');
    return out;
  };
  /** Runs an export that must be refused, and changes nothing. */
  const refused = async (p?: string) => {
    const before = await all();
    const r = await raw(p);
    expect(r.isError).toBe(true);
    expect(await all()).toEqual(before);
    return (r.content as { text: string }[])[0]!.text;
  };
  return { dir, write, run, read, all, refused };
}

const CREDIT = 'Photo by [Kim & "Co"](https://example.org/kim?a=1&b=2), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)';
const FULL = [
  '# Water & "Power"',
  '',
  '![The cover](images/cover.jpg)',
  '',
  'First words of the story.',
  '',
  '![A tower <at> dawn & "dusk"](images/photo.jpg)',
  '',
  '*Figure 1. A tower.*',
  '',
  `*${CREDIT}*`,
  '',
  '## Costs',
  '',
  `[![Table: costs](images/costs-table.png)](${SHEET})`,
  '',
  '*Figure 2. Costs & "shares".*',
  '',
  '[![Table: towns](<other pictures/photo.jpg>)](post-table.csv)',
  '',
  '*Figure 3. Towns.*',
  '',
  'The end.',
  '',
].join('\n');
const FULL_FILES = {
  'images/cover.jpg': PNG,
  'images/cover.provenance.json': drawn('cover', PNG),
  'images/photo.jpg': PNG,
  'images/photo.provenance.json': placed(PNG, CREDIT),
  'images/costs-table.png': PNG,
  'images/costs-table.provenance.json': drawn('table', PNG),
  'other pictures/photo.jpg': PNG,
  'other pictures/photo.provenance.json': drawn('table', PNG),
  'post-table.csv': 'a,b\r\n1,2\r\n',
};

describe('export_article', () => {
  it('copies every image in order, with its alt text, caption, credit and link, in a folder with spaces in its path', async () => {
    const s = await setup(FULL, FULL_FILES, 'my posts (2026)');
    const before = await s.all();
    const r = await s.run();

    expect(r.images.map((i) => [i.number, i.file, i.header, i.status])).toEqual([
      [1, 'images/01-cover.png', true, 'copied'],
      [2, 'images/02-photo.png', false, 'copied'],
      [3, 'images/03-costs-table.png', false, 'copied'],
      [4, 'images/04-photo.png', false, 'copied'],
    ]);
    expect(r.images[1]).toMatchObject({ line: 7, alt: 'A tower <at> dawn & "dusk"', credit: CREDIT, caption: 'Figure 1. A tower.', link: null, license: 'CC BY 4.0', place: 'under "Water & "Power"", after "First words of the story."' });
    expect(r.images[2]).toMatchObject({ caption: 'Figure 2. Costs & "shares".', link: SHEET, license: 'made by Draftsman from the article' });
    expect(r.images[3]).toMatchObject({ caption: 'Figure 3. Towns.', link: 'files/post-table.csv' });
    expect(r.dataFiles).toEqual(['files/post-table.csv']);
    // The one thing left: a CSV file is of no use to a reader until it's online.
    expect(r.findings).toEqual([]);
    expect(r.warnings).toEqual([expect.stringMatching(/files\/post-table\.csv, that readers can't open yet/)]);
    expect(r.ready).toBe(false);

    const html = await s.read('post.html');
    expect(html).toContain('<h1>Water &amp; &quot;Power&quot;</h1>');
    expect([...html.matchAll(/<img src="data:image\/png;base64,([^"]+)" alt="([^"]*)">/g)].map((m) => [m[1] === PNG.toString('base64'), m[2]])).toEqual([
      [true, 'The cover'],
      [true, 'A tower &lt;at&gt; dawn &amp; &quot;dusk&quot;'],
      [true, 'Table: costs'],
      [true, 'Table: towns'],
    ]);
    expect(html).toContain('<em>Photo by <a href="https://example.org/kim?a=1&amp;b=2">Kim &amp; &quot;Co&quot;</a>, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></em>');
    expect(html).toMatch(/<a href="https:\/\/docs\.google\.com\/spreadsheets\/d\/abc\/edit\?usp=sharing&amp;x=1"><img /);
    expect(html).toContain('<em>Figure 2. Costs &amp; &quot;shares&quot;.</em>');
    expect(html).toMatch(/<a href="files\/post-table\.csv"><img /);

    // The markdown copy is the article with new addresses, and nothing else changed.
    expect(await s.read('post.md')).toBe(
      FULL.replace('images/cover.jpg', 'images/01-cover.png')
        .replace('images/photo.jpg', 'images/02-photo.png')
        .replace('images/costs-table.png', 'images/03-costs-table.png')
        .replace('<other pictures/photo.jpg>', 'images/04-photo.png')
        .replace('post-table.csv', 'files/post-table.csv'),
    );
    const list = await s.read('image-list.txt');
    expect(list).toContain('1. images/01-cover.png\n   Goes: header image, ');
    expect(list).toContain(['   Alt text: A tower <at> dawn & "dusk"', '   Caption: Figure 1. A tower.', '   Credit: Photo by Kim & "Co", CC BY 4.0', '     Kim & "Co" links to https://example.org/kim?a=1&b=2', '     CC BY 4.0 links to https://creativecommons.org/licenses/by/4.0/', '   License: CC BY 4.0'].join('\n'));
    expect(list).toContain(`   Caption: Figure 2. Costs & "shares".\n   The image links to: ${SHEET}`);

    // The article and its files are as they were.
    const after = await s.all();
    for (const [f, c] of Object.entries(before)) expect(after[f], f).toBe(c);
    expect(Object.keys(after).filter((f) => !(f in before)).every((f) => f.startsWith('post-export/'))).toBe(true);
  });

  it('says it is ready when nothing is left, and only then', async () => {
    const s = await setup(FULL.replace('](post-table.csv)', `](${SHEET})`), FULL_FILES);
    expect(await s.run()).toMatchObject({ ready: true, warnings: [], findings: [] });
    expect(await s.read('post.html')).not.toContain('<aside');
    expect(await s.read('image-list.txt')).not.toContain('BEFORE YOU PUBLISH');
  });

  it('agrees with review_article on a picture with no record: a credit or the user’s word settles it for both', async () => {
    const run = async (below: string, files: Record<string, string> = {}) => {
      const s = await setup(`# T\n\nText.\n\n![mine](mine.png)\n\n${below}\n`, { 'mine.png': PNG, ...files });
      const r = await s.run();
      return { unknown: r.warnings.some((w) => /^LICENSE UNKNOWN/.test(w)), found: r.findings.some((f) => f.kind === 'source-unknown'), ready: r.ready, license: r.images[0]!.license };
    };
    expect(await run('More.')).toEqual({ unknown: true, found: true, ready: false, license: 'UNKNOWN: no record' });
    expect(await run('*Photo by the author*')).toEqual({ unknown: false, found: false, ready: true, license: 'Your own work' });
    expect(await run('More.', { 'mine.json': '{ "license": "own" }' })).toEqual({ unknown: false, found: false, ready: true, license: 'Your own work' });
    // Someone else's: the credit is there, and what they allow isn't guessed.
    expect(await run('Photo by Kim Lee')).toEqual({ unknown: false, found: false, ready: true, license: 'not recorded; see its credit' });
  });

  it('can’t be missed when an image is missing, not chosen, or of unknown license', async () => {
    const text = [
      '# T', '', 'Text.', '', '![gone](images/gone.png)', '', '![a pump](draftsman:pending)', '', '![mine](mine.jpg)', '', '![say-so](images/sayso.jpg)', '',
      '![swapped](images/swapped.jpg)', '', '![notes](notes.png)', '', '![far](https://example.org/far.png)', '',
    ].join('\n');
    const s = await setup(text, {
      'mine.jpg': PNG,
      'images/sayso.jpg': PNG,
      'images/sayso.provenance.json': placed(PNG, '', { pass: false, id: 'unknown', name: 'Unknown' }),
      'images/swapped.jpg': PNG,
      'images/swapped.provenance.json': placed(SVG, ''),
      'notes.png': 'my private notes',
    });
    const r = await s.run();
    expect(r.images.map((i) => i.status)).toEqual(['missing', 'not chosen yet', 'copied', 'copied', 'copied', 'missing', 'on the web']);
    const said = [
      /^MISSING IMAGE: Image 1 \("gone"\), line 5, .*no file images\/gone\.png/,
      /^MISSING IMAGE: Image 2 \("a pump"\), line 7, hasn't been chosen/,
      /^LICENSE UNKNOWN: Image 3 \("mine"\).*no record/,
      /^LICENSE UNKNOWN: Image 4 .*license unknown/,
      /^LICENSE UNKNOWN: Image 5 .*isn't the file its record describes/,
      /^MISSING IMAGE: Image 6 .*isn't a PNG/,
      /^Image 7 .*wasn't downloaded/,
      /^LICENSE UNKNOWN: Image 7 /,
    ];
    expect(r.warnings).toEqual(said.map((x) => expect.stringMatching(x)));
    expect(r.findings.map((f) => f.kind)).toEqual(expect.arrayContaining(['image-missing', 'placeholder', 'license-unknown']));
    expect(r.ready).toBe(false);

    // In the page, where the picture would be and in the box on top; and in the list.
    const html = await s.read('post.html');
    expect(html).toContain('[MISSING IMAGE 1: gone]');
    expect(html).toContain('[MISSING IMAGE 2: a pump]');
    expect(html).toContain('[IMAGE 7 GOES HERE, FROM https://example.org/far.png: far]');
    expect(html.match(/<aside.*<\/aside>/)![0].match(/<li>/g)).toHaveLength(r.warnings.length + r.findings.length);
    const list = await s.read('image-list.txt');
    for (const w of r.warnings) expect(list).toContain(w);
    // What isn't a picture is never copied.
    expect(Object.values(await s.all()).filter((c) => c === Buffer.from('my private notes').toString('base64'))).toHaveLength(1);
  });

  it('names a credit the license needs that the article no longer has', async () => {
    const s = await setup('Text.\n\n![x](images/photo.jpg)\n', { 'images/photo.jpg': PNG, 'images/photo.provenance.json': placed(PNG, CREDIT) });
    const r = await s.run();
    expect(r.warnings).toEqual([expect.stringMatching(/^MISSING CREDIT: Image 1 .*Photo by Kim & "Co", CC BY 4\.0$/)]);
    expect(r.images[0]!.credit).toBeNull();
  });

  it('runs nothing from the article and loads nothing from the web', { timeout: 60_000 }, async () => {
    const nasty = [
      '---', 'title: "</title><script>window.pwned=1</script>"', '---', '',
      '# </title><script>window.pwned=1</script>', '',
      '<script>window.pwned = 1</script>', '',
      '<!-- a private note -->', '',
      'Inline <img src=x onerror="window.pwned=1"> and <b onclick="window.pwned=1">bold</b> and<br>a break.', '',
      '<div style="background:url(https://evil.example/a)">', '<iframe src="https://evil.example/b"></iframe>', '</div>', '',
      '![" onerror="window.pwned=1](https://evil.example/c.png "&quot; onload=&quot;window.pwned=1")', '',
      '![x" onerror="window.pwned=1](pic.svg)', '',
      '[click](javascript:window.pwned=1) [data](data:text/html,<script>window.pwned=1</script>)', '',
      '```"><script>window.pwned=1</script>', '</code></pre><script>window.pwned=1</script>', '```', '',
      '| a |', '| --- |', '| <svg onload="window.pwned=1"> |', '',
    ].join('\n');
    const s = await setup(nasty, { 'pic.svg': SVG });
    const r = await s.run();
    const html = await s.read('post.html');
    expect(html).toContain("default-src 'none'; img-src data:");
    expect(html).not.toMatch(/<script|<iframe|<svg|<div|<b /i);
    expect(html).not.toContain('a private note');
    expect(html).toContain('and<br>a break');
    expect(r.warnings.filter((w) => /picture inside HTML/.test(w))).toHaveLength(1);

    const browser = await puppeteer.launch({ executablePath: testBrowserPath(), args: ['--no-sandbox'] });
    try {
      const page = await browser.newPage();
      const asked: string[] = [];
      page.on('request', (q) => void (q.url().startsWith('data:') || asked.push(q.url())));
      const url = pathToFileURL(r.page).href;
      await page.goto(url);
      const found = await page.evaluate(() => ({
        pwned: 'pwned' in window,
        handlers: [...document.querySelectorAll('*')].flatMap((e) => [...e.attributes].filter((a) => a.name.startsWith('on')).map((a) => a.name)),
        links: [...document.querySelectorAll('a')].map((a) => a.protocol).filter((x) => !/^(https?|file):$/.test(x)),
        drawn: [...document.images].map((i) => i.naturalWidth > 0),
      }));
      expect(found).toEqual({ pwned: false, handlers: [], links: [], drawn: [true] });
      expect(asked).toEqual([url]);
    } finally {
      await browser.close();
    }
  });

  it('moves every address in the markdown copy, however it is written', async () => {
    const text = [
      '---', 'layout: post', '---', '',
      'Words `![x](a.jpg)` then ![x](a.jpg) and ![x](a.jpg "A \\"title\\"").', '',
      '> - ![in a list][pic]', '>   goes on ![pic] here', '',
      '| One | Two |', '| --- | --- |', '| ![x](a.jpg) | ![x](a.jpg) |', '',
      '```', '![x](a.jpg)', '```', '',
      'See [the other](other.md#part) and [a note](#here) and https://example.org/a_b.', '',
      '[pic]: <a.jpg> "Ref"', '',
    ].join('\r\n');
    const s = await setup(text, { 'a.jpg': PNG, 'other.md': '# Other\n' });
    const r = await s.run();
    expect(r.images).toHaveLength(6);
    expect(r.warnings.filter((w) => !/^LICENSE UNKNOWN/.test(w))).toEqual([expect.stringMatching(/"the other" on line 18 goes to other\.md on your computer/)]);
    expect((await s.read('post.md')).split('\r\n')).toEqual([
      '---', 'layout: post', '---', '',
      'Words `![x](a.jpg)` then ![x](images/01-a.png) and ![x](images/02-a.png "A \\"title\\"").', '',
      '> - ![in a list](images/03-a.png "Ref")', '>   goes on ![pic](images/04-a.png "Ref") here', '',
      '| One | Two |', '| --- | --- |', '| ![x](images/05-a.png) | ![x](images/06-a.png) |', '',
      '```', '![x](a.jpg)', '```', '',
      'See [the other](../other.md#part) and [a note](#here) and https://example.org/a_b.', '',
      '[pic]: <a.jpg> "Ref"', '',
    ]);
    expect(await s.read('post.html')).not.toContain('layout: post');
  });

  it('says so when an image can’t be read as one, or only the settings on top name it', async () => {
    const s = await setup('---\ncover: images/top.png\n---\n\nText.\n\n![x](file:///home/me/a.png)\n\nNote.[^1]\n\n[^1]: More.\n');
    expect((await s.run()).warnings).toEqual([expect.stringMatching(/^Line 2, .*names a picture/), expect.stringMatching(/^MISSING IMAGE: an image on line 7 can't be read/), expect.stringMatching(/footnotes/)]);
  });

  it('mentions a cover that was made but isn’t in the article', async () => {
    const s = await setup('Text.\n', { 'images/t-cover.png': PNG, 'images/t-cover.provenance.json': JSON.stringify({ kind: 'cover', article: { file: '../post.md' }, image: { file: 't-cover.png' } }) });
    expect(await s.run()).toMatchObject({ ready: true, notes: [expect.stringMatching(/not checked/), expect.stringMatching(/images\/t-cover\.png was made for this article but isn't in it/)] });
  });
});

describe('exporting again', () => {
  it('gives the same files, and takes out only its own that are no longer needed', async () => {
    const s = await setup(FULL, FULL_FILES);
    expect((await s.run()).replaced).toBe(false);
    const first = await s.all();
    expect((await s.run()).replaced).toBe(true);
    expect(await s.all()).toEqual(first);

    await s.write('post-export/images/my own.jpg', PNG);
    await s.write('post-export/todo.txt', 'mine');
    await s.write('post.md', '# T\n\n![The cover](images/cover.jpg)\n');
    await s.run();
    expect(Object.keys(await s.all()).filter((f) => f.startsWith('post-export/')).sort()).toEqual(
      [EXPORT_RECORD, 'image-list.txt', 'images/01-cover.png', 'images/my own.jpg', 'post.html', 'post.md', 'todo.txt'].map((f) => `post-export/${f}`).sort(),
    );
    expect(existsSync(path.join(s.dir, 'post-export', 'files'))).toBe(false);
  });

  it('stops at a file it didn’t make, or one changed since, and changes nothing', async () => {
    const s = await setup(FULL, { ...FULL_FILES, 'post-export/post.html': 'mine' });
    expect(await s.refused()).toMatch(/^Nothing was written: post-export\/post\.html wasn't made by the export/);
    await rm(path.join(s.dir, 'post-export'), { recursive: true });
    await s.run();
    await s.write('post-export/post.md', 'edited by hand');
    await s.write('post-export/images/02-photo.png', SVG);
    expect(await s.refused()).toMatch(/post-export\/images\/02-photo\.png, post-export\/post\.md weren't made|post-export\/post\.md, post-export\/images\/02-photo\.png weren't made/);
  });

  it('trusts no record that points outside the folder, and follows no link out of it', async () => {
    const s = await setup('Text.\n', { 'keep.txt': 'keep' });
    const record = (files: object) => s.write(`post-export/${EXPORT_RECORD}`, JSON.stringify({ article: 'post.md', files }));
    for (const f of ['../keep.txt', 'images/../../keep.txt', '..', '/etc/hosts', '..\\keep.txt']) {
      await record({ [f]: sha(Buffer.from('keep')) });
      expect(await s.refused(), f).toMatch(/can't be read/);
    }
    await s.write(`post-export/${EXPORT_RECORD}`, 'null');
    expect(await s.refused()).toMatch(/can't be read/);
    await rm(path.join(s.dir, 'post-export'), { recursive: true });
    await mkdir(path.join(s.dir, 'elsewhere'));
    await symlink(path.join(s.dir, 'elsewhere'), path.join(s.dir, 'post-export'), 'junction');
    expect(await s.refused()).toMatch(/isn't an ordinary folder/);
  });

  it('doesn’t replace the export of another article with the same name', async () => {
    const s = await setup('Text.\n', { 'post.markdown': 'Other.\n' });
    await s.run();
    expect(await s.refused('post.markdown')).toMatch(/holds the export of post\.md/);
  });

  it('isn’t taken for an article itself', async () => {
    const s = await setup('Text.\n');
    await s.run();
    expect(await findArticles('.', s.dir)).toEqual([path.join(s.dir, 'post.md')]);
    expect(await s.refused('post-export/post.md')).toMatch(/is itself an exported copy/);
  });

  it('refuses a damaged Word file and an article outside the working folder', async () => {
    const s = await setup('Text.\n', { 'post.docx': 'x' });
    expect(await s.refused('post.docx')).toMatch(/isn't a valid \.docx zip/);
    const other = await setup('Text.\n');
    expect(await s.refused(path.relative(s.dir, path.join(other.dir, 'post.md')))).toMatch(/outside the working folder/);
  });
});

describe('a Word file', () => {
  const root = path.join(import.meta.dirname, '..');
  const NS =
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  const r = (text: string, look = '') => `<w:r>${look ? `<w:rPr>${look}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;
  const p = (inner: string, props = '') => `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${inner}</w:p>`;
  const item = (text: string, level = 0) => p(r(text), `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="7"/></w:numPr>`);
  const pic = (id: string, alt: string, crop = '', turn = '') =>
    `<w:r><w:drawing><wp:inline><wp:extent cx="1" cy="1"/><wp:docPr id="1" name="x" descr="${alt}"/><a:graphic><a:graphicData uri="x"><pic:pic><pic:blipFill><a:blip r:embed="${id}"/>${crop}</pic:blipFill>` +
    `<pic:spPr><a:xfrm${turn}/></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

  /** A Word file with this body, and these pictures as rId1, rId2 and so on; null for one that isn't in the file. */
  async function docx(body: string, media: [string, Buffer | null][] = []): Promise<Buffer> {
    const zip = new JSZip();
    zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}<w:sectPr/></w:body></w:document>`);
    zip.file('word/numbering.xml', `<w:numbering ${NS}><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="7"><w:abstractNumId w:val="1"/></w:num></w:numbering>`);
    const rel = (id: string, type: string, target: string, more = '') => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"${more}/>`;
    zip.file(
      'word/_rels/document.xml.rels',
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${media.map(([name], i) => rel(`rId${i + 1}`, 'image', `media/${name}`)).join('')}${rel('link', 'hyperlink', 'https://example.org/a?b=1&amp;c=2', ' TargetMode="External"')}</Relationships>`,
    );
    for (const [name, bytes] of media) if (bytes) zip.file(`word/media/${name}`, bytes);
    return zip.generateAsync({ type: 'nodebuffer' });
  }
  const exported = async (body: string, media?: [string, Buffer | null][], files: Record<string, string | Buffer> = {}) => {
    const bytes = await docx(body, media);
    const s = await setup('', { 'post.docx': bytes, ...files });
    const made = await s.run('post.docx');
    expect(await readFile(path.join(s.dir, 'post.docx'))).toEqual(bytes);
    return { ...s, made };
  };
  /** The page's article, without its pictures' bytes. */
  const body = async (s: { read: (name: string) => Promise<string> }) => (await s.read('post.html')).split('<article>')[1]!.replace(/base64,[^"]+/g, 'base64,…');

  it('exports the demo article as the markdown one is, word for word', async () => {
    const s = await setup((await readFile(path.join(root, 'demo/article.md'), 'utf8')).replace(/^<!--[\s\S]*?-->\n\n/, ''));
    const markdown = await s.run();
    const files = await Promise.all(['post.html', 'post.md', 'image-list.txt'].map(s.read));
    await rm(path.join(s.dir, 'post-export'), { recursive: true });
    await s.write('post.docx', await readFile(path.join(root, 'demo/article.docx')));
    const word = await s.run('post.docx');
    expect(word.images).toEqual(markdown.images);
    expect(word.findings).toEqual(markdown.findings);
    expect(word.warnings).toEqual(markdown.warnings);
    expect(await s.read('post.html')).toBe(files[0]);
    expect(await s.read('post.md')).toBe(files[1]);
    expect((await s.read('image-list.txt')).replace('post.docx', 'post.md').replace(/^Note: Fonts.*\n/m, '')).toBe(files[2]);
  });

  it('copies the finished demo’s pictures under their own names, with credits, captions, links and licenses', async () => {
    for (const [demo, want] of [
      ['one-prompt', [['images/01-image1.png', 'Your own work', /^Plan by the author$/, null], ['images/02-a-red-rain-barrel-wikimedia-116582161.jpg', 'CC BY-SA', null, /by Cornellrockey/], ['images/03-mulch-on-a-bed-in-a-home-garden-wikimedia-113948366.jpg', 'CC BY-SA', null, /by Oprienko/]]],
      ['tables', [['images/01-soil-moisture-and-days-until-dry-for-four-tomato-b-table.png', 'made by Draftsman from the article', /^Figure 1\. Soil moisture/, /^Source: the garden members/]]],
    ] as [string, [string, string, RegExp | null, RegExp | null][]][]) {
      const s = await setup('');
      await cp(path.join(root, 'demo/before-after', demo, 'after/word'), s.dir, { recursive: true });
      await rm(path.join(s.dir, 'article-export'), { recursive: true, force: true }); // the demo's own copy
      const before = await s.all();
      const made = await s.run('article.docx');
      expect(made.images.map((i) => [i.file, i.license, i.status])).toEqual(want.map(([file, license]) => [file, license, 'copied']));
      made.images.forEach((image, n) => {
        for (const [got, re] of [[image.caption, want[n]![2]], [image.credit, want[n]![3]]] as const) {
          if (re) expect(got).toMatch(re);
          else expect(got).toBeNull();
        }
      });
      // The bytes are the ones in the Word file.
      const zip = await JSZip.loadAsync(await readFile(path.join(s.dir, 'article.docx')));
      const inside = await Promise.all(zip.file(/^word\/media\/./).map(async (f) => sha(await f.async('nodebuffer'))));
      for (const i of made.images) expect(inside).toContain(sha(await readFile(path.join(made.folder, i.file!))));
      const markdown = await readFile(made.markdown, 'utf8');
      expect(markdown).not.toContain('docx:');
      for (const i of made.images) expect(markdown).toContain(`](${i.file})`);
      expect(made.images[0]!.source).toMatch(/^inside the Word file, word\/media\//);
      if (demo === 'tables') {
        expect(made.dataFiles).toEqual(['files/soil-moisture-and-days-until-dry-for-four-tomato-b-table.csv']);
        expect(made.images[0]!.link).toBe(made.dataFiles[0]);
        expect(made.notes.join()).toMatch(/The cover images\/which-mulch.* isn't in it/);
      } else expect(made.ready).toBe(true);
      // Nothing beside the export folder is touched, and a second export replaces the first.
      const after = await s.all();
      for (const [name, bytes] of Object.entries(before)) expect(after[name], name).toBe(bytes);
      expect((await s.run('article.docx')).replaced).toBe(true);
    }
  });

  it('is ready when nothing is left, with text, links and pictures in it', async () => {
    const s = await exported(p(r('Plain &lt;b&gt;, ') + r('bold', '<w:b/>') + `<w:hyperlink r:id="link">${r(' a link')}</w:hyperlink>`) + p(pic('rId1', 'A tower')) + p(r('Photo by the author')), [['image1.jpeg', PNG]]);
    expect([s.made.ready, s.made.warnings, s.made.findings]).toEqual([true, [], []]);
    expect(await body(s)).toContain('<p>Plain &lt;b&gt;, <strong>bold</strong> <a href="https://example.org/a?b=1&amp;c=2">a link</a></p>\n<p><img src="data:image/png;base64,…" alt="A tower"></p>\n<p>Photo by the author</p>');
    expect(await readFile(path.join(s.dir, 'post-export/images/01-image1.png'))).toEqual(PNG);
    expect(s.made.images[0]).toMatchObject({ license: 'Your own work', source: 'inside the Word file, word/media/image1.jpeg' });
  });

  it('names everything the copy can’t carry, and where it was', async () => {
    const field = (code: string, text: string) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r(text)}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
    const s = await exported(
      p(r('First words.') + '<w:r><w:commentReference w:id="1"/></w:r>') +
        p(r('Second words.') + '<w:r><w:footnoteReference w:id="2"/></w:r><w:r><w:commentReference w:id="2"/></w:r>') +
        p(r('10') + r('2', '<w:vertAlign w:val="superscript"/>') + r(' gone', '<w:strike/>') + r(' secret', '<w:vanish/>')) +
        p(r('Kept ') + `<w:ins w:id="3" w:author="x">${r('new')}</w:ins><w:del w:id="4" w:author="x"><w:r><w:delText>old</w:delText></w:r></w:del>`) +
        p(field('HYPERLINK "https://example.org/lost"', 'an old link')) +
        // Alone in its paragraph, so the view has no line for it.
        p('<w:r><w:pict/></w:r>') +
        p(pic('rId1', 'A crop', '<a:srcRect l="25000" t="0"/>')) +
        p(pic('rId1', 'A turn', '<a:srcRect/>', ' rot="5400000"')) +
        '<w:altChunk r:id="x"/>',
      [['image1.png', PNG]],
    );
    const said = s.made.warnings;
    for (const re of [
      /^Comments in the Word file, not in this copy: line 1, before the first heading, at "First words\."; line 3, .*"Second words\."\.$/,
      /^Footnotes or endnotes in the Word file, not in this copy: line 3,/,
      /^Superscript or subscript text, .*: line 5,/,
      /^Struck-through text, .*: line 5,/,
      /^Hidden text in the Word file, which this copy shows: line 5,/,
      /^Tracked changes .* accepted: line 7,/,
      /^A link to https:\/\/example\.org\/lost, .* add the link again: line 9,/,
      /^Drawings, text boxes, .*not in this copy: line 9,/,
      /^CROPPED PICTURES: .*: line 11,[^;]*$/,
      /^Pictures turned or flipped in Word, .*: line 13,[^;]*$/,
      /^A part Draftsman can’t read, .*not in this copy\.$/,
    ]) expect(said.filter((w) => re.test(w)), String(re)).toHaveLength(1);
    expect(s.made.ready).toBe(false);
    const list = await s.read('image-list.txt');
    const page = await s.read('post.html');
    for (const w of said) {
      expect(list).toContain(w);
      expect(page).toContain(w.replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
    }
    expect(await body(s)).toContain('Kept new');
  });

  it('keeps line breaks, and the numbers of a list that goes on after a paragraph', async () => {
    const s = await exported(p(`${r('Roses are red')}<w:r><w:br/></w:r>${r('Violets are blue')}`) + item('one') + item('two') + item('under two', 1) + p(r('A break.')) + item('three') + item('four') + p(r('Another.')) + item('a bullet with nothing above it', 1));
    expect((await body(s)).replace(/\n/g, '')).toContain(
      '<p>Roses are red<br>Violets are blue</p><ol><li>one</li><li>two<ul><li>under two</li></ul></li></ol><p>A break.</p><ol start="3"><li>three</li><li>four</li></ol><p>Another.</p><ul><li>a bullet with nothing above it</li></ul>',
    );
    expect(await s.read('post.md')).toContain('3. three\n4. four\n');
  });

  it('can’t be missed when a picture is gone from the file or of a kind the web can’t show', async () => {
    const s = await exported(p(pic('rId1', 'Gone')) + p(pic('rId2', 'A drawing')), [['image1.png', null], ['image2.emf', Buffer.from('not a web picture')]]);
    expect(s.made.images.map((i) => [i.status, i.file])).toEqual([['missing', null], ['missing', null]]);
    expect(s.made.warnings).toEqual([
      expect.stringMatching(/^MISSING IMAGE: Image 1 \("Gone"\), line 1, isn't in this copy: the Word file refers to word\/media\/image1\.png, which isn't in it/),
      expect.stringMatching(/^MISSING IMAGE: Image 2 \("A drawing"\), line 3, isn't in this copy: word\/media\/image2\.emf in the Word file isn't a PNG/),
    ]);
    expect(await body(s)).toContain('[MISSING IMAGE 2: A drawing]');
  });

  it('doesn’t replace the export of a markdown article with the same name', async () => {
    const s = await setup('Text.\n', { 'post.docx': await docx(p(r('Text.'))) });
    await s.run();
    expect(await s.refused('post.docx')).toMatch(/holds the export of post\.md/);
  });
});

it('knows a picture by its bytes, not its name', () => {
  expect(pictureType(PNG)?.ext).toBe('png');
  expect(pictureType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.ext).toBe('jpg');
  expect(pictureType(SVG)?.ext).toBe('svg');
  expect(pictureType(Buffer.from('<?xml version="1.0"?>\n<!-- made by x -->\n<svg width="1"/>'))?.ext).toBe('svg');
  for (const no of ['', '<html><svg></svg></html>', 'BM', 'text about <svg>']) expect(pictureType(Buffer.from(no)), no).toBeUndefined();
});

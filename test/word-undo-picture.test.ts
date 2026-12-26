// A picture Draftsman puts in a Word file leaves the file with the last place
// that shows it: undone or replaced, it isn't left inside the .docx for anyone
// who unzips it. Pictures still shown anywhere, and the writer's own, stay.

import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import JSZip from 'jszip';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { Changes } from '../src/changes.js';
import { docxAdapter } from '../src/formats/index.js';
import { createServer } from '../src/server.js';
import { fakeKeys, workspace } from './helpers.js';
import { loadRecording, replayHttp, type Recording } from './recordings.js';

const RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const IMAGE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';

/** A small picture of one color, so each color is a different file. */
function picture(shade: number): Buffer {
  const png = new PNG({ width: 40, height: 30 });
  png.data.fill(shade);
  return PNG.sync.write(png);
}

const view = async (file: string) => (await docxAdapter.read(file, process.cwd())).text;
const load = async (file: string) => JSZip.loadAsync(await readFile(file));
const media = async (file: string) => Object.keys((await load(file)).files).filter((n) => n.startsWith('word/media/') && !n.endsWith('/')).sort();
const part = async (file: string, name: string) => (await load(file)).file(name)!.async('string');

/** The document's picture relationships, as id -> target, after checking the package holds together. */
async function pictureRels(file: string): Promise<Map<string, string>> {
  const zip = await load(file);
  const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
  const all = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map(([tag]) => ({
    id: /\bId="([^"]*)"/.exec(tag)![1]!,
    type: /\bType="([^"]*)"/.exec(tag)![1]!,
    target: /\bTarget="([^"]*)"/.exec(tag)![1]!,
  }));
  const images = new Map(all.filter((r) => r.type === IMAGE).map((r) => [r.id, r.target]));
  // Every picture the text names has a relationship, every relationship has its file, and every file has a content type.
  const text = await zip.file('word/document.xml')!.async('string');
  for (const m of text.matchAll(/r:embed="([^"]*)"/g)) expect([...images.keys()]).toContain(m[1]);
  const types = await zip.file('[Content_Types].xml')!.async('string');
  for (const target of images.values()) {
    expect(zip.file(`word/${target}`), target).toBeTruthy();
    expect(types).toContain(`Extension="${path.extname(target).slice(1)}"`);
  }
  for (const m of types.matchAll(/PartName="\/(word\/media\/[^"]*)"/g)) expect(zip.file(m[1]!), m[1]).toBeTruthy();
  return images;
}

/** A Word file with pictures a.png, b.png beside it, and ways to change it and undo. */
async function setup(name = 'demo.docx', change?: (zip: JSZip) => Promise<void> | void) {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-word-undo-'));
  const file = path.join(dir, 'post.docx');
  const zip = await JSZip.loadAsync(await readFile(path.join(import.meta.dirname, 'fixtures', 'docx', name)));
  await change?.(zip);
  await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }));
  await writeFile(path.join(dir, 'a.png'), picture(60));
  await writeFile(path.join(dir, 'b.png'), picture(160));
  const changes = new Changes({ cwd: dir, cacheDir: path.join(dir, '.cache') });
  /** Replaces the first line that starts with `start`. */
  const change1 = async (start: string, replacement: string) => {
    const lines = (await view(file)).split('\n');
    const at = lines.findIndex((l) => l.startsWith(start)) + 1;
    expect(at, `a line that starts with ${start}`).toBeGreaterThan(0);
    return changes.apply({ path: 'post.docx', startLine: at, endLine: at, original: lines[at - 1]!, replacement });
  };
  return { dir, file, change: change1, undo: () => changes.undo({ path: 'post.docx' }) };
}

const SPOT = 'Most people never think';

describe('a picture taken back out of a Word file', () => {
  it('is gone from the media, the relationships and the content types when its placing is undone', async () => {
    const s = await setup();
    const before = { text: await view(s.file), media: await media(s.file), rels: await pictureRels(s.file) };
    await s.change(SPOT, '![A](a.png)');
    expect(await media(s.file)).toHaveLength(before.media.length + 1);
    await s.undo();
    expect({ text: await view(s.file), media: await media(s.file), rels: await pictureRels(s.file) }).toEqual(before);
  });

  it('comes and goes with each change as several are undone', async () => {
    const s = await setup();
    const states: { text: string; media: string[] }[] = [];
    const steps = [
      () => s.change(SPOT, '![A](a.png)'),
      () => s.change('![A]', '![B](b.png)'), // replaced: a leaves
      () => s.change('![B]', 'No picture.'), // deleted: b leaves
      () => s.change('No picture.', '![A again](a.png)\n\n![B again](b.png)'),
      () => s.change('![A again]', 'One left.'),
    ];
    for (const step of steps) {
      states.push({ text: await view(s.file), media: await media(s.file) });
      await step();
      await pictureRels(s.file);
    }
    expect(states.map((x) => x.media.length)).toEqual([0, 1, 1, 0, 2]);
    expect(await media(s.file)).toHaveLength(1);
    for (const state of states.reverse()) {
      await s.undo();
      await pictureRels(s.file);
      expect({ text: await view(s.file), media: await media(s.file) }).toEqual(state);
    }
  });

  it('comes back as itself when its old relationship id has been taken since', async () => {
    const s = await setup();
    await s.change(SPOT, '![A](a.png)');
    const [id] = [...(await pictureRels(s.file)).keys()];
    const placed = await view(s.file);
    await s.change('![A]', 'No picture.');
    // Something else, such as Word saving the file, gives the id to a link.
    const zip = await load(s.file);
    const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
    zip.file('word/_rels/document.xml.rels', rels.replace('</Relationships>', `<Relationship Id="${id}" Type="${IMAGE.replace('image', 'hyperlink')}" Target="https://example.com/" TargetMode="External"/></Relationships>`));
    await writeFile(s.file, await zip.generateAsync({ type: 'nodebuffer' }));
    await s.undo();
    expect(await view(s.file)).toBe(placed);
    const now = await pictureRels(s.file);
    expect(now.size).toBe(1);
    expect(now.has(id!)).toBe(false);
  });

  it('stays while another place in the text shows it', async () => {
    const s = await setup();
    await s.change(SPOT, '![A](a.png)\n\nBetween.');
    await s.change('Between.', '![Same](a.png)');
    expect(await media(s.file)).toHaveLength(1);
    await s.undo();
    expect(await media(s.file)).toHaveLength(1);
    expect((await pictureRels(s.file)).size).toBe(1);
    await s.undo();
    expect(await media(s.file)).toEqual([]);
  });

  it('stays while a text box shows it', async () => {
    const s = await setup();
    await s.change(SPOT, '![A](a.png)');
    const [id] = [...(await pictureRels(s.file)).keys()];
    const zip = await load(s.file);
    const xml = await zip.file('word/document.xml')!.async('string');
    const box = `<w:p ${NS}><w:r><w:pict><v:textbox xmlns:v="urn:schemas-microsoft-com:vml"><w:txbxContent><w:p><w:r><w:drawing><a:blip r:embed="${id}"/></w:drawing></w:r></w:p></w:txbxContent></v:textbox></w:pict></w:r></w:p>`;
    const at = xml.lastIndexOf('<w:sectPr');
    zip.file('word/document.xml', xml.slice(0, at) + box + xml.slice(at));
    await writeFile(s.file, await zip.generateAsync({ type: 'nodebuffer' }));
    await s.undo();
    expect(await media(s.file)).toHaveLength(1);
    expect((await pictureRels(s.file)).has(id!)).toBe(true);
  });

  for (const where of ['header1', 'footer1', 'comments', 'footnotes']) {
    it(`stays while ${where}.xml shows it, but leaves the text's own relationships`, async () => {
      const s = await setup();
      await s.change(SPOT, '![A](a.png)');
      const [name] = await media(s.file);
      const zip = await load(s.file);
      // One way or the other of naming the part: from the root of the package, or from the word folder.
      const target = where === 'footer1' ? `/${name}` : name!.replace('word/', '');
      zip.file(`word/_rels/${where}.xml.rels`, `<Relationships xmlns="${RELS}"><Relationship Id="rId1" Type="${IMAGE}" Target="${target}"/></Relationships>`);
      await writeFile(s.file, await zip.generateAsync({ type: 'nodebuffer' }));
      await s.undo();
      expect(await media(s.file)).toEqual([name]);
      expect((await pictureRels(s.file)).size).toBe(0);
    });
  }

  it('is never one the writer had in the file', async () => {
    const s = await setup('features.docx');
    const before = await media(s.file);
    expect(before).toEqual(['word/media/image1.png']);
    const line = (await view(s.file)).split('\n').find((l) => l.includes('docx:word/media/image1.png'))!;
    const original = await view(s.file);
    await s.change(line, '![A](a.png)');
    expect(await media(s.file)).toHaveLength(2);
    await s.undo();
    expect(await media(s.file)).toEqual(before);
    expect(await view(s.file)).toBe(original);
  });

  it('is never one that only has a name like Draftsman’s', async () => {
    const name = 'word/media/draftsman-0123456789ab.png';
    const s = await setup('features.docx', async (zip) => {
      zip.file(name, await zip.file('word/media/image1.png')!.async('nodebuffer'));
      const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
      zip.file('word/_rels/document.xml.rels', rels.replace('media/image1.png', name.replace('word/', '')));
    });
    const line = (await view(s.file)).split('\n').find((l) => l.includes(`docx:${name}`))!;
    await s.change(line, 'No picture.');
    expect(await media(s.file)).toContain(name);
  });

  it('leaves what an older version left behind, and says how to put a picture back that is gone', async () => {
    const s = await setup('demo.docx', async (zip) => {
      zip.file('word/media/draftsman-0123456789ab.png', picture(200));
      const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
      zip.file('word/_rels/document.xml.rels', rels.replace('</Relationships>', `<Relationship Id="rId900" Type="${IMAGE}" Target="media/draftsman-0123456789ab.png"/></Relationships>`));
      const types = await zip.file('[Content_Types].xml')!.async('string');
      if (!types.includes('Extension="png"')) zip.file('[Content_Types].xml', types.replace(/(<Types[^>]*>)/, '$1<Default Extension="png" ContentType="image/png"/>'));
    });
    const before = await media(s.file);
    await s.change(SPOT, '![A](a.png)');
    const gone = (await view(s.file)).split('\n').find((l) => l.startsWith('![A]'))!;
    await s.undo();
    expect(await media(s.file)).toEqual(before);
    await expect(s.change(SPOT, gone)).rejects.toThrow(/use its file in the images folder/);
  });

  it('refuses to put back a block whose picture an older version’s history didn’t keep', async () => {
    const s = await setup();
    const first = await docxAdapter.read(s.file, s.dir);
    const line = first.text.split('\n').find((l) => l.startsWith(SPOT))!;
    const placed = await docxAdapter.write(first, first.text.replace(line, '![A](a.png)'));
    const taken = await docxAdapter.write(placed.view, first.text);
    const bytes = await readFile(s.file);
    const old = taken.saved.map(({ lines, data }) => ({ lines, data }));
    await expect(docxAdapter.write(taken.view, placed.view.text, { restore: old })).rejects.toThrow(/can't be put back. Nothing was changed/);
    expect((await readFile(s.file)).equals(bytes)).toBe(true);
  });
});

describe('the tools on a Word file', () => {
  it('leave no rejected picture behind, and LibreOffice opens the file', { timeout: 180_000 }, async (t) => {
    const KEY = ['48151623', 'abcdef0123456789abcdef0123456789'].join('-');
    const png = loadRecording('pixabay', 'image-lighthouse-820431');
    const { hits } = loadRecording('pixabay', 'search-lighthouse').response.body as { hits: { id: number; largeImageURL: string }[] };
    // Made for this test, not live: each download answers its own small picture.
    const extra: Recording[] = hits.slice(0, 2).map((h, i) => ({
      ...png,
      request: { method: 'GET' as const, url: h.largeImageURL },
      response: { ...png.response, bodyBase64: picture(20 + 40 * i).toString('base64') },
    }));
    const ws = await workspace();
    const file = path.join(ws.dir, 'post.docx');
    await copyFile(path.join(import.meta.dirname, 'fixtures', 'docx', 'demo.docx'), file);
    let shade = 100;
    const server = createServer({ env: {}, builtinGoogleClient: null, render: async () => picture(shade++), cwd: ws.dir, cacheDir: ws.cacheDir, http: replayHttp([KEY], extra).http, keys: fakeKeys({ DRAFTSMAN_PIXABAY_KEY: KEY }) });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(a);
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      expect(r.isError, `${name}: ${JSON.stringify(r.content)}`).toBeFalsy();
      return r.structuredContent as Record<string, unknown>;
    };
    const state = async () => ({ text: await view(file), media: await media(file), rels: await pictureRels(file) });
    const original = await state();

    await call('search_images', { query: 'lighthouse', count: 5 });
    const place = async (i: number) => {
      const { slots } = (await call('find_slots', { path: 'post.docx' })) as { slots: { line: number }[] };
      await call('check_license', { ref: `pixabay:${hits[i]!.id}` });
      await call('place_image', { path: 'post.docx', line: slots[0]!.line, ref: `pixabay:${hits[i]!.id}` });
    };
    const jobs = {
      place_image: place,
      render_cover: () => call('render_cover', { path: 'post.docx', place: true }),
      render_pullquote: async () => {
        const { blockquotes } = (await call('find_blockquotes', { path: 'post.docx' })) as { blockquotes: { startLine: number }[] };
        await call('render_pullquote', { path: 'post.docx', line: blockquotes[0]!.startLine });
      },
      render_table: async () => {
        const { tables } = (await call('find_tables', { path: 'post.docx' })) as { tables: { startLine: number }[] };
        await call('render_table', { path: 'post.docx', line: tables[0]!.startLine, caption: 'Operators by town size' });
      },
    };
    let kept = 0;
    for (const [name, job] of Object.entries(jobs)) {
      // Made, looked at and undone; then made again, with a different picture.
      const before = await state();
      await job(0);
      const [first] = (await media(file)).filter((m) => !before.media.includes(m));
      expect(first, name).toBeTruthy();
      await call('undo_change', { path: 'post.docx' });
      expect(await state(), name).toEqual(before);
      await job(1);
      expect(await media(file), name).toHaveLength(original.media.length + ++kept);
      expect(await media(file), name).not.toContain(first);
    }
    const office = await soffice();
    if (!office && process.env.DRAFTSMAN_REQUIRE_LIBREOFFICE) throw new Error('LibreOffice is required for this test (DRAFTSMAN_REQUIRE_LIBREOFFICE) but not installed.');
    const opens = async () => {
      if (!office) return;
      const out = path.join(ws.dir, 'libreoffice');
      await promisify(execFile)(office, [`-env:UserInstallation=file://${path.join(ws.dir, 'profile')}`, '--headless', '--convert-to', 'docx:MS Word 2007 XML', '--outdir', out, file], { timeout: 120_000 });
      const names = /docx:word\/media\/[^)]+/g;
      expect((await view(path.join(out, 'post.docx'))).replace(names, 'media')).toBe((await view(file)).replace(names, 'media'));
    };
    await opens();
    for (let i = 0; i < kept; i++) await call('undo_change', { path: 'post.docx' });
    await client.close();
    expect(await state()).toEqual(original);
    expect(await part(file, 'word/document.xml')).not.toContain('<w:drawing');
    await opens();
    if (!office) t.annotate('LibreOffice is not installed, so it was not asked to open the files.');
  });
});

async function soffice(): Promise<string | undefined> {
  for (const name of ['soffice', 'libreoffice']) {
    if (await promisify(execFile)(name, ['--version'], { timeout: 60_000 }).then(() => true, () => false)) return name;
  }
  return undefined;
}

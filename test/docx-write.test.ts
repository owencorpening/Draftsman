import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { withPrintSize } from '../src/figure-size.js';
import { renumberFigures } from '../src/figures.js';
import { bodyBlocks, child } from '../src/formats/docx.js';
import { adapterFor, analyze, docxAdapter, FormatError, imageSize, lockFiles, readDocx, StaleViewError, writeDocx } from '../src/formats/index.js';

const fixtures = path.join(import.meta.dirname, 'fixtures', 'docx');
const picture = path.join(import.meta.dirname, 'fixtures', 'carousel-default.png');
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const MEDIA = /docx:word\/media\/draftsman-[0-9a-f]{12}\.png/g;

async function copy(name: string): Promise<{ dir: string; file: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-docx-write-'));
  const file = path.join(dir, name);
  await copyFile(path.join(fixtures, name), file);
  await copyFile(picture, path.join(dir, 'pic.png'));
  return { dir, file };
}

/** A .docx with this body, on demo.docx's styles and numbering. */
async function made(body: string, drop: string[] = []): Promise<{ dir: string; file: string }> {
  const { dir } = await copy('demo.docx');
  const zip = await JSZip.loadAsync(await readFile(path.join(fixtures, 'demo.docx')));
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`);
  for (const name of drop) zip.remove(name);
  const file = path.join(dir, 'made.docx');
  await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }));
  return { dir, file };
}

async function entries(file: string): Promise<Map<string, string>> {
  const zip = await JSZip.loadAsync(await readFile(file));
  const out = new Map<string, string>();
  for (const name of Object.keys(zip.files).sort()) if (!zip.files[name]!.dir) out.set(name, (await zip.file(name)!.async('nodebuffer')).toString('base64'));
  return out;
}

async function part(file: string, name: string): Promise<string> {
  return (await JSZip.loadAsync(await readFile(file))).file(name)!.async('string');
}

/** The body's blocks as XML strings, in order. */
async function blockXml(file: string): Promise<string[]> {
  const doc = new DOMParser().parseFromString(await part(file, 'word/document.xml'), 'application/xml');
  const serializer = new XMLSerializer();
  return bodyBlocks(child(doc.documentElement!, 'body')!).map((el) => serializer.serializeToString(el));
}

/** What a job does to the demo: a picture and its credit, a table turned into a linked image and caption, list and text edits, a new list. */
function jobEdits(text: string): string {
  let t = text.replace(
    '![a small-town water tower at sunrise](draftsman:pending)',
    '![a small-town water tower at sunrise](pic.png)\n\n*Photo: A. Photographer, [Pixabay license](https://pixabay.com/service/license-summary/)*',
  );
  t = t.replace(/\| Cost \|[\s\S]*?\| Saving for replacement \| 8% \|\n/, '[![Where the money goes](pic.png)](https://docs.google.com/spreadsheets/d/abc)\n\n*Figure 1. Where the money goes.*\n');
  t = t.replace('- Pairing a trainee', '- A new point.\n- Pairing a trainee');
  t = t.replace('Towns that get through', 'Towns that **get through**');
  return `${t}\n1. One\n1. Two\n    - Nested under two\n`;
}

const sofficeRun = promisify(execFile);
async function soffice(): Promise<string | undefined> {
  for (const name of ['soffice', 'libreoffice']) {
    try {
      await sofficeRun(name, ['--version'], { timeout: 60_000 });
      return name;
    } catch {
      // not installed
    }
  }
  return undefined;
}

describe('writing a job’s edit into a Word file', () => {
  it('makes the file read back as the new text', async () => {
    const { dir, file } = await copy('demo.docx');
    const { view } = await readDocx('demo.docx', dir);
    const wanted = jobEdits(view.text);
    const result = await writeDocx(view, wanted);
    expect(result.splices.length).toBeGreaterThan(0);
    // Pictures now live in the file, so the view names them there.
    expect(result.view.text.replace(MEDIA, 'pic.png')).toBe(wanted);
    expect((await readDocx(file, dir)).view.text).toBe(result.view.text);
    // The finders see the edit: two slots left, one table, a caption, the new lists.
    const a = analyze(result.view.text);
    expect(a.slots).toHaveLength(2);
    expect(a.tables).toHaveLength(1);
    expect(a.figures).toEqual([{ line: expect.any(Number), number: '1' }]);
    // The summary takes the new point (and, as in markdown, the list after it).
    expect(a.summary?.points.map((p) => p.markdown)).toContain('A new point.');
    expect(a.lists.at(-1)!.items[1]!.children.map((c) => c.text)).toEqual(['Nested under two']);
  });

  it('builds every kind of block from markdown so it reads back the same', async () => {
    // features.md, Word's own features turned into markdown, written into a different file from scratch.
    const { dir } = await copy('demo.docx');
    const markdown = (await readFile(path.join(fixtures, 'features.md'), 'utf8')).replaceAll('docx:word/media/image1.png', 'pic.png');
    const { view } = await readDocx('demo.docx', dir);
    const result = await writeDocx(view, markdown);
    expect(result.view.text.replace(MEDIA, 'pic.png')).toBe(markdown);
    expect(result.saved.length).toBeGreaterThan(20);
  });

  it('leaves every part and paragraph it didn’t change as it was', async () => {
    const { dir, file } = await copy('demo.docx');
    const before = await entries(file);
    const blocksBefore = await blockXml(file);
    const { view } = await readDocx('demo.docx', dir);
    // Change one paragraph in the middle.
    await writeDocx(view, view.text.replace('The budget is just as thin.', 'The budget is thinner still.'));
    const after = await entries(file);
    for (const [name, data] of before) if (name !== 'word/document.xml') expect(after.get(name), name).toBe(data);
    expect([...after.keys()]).toEqual([...before.keys()]);
    const blocksAfter = await blockXml(file);
    expect(blocksAfter).toHaveLength(blocksBefore.length);
    const changed = blocksAfter.map((b, i) => (b === blocksBefore[i] ? -1 : i)).filter((i) => i >= 0);
    expect(changed).toHaveLength(1);
    expect(blocksAfter[changed[0]!]).toContain('thinner still');
  });

  it('keeps the look of a paragraph it rewrites', async () => {
    const { dir, file } = await made(
      '<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="400"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:color w:val="1F4E79"/><w:sz w:val="28"/></w:rPr><w:t>A styled opening line.</w:t></w:r></w:p>',
    );
    const { view } = await readDocx(file, dir);
    expect(view.text).toBe('A styled opening line.\n');
    await writeDocx(view, 'A styled opening line, now with *emphasis*.\n');
    const [p] = await blockXml(file);
    expect(p).toContain('<w:jc w:val="center"/>');
    expect(p).toContain('<w:spacing w:after="400"/>');
    // rFonts comes before i, as the schema orders run properties.
    expect(p).toMatch(/<w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"\/><w:i\/><w:iCs\/><w:color w:val="1F4E79"\/><w:sz w:val="28"\/><\/w:rPr><w:t xml:space="preserve">emphasis<\/w:t>/);
    expect((await readDocx(file, dir)).view.text).toBe('A styled opening line, now with *emphasis*.\n');
  });

  it('puts a taken-out paragraph back exactly as it was, for undo', async () => {
    const original =
      '<w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:rPr><w:color w:val="C00000"/><w:u w:val="single"/></w:rPr><w:t>Red, underlined, and kept.</w:t></w:r></w:p>';
    const { dir, file } = await made(`<w:p><w:r><w:t>First.</w:t></w:r></w:p>${original}`);
    const { view } = await readDocx(file, dir);
    const blocks = await blockXml(file);
    const edit = await writeDocx(view, 'First.\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n');
    expect(edit.saved.map((s) => s.lines)).toEqual([['Red, underlined, and kept.']]);
    const undo = await writeDocx(edit.view, view.text, { restore: edit.saved });
    expect(undo.view.text).toBe(view.text);
    expect((await blockXml(file))[1]!.replace(/ xmlns:\w+="[^"]*"/g, '')).toBe(blocks[1]!.replace(/ xmlns:\w+="[^"]*"/g, ''));
  });

  it('writes Word captions and renumbers them, keeping a typed caption typed', async () => {
    const seq = (n: number, text: string) =>
      `<w:p><w:pPr><w:pStyle w:val="Caption"/></w:pPr><w:r><w:rPr><w:i/></w:rPr><w:t xml:space="preserve">Figure </w:t></w:r><w:fldSimple w:instr=" SEQ Figure \\* ARABIC "><w:r><w:rPr><w:i/></w:rPr><w:t>${n}</w:t></w:r></w:fldSimple><w:r><w:rPr><w:i/></w:rPr><w:t>. ${text}</w:t></w:r></w:p>`;
    const typed = '<w:p><w:r><w:rPr><w:i/></w:rPr><w:t>Figure 2. A typed caption.</w:t></w:r></w:p>';
    const { dir, file } = await made(`${seq(1, 'A Word caption.')}<w:p><w:r><w:t>Some text.</w:t></w:r></w:p>${typed}`);
    const { view } = await readDocx(file, dir);
    expect(view.text).toBe('*Figure 1. A Word caption.*\n\nSome text.\n\n*Figure 2. A typed caption.*\n');

    // A new figure goes first, then renumber_figures runs, as render_table does.
    const added = `*Figure ?. A new table.*\n\n${view.text}`;
    const r = renumberFigures(added);
    const result = await writeDocx(view, r.text);
    expect(result.view.text).toBe('*Figure 1. A new table.*\n\n*Figure 2. A Word caption.*\n\nSome text.\n\n*Figure 3. A typed caption.*\n');
    const blocks = await blockXml(file);
    expect(blocks[0]).toMatch(/w:pStyle w:val="Caption"/);
    expect(blocks[0]).toMatch(/SEQ Figure[\s\S]*<w:t xml:space="preserve">1<\/w:t>/);
    expect(blocks[1]).toMatch(/SEQ Figure[\s\S]*<w:t xml:space="preserve">2<\/w:t>/);
    expect(blocks[3]).not.toMatch(/SEQ/);
  });

  it('adds the styles, numbering and content types a file lacks', async () => {
    const { dir, file } = await made('<w:p><w:r><w:t>Only text.</w:t></w:r></w:p>', ['word/styles.xml', 'word/numbering.xml']);
    const zip = await JSZip.loadAsync(await readFile(file));
    const rels = (await zip.file('word/_rels/document.xml.rels')!.async('string'))
      .replace(/<Relationship[^>]*(styles|numbering)\.xml"\/>/g, '');
    zip.file('word/_rels/document.xml.rels', rels);
    await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }));

    const { view } = await readDocx(file, dir);
    const wanted = '# A heading\n\nOnly text.\n\n> A quote.\n\n- One\n- Two\n\n![a picture](pic.png)\n';
    const result = await writeDocx(view, wanted);
    expect(result.view.text.replace(MEDIA, 'pic.png')).toBe(wanted);
    const types = await part(file, '[Content_Types].xml');
    expect(types).toContain('/word/styles.xml');
    expect(types).toContain('/word/numbering.xml');
    expect(types).toMatch(/Extension="png"/);
    expect(await part(file, 'word/_rels/document.xml.rels')).toMatch(/Target="styles\.xml"[\s\S]*Target="numbering\.xml"|Target="numbering\.xml"[\s\S]*Target="styles\.xml"/);
  });

  it('sizes pictures to fit the page and links a linked picture', async () => {
    const { dir, file } = await made('<w:p><w:r><w:t>Text.</w:t></w:r></w:p>');
    const { view } = await readDocx(file, dir);
    await writeDocx(view, 'Text.\n\n[![A table](pic.png)](https://docs.google.com/spreadsheets/d/abc)\n');
    const xml = await part(file, 'word/document.xml');
    const { width, height } = imageSize(await readFile(picture));
    const cx = Number(/<wp:extent cx="(\d+)"/.exec(xml)![1]);
    const cy = Number(/<wp:extent cx="\d+" cy="(\d+)"/.exec(xml)![1]);
    expect(cx).toBeLessThanOrEqual(6.5 * 914400);
    expect(Math.abs(cx / cy - width / height)).toBeLessThan(0.01);
    expect(xml).toMatch(/<wp:docPr id="\d+" name="Picture \d+" descr="A table"><a:hlinkClick/);
    expect(await part(file, 'word/_rels/document.xml.rels')).toMatch(/Target="https:\/\/docs\.google\.com\/spreadsheets\/d\/abc" TargetMode="External"/);
  });

  it('puts a picture with a print size (a table figure) in at that size', async () => {
    const { dir, file } = await made('<w:p><w:r><w:t>Text.</w:t></w:r></w:p>');
    // 1000 by 400 pixels at 3 pixels to the point: 333 by 133 points.
    await writeFile(path.join(dir, 'narrow.png'), withPrintSize(PNG.sync.write(new PNG({ width: 1000, height: 400 })), 3));
    const { view } = await readDocx(file, dir);
    await writeDocx(view, 'Text.\n\n![A narrow table](narrow.png)\n');
    const xml = await part(file, 'word/document.xml');
    const cx = Number(/<wp:extent cx="(\d+)"/.exec(xml)![1]);
    const cy = Number(/<wp:extent cx="\d+" cy="(\d+)"/.exec(xml)![1]);
    expect(cx / 12700).toBeCloseTo(333.3, 0);
    expect(cy / 12700).toBeCloseTo(133.3, 0);
  });

  it('keeps a section break when the paragraph that holds it is taken out', async () => {
    const { dir, file } = await made(
      '<w:p><w:r><w:t>Before the break.</w:t></w:r></w:p><w:p><w:pPr><w:sectPr><w:type w:val="nextPage"/></w:sectPr></w:pPr><w:r><w:t>End of section one.</w:t></w:r></w:p><w:p><w:r><w:t>After.</w:t></w:r></w:p>',
    );
    const { view } = await readDocx(file, dir);
    await writeDocx(view, 'Before the break.\n\nAfter.\n');
    expect((await readDocx(file, dir)).view.text).toBe('Before the break.\n\nAfter.\n');
    expect(await part(file, 'word/document.xml')).toContain('<w:type w:val="nextPage"/>');
  });

  it('refuses a stale view, an open file and a bad picture, changing nothing', async () => {
    const { dir, file } = await copy('demo.docx');
    const { view } = await readDocx('demo.docx', dir);
    const bytes = await readFile(file);

    for (const lock of lockFiles(file)) {
      await writeFile(lock, '');
      await expect(writeDocx(view, `${view.text}\nMore.\n`)).rejects.toThrow(/is open in Word or LibreOffice[\s\S]*Close the document/);
      await rm(lock);
    }
    expect(lockFiles(path.join(dir, 'Report.docx')).map((f) => path.basename(f))).toEqual(['~$Report.docx', '.~lock.Report.docx#', '~$port.docx']);

    await expect(writeDocx(view, view.text.replace('(draftsman:pending)', '(missing.png)'))).rejects.toThrow(/missing\.png does not exist/);
    await writeFile(path.join(dir, 'notes.txt'), 'not a picture');
    await expect(writeDocx(view, view.text.replace('(draftsman:pending)', '(notes.txt)'))).rejects.toThrow(/PNG, JPEG or GIF/);
    await expect(writeDocx(view, view.text.replace('(draftsman:pending)', '(https://example.com/a.png)'))).rejects.toThrow(/files on this computer/);
    expect(await readFile(file)).toEqual(bytes);

    // Someone edits the file after it was read.
    const other = await readDocx('demo.docx', dir);
    await writeDocx(other.view, other.view.text.replace('Most people', 'Few people'));
    const changed = await readFile(file);
    await expect(writeDocx(view, `${view.text}\nMore.\n`)).rejects.toBeInstanceOf(StaleViewError);
    expect(await readFile(file)).toEqual(changed);
  });

  it('writes nothing when nothing changed', async () => {
    const { dir, file } = await copy('features.docx');
    const bytes = await readFile(file);
    const { view } = await readDocx('features.docx', dir);
    const result = await writeDocx(view, view.text);
    expect(result.splices).toEqual([]);
    expect(result.saved).toEqual([]);
    expect(await readFile(file)).toEqual(bytes);
  });

  it('is the adapter the tools use for a Word file', async () => {
    const { dir } = await copy('features.docx');
    expect(docxAdapter.handles('a/b/Report.DOCX')).toBe(true);
    expect(docxAdapter.handles('notes.md')).toBe(false);
    const view = await docxAdapter.read('features.docx', dir);
    const result = await docxAdapter.write(view, view.text.replace('Between the lists.', 'Between the two lists.'));
    expect(result.view.text).toContain('Between the two lists.');
    await expect(docxAdapter.write({ ...view, kind: 'markdown' }, 'x')).rejects.toBeInstanceOf(FormatError);
    expect(adapterFor('features.docx')).toBe(docxAdapter);
  });

  it('writes a file LibreOffice opens and reads back the same', async (t) => {
    const office = await soffice();
    if (!office) {
      if (process.env.DRAFTSMAN_REQUIRE_LIBREOFFICE) throw new Error('LibreOffice is required for this test (DRAFTSMAN_REQUIRE_LIBREOFFICE) but not installed.');
      t.skip();
      return;
    }
    const { dir, file } = await copy('demo.docx');
    const { view } = await readDocx('demo.docx', dir);
    const written = await writeDocx(view, jobEdits(view.text));
    const out = path.join(dir, 'libreoffice');
    const profile = path.join(dir, 'profile');
    await sofficeRun(office, [`-env:UserInstallation=file://${profile}`, '--headless', '--convert-to', 'docx:MS Word 2007 XML', '--outdir', out, file], { timeout: 120_000 });
    const resaved = (await readDocx(path.join(out, 'demo.docx'), dir)).view.text;
    // LibreOffice renames the pictures; everything else reads the same.
    const media = /docx:word\/media\/[^)]+/g;
    // On a mismatch, show how this LibreOffice wrote the caption's field.
    const xml = await (await JSZip.loadAsync(await readFile(path.join(out, 'demo.docx')))).file('word/document.xml')!.async('string');
    const caption = /<w:p[ >](?:(?!<\/w:p>).)*SEQ(?:(?!<\/w:p>).)*<\/w:p>/s.exec(xml)?.[0];
    expect(resaved.replace(media, 'media'), caption).toBe(written.view.text.replace(media, 'media'));
  }, 180_000);
});

// What a writer could lose when a job changes a Word file or a Google Doc.
//
// A changed paragraph is written again from its markdown, and markdown can't
// show everything a document holds. Each test is something a writer would have
// opened their document to find: a footnote gone, a comment lost, a sentence cut.

import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import JSZip from 'jszip';
import { afterAll, describe, expect, it } from 'vitest';

import { Changes } from '../src/changes.js';
import { FormatError, gdocViewOf, imageSize, parseInline, readDocx, StaleViewError, writeDocx, writeGdoc, type GdocWriteOptions, type GoogleDocument } from '../src/formats/index.js';
import { recordPictureIds } from '../src/gdoc-pictures.js';
import { loadStyle } from '../src/styles.js';
import { TableFigures } from '../src/table-figures.js';
import { FakeDocs } from './fake-docs.js';

const DEMO = path.join(import.meta.dirname, 'fixtures', 'docx', 'demo.docx');
const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';

const dirs: string[] = [];
async function folder(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-words-'));
  dirs.push(dir);
  return dir;
}
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

/** A run of text, with its run properties. */
const t = (text: string, look = '') => `<w:r>${look ? `<w:rPr>${look}</w:rPr>` : ''}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const p = (...inside: string[]) => `<w:p>${inside.join('')}</w:p>`;
const field = (code: string, result?: string) =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r>${result === undefined ? '' : `<w:r><w:fldChar w:fldCharType="separate"/></w:r>${t(result)}`}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
const note = '<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="2"/></w:r>';

async function word(...body: string[]): Promise<{ dir: string; file: string }> {
  const dir = await folder();
  const zip = await JSZip.loadAsync(await readFile(DEMO));
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body.join('')}<w:sectPr/></w:body></w:document>`);
  const file = path.join(dir, 'a.docx');
  await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }));
  return { dir, file };
}

const bodyOf = async (file: string) => /<w:body>([\s\S]*)<w:sectPr\/><\/w:body>/.exec(await (await JSZip.loadAsync(await readFile(file))).file('word/document.xml')!.async('string'))![1]!;

/** Changes `from` to `to` in a Word file with this body; gives its new body XML and what it reads as. */
async function edit(body: string[], from: string, to: string) {
  const { dir, file } = await word(...body);
  const { view } = await readDocx('a.docx', dir);
  expect(view.text).toContain(from);
  const result = await writeDocx(view, view.text.replace(from, to));
  return { xml: await bodyOf(file), text: result.view.text, saved: result.saved, dir, file };
}

describe('a Word file’s own words', () => {
  it('keeps a footnote at its word when the sentence around it changes', async () => {
    const { xml } = await edit([p(t('Pipes last 80 years'), note, t(' in dry soil.'))], 'dry soil', 'wet soil');
    expect(xml).toBe(p(t('Pipes last 80 years'), note, t(' in wet soil.')));
  });

  it('keeps a footnote after the words that replace the ones it was on', async () => {
    const { xml } = await edit([p(t('Pipes last 80 years'), note, t(' in dry soil.'))], '80 years', 'a lifetime 👩‍🚀');
    expect(xml).toBe(p(t('Pipes last a lifetime 👩‍🚀'), note, t(' in dry soil.')));
  });

  it('keeps an editor’s comment on the words it was about', async () => {
    const open = '<w:commentRangeStart w:id="7"/>';
    const close = '<w:commentRangeEnd w:id="7"/><w:r><w:commentReference w:id="7"/></w:r>';
    const { xml } = await edit([p(t('The town '), open, t('saved early'), close, t(' and well.'))], 'and well', 'and often');
    expect(xml).toBe(p(t('The town '), open, t('saved early'), close, t(' and often.')));
  });

  it('keeps the bookmark a cross-reference points at on the caption’s number only', async () => {
    const caption = p('<w:pPr><w:pStyle w:val="Caption"/></w:pPr>', '<w:bookmarkStart w:id="1" w:name="_Ref1"/>', t('Figure '), field('SEQ Figure \\* ARABIC', '1'), '<w:bookmarkEnd w:id="1"/>', t('. Old words.'));
    const { xml } = await edit([caption], 'Old words', 'New words');
    // The bookmark still ends before the caption's words: "see Figure 1" must not become "see Figure 1. New words."
    expect(xml).toMatch(/<w:bookmarkStart w:id="1" w:name="_Ref1"\/>.*SEQ Figure.*<w:bookmarkEnd w:id="1"\/><w:r><w:t xml:space="preserve">\. New words\./);
  });

  it('reads all of a sentence that has an index entry in it', async () => {
    const { dir } = await word(p(t('Water towers '), field('XE "tower"'), t('hold a day’s supply.')));
    // The words after the entry used to be missing, and an edit would have deleted them.
    expect((await readDocx('a.docx', dir)).view.text).toBe('Water towers hold a day’s supply.\n');
  });

  it.each([
    ['a tracked deletion', p(t('Keep '), '<w:del w:id="1" w:author="Ed"><w:r><w:delText>this too </w:delText></w:r></w:del>', t('and this.')), 'tracked change'],
    ['a tracked insertion', p(t('Keep '), '<w:ins w:id="1" w:author="Ed">', t('maybe '), '</w:ins>', t('and this.')), 'tracked change'],
    ['an equation', p(t('Keep '), '<m:oMath><m:r><m:t>E=mc</m:t></m:r></m:oMath>', t(' and this.')), 'equation'],
    ['a citation', p(t('Keep '), field('ADDIN ZOTERO_ITEM {}', '(Lee 2020)'), t(' and this.')), 'citation'],
    ['a power of ten', p(t('Keep 10'), t('6', '<w:vertAlign w:val="superscript"/>'), t(' and this.')), 'superscript'],
    ['struck-through words', p(t('Keep '), t('not this ', '<w:strike/>'), t('and this.')), 'struck-through'],
    ['a text box', p(t('Keep '), '<w:r><w:pict/></w:r>', t('and this.')), 'drawing'],
    ['a link to a heading', p(t('Keep '), '<w:hyperlink w:anchor="_Toc1">', t('section 2'), '</w:hyperlink>', t(' and this.')), 'link to another place'],
  ])('refuses a change that would lose %s, names it, and leaves the file alone', async (_what, body, named) => {
    const { dir, file } = await word(body);
    const before = await readFile(file);
    const { view } = await readDocx('a.docx', dir);
    const change = writeDocx(view, view.text.replace('and this', 'and that'));
    await expect(change).rejects.toThrow(FormatError);
    await expect(change).rejects.toThrow(named);
    await expect(change).rejects.toThrow('Nothing was changed');
    expect((await readFile(file)).equals(before)).toBe(true);
  });

  it('refuses to turn a table with a footnote into a picture of it, before it makes a Google Sheet', async () => {
    const cell = (...inside: string[]) => `<w:tc>${p(...inside)}</w:tc>`;
    const table = `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid><w:tr>${cell(t('Cost'))}${cell(t('Share'))}</w:tr><w:tr>${cell(t('Pipes'), note)}${cell(t('40%'))}</w:tr></w:tbl>`;
    const { dir } = await word(table, p(t('After.')));
    const { view } = await readDocx('a.docx', dir);
    await expect(writeDocx(view, 'Words in place of the table.\n\nAfter.\n')).rejects.toThrow('footnote');

    const sheets: string[] = [];
    const google = { secrets: [], unavailable: async () => undefined, createSheet: async (title: string) => (sheets.push(title), { id: 's', url: 'https://example.com/s', shared: true }) };
    const style = loadStyle('default', dir);
    const figures = new TableFigures({ cwd: dir, imagesFolder: 'images', style, google: google as never, render: async () => Buffer.from('') });
    await expect(figures.render({ path: 'a.docx', line: 1, caption: 'Costs' })).rejects.toThrow('footnote');
    expect(sheets).toEqual([]);
    expect(existsSync(path.join(dir, 'images'))).toBe(false);
  });

  it('still changes the paragraph beside one it can’t rewrite, and leaves that one exactly as it was', async () => {
    const tracked = p(t('Mine '), '<w:del w:id="1" w:author="Ed"><w:r><w:delText>old</w:delText></w:r></w:del>', t('שלום 👩‍🚀.', '<w:rtl/>'));
    const { xml } = await edit([tracked, p(t('Change me.')), tracked], 'Change me', 'Changed');
    expect(xml).toBe(tracked + p(t('Changed.')) + tracked);
  });

  it('doesn’t give the whole paragraph the look of its first word', async () => {
    const { xml } = await edit([p(t('NOTE ', '<w:color w:val="FF0000"/>'), t('Boil the water for one full minute.'))], 'one full minute', 'three minutes');
    expect(xml).not.toContain('FF0000');
  });

  it('keeps bold in Hebrew and Arabic, which Word marks apart from other bold', async () => {
    const { xml, text } = await edit([p('<w:pPr><w:bidi/></w:pPr>', t('שלום ', '<w:rtl/>'), t('עולם', '<w:bCs/><w:rtl/>'), t(' טוב', '<w:rtl/>'))], 'טוב', 'חדש');
    expect(text).toBe('שלום **עולם** חדש\n');
    expect(xml).toMatch(/<w:bCs\/><w:rtl\/><\/w:rPr><w:t xml:space="preserve">עולם</);
    expect(xml).toContain('<w:bidi/>');
  });

  it('doesn’t add a blank page when it rewrites the last paragraph of a section, and undo leaves one break', async () => {
    const last = p('<w:pPr><w:sectPr><w:type w:val="nextPage"/></w:sectPr></w:pPr>', t('Ends the section.'));
    const rest = p(t('Next page.'));
    const rewritten = await edit([last, rest], 'Ends', 'Closes');
    expect(rewritten.xml.match(/<w:sectPr>/g)).toHaveLength(1);

    const removed = await edit([last, rest], 'Ends the section.\n\n', '');
    const { view } = await readDocx('a.docx', removed.dir);
    await writeDocx(view, `Ends the section.\n\n${view.text}`, { restore: removed.saved });
    expect(await bodyOf(removed.file)).toBe(last + rest);
  });

  it('reads the numbers in a table’s form fields, and leaves out a row whose deletion is tracked', async () => {
    const row = (props: string, ...cells: string[]) => `<w:tr>${props}${cells.join('')}</w:tr>`;
    const cell = (inside: string) => `<w:tc>${inside}</w:tc>`;
    const control = (inside: string) => `<w:sdt><w:sdtContent>${inside}</w:sdtContent></w:sdt>`;
    const { dir } = await word(
      `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>${row('', cell(p(t('Cost'))), cell(p(t('Share'))))}${row('', cell(control(p(t('Pipes')))), control(cell(p(t('40%')))))}${row('<w:trPr><w:del w:id="1" w:author="Ed"/></w:trPr>', cell(p(t('Old'))), cell(p(t('99%'))))}</w:tbl>`,
    );
    // A figure is drawn from this: blank cells or a struck row would be a wrong picture.
    expect((await readDocx('a.docx', dir)).view.text).toBe('| Cost | Share |\n| --- | --- |\n| Pipes | 40% |\n');
  });

  it('refuses when a co-author saved the file after it was read, and keeps their words', async () => {
    const { dir, file } = await word(p(t('First.')), p(t('Second.')));
    const { view } = await readDocx('a.docx', dir);
    const theirs = await word(p(t('First.')), p(t('Second, by a co-author.')));
    await writeFile(file, await readFile(theirs.file));
    await expect(writeDocx(view, view.text.replace('First', 'Mine'))).rejects.toThrow(StaleViewError);
    expect((await readDocx('a.docx', dir)).view.text).toBe('First.\n\nSecond, by a co-author.\n');
  });

  it('undo brings back a paragraph with its footnote and comment where they were', async () => {
    const whole = p(t('Pipes last '), '<w:commentRangeStart w:id="7"/>', t('80 years'), '<w:commentRangeEnd w:id="7"/><w:r><w:commentReference w:id="7"/></w:r>', note, t('.'));
    const { dir, file } = await word(whole, p(t('End.')));
    const changes = new Changes({ cwd: dir, cacheDir: path.join(dir, 'cache') });
    await changes.apply({ path: 'a.docx', startLine: 1, endLine: 1, original: 'Pipes last 80 years.', replacement: 'Pipes can last 80 years or so.' });
    expect(await bodyOf(file)).toContain('footnoteReference');
    await changes.undo({ path: 'a.docx' });
    expect(await bodyOf(file)).toBe(whole + p(t('End.')));
  });
});

describe('text on its way through markdown', () => {
  it('keeps a link whose address has brackets, and adds nothing to the sentence', async () => {
    const url = 'https://en.wikipedia.org/wiki/Tower_(structure)';
    expect(parseInline(`See [the tower](${url}) here.`)).toEqual([
      { type: 'text', text: 'See ', bold: false, italic: false },
      { type: 'text', text: 'the tower', bold: false, italic: false, link: url },
      { type: 'text', text: ' here.', bold: false, italic: false },
    ]);
  });

  it('keeps an italic credit whole when a link in it has an asterisk or underscore', () => {
    for (const mark of ['*', '_']) {
      expect(parseInline(`${mark}Photo: [Lee](https://example.com/a${mark}b)${mark}`).map((r) => (r.type === 'text' ? [r.text, r.italic, r.link] : r))).toEqual([
        ['Photo: ', true, undefined],
        ['Lee', true, `https://example.com/a${mark}b`],
      ]);
    }
  });

  it('keeps a "#" that ends a heading', async () => {
    const heading = '<w:pPr><w:pStyle w:val="Heading2"/></w:pPr>';
    const { xml } = await edit([p(heading, t('Why we are number #'))], 'Why', 'How');
    expect(xml).toContain('How we are number #<');
  });

  it('gives a JPEG or GIF its own proportions in Word, not another picture’s', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc4, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0x01, 0x90, 0x03, 0x20, 3, 0, 0, 0, 0]);
    expect(imageSize(jpeg)).toEqual({ type: 'jpeg', width: 800, height: 400 });
    expect(imageSize(Buffer.concat([Buffer.from('GIF89a'), Buffer.from([0x20, 0x03, 0x90, 0x01, 0, 0, 0])]))).toEqual({ type: 'gif', width: 800, height: 400 });
  });
});

type Part = Record<string, unknown>;
const run = (content: string, textStyle: Part = {}, more: Part = {}): Part => ({ textRun: { content, textStyle, ...more } });
const para = (...elements: Part[]): Part => ({ paragraph: { elements, paragraphStyle: { namedStyleType: 'NORMAL_TEXT', direction: 'LEFT_TO_RIGHT' } } });

/** A Google Doc with these paragraphs, its indices counted as Google counts them. */
function gdoc(...body: Part[]): FakeDocs {
  const content = [{ sectionBreak: {} }, ...body];
  const blank = { documentId: 'doc', revisionId: 'r1', body: { content } } as unknown as GoogleDocument;
  return new FakeDocs(new FakeDocs(blank).document());
}
const options: GdocWriteOptions = { quoteStyles: ['HEADING_6'], imageUri: async (src) => `https://example.com/${src}` };

async function editDoc(docs: FakeDocs, from: string, to: string) {
  const view = gdocViewOf(docs.document(), options);
  expect(view.text).toContain(from);
  return writeGdoc(view, view.text.replace(from, to), docs, options);
}
/** The Doc's paragraphs, without the indices that move. */
const paragraphs = (docs: FakeDocs) => JSON.parse(JSON.stringify(docs.document().body!.content!.slice(1), (k, v: unknown) => (k === 'startIndex' || k === 'endIndex' ? undefined : v))) as Part[];

describe('a Google Doc’s own words', () => {
  it('changes the right words when emoji and Hebrew come before them', async () => {
    const before = para(run('👩‍🚀🇮🇱 '), run('שלום', { bold: true }), run(' עולם 👍\n'));
    const docs = gdoc(before, para(run('Change '), run('me 👍🏽', { italic: true }), run(' now.\n')), before);
    const result = await editDoc(docs, 'now', '🎉 later');
    expect(result.view.text).toBe('👩‍🚀🇮🇱 **שלום** עולם 👍\n\nChange *me 👍🏽* 🎉 later.\n\n👩‍🚀🇮🇱 **שלום** עולם 👍\n');
    const [first, , last] = paragraphs(docs);
    expect(first).toEqual(before);
    expect(last).toEqual(before);
  });

  it.each([
    ['a footnote', { footnoteReference: { footnoteId: 'f1', footnoteNumber: '1' } }, 'footnote'],
    ['an equation', { equation: {} }, 'equation'],
    ['a co-author’s suggested cut', run('this too ', {}, { suggestedDeletionIds: ['s1'] }), 'suggestion'],
    ['a co-author’s suggested words', run('maybe ', {}, { suggestedInsertionIds: ['s1'] }), 'suggestion'],
    ['a person chip', { person: { personId: 'p1' } }, 'smart chip'],
    ['a power of ten', run('6', { baselineOffset: 'SUPERSCRIPT' }), 'superscript'],
    ['struck-through words', run('not this ', { strikethrough: true }), 'struck-through'],
    ['a link to a heading', run('section 2', { link: { headingId: 'h.1' } }), 'link to another place'],
  ])('refuses a change that would lose %s, names it, and sends Google nothing', async (_what, part, named) => {
    const docs = gdoc(para(run('Keep '), part, run('and this.\n')), para(run('End.\n')));
    const before = docs.document();
    const change = editDoc(docs, 'and this', 'and that');
    await expect(change).rejects.toThrow(FormatError);
    await expect(change).rejects.toThrow(named);
    expect(docs.batches).toHaveLength(0);
    expect(docs.document()).toEqual(before);
  });

  it('refuses to take out two paragraphs with an equation of its own line between them', async () => {
    const docs = gdoc(para(run('One.\n')), para({ equation: {} }, run('\n')), para(run('Two.\n')), para(run('End.\n')));
    // The markdown shows nothing between One and Two, so nobody would have known it went.
    await expect(editDoc(docs, 'One.\n\nTwo.', 'Both.')).rejects.toThrow('equation');
    expect(docs.batches).toHaveLength(0);
  });

  it('doesn’t give the whole paragraph the look of its first word', async () => {
    const red = { foregroundColor: { color: { rgbColor: { red: 1 } } } };
    const docs = gdoc(para(run('NOTE ', red), run('Boil the water for one full minute.\n')), para(run('End.\n')));
    await editDoc(docs, 'one full minute', 'three minutes');
    expect(JSON.stringify(paragraphs(docs)[0])).not.toContain('foregroundColor');
  });

  it('still knows whose photo it is after the picture moves', async () => {
    const dir = await folder();
    const file = path.join(dir, 'pic.png.provenance.json');
    await writeFile(file, JSON.stringify({ image: { file: 'pic.png', gdocObjectIds: ['kix.old'] }, license: 'x' }));
    // Google gives a moved picture a new ID; review finds the credit by it.
    await recordPictureIds(dir, [{ src: 'gdoc:kix.old', objectId: 'kix.new' }]);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ image: { file: 'pic.png', gdocObjectIds: ['kix.old', 'kix.new'] }, license: 'x' });
  });
});

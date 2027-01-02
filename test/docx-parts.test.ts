// Text outside a Word file's main text: where the checks say it is, what they
// leave out because Word doesn't show it, and what the side panel does with it.

import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { checkDocument } from '../src/document-checks.js';
import { docxModel } from '../src/formats/docx-model.js';
import { openDocx } from '../src/formats/docx.js';
import { packageFromFlatOpc } from '../src/formats/flat-opc.js';
import { DOCX_LIMITS } from '../src/formats/safe-docx.js';
import { readStoredMailbox } from '../src/formats/docx-mailbox.js';
import { mailboxXml } from '../src/mailbox-part.js';
import type { Mailbox } from '../src/mailbox.js';
import { PanelMailbox } from '../src/panel-mailbox.js';
import { applyFinding, decideAltText, jumpTo, officeHost } from '../src/panels/word/panel.js';
import { fakeOffice } from './fake-office.js';
import { flat } from './flat-docx.js';
import { PanelPages } from './panel-page.js';

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${REL}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"`;
const ROOTS = { header: 'hdr', footer: 'ftr', footnotes: 'footnotes', endnotes: 'endnotes', comments: 'comments' };
type Kind = keyof typeof ROOTS;

const r = (words: string) => `<w:r><w:t xml:space="preserve">${words}</w:t></w:r>`;
const p = (content: string, props = '') => `<w:p><w:pPr>${props}</w:pPr>${content}</w:p>`;
const pale = (words: string) => p(`<w:r><w:rPr><w:color w:val="CCCCCC"/></w:rPr><w:t>${words}</w:t></w:r>`);
const logo = (id: number) => p(`<w:r><w:drawing><wp:inline><wp:docPr id="${id}" name="Logo"/></wp:inline></w:drawing></w:r>`);
const box = (content: string) => `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><wp:docPr id="9" name="Box"/><a:graphic><a:graphicData><wps:wsp><wps:txbx><w:txbxContent>${content}</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice></mc:AlternateContent></w:r>`;
const refs = (...all: [Kind, string, string][]) => all.map(([kind, type, id]) => `<w:${kind}Reference w:type="${type}" r:id="${id}"/>`).join('');
const section = (inside: string) => `<w:sectPr>${inside}</w:sectPr>`;
const noteRef = (kind: string, id: number, more = '') => `<w:r><w:${kind}Reference w:id="${id}"${more}/></w:r>`;
const note = (kind: string, id: number, content: string) => `<w:${kind} w:id="${id}">${content}</w:${kind}>`;

/** `parts`: the other parts, by file name without .xml; the relationship has the same name as the file. */
async function docx(body: string, parts: Record<string, [Kind, string]> = {}, settings = ''): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>');
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${body}</w:body></w:document>`);
  zip.file('word/settings.xml', `<w:settings ${NS}>${settings}</w:settings>`);
  for (const [name, [kind, xml]] of Object.entries(parts)) zip.file(`word/${name}.xml`, `<w:${ROOTS[kind]} ${NS}>${xml}</w:${ROOTS[kind]}>`);
  zip.file('word/_rels/document.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${Object.entries(parts).map(([name, [kind]]) => `<Relationship Id="${name}" Type="${REL}/${kind}" Target="${name}.xml"/>`).join('')}</Relationships>`);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

const open = async (bytes: Buffer) => openDocx(bytes, 'a.docx', { others: true });
/** Where each thing found is, and its words. */
async function found(bytes: Buffer): Promise<string[]> {
  const model = docxModel(await open(bytes));
  // The panel gets the document from Word as one XML file, and must read the same.
  expect(docxModel(packageFromFlatOpc(await flat(bytes)))).toEqual(model);
  return checkDocument(model, { palette: [], fonts: [], spacing: {} }).findings.map((f) => `${f.location.part ?? 'the main text'}: ${f.location.type === 'text' ? f.location.text : f.location.picture}`);
}

describe('where it is, in words a writer knows', () => {
  it('a header in a document with one section', async () => {
    const bytes = await docx(p(r('Words')) + section(refs(['header', 'default', 'h1'])), { h1: ['header', logo(1)] });
    expect(await found(bytes)).toEqual(['the header: h1:1']);
    const { findings } = checkDocument(docxModel(await open(bytes)), { palette: [], fonts: [], spacing: {} });
    expect(findings[0]!.message).toBe('This picture in the header has no alt text.');
  });

  it('a header that goes on through later sections is one finding, and a section’s own one names it', async () => {
    const body = p(r('One'), section(refs(['header', 'default', 'h1'], ['footer', 'default', 'f1']))) + p(r('Two'), section('')) + p(r('Three')) + section(refs(['header', 'default', 'h2'], ['footer', 'default', 'f1']));
    expect(await found(await docx(body, { h1: ['header', pale('First')], h2: ['header', pale('Third')], f1: ['footer', pale('Foot')] }))).toEqual(['the header of section 1: First', 'the header of section 3: Third', 'the footer of section 1: Foot']);
  });

  it('first-page and even-page headers, only where Word shows them', async () => {
    const parts: Record<string, [Kind, string]> = { h1: ['header', pale('Odd')], h2: ['header', pale('Even')], h3: ['header', pale('First')] };
    const all = refs(['header', 'default', 'h1'], ['header', 'even', 'h2'], ['header', 'first', 'h3']);
    expect(await found(await docx(p(r('x')) + section(all), parts))).toEqual(['the header: Odd']);
    expect(await found(await docx(p(r('x')) + section(`${all}<w:titlePg/>`), parts, '<w:evenAndOddHeaders/>'))).toEqual(['the odd-page header: Odd', 'the first-page header: First', 'the even-page header: Even']);
    // The second section shows the first one's first-page header.
    expect(await found(await docx(p(r('x'), section(all)) + section('<w:titlePg/>'), parts))).toEqual(['the header of section 1: Odd', 'the first-page header of section 2: First']);
  });

  it('notes by the number Word gives them, in the order of the text', async () => {
    const parts: Record<string, [Kind, string]> = {
      footnotes: ['footnotes', `<w:footnote w:type="separator" w:id="0">${pale('line')}</w:footnote>${note('footnote', 5, pale('Second'))}${note('footnote', 7, pale('First'))}${note('footnote', 8, pale('Starred'))}${note('footnote', 9, pale('Unused'))}${note('footnote', 10, pale('Gone'))}`],
      endnotes: ['endnotes', [1, 2, 3, 4].map((n) => note('endnote', n, n === 4 ? pale('Fourth') : p(''))).join('')],
    };
    const text = p(noteRef('footnote', 7) + noteRef('footnote', 8, ' w:customMarkFollows="1"') + `<w:del>${noteRef('footnote', 10)}</w:del>` + noteRef('footnote', 5) + [1, 2, 3, 4].map((n) => noteRef('endnote', n)).join(''));
    expect(await found(await docx(text, parts))).toEqual(['footnote 1: First', 'a footnote: Starred', 'footnote 2: Second', 'endnote iv: Fourth']);
    // Numbered again on each page, the file can't say which number shows.
    expect(await found(await docx(text, parts, '<w:footnotePr><w:numRestart w:val="eachPage"/></w:footnotePr>'))).toEqual(['a footnote: First', 'a footnote: Starred', 'a footnote: Second', 'endnote iv: Fourth']);
  });

  it('comments by who wrote them', async () => {
    const bytes = await docx(p(r('Words')), { comments: ['comments', `<w:comment w:id="0" w:author="Ann Lee">${pale('Check this')}</w:comment><w:comment w:id="1">${pale('And this')}</w:comment>`] });
    expect(await found(bytes)).toEqual(['a comment by Ann Lee: Check this', 'a comment: And this']);
  });

  it('text boxes by the words they are near, also in a header', async () => {
    const bytes = await docx(p(r('The river has fallen again this year')) + p(box(logo(4))) + p(r('Next') + box(logo(5))) + section(refs(['header', 'default', 'h1'])), { h1: ['header', p(box(logo(4)))] });
    expect(await found(bytes)).toEqual(['a text box near “The river has fallen again”: 4', 'a text box near “Next”: 5', 'a text box in the header: h1:4']);
  });

  it('leaves the other four checks and the paragraph numbers to the main text', async () => {
    const plain = docxModel(await open(await docx(p(r('One')) + logo(1))));
    const more = docxModel(await open(await docx(p(box(pale('word '.repeat(400))) + r('One')) + logo(1) + section(refs(['header', 'default', 'h1'])), { h1: ['header', pale('word '.repeat(400))] })));
    const brand = { palette: ['#1f2933'], fonts: ['Inter'], spacing: { text: { after: 8 } } };
    const [a, b] = [checkDocument(plain, brand), checkDocument(more, brand)];
    for (const k of ['blockiness', 'colorDrift', 'fontDrift', 'spacing'] as const) expect(b.metrics[k]).toEqual(a.metrics[k]);
    expect(b.findings.find((f) => f.kind === 'alt-missing')!.location).toEqual({ type: 'picture', paragraph: 1, picture: '1' });
  });

  it('isn’t read by the jobs that only change the main text, and is refused when it is hostile', async () => {
    const entity = await docx(p(r('x')) + section(refs(['header', 'default', 'h1'])), { h1: ['header', p('')] });
    const zip = await JSZip.loadAsync(entity);
    zip.file('word/h1.xml', '<!DOCTYPE x [<!ENTITY a "aaaa">]><x>&a;</x>');
    const bytes = await zip.generateAsync({ type: 'nodebuffer' });
    expect(docxModel(await openDocx(bytes)).parts).toBeUndefined();
    const pkg = await open(bytes);
    expect(() => docxModel(pkg)).toThrow(/declares its own document type/);

    // Each header is within the limit for one part; together they aren't.
    const names = Array.from({ length: 6 }, (_, i) => `h${i}`);
    const many = '<w:p/>'.repeat(DOCX_LIMITS.documentPieces / 5);
    const body = names.map((n) => p('', section(refs(['header', 'default', n])))).join('');
    const big = await open(await docx(body, Object.fromEntries(names.map((n) => [n, ['header', many]]))));
    expect(() => docxModel(big)).toThrow(/elements and attributes, more than Draftsman can read safely/);
  });
});

/** A document whose header has a logo with the same id as a picture in the text, after sync_panel drafted alt text for both. */
async function synced() {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-parts-'));
  const file = path.join(dir, 'a.docx');
  await writeFile(file, await docx(p(r('Words')) + logo(1) + section(refs(['header', 'default', 'header1'])), { header1: ['header', logo(1) + pale('Draft')] }));
  const sync = (drafts: { picture: string; text: string }[] = []) => new PanelMailbox({ cwd: dir }).sync('a.docx', drafts);
  await sync([{ picture: '1', text: 'A dam' }, { picture: 'header1:1', text: 'The logo' }]);
  const read = async () => {
    const bytes = await readFile(file);
    return { bytes, mailbox: ((await readStoredMailbox((await openDocx(bytes)).zip)) as { mailbox: Mailbox }).mailbox };
  };
  return { ...(await read()), sync, read };
}

describe('in the side panel', () => {
  it('sync_panel lists them with the place, and tells pictures with one id apart', async () => {
    const { mailbox, sync } = await synced();
    expect(mailbox.findings.map((f) => [f.message, f.location.part])).toEqual([
      [expect.stringMatching(/^This text in the header is hard to read: #cccccc on white/), 'the header'],
      ['This picture has no alt text.', undefined],
      ['This picture in the header has no alt text.', 'the header'],
    ]);
    expect(mailbox.altText.map((d) => [d.picture, d.text])).toEqual([['1', 'A dam'], ['header1:1', 'The logo']]);
    await expect(sync([{ picture: 'header2:1', text: 'x' }])).rejects.toThrow(/No picture .* has the id header2:1/);
  });

  it('Jump, Apply and Approve leave the document alone and say where it is', async () => {
    const { bytes, mailbox } = await synced();
    const office = await fakeOffice(bytes, { mailbox: mailboxXml(mailbox) });
    const host = officeHost(office);
    for (const f of mailbox.findings.filter((g) => g.location.part)) expect(await jumpTo(host, f)).toEqual({ found: false, why: 'elsewhere', part: 'the header' });
    expect(office.selected).toBeNull();
    expect(await applyFinding(host, mailbox.findings[0]!.id)).toEqual({ done: false, why: 'no-fix' });
    expect(await decideAltText(host, 'header1:1', { kind: 'approve' })).toEqual({ done: false, why: 'elsewhere', part: 'the header' });
    expect(office.pictures.flat().map((x) => x.alt)).toEqual(['']);
    // The one in the text, with the same id in Word, still works.
    expect(await decideAltText(host, '1', { kind: 'approve' })).toMatchObject({ done: true });
    expect(office.pictures.flat().map((x) => x.alt)).toEqual(['A dam']);
  });

  describe('as the person sees it', () => {
    let pages: PanelPages;
    beforeAll(async () => void (pages = await PanelPages.start()), 60_000);
    afterAll(async () => void (await pages?.close()));

    it('says where to look', { timeout: 60_000 }, async () => {
      const { bytes, mailbox } = await synced();
      const page = await pages.open({ unlocked: true, document: { docx: bytes.toString('base64'), mailbox: mailboxXml(mailbox), brand: '' } });
      const said = async (button: string, item: string) => {
        await page.$eval(`[aria-label^="${button}"]`, (b) => (b as HTMLElement).click());
        await page.waitForSelector(`${item} .problem`);
        return page.$eval(`${item} .problem`, (e) => e.textContent);
      };
      expect(await said('Jump: This text in the header', '#findings li:nth-child(1)')).toBe('The panel can’t jump there. Look in the header for “Draft”.');
      expect(await said('Jump: picture header1:1', '#findings li:nth-child(3)')).toBe('The panel can’t jump there. Look in the header.');
      expect(await said('Approve: Alt text for picture header1:1', '#drafts li:nth-child(2)')).toBe('The panel can’t reach this picture, which is in the header. Set its alt text in Word: right-click it, then View Alt Text.');
      await page.browserContext().close();
    });
  });
});

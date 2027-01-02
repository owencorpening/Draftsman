// The Word side panel on documents that aren't simple, and when Word says no
// or nothing at all: it never stays stuck, never changes the wrong place, and
// each failure says what to do next.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import JSZip from 'jszip';
import type { Page } from 'puppeteer-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BRAND_NS, brandXml, type BrandFile } from '../src/brand.js';
import { docxModel } from '../src/formats/docx-model.js';
import { flatOpcParts, packageFromFlatOpc } from '../src/formats/flat-opc.js';
import { mailboxFromXml, mailboxXml } from '../src/mailbox-part.js';
import type { Fix, Mailbox, MailboxFinding } from '../src/mailbox.js';
import { applyFinding, checkOpenDocument, decideAltText, jumpTo, NotNoted, officeHost, readMailbox, skipFinding, whatNext, WordSilent } from '../src/panels/word/panel.js';
import { bigDocx } from './big-docx.js';
import { fakeOffice, type FakeOffice } from './fake-office.js';
import { flat } from './flat-docx.js';
import { PanelPages, type OpenOptions } from './panel-page.js';

const brand = { palette: ['#1f2933'], fonts: ['Calibri'], spacing: {} };

/** features.docx with another body. */
async function docx(body: string): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await readFile(path.join(import.meta.dirname, 'fixtures', 'docx', 'features.docx')));
  const xml = await zip.file('word/document.xml')!.async('string');
  zip.file('word/document.xml', `${xml.slice(0, xml.indexOf('<w:body>'))}<w:body>${body}<w:sectPr/></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}
const r = (text: string, color = '') => `<w:r><w:rPr>${color && `<w:color w:val="${color}"/>`}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
const p = (inner: string, after = '') => `<w:p><w:pPr>${after && `<w:spacing w:after="${after}"/>`}</w:pPr>${inner}</w:p>`;

const finding = (paragraph: number, text: string, fix: Fix, more: object = {}): MailboxFinding => ({ id: 'f-1', kind: fix.set === 'spacing' ? 'spacing' : 'color-drift', location: { type: 'text', paragraph, text, ...more }, message: 'A finding.', fix, status: 'open' });
const recolor: Fix = { set: 'color', from: '#999999', to: '#1f2933' };
const respace: Fix = { set: 'spacing', from: { after: 20 }, to: { after: 8 } };
const mailbox = (f: MailboxFinding[], altText: Mailbox['altText'] = []): Mailbox => ({ version: 2, findings: f, altText, corrections: [], log: [] }) as Mailbox;

async function open(body: string, f: MailboxFinding[] = [], altText: Mailbox['altText'] = []): Promise<FakeOffice> {
  return fakeOffice(await docx(body), { mailbox: mailboxXml(mailbox(f, altText)) });
}
const first = (office: FakeOffice) => (mailboxFromXml(office.parts[0]!.xml) as { mailbox: Mailbox }).mailbox.findings[0]!.status;
const unchanged = (office: FakeOffice, was: string) => {
  expect(JSON.stringify(office.looks)).toBe(was);
  expect(first(office)).toBe('open');
};

describe('documents that aren’t simple', () => {
  it('tracked changes: reads the text as it will be, and applies where it is', async () => {
    const office = await open(p(`${r('We keep ')}<w:del w:id="1" w:author="A"><w:r><w:delText>two</w:delText></w:r></w:del><w:ins w:id="2" w:author="A">${r('three', '999999')}</w:ins>${r(' pumps.')}`), [finding(0, 'three', recolor, { before: 'We keep ', after: ' pumps.' })]);
    const checked = await checkOpenDocument(officeHost(office), brand);
    expect(checked.findings.find((f) => f.kind === 'color-drift')!.location).toMatchObject({ text: 'three', before: 'We keep ', after: ' pumps.' });
    // Word can give the deleted words too: the place is then lost, not guessed.
    office.texts[0] = 'We keep twothree pumps.';
    office.looks[0]!.color = '#999999';
    expect(await applyFinding(officeHost(office), 'f-1')).toEqual({ done: false, why: 'lost' });
    office.texts[0] = 'We keep three pumps.';
    expect((await applyFinding(officeHost(office), 'f-1')).done).toBe(true);
    expect(office.looks[0]!.color).toBe('#1f2933');
  });

  it('comments and footnotes: their marks in Word’s text don’t lose a place', async () => {
    const office = await open(
      p(`<w:commentRangeStart w:id="0"/>${r('A claim', '999999')}<w:commentRangeEnd w:id="0"/><w:r><w:commentReference w:id="0"/></w:r><w:r><w:footnoteReference w:id="2"/></w:r>${r(' with a source.', '999999')}`, '400'),
      [finding(0, 'A claim with a source.', respace)],
    );
    expect((await checkOpenDocument(officeHost(office), brand)).metrics.blockiness.words).toBe(5);
    office.texts[0] = 'A claim\u0005\u0002 with a source.';
    expect((await applyFinding(officeHost(office), 'f-1')).done).toBe(true);
    expect(office.looks[0]!.after).toBe(8);
    // Word's search can't find words with a mark in them: Jump shows the paragraph, and Apply leaves the color alone.
    const color = finding(0, 'A claim with a source.', recolor);
    expect(await jumpTo(officeHost(office), color)).toMatchObject({ found: true });
    expect(office.selected).toEqual({ paragraph: 0 });
    office.parts[0]!.xml = mailboxXml(mailbox([color]));
    const was = JSON.stringify(office.looks);
    expect(await applyFinding(officeHost(office), 'f-1')).toEqual({ done: false, why: 'lost' });
    unchanged(office, was);
  });

  it('text boxes: their words and paragraphs aren’t counted with the document’s', async () => {
    const box = `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><wp:docPr id="9" name="Box"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><wps:wsp><wps:txbx><w:txbxContent>${p(r('In the box', '999999'))}</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict/></mc:Fallback></mc:AlternateContent></w:r>`;
    const office = await open(p(`${box}${r('Beside the box')}`) + p(r('Pale', '999999')), [finding(1, 'Pale', recolor)]);
    const checked = await checkOpenDocument(officeHost(office), brand);
    expect(checked.metrics.blockiness.words).toBe(4);
    expect(checked.findings.filter((f) => f.kind === 'color-drift').map((f) => f.location)).toEqual([{ type: 'text', paragraph: 1, text: 'Pale' }]);
    expect((await applyFinding(officeHost(office), 'f-1')).done).toBe(true);
    expect(office.looks.map((l) => l.color)).toEqual(['#000000', '#1f2933']);
  });

  it('an empty document is checked, with nothing to look at', async () => {
    for (const body of ['', p('')]) {
      const checked = await checkOpenDocument(officeHost(await open(body)), brand);
      expect(checked.findings).toEqual([]);
      expect(checked.metrics.blockiness.score).toBe(0);
    }
  });

  it('a long report is read the same way, without its pictures', async () => {
    const xml = await flat(await bigDocx(10, 20_000));
    const slow = flatOpcParts(xml);
    // A comment makes the reader take the whole as XML.
    expect(docxModel(packageFromFlatOpc(xml))).toEqual(docxModel(packageFromFlatOpc(xml.replace('<pkg:part ', '<!-- x --><pkg:part '))));
    expect(slow.has('word/document.xml')).toBe(true);
    const pictures = docxModel(packageFromFlatOpc(xml)).blocks.flatMap((b) => (b.type === 'paragraph' ? b.content.filter((c) => c.type === 'picture') : []));
    expect(pictures).toHaveLength(5);
  });
});

describe('Apply never changes the wrong place', () => {
  it('words that moved after the panel read the document', async () => {
    const office = await open(p(r('One')) + p(r('Two')) + p(r('Three')), [finding(1, 'Two', respace)]);
    office.looks.forEach((l) => (l.after = 20));
    const was = JSON.stringify(office.looks);
    // Someone types a paragraph above between Word's answers.
    const run = office.word.run;
    let batches = 0;
    office.word.run = (batch) =>
      run(async (context) => {
        // The first batch looks for the same words elsewhere; the second makes the change.
        if (++batches === 1) return batch(context);
        const sync = context.sync;
        let n = 0;
        context.sync = async () => {
          await sync();
          if (++n === 1 && office.texts.length === 3) office.texts.unshift('New');
        };
        return batch(context);
      });
    expect(await applyFinding(officeHost(office), 'f-1')).toEqual({ done: false, why: 'changed' });
    unchanged(office, was);
  });

  it('a spacing fix takes the whole paragraph’s words, not a paragraph they are part of', async () => {
    const office = await open(p(r('Yesterday')) + p(r('No')), [finding(0, 'Yes', respace)]);
    office.looks.forEach((l) => (l.after = 20));
    const was = JSON.stringify(office.looks);
    expect(await applyFinding(officeHost(office), 'f-1')).toEqual({ done: false, why: 'lost' });
    unchanged(office, was);
  });

  it('a spacing fix where others have the same words, or none, only when the check still gives it there', async () => {
    const profile = { version: 1, palette: [], fonts: [], spacing: { text: { after: 8 } } } as unknown as BrandFile;
    for (const words of ['Yes', '']) {
      const body = p(r('Top')) + p(words && r(words), '400') + `<w:tbl><w:tr><w:tc>${p(words && r(words), '400')}</w:tc></w:tr></w:tbl>`;
      // The finding says 2, which is now the table's: a paragraph above was taken out since.
      for (const [at, done] of [[2, false], [1, true]] as const) {
        const office = await open(body, [finding(at, words, respace)]);
        office.parts.push({ ns: BRAND_NS, xml: brandXml(profile) });
        const r = await applyFinding(officeHost(office), 'f-1');
        expect(r.done).toBe(done);
        expect(office.looks.map((l) => l.after)).toEqual([0, done ? 8 : 20, 20]);
      }
    }
  });

  it('words Word’s search takes for others, and its codes', async () => {
    const office = await open(p(r('“a” and "a" and 10^2')), [finding(0, '"a"', recolor)]);
    office.looks[0]!.color = '#999999';
    await jumpTo(officeHost(office), finding(0, '"a"', recolor));
    // The curly one is the first match and isn't the one.
    expect(office.selected).toMatchObject({ occurrence: 1 });
    await jumpTo(officeHost(office), finding(0, '10^2', recolor));
    expect(office.selected).toMatchObject({ text: '10^2', occurrence: 0 });
  });

  it('a place with several looks is left alone, and says so', async () => {
    const office = await open(p(r('Mixed')), [finding(0, 'Mixed', recolor)]);
    office.looks[0]!.color = '';
    expect(await applyFinding(officeHost(office), 'f-1')).toEqual({ done: false, why: 'mixed' });
  });

  it('alt text goes in only when Word’s pictures there are those of the document it gave', async () => {
    const pic = (id: number, alt: string) => `<w:r><w:drawing><wp:inline><wp:docPr id="${id}" name="P"${alt && ` descr="${alt}"`}/></wp:inline></w:drawing></w:r>`;
    const office = await open(p(pic(1, 'Known') + pic(2, '')), [], [{ picture: '2', text: 'A draft', status: 'pending' }]);
    office.pictures[0]![0]!.alt = 'Another picture';
    expect(await decideAltText(officeHost(office), '2', { kind: 'approve' })).toEqual({ done: false, why: 'lost' });
    expect(office.pictures[0]!.map((x) => x.alt)).toEqual(['Another picture', '']);
    office.pictures[0]![0]!.alt = 'Known';
    expect((await decideAltText(officeHost(office), '2', { kind: 'approve' })).done).toBe(true);
    expect(office.pictures[0]!.map((x) => x.alt)).toEqual(['Known', 'A draft']);
  });
});

describe('Word refuses, or says nothing', () => {
  const refuse = (what: string) => (_x: unknown, cb: (r: { status: string; value: never; error: { message: string } }) => void) => cb({ status: 'failed', value: undefined as never, error: { message: what } });

  it('a mailbox Word won’t write leaves the one there', async () => {
    const office = await open(p(r('Pale', '999999')), [finding(0, 'Pale', recolor)]);
    const was = office.parts[0]!.xml;
    office.customXmlParts.addAsync = refuse('read-only') as never;
    await expect(skipFinding(officeHost(office), 'f-1')).rejects.toThrow('read-only');
    expect(office.parts.map((x) => x.xml)).toEqual([was]);
  });

  it('an old mailbox Word won’t take out stays the only one', async () => {
    const office = await open(p(r('Pale', '999999')), [finding(0, 'Pale', recolor)]);
    const was = office.parts[0]!.xml;
    const get = office.customXmlParts.getByNamespaceAsync;
    office.customXmlParts.getByNamespaceAsync = (ns, cb) => get(ns, (x) => cb({ ...x, value: x.value.map((part) => ({ ...part, deleteAsync: (done) => refuse('no')(null, done as never) })) }));
    await expect(skipFinding(officeHost(office), 'f-1')).rejects.toThrow('no');
    expect(office.parts.map((x) => x.xml)).toEqual([was]);
  });

  it('a fix that is made but can’t be noted says both', async () => {
    const office = await open(p(r('Pale', '999999')), [finding(0, 'Pale', recolor)]);
    office.customXmlParts.addAsync = refuse('read-only') as never;
    const e = await applyFinding(officeHost(office), 'f-1').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(NotNoted);
    expect(office.looks[0]!.color).toBe('#1f2933');
    expect(whatNext(e, 'change')).toBe('The change is in the document, but it couldn’t be noted in this list: read-only. Ask your AI to check the document again, which brings the list up to date.');
  });

  it('gives up on a Word that doesn’t answer, and a late answer changes nothing', async () => {
    const office = await open(p(r('Pale', '999999')), [finding(0, 'Pale', recolor)]);
    const run = office.word.run;
    let late: () => void = () => undefined;
    const held = new Promise<void>((done) => (late = done));
    const over: Promise<unknown>[] = [];
    office.word.run = (batch) => {
      const answer = run(async (context) => {
        const sync = context.sync;
        context.sync = async () => {
          await held;
          await sync();
        };
        return batch(context);
      });
      over.push(answer.catch(() => undefined));
      return answer;
    };
    const host = officeHost(office, 50);
    await expect(host.bodyOoxml()).rejects.toBeInstanceOf(WordSilent);
    const was = JSON.stringify(office.looks);
    await expect(applyFinding(host, 'f-1')).rejects.toBeInstanceOf(WordSilent);
    late();
    await Promise.all(over);
    unchanged(office, was);
    // And a mailbox part that comes too late is taken out again.
    const add = office.customXmlParts.addAsync;
    office.customXmlParts.addAsync = (xml, cb) => void setTimeout(() => add(xml, cb), 120);
    await expect(skipFinding(host, 'f-1')).rejects.toBeInstanceOf(WordSilent);
    await new Promise((done) => setTimeout(done, 200));
    expect(office.parts).toHaveLength(1);
    expect((await readMailbox(host)).kind).toBe('ok');
  });

  it('every message says what to do next', () => {
    for (const e of [new Error('GeneralException.'), new WordSilent('x'), 'text', new NotNoted('x', { cause: new WordSilent('x') })])
      for (const doing of ['check', 'list', 'jump', 'change'] as const) {
        const said = whatNext(e, doing);
        expect(said).toMatch(/choose (Check|Jump) again|choose Enable Editing|Look at the place|Ask your AI/);
        expect(said).not.toMatch(/\.\.|undefined|\[object/);
      }
  });
});

describe.concurrent('on the page', () => {
  let pages: PanelPages;
  beforeAll(async () => void (pages = await PanelPages.start()), 120_000);
  afterAll(() => pages.close());

  const text = (page: Page, id: string) => page.$eval(`#${id}`, (e) => e.textContent ?? '');
  async function on(done: (f: () => Promise<void>) => void, o: OpenOptions): Promise<Page> {
    const page = await pages.open(o);
    done(() => page.close());
    return page;
  }
  /** Two minutes pass in a moment. */
  const HURRY = 'const t = window.setTimeout; window.setTimeout = (f, ms) => t(f, ms > 60000 ? 300 : ms);';
  const heard = async (page: Page, start: string) => void (await page.waitForFunction((s) => document.getElementById('say')!.textContent!.startsWith(s), {}, start));

  it('a check that Word refuses or never answers says so, and Check again works after it', async ({ onTestFinished }) => {
    for (const [refusal, why] of [["() => Promise.reject(new Error('GeneralException'))", 'GeneralException'], ['() => new Promise(() => {})', 'Word hasn’t answered for 2 minutes']] as const) {
      const page = await on(onTestFinished, { before: `${HURRY} window.was = window.Word.run; window.Word.run = ${refusal};` });
      expect(await text(page, 'status')).toBe(`The document couldn’t be checked: ${why}. Close any message Word is showing, then choose Check again. If it happens again, save the document, close it and open it.`);
      // The list comes from elsewhere in the document, so it is there.
      expect(await page.$$eval('#findings li', (all) => all.length)).toBeGreaterThan(0);
      await page.evaluate(() => void (window.Word.run = (window as unknown as { was: FakeOffice['word']['run'] }).was));
      await page.click('#refresh');
      await heard(page, 'Checked.');
      expect(await text(page, 'status')).toBe('Checked just now.');
    }
  });

  it('a list or a brand Word won’t give says so', async ({ onTestFinished }) => {
    const ns = (which: string) => `const x = window.Office.context.document.customXmlParts; const get = x.getByNamespaceAsync; x.getByNamespaceAsync = (ns, cb) => (ns.includes('${which}') ? cb({ status: 'failed', error: { message: 'Busy.' } }) : get(ns, cb));`;
    const list = await on(onTestFinished, { before: ns('mailbox') });
    expect(await text(list, 'list-status')).toBe('Your AI’s list couldn’t be read: Busy. Close any message Word is showing, then choose Check again.');
    expect(await text(list, 'status')).toBe('Checked just now.');
    const colors = await on(onTestFinished, { before: ns('brand') });
    expect(await text(colors, 'status')).toBe('Checked just now. The brand couldn’t be read from the document, so colors, fonts and spacing weren’t compared. Choose Check again.');
  });

  it('a check can’t be started twice, nor a Jump during it', async ({ onTestFinished }) => {
    const page = await on(onTestFinished, {});
    await page.evaluate(() => {
      const w = window as unknown as { go: () => void; reads: number };
      const run = window.Word.run;
      w.reads = 0;
      const held = new Promise<void>((done) => (w.go = done));
      window.Word.run = (async (batch: Parameters<typeof run>[0]) => (w.reads++, await held, run(batch))) as typeof run;
    });
    await page.click('#refresh');
    await page.click('#refresh');
    await page.click('#findings button');
    expect(await text(page, 'status')).toBe('Still working on the last thing. Try again in a moment.');
    expect(await page.$eval('#refresh', (e) => e.getAttribute('aria-disabled'))).toBe('true');
    expect(await page.evaluate(() => (window as unknown as { reads: number }).reads)).toBe(1);
    await page.evaluate(() => (window as unknown as { go: () => void }).go());
    await page.waitForFunction(() => document.getElementById('status')!.textContent === 'Checked just now.' && !document.getElementById('refresh')!.hasAttribute('aria-disabled'));
  });

  it('a protected document: Apply and Approve say what to turn off, and the next try works', async ({ onTestFinished }) => {
    const page = await on(onTestFinished, { unlocked: true });
    await page.evaluate(() => {
      const w = window as unknown as { was: FakeOffice['word']['run'] };
      w.was = window.Word.run;
      window.Word.run = () => Promise.reject(new Error('AccessDenied'));
    });
    const apply = '#findings button[aria-label^="Apply"]';
    const before = await page.$$eval(apply, (all) => all.length);
    for (const button of [apply, '#drafts button']) {
      await page.click(button);
      await page.waitForFunction((b) => document.querySelector(b)!.closest('li')!.querySelector('.problem'), {}, button);
      expect(await page.$eval(button, (b) => b.closest('li')!.querySelector('.problem')!.textContent)).toBe(
        'Word couldn’t do that: AccessDenied. If the document is protected or read-only, choose Enable Editing at the top of Word, or Review, Restrict Editing, Stop Protection. Then try again.',
      );
    }
    await page.evaluate(() => void (window.Word.run = (window as unknown as { was: FakeOffice['word']['run'] }).was));
    await page.click(apply);
    await heard(page, 'Applied.');
    expect(await page.$$eval(apply, (all) => all.length)).toBeLessThan(before);
  });

  it('Skip doesn’t read the whole document again', async ({ onTestFinished }) => {
    const page = await on(onTestFinished, {});
    await page.evaluate(() => void (window.office.calls.length = 0));
    await page.click('#findings button[aria-label^="Skip"]');
    await heard(page, 'Skipped.');
    expect(await page.evaluate(() => window.office.calls)).toEqual([]);
  });

  it('no library, no Word, or no storage: says so, or works without', async ({ onTestFinished }) => {
    expect(await text(await on(onTestFinished, { officeJs: '' }), 'status')).toBe('Word’s add-in library didn’t load, so the document can’t be read. Check your internet connection, then close this panel and open it again.');
    expect(await text(await on(onTestFinished, { officeJs: 'window.Office = { onReady: (f) => f({ host: null }) };' }), 'status')).toBe('This panel works inside Word. Open a document in Word, then choose Check document on the Home tab.');
    const page = await on(onTestFinished, { before: "Object.defineProperty(window, 'localStorage', { get() { throw new Error('denied'); } });" });
    expect(await text(page, 'status')).toBe('Checked just now.');
    await page.type('#pack-key', 'DMPACK1.x');
    await page.click('#pack-form button');
    await page.waitForFunction(() => document.getElementById('pack-status')!.textContent);
    expect(await text(page, 'pack-status')).toContain('Allow cookies and site data');
  });
});

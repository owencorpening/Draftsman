// The Word side panel's findings list (panels spec, job 5): read from the
// mailbox sync_panel leaves in the document, Jump selects the place, Skip is
// saved in the mailbox with a log line. Word is the stand-in in fake-office.ts.

import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import { openDocx } from '../src/formats/docx.js';
import { readStoredMailbox } from '../src/formats/docx-mailbox.js';
import { mailboxFromXml, mailboxXml } from '../src/mailbox-part.js';
import type { Mailbox, MailboxFinding } from '../src/mailbox.js';
import { PanelMailbox } from '../src/panel-mailbox.js';
import { jumpTo, officeHost, openFindings, readMailbox, skipFinding } from '../src/panels/word/panel.js';
import { findPicture, findText } from '../src/panels/word/places.js';
import { fakeOffice } from './fake-office.js';

const fixtures = path.join(import.meta.dirname, 'fixtures', 'docx');
const NOW = new Date('2027-01-12T09:30:00.000Z');

/** features.docx with a picture's alt text taken out and some text in light gray (its caption and quote have a style's pale blue), after sync_panel wrote its mailbox. */
async function synced(): Promise<{ bytes: Buffer; mailbox: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-word-findings-'));
  const zip = await JSZip.loadAsync(await readFile(path.join(fixtures, 'features.docx')));
  const xml = (await zip.file('word/document.xml')!.async('string'))
    .replace('descr="a pixel with alt text"', '')
    .replace('<w:r><w:t xml:space="preserve">Plain, ', '<w:r><w:rPr><w:color w:val="BBBBBB"/></w:rPr><w:t xml:space="preserve">Plain, ');
  zip.file('word/document.xml', xml);
  await writeFile(path.join(dir, 'a.docx'), await zip.generateAsync({ type: 'nodebuffer' }));
  await new PanelMailbox({ cwd: dir, now: () => NOW }).sync('a.docx');
  const bytes = await readFile(path.join(dir, 'a.docx'));
  const stored = await readStoredMailbox((await openDocx(bytes)).zip);
  if (!stored.found || !('mailbox' in stored)) throw new Error('no mailbox');
  return { bytes, mailbox: mailboxXml(stored.mailbox) };
}

const text = (paragraph: number, words: string, extra: Partial<Extract<MailboxFinding['location'], { type: 'text' }>> = {}) => ({ type: 'text' as const, paragraph, text: words, ...extra });

describe('finding a place again', () => {
  const doc = ['Intro', 'The dam  holds\twater.', 'The dam holds water. The dam holds water.', ''];

  it('looks in its paragraph first, with spaces squashed', () => {
    expect(findText(doc, text(1, 'dam holds water'))).toEqual({ found: true, paragraph: 1, occurrence: 0 });
  });

  it('uses the words around it to tell two places apart', () => {
    expect(findText(doc, text(2, 'The dam', { before: 'water. ' }))).toEqual({ found: true, paragraph: 2, occurrence: 1 });
  });

  it('looks through the whole document when the paragraph moved', () => {
    expect(findText(['New first paragraph', ...doc], text(0, 'Intro'))).toEqual({ found: true, paragraph: 1, occurrence: 0 });
  });

  it('is lost when the words are gone, or in more than one place, and never picks the nearest', () => {
    expect(findText(doc, text(1, 'reservoir'))).toEqual({ found: false, why: 'gone' });
    expect(findText(doc, text(0, 'The dam holds water'))).toEqual({ found: false, why: 'twice' });
  });

  it('finds an empty paragraph only where it was', () => {
    expect(findText(doc, text(3, ''))).toEqual({ found: true, paragraph: 3, occurrence: 0 });
    expect(findText(doc, text(0, ''))).toEqual({ found: false, why: 'gone' });
  });

  it('finds a picture by its id, and loses one whose id is there twice', () => {
    expect(findPicture([[], ['7'], ['9']], { type: 'picture', paragraph: 0, picture: '9' })).toEqual({ found: true, paragraph: 2, occurrence: 0 });
    expect(findPicture([['7'], ['7']], { type: 'picture', paragraph: 0, picture: '7' })).toEqual({ found: false, why: 'twice' });
  });
});

describe('the findings list', () => {
  it('reads the mailbox sync_panel wrote, and lists the open findings', async () => {
    const { bytes, mailbox } = await synced();
    const host = officeHost(await fakeOffice(bytes, { mailbox }));
    const state = await readMailbox(host);
    expect(state.kind).toBe('ok');
    expect(openFindings((state as { mailbox: Mailbox }).mailbox).map((f) => f.kind).sort()).toEqual(['alt-missing', 'contrast', 'contrast', 'contrast']);
  });

  it('says when there is no mailbox, and when it can’t read one', async () => {
    const { bytes } = await synced();
    expect((await readMailbox(officeHost(await fakeOffice(bytes)))).kind).toBe('none');
    const newer = `<mailbox xmlns="urn:draftsman:mailbox">${JSON.stringify({ version: 3, findings: [], altText: [], corrections: [], log: [] })}</mailbox>`;
    expect((await readMailbox(officeHost(await fakeOffice(bytes, { mailbox: newer })))).kind).toBe('unreadable');
  });

  it('Jump selects the words a text finding is about', async () => {
    const { bytes, mailbox } = await synced();
    const office = await fakeOffice(bytes, { mailbox });
    const host = officeHost(office);
    const contrast = (await readMailbox(host) as { mailbox: Mailbox }).mailbox.findings.find((f) => f.kind === 'contrast')!;
    const loc = contrast.location as Extract<MailboxFinding['location'], { type: 'text' }>;
    expect(await jumpTo(host, contrast)).toMatchObject({ found: true, paragraph: loc.paragraph });
    expect(office.selected).toEqual({ paragraph: loc.paragraph, occurrence: 0, text: loc.text });

    // A paragraph added above: the words are found where they went.
    office.texts.unshift('A new first paragraph.');
    expect(await jumpTo(host, contrast)).toMatchObject({ found: true, paragraph: loc.paragraph + 1 });
    expect(office.selected!.paragraph).toBe(loc.paragraph + 1);

    // The words changed: nothing is selected, and the place is lost.
    office.selected = null;
    office.texts.splice(loc.paragraph + 1, 1, 'Rewritten entirely.');
    expect(await jumpTo(host, contrast)).toEqual({ found: false, why: 'gone' });
    expect(office.selected).toBeNull();
  });

  it('Jump selects the paragraph a picture is in', async () => {
    const { bytes, mailbox } = await synced();
    const office = await fakeOffice(bytes, { mailbox });
    const host = officeHost(office);
    const alt = (await readMailbox(host) as { mailbox: Mailbox }).mailbox.findings.find((f) => f.kind === 'alt-missing')!;
    expect(await jumpTo(host, alt)).toMatchObject({ found: true, paragraph: alt.location.paragraph });
    expect(office.selected).toEqual({ paragraph: alt.location.paragraph });
  });

  it('Jump selects whole paragraphs for words too long for Word’s search', async () => {
    const { bytes } = await synced();
    const office = await fakeOffice(bytes);
    const long = 'word '.repeat(80).trim();
    office.texts.push(long, 'next');
    const finding: MailboxFinding = { id: 'blockiness-1', kind: 'blockiness', location: text(office.texts.length - 2, long, { paragraphs: 2 }), message: 'A long run.', status: 'open' };
    await jumpTo(officeHost(office), finding);
    expect(office.selected).toEqual({ paragraph: office.texts.length - 2, through: office.texts.length - 1 });
  });

  it('Skip is saved in the mailbox, with a log line, and the finding leaves the list', async () => {
    const { bytes, mailbox } = await synced();
    const office = await fakeOffice(bytes, { mailbox });
    const host = officeHost(office);
    const contrast = (await readMailbox(host) as { mailbox: Mailbox }).mailbox.findings.find((f) => f.kind === 'contrast')!;
    const after = await skipFinding(host, contrast.id, NOW);
    expect(after!.findings.find((f) => f.id === contrast.id)!.status).toBe('skipped');
    expect(after!.log.at(-1)).toEqual({ who: 'panel', what: `Skipped: ${contrast.message}`, at: NOW.toISOString() });

    // What is in the document now is what was written, and still one mailbox.
    expect(office.parts).toHaveLength(1);
    const stored = mailboxFromXml(office.parts[0]!.xml);
    expect(stored).toEqual({ ok: true, mailbox: after });
    expect(openFindings(after!).map((f) => f.kind).sort()).toEqual(['alt-missing', 'contrast', 'contrast']);
    expect(await skipFinding(host, 'no-such-id', NOW)).toBeNull();
  });

  it('a skip the panel made stays skipped when sync_panel runs again', async () => {
    const { bytes, mailbox } = await synced();
    const office = await fakeOffice(bytes, { mailbox });
    const host = officeHost(office);
    const contrast = (await readMailbox(host) as { mailbox: Mailbox }).mailbox.findings.find((f) => f.kind === 'contrast')!;
    await skipFinding(host, contrast.id, NOW);

    // Put the panel's mailbox into the file, as Word saves it, and sync again.
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-word-findings-'));
    const zip = await JSZip.loadAsync(bytes);
    const stored = await readStoredMailbox(zip);
    zip.file((stored as { part: string }).part, office.parts[0]!.xml);
    await writeFile(path.join(dir, 'a.docx'), await zip.generateAsync({ type: 'nodebuffer' }));
    const r = await new PanelMailbox({ cwd: dir, now: () => NOW }).sync('a.docx');
    expect(r.decided.findings.skipped.map((f) => f.id)).toEqual([contrast.id]);
    expect(r.findings.open).toBe(3);
  });
});

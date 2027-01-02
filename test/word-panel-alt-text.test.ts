// Alt text approval in the Word side panel (panels spec, job 6): Approve and
// Edit write the picture's alt text and then mark the draft; Reject and
// Decorative change only the mailbox; each is logged, and the next
// sync_panel keeps what the person decided.

import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import { openDocx } from '../src/formats/docx.js';
import { readStoredMailbox } from '../src/formats/docx-mailbox.js';
import { mailboxFromXml, mailboxXml } from '../src/mailbox-part.js';
import { PanelMailbox } from '../src/panel-mailbox.js';
import { decideAltText, officeHost, pendingDrafts, readMailbox } from '../src/panels/word/panel.js';
import { OTHER_IDS, withOtherPictures } from './other-pictures.js';
import { fakeOffice, type FakeOffice } from './fake-office.js';

const fixtures = path.join(import.meta.dirname, 'fixtures', 'docx');
const NOW = new Date('2027-01-12T09:30:00.000Z');

/** features.docx with picture 1's alt text taken out, after sync_panel wrote a draft for it. */
async function withDraft(edit = (xml: string) => xml, picture = '1'): Promise<{ dir: string; bytes: Buffer; office: FakeOffice }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-word-alt-'));
  const zip = await JSZip.loadAsync(await readFile(path.join(fixtures, 'features.docx')));
  zip.file('word/document.xml', edit((await zip.file('word/document.xml')!.async('string')).replace('descr="a pixel with alt text"', '')));
  await writeFile(path.join(dir, 'a.docx'), await zip.generateAsync({ type: 'nodebuffer' }));
  await new PanelMailbox({ cwd: dir, now: () => NOW }).sync('a.docx', [{ picture, text: 'A single blue pixel' }]);
  const bytes = await readFile(path.join(dir, 'a.docx'));
  const stored = await readStoredMailbox((await openDocx(bytes)).zip);
  if (!stored.found || !('mailbox' in stored)) throw new Error('no mailbox');
  return { dir, bytes, office: await fakeOffice(bytes, { mailbox: mailboxXml(stored.mailbox) }) };
}

const stored = (office: FakeOffice) => {
  const m = mailboxFromXml(office.parts[0]!.xml);
  if (!m?.ok) throw new Error('no mailbox');
  return m.mailbox;
};
const pictureOne = (office: FakeOffice) => office.pictures.flat()[0]!;

describe('alt text approval', () => {
  it('lists the drafts waiting for the person', async () => {
    const { office } = await withDraft();
    const state = await readMailbox(officeHost(office));
    expect(state.kind === 'ok' && pendingDrafts(state.mailbox)).toEqual([{ picture: '1', text: 'A single blue pixel', status: 'pending' }]);
  });

  it('Approve sets the picture’s alt text, marks the draft and its finding, and logs it', async () => {
    const { office } = await withDraft();
    const r = await decideAltText(officeHost(office), '1', { kind: 'approve' }, NOW);
    expect(r.done).toBe(true);
    expect(pictureOne(office).alt).toBe('A single blue pixel');
    const m = stored(office);
    expect(m.altText).toEqual([{ picture: '1', text: 'A single blue pixel', status: 'approved' }]);
    expect(m.findings.find((f) => f.kind === 'alt-missing')!.status).toBe('applied');
    expect(m.log.at(-1)).toEqual({ who: 'panel', what: 'Approved the alt text for picture 1.', at: NOW.toISOString() });
  });

  it('Edit sets the person’s own words', async () => {
    const { office } = await withDraft();
    await decideAltText(officeHost(office), '1', { kind: 'edit', text: '  The logo, one pixel wide ' }, NOW);
    expect(pictureOne(office).alt).toBe('The logo, one pixel wide');
    expect(stored(office).altText[0]).toEqual({ picture: '1', text: 'The logo, one pixel wide', status: 'edited' });
    expect(await decideAltText(officeHost(office), '1', { kind: 'edit', text: '  ' }, NOW)).toEqual({ done: false, why: 'empty' });
  });

  it('Reject and Decorative change only the mailbox', async () => {
    for (const kind of ['reject', 'decorative'] as const) {
      const { office } = await withDraft();
      await decideAltText(officeHost(office), '1', { kind }, NOW);
      expect(pictureOne(office).alt).toBe('');
      const m = stored(office);
      expect(m.altText[0]!.status).toBe(kind === 'reject' ? 'rejected' : 'decorative');
      expect(m.findings.find((f) => f.kind === 'alt-missing')!.status).toBe('open');
      expect(m.log).toHaveLength(2);
    }
  });

  it('changes nothing when the picture can’t be told apart, or there is no draft', async () => {
    const { office } = await withDraft();
    const before = office.parts[0]!.xml;
    // Word doesn't list a floating picture with the paragraph's pictures.
    office.pictures = office.pictures.map((list) => list.slice(1));
    expect(await decideAltText(officeHost(office), '1', { kind: 'approve' }, NOW)).toEqual({ done: false, why: 'floating' });
    expect(await decideAltText(officeHost(office), '9', { kind: 'approve' }, NOW)).toEqual({ done: false, why: 'no-draft' });
    expect(office.parts[0]!.xml).toBe(before);
  });

  it('changes nothing for a group, a shape, ink or an old picture, or for a picture beside one', async () => {
    for (const id of OTHER_IDS) {
      const { office } = await withDraft(withOtherPictures, id);
      const before = [office.parts[0]!.xml, JSON.stringify(office.pictures)];
      expect(await decideAltText(officeHost(office), id, { kind: 'approve' }, NOW)).toEqual({ done: false, why: 'by-hand' });
      expect([office.parts[0]!.xml, JSON.stringify(office.pictures)]).toEqual(before);
    }
    // Word may list the old one in place of picture 1, so the count alone can't tell them apart.
    const { office } = await withDraft((xml) => {
      const old = /<w:r><w:pict>(?:(?!<\/w:r>).)*_x0000_i1904.*?<\/w:r>/s.exec(withOtherPictures(xml))![0];
      const at = xml.indexOf('</w:p>', xml.indexOf('<wp:docPr id="1"'));
      return xml.slice(0, at) + old.replace('<w:pict>', '<w:pict xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">') + xml.slice(at);
    });
    expect(await decideAltText(officeHost(office), '1', { kind: 'approve' }, NOW)).toEqual({ done: false, why: 'by-hand' });
    expect(pictureOne(office).alt).toBe('');
  });

  it('the next sync_panel keeps an approved draft and doesn’t flag the picture again', async () => {
    const { dir, bytes, office } = await withDraft();
    await decideAltText(officeHost(office), '1', { kind: 'approve' }, NOW);
    // As Word saves it: the alt text in the picture, and the panel's mailbox.
    const zip = await JSZip.loadAsync(bytes);
    const doc = (await zip.file('word/document.xml')!.async('string')).replace('<wp:docPr id="1" name="Picture 1"', '<wp:docPr id="1" name="Picture 1" descr="A single blue pixel"');
    zip.file('word/document.xml', doc);
    zip.file((await readStoredMailbox(zip) as { part: string }).part, office.parts[0]!.xml);
    await writeFile(path.join(dir, 'a.docx'), await zip.generateAsync({ type: 'nodebuffer' }));
    const r = await new PanelMailbox({ cwd: dir, now: () => NOW }).sync('a.docx', [{ picture: '1', text: 'A different draft' }]);
    expect(r.decided.altText.approved).toEqual([{ picture: '1', text: 'A single blue pixel' }]);
    expect(r.altText).toEqual({ added: [], keptAsDecided: ['1'] });
    expect(r.findings.byKind['alt-missing']).toBeUndefined();
  });
});

// Apply in the Word side panel (panels spec, job 11): a finding with one
// certain fix (a color or font off the brand when the brand has one, or
// spacing) is made in the document after its place is found again and still
// has the value the check saw; it is marked applied and logged.

import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import { openDocx } from '../src/formats/docx.js';
import { readStoredMailbox } from '../src/formats/docx-mailbox.js';
import { mailboxFromXml, mailboxXml } from '../src/mailbox-part.js';
import type { Mailbox } from '../src/mailbox.js';
import { PanelMailbox } from '../src/panel-mailbox.js';
import { applyFinding, officeHost, readMailbox } from '../src/panels/word/panel.js';
import { fakeOffice, type FakeOffice } from './fake-office.js';

const fixtures = path.join(import.meta.dirname, 'fixtures', 'docx');
const NOW = new Date('2027-01-12T09:30:00.000Z');

/** features.docx with one paragraph in a gray Comic Sans and 20 points after, checked against a one-color, one-font brand. */
async function checked(): Promise<{ office: FakeOffice; mailbox: Mailbox }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-word-apply-'));
  const zip = await JSZip.loadAsync(await readFile(path.join(fixtures, 'features.docx')));
  const xml = (await zip.file('word/document.xml')!.async('string')).replace(
    '<w:r><w:t xml:space="preserve">Plain, ',
    '<w:r><w:rPr><w:rFonts w:ascii="Comic Sans MS" w:hAnsi="Comic Sans MS"/><w:color w:val="777777"/></w:rPr><w:t xml:space="preserve">Plain, ',
  );
  zip.file('word/document.xml', xml);
  await writeFile(path.join(dir, 'a.docx'), await zip.generateAsync({ type: 'nodebuffer' }));
  await mkdir(path.join(dir, '.draftsman'));
  await writeFile(path.join(dir, '.draftsman', 'brand.json'), JSON.stringify({ palette: ['#1f2933'], fonts: ['Source Sans 3'] }));
  await new PanelMailbox({ cwd: dir, now: () => NOW }).sync('a.docx');
  const bytes = await readFile(path.join(dir, 'a.docx'));
  const stored = await readStoredMailbox((await openDocx(bytes)).zip);
  const mailbox = (stored as { mailbox: Mailbox }).mailbox;
  return { office: await fakeOffice(bytes, { mailbox: mailboxXml(mailbox) }), mailbox };
}

const written = (office: FakeOffice) => (mailboxFromXml(office.parts[0]!.xml) as { mailbox: Mailbox }).mailbox;

describe('Apply', () => {
  it('sets the brand’s color where the check found another, marks it applied and logs it', async () => {
    const { office, mailbox } = await checked();
    const finding = mailbox.findings.find((f) => f.kind === 'color-drift')!;
    expect(finding.fix).toEqual({ set: 'color', from: '#777777', to: '#1f2933' });
    const paragraph = finding.location.paragraph;
    const r = await applyFinding(officeHost(office), finding.id, NOW);
    expect(r.done).toBe(true);
    expect(office.looks[paragraph]!.color).toBe('#1f2933');
    const m = written(office);
    expect(m.findings.find((f) => f.id === finding.id)!.status).toBe('applied');
    expect(m.log.at(-1)).toEqual({ who: 'panel', what: `Applied: ${finding.message}`, at: NOW.toISOString() });
  });

  it('sets the brand’s font the same way', async () => {
    const { office, mailbox } = await checked();
    const finding = mailbox.findings.find((f) => f.kind === 'font-drift')!;
    expect((await applyFinding(officeHost(office), finding.id, NOW)).done).toBe(true);
    expect(office.looks[finding.location.paragraph]!.font).toBe('Source Sans 3');
  });

  it('changes nothing when someone changed the place since the check', async () => {
    const { office, mailbox } = await checked();
    const finding = mailbox.findings.find((f) => f.kind === 'color-drift')!;
    office.looks[finding.location.paragraph]!.color = '#FF0000';
    const before = office.parts[0]!.xml;
    expect(await applyFinding(officeHost(office), finding.id, NOW)).toEqual({ done: false, why: 'changed' });
    expect(office.looks[finding.location.paragraph]!.color).toBe('#FF0000');
    expect(office.parts[0]!.xml).toBe(before);
  });

  it('changes nothing when the words are gone, or the finding has no certain fix', async () => {
    const { office, mailbox } = await checked();
    const color = mailbox.findings.find((f) => f.kind === 'color-drift')!;
    office.texts[color.location.paragraph] = 'Rewritten.';
    expect(await applyFinding(officeHost(office), color.id, NOW)).toEqual({ done: false, why: 'lost' });
    const contrast = mailbox.findings.find((f) => f.kind === 'contrast');
    if (contrast) expect(await applyFinding(officeHost(office), contrast.id, NOW)).toEqual({ done: false, why: 'no-fix' });
    expect(await applyFinding(officeHost(office), 'no-such-id', NOW)).toEqual({ done: false, why: 'no-fix' });
  });

  it('sets spacing on every paragraph a finding covers, only when each still has the old spacing', async () => {
    const { office } = await checked();
    const host = officeHost(office);
    const state = await readMailbox(host);
    const base = (state as { mailbox: Mailbox }).mailbox;
    office.looks[1]!.after = 20;
    office.looks[2]!.after = 20;
    const spacing = { id: 'spacing-9', kind: 'spacing' as const, location: { type: 'text' as const, paragraph: 1, text: office.texts[1]!, paragraphs: 2 }, message: 'More space after than the brand.', fix: { set: 'spacing' as const, from: { after: 20 }, to: { after: 8 } }, status: 'open' as const };
    office.parts[0]!.xml = mailboxXml({ ...base, findings: [...base.findings, spacing] });
    expect((await applyFinding(host, 'spacing-9', NOW)).done).toBe(true);
    expect([office.looks[1]!.after, office.looks[2]!.after]).toEqual([8, 8]);

    // One of the two changed by hand: neither is touched.
    office.looks[1]!.after = 20;
    office.looks[2]!.after = 12;
    office.parts[0]!.xml = mailboxXml({ ...base, findings: [...base.findings, { ...spacing, id: 'spacing-10' }] });
    expect(await applyFinding(host, 'spacing-10', NOW)).toEqual({ done: false, why: 'changed' });
    expect([office.looks[1]!.after, office.looks[2]!.after]).toEqual([20, 12]);
  });
});

// The brand profile (panels spec, job 10): the questions and the file they
// fill, and brand corrections, which are saved to the brand only after the
// person says yes in the side panel.

import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import { BRAND_NS, BRAND_PATH, BRAND_QUESTIONS, BrandFile, brandFromXml, brandXml, checkBrandFile, unanswered, withAnswers, withCorrection } from '../src/brand.js';
import { readBrand, writeBrand } from '../src/brand-store.js';
import { openDocx } from '../src/formats/docx.js';
import { findPart, readStoredMailbox } from '../src/formats/docx-mailbox.js';
import { mailboxXml } from '../src/mailbox-part.js';
import { PanelMailbox } from '../src/panel-mailbox.js';
import { decideCorrection, documentBrand, officeHost, pendingCorrections, readMailbox } from '../src/panels/word/panel.js';
import { fakeOffice } from './fake-office.js';

const fixtures = path.join(import.meta.dirname, 'fixtures', 'docx');
const NOW = new Date('2027-01-12T09:30:00.000Z');
const empty = () => BrandFile.parse({});

describe('the questions', () => {
  it('come in order, the look first, then the four quiz questions', () => {
    expect(BRAND_QUESTIONS.map((q) => q.field)).toEqual(['palette', 'fonts', 'spacing', 'captions', 'quiz.audience', 'quiz.positioning', 'quiz.valueProposition', 'quiz.tone']);
    expect(BRAND_QUESTIONS.find((q) => q.field === 'quiz.tone')!.why).toMatch(/Alt text never does/);
  });

  it('each answer saved leaves the questions still open, and the file is valid at every step', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-brand-'));
    const answers: Partial<Omit<BrandFile, 'version'>>[] = [
      { palette: ['#1F2933', '#2563eb'] },
      { fonts: ['Source Sans 3'] },
      { spacing: { text: { after: 8 }, heading: { before: 18, after: 6 } } },
      { captions: { italic: true, position: 'below', label: 'Figure' } },
      { quiz: { audience: 'Small water utilities, who lose staff faster than they can train them' } },
      { quiz: { positioning: 'The plain-spoken one' } },
      { quiz: { valueProposition: 'Know which pump fails next.' } },
      { quiz: { tone: 'Crisp and practical' } },
    ];
    for (const [i, a] of answers.entries()) {
      const { brand } = await readBrand(dir);
      await writeBrand(dir, withAnswers(brand, a));
      const saved = JSON.parse(await readFile(path.join(dir, BRAND_PATH), 'utf8')) as unknown;
      expect(checkBrandFile(saved).ok).toBe(true);
      expect(unanswered((await readBrand(dir)).brand).map((q) => q.field)).toEqual(BRAND_QUESTIONS.slice(i + 1).map((q) => q.field));
    }
    // One quiz answer doesn't take away another.
    expect((await readBrand(dir)).brand.quiz).toEqual({ audience: expect.any(String), positioning: 'The plain-spoken one', valueProposition: 'Know which pump fails next.', tone: 'Crisp and practical' });
  });

  it('refuses what isn’t a brand, with the field and why', () => {
    const r = checkBrandFile({ palette: ['blue'], quiz: { tone: '' } });
    expect(r.ok).toBe(false);
    expect((r as { problems: string[] }).problems.join(' ')).toMatch(/palette\.0: a color like #1f2933[\s\S]*quiz\.tone/);
    expect(checkBrandFile({ palette: [], extra: 1 }).ok).toBe(false);
  });

  it('reads an older file that has only palette and fonts', () => {
    expect(checkBrandFile({ palette: ['#1f2933'], fonts: ['Inter'] })).toEqual({ ok: true, brand: { version: 1, palette: ['#1f2933'], fonts: ['Inter'], spacing: {} } });
  });

  it('keeps the brand in a Word file as text the panel reads back', () => {
    const b = withAnswers(empty(), { palette: ['#1f2933'], quiz: { tone: 'Plain <and> & fair' } });
    expect(brandXml(b)).toContain(`<brand xmlns="${BRAND_NS}">`);
    expect(brandFromXml(brandXml(b))).toEqual(b);
    expect(brandFromXml('<other/>')).toBeNull();
  });
});

describe('a correction', () => {
  it('swaps a color or font in place, or adds it, and sets body spacing', () => {
    const b = withAnswers(empty(), { palette: ['#111111', '#222222'], fonts: ['Inter'] });
    expect(withCorrection(b, { set: 'color', from: '#111111', to: '#333333' }).palette).toEqual(['#333333', '#222222']);
    expect(withCorrection(b, { set: 'color', to: '#444444' }).palette).toEqual(['#111111', '#222222', '#444444']);
    expect(withCorrection(b, { set: 'font', from: 'inter', to: 'Source Sans 3' }).fonts).toEqual(['Source Sans 3']);
    expect(withCorrection(b, { set: 'spacing', to: { after: 10 } }).spacing).toEqual({ text: { after: 10 } });
  });

  it('is saved to the brand only after the person says yes in the panel', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-brand-'));
    await copyFile(path.join(fixtures, 'features.docx'), path.join(dir, 'a.docx'));
    await writeBrand(dir, withAnswers(empty(), { palette: ['#1f2933'] }));
    const sync = new PanelMailbox({ cwd: dir, now: () => NOW });

    // The AI queues one; nothing changes in the brand.
    const first = await sync.sync('a.docx', [], [{ change: { set: 'color', to: '#2563eb' }, scope: 'brand' }]);
    expect(first.corrections).toEqual({ savedToBrand: [], queued: ['color #2563eb'] });
    expect((await readBrand(dir)).brand.palette).toEqual(['#1f2933']);
    // Queued again while it waits: still one.
    await sync.sync('a.docx', [], [{ change: { set: 'color', to: '#2563eb' }, scope: 'brand' }]);
    expect((await readBrand(dir)).brand.palette).toEqual(['#1f2933']);

    // The panel shows it, with the brand that sync_panel left in the file.
    const bytes = await readFile(path.join(dir, 'a.docx'));
    const zip = (await openDocx(bytes)).zip;
    const stored = await readStoredMailbox(zip);
    const office = await fakeOffice(bytes, { mailbox: mailboxXml((stored as { mailbox: Parameters<typeof mailboxXml>[0] }).mailbox) });
    office.parts.push({ ns: BRAND_NS, xml: await zip.file((await findPart(zip, BRAND_NS))!)!.async('string') });
    const host = officeHost(office);
    expect(await documentBrand(host)).toEqual({ palette: ['#1f2933'], fonts: [], spacing: {} });
    const state = await readMailbox(host);
    const pending = state.kind === 'ok' ? pendingCorrections(state.mailbox) : [];
    expect(pending).toHaveLength(1);

    // The person says yes; the next sync saves it to the brand and takes it off the list.
    await decideCorrection(host, pending[0]!.id, true, NOW);
    const z2 = await JSZip.loadAsync(bytes);
    z2.file((stored as { part: string }).part, office.parts.find((p) => p.ns !== BRAND_NS)!.xml);
    await writeFile(path.join(dir, 'a.docx'), await z2.generateAsync({ type: 'nodebuffer' }));
    const after = await sync.sync('a.docx');
    expect(after.corrections.savedToBrand).toEqual(['color #2563eb']);
    expect((await readBrand(dir)).brand.palette).toEqual(['#1f2933', '#2563eb']);
    const m = await readStoredMailbox((await openDocx(await readFile(path.join(dir, 'a.docx')))).zip);
    expect((m as { mailbox: { corrections: unknown[]; log: { what: string }[] } }).mailbox.corrections).toEqual([]);
    expect((m as { mailbox: { log: { what: string }[] } }).mailbox.log.map((l) => l.what)).toContain('Saved to the brand: color #2563eb.');
    // And the brand in the file is the new one.
    const kept = await JSZip.loadAsync(await readFile(path.join(dir, 'a.docx')));
    expect(brandFromXml(await kept.file((await findPart(kept, BRAND_NS))!)!.async('string'))!.palette).toEqual(['#1f2933', '#2563eb']);
  });

  it('a no is never saved', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-brand-'));
    await copyFile(path.join(fixtures, 'features.docx'), path.join(dir, 'a.docx'));
    const sync = new PanelMailbox({ cwd: dir, now: () => NOW });
    await sync.sync('a.docx', [], [{ change: { set: 'font', to: 'Comic Sans MS' }, scope: 'brand' }]);
    const bytes = await readFile(path.join(dir, 'a.docx'));
    const stored = await readStoredMailbox((await openDocx(bytes)).zip);
    const office = await fakeOffice(bytes, { mailbox: mailboxXml((stored as { mailbox: Parameters<typeof mailboxXml>[0] }).mailbox) });
    const id = (stored as { mailbox: { corrections: { id: string }[] } }).mailbox.corrections[0]!.id;
    await decideCorrection(officeHost(office), id, false, NOW);
    const z = await JSZip.loadAsync(bytes);
    z.file((stored as { part: string }).part, office.parts[0]!.xml);
    await writeFile(path.join(dir, 'a.docx'), await z.generateAsync({ type: 'nodebuffer' }));
    const r = await sync.sync('a.docx');
    expect(r.corrections.savedToBrand).toEqual([]);
    expect((await readBrand(dir)).exists).toBe(false);
  });
});

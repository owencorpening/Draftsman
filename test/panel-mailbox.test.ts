// sync_panel's mailbox in a Word file: the model the checks read, the custom
// XML part the panel reads, and what a second sync does with the panel's
// decisions. docs/side-panel-sync.md says what is promised.

import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import { documentParagraphs } from '../src/document-checks.js';
import { openDocx, readDocx } from '../src/formats/docx.js';
import { MAILBOX_NS, mailboxXml, readStoredMailbox } from '../src/formats/docx-mailbox.js';
import { docxModel } from '../src/formats/docx-model.js';
import { FormatError } from '../src/formats/index.js';
import { checkMailbox, type Mailbox } from '../src/mailbox.js';
import { BRAND_FILE, emptyMailbox, MAX_LOG, mergeMailbox, PanelMailbox } from '../src/panel-mailbox.js';
import { OTHER_IDS, withOtherPictures } from './other-pictures.js';

const fixtures = path.join(import.meta.dirname, 'fixtures', 'docx');
const NOW = new Date('2027-01-12T09:30:00.000Z');

async function copy(name: string, edit?: (xml: string) => string): Promise<{ dir: string; file: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-panel-'));
  const file = path.join(dir, name);
  await copyFile(path.join(fixtures, name), file);
  if (edit) {
    const zip = await JSZip.loadAsync(await readFile(file));
    zip.file('word/document.xml', edit(await zip.file('word/document.xml')!.async('string')));
    await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }));
  }
  return { dir, file };
}

/** features.docx with the first picture's alt text taken out and "Plain, " in a light gray. Its caption and its quote are in a style's pale blue, 4.03:1. */
const looks = (xml: string) =>
  xml
    .replace('descr="a pixel with alt text"', '')
    .replace('<w:r><w:t xml:space="preserve">Plain, ', '<w:r><w:rPr><w:rFonts w:ascii="Comic Sans MS" w:hAnsi="Comic Sans MS"/><w:color w:val="BBBBBB"/></w:rPr><w:t xml:space="preserve">Plain, ');

async function parts(file: string): Promise<Record<string, string>> {
  const zip = await JSZip.loadAsync(await readFile(file));
  const out: Record<string, string> = {};
  for (const name of Object.keys(zip.files)) if (!zip.files[name]!.dir) out[name] = (await zip.file(name)!.async('nodebuffer')).toString('base64');
  return out;
}

async function stored(file: string): Promise<Mailbox> {
  const s = await readStoredMailbox((await openDocx(await readFile(file))).zip);
  if (!s.found || !('mailbox' in s)) throw new Error('no readable mailbox');
  return s.mailbox;
}

/** Does what the panel does: changes the mailbox inside the file. */
async function panelDecides(file: string, decide: (m: Mailbox) => void): Promise<void> {
  const zip = await JSZip.loadAsync(await readFile(file));
  const s = await readStoredMailbox(zip);
  if (!s.found || !('mailbox' in s)) throw new Error('no readable mailbox');
  decide(s.mailbox);
  zip.file(s.part, mailboxXml(s.mailbox));
  await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }));
}

describe('a Word file as the checks’ model', () => {
  it('reads runs’ own looks, pictures and their alt text, and counts paragraphs as the mailbox does', async () => {
    const { file } = await copy('features.docx', looks);
    const model = docxModel(await openDocx(await readFile(file)));
    const all = JSON.stringify(model);
    expect(all).toContain('"font":"Comic Sans MS"');
    expect(all).toContain('"color":"#bbbbbb"');
    expect(all).toContain('{"type":"picture","id":"1"}');
    expect(all).toContain('"altText":"a linked pixel"');
    // Every paragraph of the main text, in order, tables' too: as many as the body has w:p elements.
    const xml = await (await JSZip.loadAsync(await readFile(file))).file('word/document.xml')!.async('string');
    const count = (blocks: typeof model.blocks): number => blocks.reduce((n, b) => n + (b.type === 'table' ? b.rows.flat().reduce((m, cell) => m + count(cell), 0) : 1), 0);
    expect(count(model.blocks)).toBe((xml.match(/<w:p[ >/]/g) ?? []).length);
  });

  it('leaves out what the file doesn’t say itself', async () => {
    const model = docxModel(await openDocx(await readFile(path.join(fixtures, 'demo.docx'))));
    expect(JSON.stringify(model)).not.toMatch(/"color":"auto"|"font":""/);
  });
});

describe('sync_panel', () => {
  it('writes the findings into a mailbox part and changes no other part', async () => {
    const { dir, file } = await copy('features.docx', looks);
    const before = await parts(file);
    const text = (await readDocx(file, dir)).view.text;
    const r = await new PanelMailbox({ cwd: dir, now: () => NOW }).sync('features.docx');

    expect(r.findings.byKind).toEqual({ contrast: 3, 'alt-missing': 1 });
    expect(r.brandProfile).toBeNull();
    expect(r.decided.findings).toEqual({ applied: [], skipped: [] });
    // The fixture already has a custom XML part (Word's bibliography), so the mailbox is the second.
    expect(r.part).toBe('customXml/item2.xml');

    const after = await parts(file);
    const changed = Object.keys(after).filter((n) => before[n] !== after[n]).sort();
    expect(changed).toEqual(['[Content_Types].xml', 'customXml/_rels/item2.xml.rels', 'customXml/item2.xml', 'customXml/itemProps2.xml', 'word/_rels/document.xml.rels']);
    expect(Object.keys(before).every((n) => n in after)).toBe(true);

    const zip = await JSZip.loadAsync(await readFile(file));
    expect(await zip.file('word/_rels/document.xml.rels')!.async('string')).toMatch(/Type="[^"]*\/customXml" Target="\.\.\/customXml\/item2\.xml"/);
    expect(await zip.file('[Content_Types].xml')!.async('string')).toContain('PartName="/customXml/itemProps2.xml"');
    expect(await zip.file('customXml/item2.xml')!.async('string')).toContain(`<mailbox xmlns="${MAILBOX_NS}">`);
    const m = await stored(file);
    expect(checkMailbox(JSON.stringify(m)).ok).toBe(true);
    expect(m.log).toEqual([{ who: 'agent', what: 'Checked the document: 4 findings, 4 open.', at: NOW.toISOString() }]);
    // The text is untouched.
    expect((await readDocx(file, dir)).view.text).toBe(text);
  });

  it('reads back what the panel decided and keeps it', async () => {
    const { dir, file } = await copy('features.docx', looks);
    const sync = new PanelMailbox({ cwd: dir, now: () => NOW });
    await sync.sync('features.docx', [{ picture: '1', text: 'A single pixel' }]);
    await panelDecides(file, (m) => {
      m.findings.find((f) => f.kind === 'contrast')!.status = 'skipped';
      m.altText[0]!.status = 'approved';
    });

    const second = await sync.sync('features.docx', [{ picture: '1', text: 'Another draft' }]);
    expect(second.part).toBe('customXml/item2.xml');
    expect(second.decided.findings.skipped.map((f) => f.kind)).toEqual(['contrast']);
    expect(second.decided.altText.approved).toEqual([{ picture: '1', text: 'A single pixel' }]);
    expect(second.altText).toEqual({ added: [], keptAsDecided: ['1'] });
    const m = await stored(file);
    expect(m.findings.find((f) => f.kind === 'contrast')!.status).toBe('skipped');
    expect(m.altText).toEqual([{ picture: '1', text: 'A single pixel', status: 'approved' }]);
    expect(m.log).toHaveLength(2);
    // One mailbox: the second sync wrote over the first part.
    expect(Object.keys((await JSZip.loadAsync(await readFile(file))).files).filter((n) => /^customXml\/item\d+\.xml$/.test(n))).toHaveLength(2);
  });

  it('compares with the brand profile when there is one', async () => {
    const { dir } = await copy('features.docx', looks);
    await mkdir(path.join(dir, '.draftsman'));
    await writeFile(path.join(dir, BRAND_FILE), JSON.stringify({ palette: ['#1f2933'], fonts: ['Source Sans 3'] }));
    const r = await new PanelMailbox({ cwd: dir, now: () => NOW }).sync('features.docx');
    expect(r.brandProfile).toBe(BRAND_FILE);
    expect(r.findings.byKind['color-drift']).toBe(1);
    expect(r.findings.byKind['font-drift']).toBe(1);
  });

  it('refuses, changing nothing: a draft for no picture, an empty draft, an open file, a newer mailbox, a markdown file', async () => {
    const { dir, file } = await copy('features.docx', looks);
    const sync = new PanelMailbox({ cwd: dir, now: () => NOW });
    const original = await readFile(file);
    await expect(sync.sync('features.docx', [{ picture: '99', text: 'x' }])).rejects.toThrow(/No picture .* has the id 99/);
    await expect(sync.sync('features.docx', [{ picture: '1', text: ' ' }])).rejects.toThrow(/empty/);
    await expect(sync.sync('features.docx', [{ picture: '1', text: 'a' }, { picture: '1', text: 'b' }])).rejects.toThrow(/one draft for each picture/);
    await writeFile(path.join(dir, '~$features.docx'), '');
    await expect(sync.sync('features.docx')).rejects.toThrow(/open in Word/);
    expect(await readFile(file)).toEqual(original);
    await expect(sync.sync('notes.md')).rejects.toBeInstanceOf(FormatError);

    const other = await copy('features.docx');
    await new PanelMailbox({ cwd: other.dir, now: () => NOW }).sync('features.docx');
    const zip = await JSZip.loadAsync(await readFile(other.file));
    zip.file('customXml/item2.xml', `<mailbox xmlns="${MAILBOX_NS}">${JSON.stringify({ ...emptyMailbox(), version: 2 })}</mailbox>`);
    await writeFile(other.file, await zip.generateAsync({ type: 'nodebuffer' }));
    const newer = await readFile(other.file);
    await expect(new PanelMailbox({ cwd: other.dir, now: () => NOW }).sync('features.docx')).rejects.toThrow(/can't be read/);
    expect(await readFile(other.file)).toEqual(newer);
  });

  it('writes a file LibreOffice opens with the same text', async (t) => {
    const office = await soffice();
    if (!office) {
      if (process.env.DRAFTSMAN_REQUIRE_LIBREOFFICE) throw new Error('LibreOffice is required for this test (DRAFTSMAN_REQUIRE_LIBREOFFICE) but not installed.');
      t.skip();
      return;
    }
    const { dir, file } = await copy('demo.docx');
    await new PanelMailbox({ cwd: dir, now: () => NOW }).sync('demo.docx');
    const out = path.join(dir, 'libreoffice');
    await run(office, [`-env:UserInstallation=file://${path.join(dir, 'profile')}`, '--headless', '--convert-to', 'docx:MS Word 2007 XML', '--outdir', out, file], { timeout: 120_000 });
    expect((await readDocx(path.join(out, 'demo.docx'), dir)).view.text).toBe((await readDocx(file, dir)).view.text);

    // Pictures that aren't ordinary ones: groups, shapes, ink and old ones.
    const other = await copy('features.docx', withOtherPictures);
    await new PanelMailbox({ cwd: other.dir, now: () => NOW }).sync('features.docx', [{ picture: '901', text: 'Two blue pixels' }]);
    await run(office, [`-env:UserInstallation=file://${path.join(dir, 'profile')}`, '--headless', '--convert-to', 'docx:MS Word 2007 XML', '--outdir', out, other.file], { timeout: 120_000 });
    const words = documentParagraphs(docxModel(await openDocx(await readFile(path.join(out, 'features.docx'))))).map((p) => p.content.map((c) => (c.type === 'text' ? c.text : '')).join('').trim());
    expect(words.slice(-5)).toEqual(['The group.', 'The shape.', 'The ink.', 'The old picture.', 'The old group.']);
  }, 300_000);

  it('lists groups, shapes, ink and old pictures once each, and leaves them as they were', async () => {
    const { dir, file } = await copy('features.docx', withOtherPictures);
    const body = async () => (await JSZip.loadAsync(await readFile(file))).file('word/document.xml')!.async('string');
    const before = await body();
    await new PanelMailbox({ cwd: dir, now: () => NOW }).sync('features.docx', [{ picture: '901', text: 'Two blue pixels' }]);
    expect(await body()).toBe(before);
    const stored = await readStoredMailbox((await openDocx(await readFile(file))).zip);
    const found = stored.found && 'mailbox' in stored ? stored.mailbox.findings.flatMap((f) => (f.location.type === 'picture' ? [f.location.picture] : [])) : [];
    expect(found.filter((id) => OTHER_IDS.includes(id))).toEqual(OTHER_IDS);
  });
});

describe('mergeMailbox', () => {
  const finding = (id: string) => ({ id, kind: 'contrast' as const, location: { type: 'text' as const, paragraph: 0, text: 'x' }, message: 'Low contrast.', status: 'open' as const });

  it('keeps skips, drops fixed findings, puts a rejected draft back up and keeps the log short', () => {
    const old: Mailbox = {
      ...emptyMailbox(),
      findings: [{ ...finding('a'), status: 'skipped' }, { ...finding('b'), status: 'applied' }],
      altText: [
        { picture: '1', text: 'Old', status: 'rejected' },
        { picture: '2', text: '', status: 'decorative' },
      ],
      log: Array.from({ length: MAX_LOG }, (_, i) => ({ who: 'panel' as const, what: `entry ${i}`, at: NOW.toISOString() })),
    };
    const r = mergeMailbox(old, [finding('a'), finding('c')], [{ picture: '1', text: 'New' }, { picture: '2', text: 'Not decorative' }, { picture: '3', text: 'Fresh' }], NOW.toISOString());
    expect(r.mailbox.findings.map((f) => [f.id, f.status])).toEqual([['a', 'skipped'], ['c', 'open']]);
    expect(r.mailbox.altText).toEqual([
      { picture: '1', text: 'New', status: 'pending' },
      { picture: '2', text: '', status: 'decorative' },
      { picture: '3', text: 'Fresh', status: 'pending' },
    ]);
    expect(r.draftsAdded).toEqual(['1', '3']);
    expect(r.draftsKept).toEqual(['2']);
    expect(r.mailbox.log).toHaveLength(MAX_LOG);
    expect(r.mailbox.log.at(-1)!.what).toBe('Checked the document: 2 findings, 1 open. Added 2 alt text drafts to approve.');
    expect(checkMailbox(JSON.stringify(r.mailbox)).ok).toBe(true);
  });
});

const run = promisify(execFile);
async function soffice(): Promise<string | undefined> {
  for (const name of ['soffice', 'libreoffice']) {
    try {
      await run(name, ['--version'], { timeout: 60_000 });
      return name;
    } catch {
      // not installed
    }
  }
  return undefined;
}

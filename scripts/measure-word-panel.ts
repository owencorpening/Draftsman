// How long the Word panel takes on a long document: npm run measure-word-panel
//
// Makes reports of 10, 50 and 200 pages with tables and pictures
// (test/big-docx.ts), opens each in the panel as it is built for release, in
// the test browser with the stand-in of Word (test/fake-office.ts), and times
// Check again and Jump. The stand-in answers at once, so what Word itself
// takes to hand over the document isn't in these numbers.

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { BRAND_NS } from '../src/brand.js';
import { findPart, readStoredMailbox } from '../src/formats/docx-mailbox.js';
import { openDocx } from '../src/formats/docx.js';
import { mailboxXml } from '../src/mailbox-part.js';
import type { Mailbox } from '../src/mailbox.js';
import { PanelMailbox } from '../src/panel-mailbox.js';
import { bigDocx } from '../test/big-docx.js';
import { PanelPages, type PanelDocument } from '../test/panel-page.js';

const PAGES = [10, 50, 200];
const TIMES = 5;

async function report(pages: number): Promise<PanelDocument & { megabytes: number }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-measure-'));
  try {
    await mkdir(path.join(dir, '.draftsman'));
    await writeFile(path.join(dir, '.draftsman', 'brand.json'), JSON.stringify({ palette: ['#1f2933'], fonts: ['Calibri'] }));
    await writeFile(path.join(dir, 'a.docx'), await bigDocx(pages));
    await new PanelMailbox({ cwd: dir }).sync('a.docx');
    const bytes = await readFile(path.join(dir, 'a.docx'));
    const { zip } = await openDocx(bytes);
    const stored = (await readStoredMailbox(zip)) as { mailbox: Mailbox };
    return { docx: bytes.toString('base64'), mailbox: mailboxXml(stored.mailbox), brand: await zip.file((await findPart(zip, BRAND_NS))!)!.async('string'), megabytes: bytes.length / 1e6 };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const median = (all: number[]) => all.sort((a, b) => a - b)[Math.floor(all.length / 2)]!;

const panel = await PanelPages.start();
try {
  const rows: Record<string, string | number>[] = [];
  for (const pages of PAGES) {
    const { megabytes, ...document } = await report(pages);
    const page = await panel.open({ document, unlocked: true, wait: 120_000 });
    const time = (button: string) =>
      page.evaluate(async (selector) => {
        const said = globalThis.document.getElementById('say')!;
        const all = [...globalThis.document.querySelectorAll<HTMLElement>(selector)];
        said.textContent = '';
        const start = performance.now();
        all.at(-1)!.click();
        // The panel waits 100 ms before it tells a screen reader, so those don't count.
        await new Promise<void>((done) => new MutationObserver((_, o) => said.textContent && (o.disconnect(), done())).observe(said, { childList: true, characterData: true, subtree: true }));
        return performance.now() - start - 100;
      }, button);
    const often = async (button: string) => {
      const all: number[] = [];
      for (let i = 0; i < TIMES; i++) all.push(await time(button));
      return Math.round(median(all));
    };
    rows.push({
      pages,
      'file (MB)': megabytes.toFixed(1),
      findings: await page.$$eval('#findings li', (all) => all.length),
      'check (ms)': await often('#refresh'),
      'Jump to text (ms)': await often('#findings button[aria-label^="Jump: This text"]'),
      'Jump to picture (ms)': await often('#findings button[aria-label^="Jump: picture"]'),
    });
    await page.close();
  }
  console.table(rows);
} finally {
  await panel.close();
}

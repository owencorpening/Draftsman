// Draws the pictures of the Word side panel in docs/getting-started/word-panel.md:
//
//   npm run word-panel-pictures
//
// It builds the real panel and opens it in Chrome, with the stand-in of Word
// in test/fake-office.ts holding a made-up document, its list written by
// sync_panel. Each picture says "Sample data" across the top. Nothing is
// loaded from the web.

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import JSZip from 'jszip';
import puppeteer from 'puppeteer-core';

import { BRAND_NS, brandXml, type BrandFile } from '../src/brand.js';
import { writeBrand } from '../src/brand-store.js';
import { readStoredMailbox } from '../src/formats/docx-mailbox.js';
import { openDocx } from '../src/formats/docx.js';
import { mailboxXml } from '../src/mailbox-part.js';
import { importPrivateKey, newPackKeyPair, PACK_PRODUCT, signPackKey } from '../src/pack-license.js';
import { PanelMailbox } from '../src/panel-mailbox.js';
import { findBrowser } from '../src/render/index.js';
import { buildWordPanel, PANEL_DIR } from './build-word-panel.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PICTURES_DIR = path.join(ROOT, 'docs', 'getting-started', 'word-panel');
/** Never fetched: every request to it is answered from the build. */
const BASE = 'https://panel.invalid/';

const BRAND: BrandFile = { version: 1, palette: ['#1f2933', '#1f4e79'], fonts: ['Source Sans 3'], spacing: { text: { after: 8 } } };

/** A short made-up report with one of each: a font, a color and a spacing off the brand, pale text and a picture with no alt text. */
async function sampleDocx(): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await readFile(path.join(ROOT, 'test', 'fixtures', 'docx', 'features.docx')));
  const xml = await zip.file('word/document.xml')!.async('string');
  const drawing = /<w:drawing>.*?<\/w:drawing>/s.exec(xml)![0].replace(/ descr="[^"]*"/, '');
  const p = (text: string, look = '', after = 160) => `<w:p><w:pPr><w:spacing w:after="${after}"/></w:pPr><w:r><w:rPr>${look}</w:rPr><w:t>${text}</w:t></w:r></w:p>`;
  const body = [
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Harbor report</w:t></w:r></w:p>',
    p('The harbor handled more boats this spring than last.', '<w:rFonts w:ascii="Comic Sans MS" w:hAnsi="Comic Sans MS"/>'),
    p('Most of them came on weekends.', '', 480),
    p('Counts are from the gate log.', '<w:color w:val="BBBBBB"/>'),
    `<w:p><w:r>${drawing}</w:r></w:p>`,
  ].join('');
  zip.file('word/document.xml', xml.replace(/<w:body>.*(<w:sectPr\b)/s, `<w:body>${body}$1`));
  return zip.generateAsync({ type: 'nodebuffer' });
}

/** Word, for the page: Office.js's two globals over the stand-in. */
async function standIn(): Promise<string> {
  const stub = path.join(PANEL_DIR, 'node-stub.ts');
  const { outputFiles } = await build({
    stdin: {
      resolveDir: path.join(ROOT, 'test'),
      loader: 'ts',
      contents: `
        import { fakeOffice } from './fake-office.js';
        const s = (globalThis as any).sample;
        const ready = fakeOffice(Uint8Array.from(atob(s.docx), (c) => c.charCodeAt(0)) as any, { mailbox: s.mailbox }).then((office) => {
          office.parts.push({ ns: s.brandNs, xml: s.brand });
          Object.assign(globalThis, { Word: office.word });
          Office.context.document.customXmlParts = office.customXmlParts;
        });
        const Office: any = { context: { document: {} }, onReady: (start: () => void) => void ready.then(start) };
        Object.assign(globalThis, { Office });`,
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    logLevel: 'silent',
    alias: { 'node:crypto': stub, 'node:fs/promises': stub, 'node:path': stub },
  });
  return outputFiles[0]!.text;
}

export interface PanelPicture {
  file: string;
  /** The words on the panel when the picture was taken. */
  text: string;
  buttons: string[];
}

/** Draws both pictures into `out`: the panel as it comes, and with a pack key entered. */
export async function drawPanelPictures(o: { out?: string; executablePath?: string; noSandbox?: boolean } = {}): Promise<PanelPicture[]> {
  const out = o.out ?? PICTURES_DIR;
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-panel-pictures-'));
  try {
    await writeFile(path.join(dir, 'report.docx'), await sampleDocx());
    await writeBrand(dir, BRAND);
    const sync = new PanelMailbox({ cwd: dir, now: () => new Date('2027-01-12T09:30:00.000Z') });
    await sync.sync('report.docx', [{ picture: '1', text: 'Two sailboats tied up at the harbor gate' }], [{ change: { set: 'color', to: '#2563eb' }, scope: 'brand' }]);
    const bytes = await readFile(path.join(dir, 'report.docx'));
    const stored = await readStoredMailbox((await openDocx(bytes)).zip);
    if (!stored.found || !('mailbox' in stored)) throw new Error('sync_panel left no list in the sample document');
    const sample = { docx: bytes.toString('base64'), mailbox: mailboxXml(stored.mailbox), brand: brandXml(BRAND), brandNs: BRAND_NS };

    // A key pair of its own, thrown away with the build: it unlocks nothing else.
    const pair = await newPackKeyPair();
    const key = await signPackKey({ product: PACK_PRODUCT, id: 'SAMPLE', seats: 1, issued: '2027-01-12' }, await importPrivateKey(pair.privateKey));
    const panel = path.join(dir, 'panel');
    const { files } = await buildWordPanel({ base: BASE, out: panel, samplePackKey: pair.publicKey });
    const office = await standIn();

    const browser = await puppeteer.launch({ executablePath: o.executablePath ?? findBrowser(), headless: true, args: o.noSandbox ? ['--no-sandbox'] : [] });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.setViewport({ width: 350, height: 700, deviceScaleFactor: 2 });
      await page.evaluateOnNewDocument((s) => Object.assign(globalThis, { sample: s }), sample);
      await page.setRequestInterception(true);
      page.on('request', (req) => {
        const name = req.url().startsWith(BASE) ? req.url().slice(BASE.length) : '';
        if (req.url().endsWith('/office.js')) void req.respond({ contentType: 'text/javascript', body: office });
        else if (!files.includes(name)) void req.abort();
        else {
          const type = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' }[path.extname(name)] ?? 'image/png';
          void readFile(path.join(panel, name)).then((body) => req.respond({ contentType: type, body }));
        }
      });
      await page.goto(`${BASE}taskpane.html`);
      const settled = () => page.waitForFunction(() => document.getElementById('status')!.textContent === 'Checked just now.' && document.querySelectorAll('#findings li').length > 0, { timeout: 15_000 });
      await settled().catch((e: unknown) => {
        throw new Error(`The panel didn't draw the sample. ${errors.join(' ')}`, { cause: e });
      });
      await page.evaluate(() => {
        const note = document.createElement('p');
        note.textContent = 'Sample data: a made-up document';
        note.style.cssText = 'margin:0;padding:6px 14px;background:#1f2933;color:#fff;font-size:12px';
        document.body.prepend(note);
      });

      await mkdir(out, { recursive: true });
      const taken: PanelPicture[] = [];
      const take = async (name: string) => {
        const file = path.join(out, name);
        await (await page.$('body'))!.screenshot({ path: file as `${string}.png` });
        const seen = await page.evaluate(() => ({ text: document.body.innerText, buttons: [...document.querySelectorAll('button')].filter((b) => b.checkVisibility()).map((b) => b.textContent ?? '') }));
        taken.push({ file, ...seen });
      };
      await take('free.png');
      await page.type('#pack-key', key);
      await page.click('#pack-form button');
      await page.waitForFunction(() => document.querySelectorAll('#drafts li').length > 0 && document.getElementById('pack-section')!.hidden, { timeout: 15_000 });
      await settled();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await take('with-pack.png');
      return taken;
    } finally {
      await browser.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const p of await drawPanelPictures()) console.log(`wrote ${path.relative(process.cwd(), p.file)}`);
}

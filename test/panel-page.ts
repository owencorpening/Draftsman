// The built Word panel in a real browser, with the stand-in of Word behind it.
// The stand-in (fake-office.ts) is bundled for the browser and served in place
// of Microsoft's office.js, so the page is the one the build makes. The build
// gets a pack key pair of the test's own, so a key can unlock the pack.

import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { build } from 'esbuild';
import JSZip from 'jszip';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';

import { buildWordPanel, PANEL_DIR } from '../scripts/build-word-panel.js';
import { BRAND_NS } from '../src/brand.js';
import { openDocx } from '../src/formats/docx.js';
import { findPart, readStoredMailbox } from '../src/formats/docx-mailbox.js';
import { mailboxXml } from '../src/mailbox-part.js';
import type { Mailbox } from '../src/mailbox.js';
import { importPrivateKey, newPackKeyPair, PACK_PRODUCT, signPackKey } from '../src/pack-license.js';
import { PanelMailbox } from '../src/panel-mailbox.js';
import type { FakeOffice } from './fake-office.js';
import { testBrowserPath } from './test-browser.js';

declare global {
  interface Window {
    /** The stand-in behind the open page. */
    office: FakeOffice;
    /** What the page has of Word: the stand-in's, which a test can make refuse. */
    Word: FakeOffice['word'];
  }
}

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

/** What a page is opened with. */
export interface OpenOptions {
  /** Start with a pack key already stored. */
  unlocked?: boolean;
  /** Office's theme, as Word gives it. */
  theme?: { isDarkTheme?: boolean; bodyBackgroundColor?: string };
  width?: number;
  height?: number;
  /** The document has no mailbox yet. */
  noMailbox?: boolean;
  /** Another document than the sample. */
  document?: PanelDocument;
  /** Runs in the page before anything else, once the stand-in of Word is there: a test makes Word refuse something. */
  before?: string;
  /** Served in place of office.js: empty, it is there but does nothing. */
  officeJs?: string;
  /** Milliseconds to wait for the first check. */
  wait?: number;
}

/** A document for the stand-in of Word, with what sync_panel left in it. */
export interface PanelDocument {
  docx: string;
  mailbox: string;
  brand: string;
}

/** features.docx after sync_panel, with something for every part of the panel: findings with a fix and without, two pictures with a draft each, and two brand corrections. */
async function sample(dir: string): Promise<PanelDocument> {
  const file = path.join(dir, 'a.docx');
  await copyFile(path.join(import.meta.dirname, 'fixtures', 'docx', 'features.docx'), file);
  const zip = await JSZip.loadAsync(await readFile(file));
  const xml = (await zip.file('word/document.xml')!.async('string'))
    .replace(/(<wp:docPr\b[^>]*?) descr="[^"]*"/g, '$1')
    .replace('<w:r><w:t xml:space="preserve">Plain, ', '<w:r><w:rPr><w:rFonts w:ascii="Comic Sans MS" w:hAnsi="Comic Sans MS"/><w:color w:val="999999"/></w:rPr><w:t xml:space="preserve">Plain, ');
  zip.file('word/document.xml', xml);
  await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }));
  await mkdir(path.join(dir, '.draftsman'));
  await writeFile(path.join(dir, '.draftsman', 'brand.json'), JSON.stringify({ palette: ['#1f2933'], fonts: ['Source Sans 3'] }));
  const sync = new PanelMailbox({ cwd: dir });
  await sync.sync('a.docx', ['1', '2'].map((picture) => ({ picture, text: `A draft for picture ${picture}` })), [
    { change: { set: 'color', to: '#2563eb' }, scope: 'brand' },
    { change: { set: 'color', to: '#a61b1b' }, scope: 'brand' },
  ]);
  const bytes = await readFile(file);
  const opened = (await openDocx(bytes)).zip;
  const stored = (await readStoredMailbox(opened)) as { mailbox: Mailbox };
  return { docx: bytes.toString('base64'), mailbox: mailboxXml(stored.mailbox), brand: await opened.file((await findPart(opened, BRAND_NS))!)!.async('string') };
}

/** The stand-in of Word for the browser: sets window.Word and window.Office from what the test put on the window. */
async function standIn(): Promise<string> {
  const stub = path.join(PANEL_DIR, 'node-stub.ts');
  const r = await build({
    stdin: {
      contents: `
        import { fakeOffice } from './fake-office.ts';
        const s = window.sample;
        const ready = fakeOffice(Uint8Array.from(atob(s.docx), (c) => c.charCodeAt(0)), s.mailbox ? { mailbox: s.mailbox } : {}).then((office) => {
          if (s.brand) office.parts.push({ ns: ${JSON.stringify(BRAND_NS)}, xml: s.brand });
          window.office = office;
          window.Word = { run: (batch) => office.word.run(batch) };
          window.Office.context = { officeTheme: s.theme, document: { customXmlParts: office.customXmlParts } };
          if (s.before) new Function(s.before)();
        });
        window.Office = { onReady: (callback) => void ready.then(() => callback({ host: 'Word' })) };`,
      resolveDir: import.meta.dirname,
      loader: 'ts',
    },
    bundle: true,
    write: false,
    minify: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    logLevel: 'silent',
    alias: { 'node:crypto': stub, 'node:fs/promises': stub, 'node:path': stub },
  });
  return r.outputFiles[0]!.text;
}

export class PanelPages {
  private constructor(
    private readonly browser: Browser,
    private readonly server: Server,
    private readonly dir: string,
    private readonly office: string,
    private readonly data: Awaited<ReturnType<typeof sample>>,
    /** A pack key that unlocks this build. */
    readonly packKey: string,
    /** A good key, signed the same way, for another product. */
    readonly otherProductKey: string,
  ) {}

  static async start(): Promise<PanelPages> {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-panel-page-'));
    const pair = await newPackKeyPair();
    const sign = await importPrivateKey(pair.privateKey);
    const license = { product: PACK_PRODUCT, id: 'TEST-1', seats: 1, issued: '2027-01-12' };
    const [packKey, otherProductKey] = await Promise.all([signPackKey(license, sign), signPackKey({ ...license, product: 'another-product' }, sign)]);
    const out = path.join(dir, 'panel');
    const [data, office] = await Promise.all([sample(dir), standIn(), buildWordPanel({ out, samplePackKey: pair.publicKey })]);
    const server = createServer((req, res) => {
      const file = path.join(out, path.basename(new URL(req.url!, 'http://localhost').pathname));
      readFile(file).then(
        (body) => res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' }).end(body),
        () => res.writeHead(404).end(),
      );
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const browser = await puppeteer.launch({ executablePath: testBrowserPath(), headless: true, args: process.platform === 'linux' ? ['--no-sandbox'] : [] });
    return new PanelPages(browser, server, dir, office, data, packKey, otherProductKey);
  }

  /** Opens the panel and waits until it has checked the document. Each page has its own storage. */
  async open(o: OpenOptions = {}): Promise<Page> {
    const context = await this.browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport({ width: o.width ?? 350, height: o.height ?? 900 });
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const url = new URL(req.url());
      if (url.hostname === '127.0.0.1') void req.continue();
      else if (url.hostname === 'appsforoffice.microsoft.com') void req.respond({ contentType: 'text/javascript', body: o.officeJs ?? this.office });
      else void req.abort();
    });
    await page.evaluateOnNewDocument(
      (s, key) => {
        Object.assign(window, { sample: s });
        if (key) localStorage.setItem('draftsman-pack-key', key);
      },
      { ...(o.document ?? this.data), ...(o.noMailbox && { mailbox: null }), theme: o.theme, before: o.before },
      o.unlocked ? this.packKey : null,
    );
    await page.goto(`http://127.0.0.1:${(this.server.address() as { port: number }).port}/taskpane.html`);
    await page.waitForFunction(() => document.getElementById('say')!.textContent !== '', { timeout: o.wait ?? 30_000 });
    return page;
  }

  async close(): Promise<void> {
    await this.browser.close();
    await new Promise((done) => this.server.close(done));
    await rm(this.dir, { recursive: true, force: true });
  }
}

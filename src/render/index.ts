// Turns an HTML template into a PNG with a headless Chrome or Edge.
//
// Rendering is kept repeatable: a fixed viewport and pixel ratio, no font
// hinting or LCD text, sRGB colors, and no network unless asked for. Fonts are
// passed in as files and embedded, so a figure looks the same on any machine
// that has the font file, whatever fonts the system has.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import puppeteer, { type Browser, type Page } from 'puppeteer-core';

import { webpTraits } from '../imagelib/index.js';
import { BrowserStartError, findBrowser } from './browser.js';

export { BrowserNotFoundError, BrowserStartError, browserCandidates, findBrowser } from './browser.js';

export interface FontFile {
  /** The CSS font-family name the template uses. */
  family: string;
  /** Path to a .ttf, .otf, .woff or .woff2 file. */
  path: string;
  weight?: number | string;
  style?: 'normal' | 'italic';
}

export interface RenderOptions {
  /** Viewport width in CSS pixels. Default 1200. */
  width?: number;
  /** Viewport height in CSS pixels; the shot grows past it to fit the element. Default 800. */
  height?: number;
  /** Device pixel ratio: 2 gives sharp images on high-density screens. Default 2. */
  scale?: number;
  /** CSS selector of the element to capture. Default "body"; give body `display: inline-block` to shrink-wrap the content. */
  selector?: string;
  /** Fonts to embed, so the result doesn't depend on installed fonts. */
  fonts?: FontFile[];
  /** Allow http(s) requests, such as remote images. Default false: everything must be inline or embedded. */
  allowNetwork?: boolean;
  /** Browser executable; default is findBrowser(). */
  executablePath?: string;
  /** How long the browser may take to start, in ms. Default 30,000. */
  startTimeout?: number;
  /**
   * Run the browser without its sandbox. Only for trusted templates with the
   * network off, where the system blocks the sandbox (CI containers, Chrome
   * for Testing on Ubuntu). DRAFTSMAN_NO_SANDBOX=1 does the same.
   */
  noSandbox?: boolean;
  /** Runs on the page once its fonts are loaded, just before the shot; if it throws, there is no image. */
  prepare?: (page: Page) => Promise<void>;
}

const FONT_TYPES: Record<string, string> = {
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

async function fontFaceCss(fonts: FontFile[]): Promise<string> {
  const rules = await Promise.all(
    fonts.map(async (f) => {
      const type = FONT_TYPES[path.extname(f.path).toLowerCase()];
      if (!type) throw new Error(`unsupported font file ${f.path}; use .ttf, .otf, .woff or .woff2`);
      const data = (await readFile(f.path)).toString('base64');
      return (
        `@font-face { font-family: ${JSON.stringify(f.family)}; src: url(data:${type};base64,${data}); ` +
        `font-weight: ${f.weight ?? 'normal'}; font-style: ${f.style ?? 'normal'}; }`
      );
    }),
  );
  return rules.join('\n');
}

/** Puts a <style> block at the start of the document's <head>, or of the document if it has none. */
function withHeadStyle(html: string, css: string): string {
  const style = `<style>\n${css}\n</style>`;
  const head = /<head[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + style + html.slice(head.index + head[0].length);
  return style + html;
}

/** Fills {{name}} markers in a template, HTML-escaping each value. Unknown markers are an error. */
export function fillTemplate(template: string, values: Record<string, string | number>): string {
  const escape = (s: string): string =>
    s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  return template.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, name: string) => {
    if (!(name in values)) throw new Error(`template value "${name}" is missing`);
    return escape(String(values[name]));
  });
}

const BROWSER_ARGS = [
  '--font-render-hinting=none',
  '--disable-lcd-text',
  '--force-color-profile=srgb',
  '--hide-scrollbars',
  '--disable-gpu',
  '--disable-extensions',
  '--no-first-run',
  '--no-default-browser-check',
];

/**
 * Stops the browser reaching any address. Blocking the page's requests isn't
 * enough: on its own account Chrome asks Google's servers for updates, the time
 * and the signed-in accounts each time it starts, headless and with a new
 * profile too (seen in its network log, January 1, 2027).
 */
const NO_ADDRESSES = '--host-resolver-rules=MAP * ~NOTFOUND';

/**
 * Opens the HTML in a headless browser with its fonts loaded and checked, and
 * runs `use` on the page. Shared by the PNG and PDF renderers.
 */
async function withPage<T>(html: string, options: RenderOptions, use: (page: Page) => Promise<T>): Promise<T> {
  const { width = 1200, height = 800, scale = 2, fonts = [], allowNetwork = false } = options;

  const args = [...BROWSER_ARGS, ...(allowNetwork ? [] : [NO_ADDRESSES])];
  // Never the default; see RenderOptions.noSandbox.
  if (options.noSandbox || process.env['DRAFTSMAN_NO_SANDBOX'] === '1') args.push('--no-sandbox');

  const executablePath = options.executablePath ?? findBrowser();
  const browser: Browser = await puppeteer
    .launch({ executablePath, headless: true, args, timeout: options.startTimeout ?? 30_000 })
    .catch((e: unknown) => {
      throw new BrowserStartError(executablePath, e);
    });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: scale });

    if (!allowNetwork) {
      await page.setRequestInterception(true);
      page.on('request', (req) => {
        const url = req.url();
        if (url.startsWith('data:') || url.startsWith('about:')) void req.continue();
        else void req.abort('blockedbyclient');
      });
    }

    // The font rules go into the page before it loads, then each font is
    // loaded and checked by name. Adding them afterwards and waiting on
    // document.fonts.ready raced: in CI the shot was taken with the fallback
    // font (Nov 25), which no test here could see because this machine's
    // fallback was the same font.
    const pageHtml = fonts.length ? withHeadStyle(html, await fontFaceCss(fonts)) : html;
    await page.setContent(pageHtml, { waitUntil: 'load' });
    // document.fonts.check() is no use here: it says true when no face of
    // that family exists at all. Each declared face's own status is checked.
    // (No named functions inside: tsx injects a __name helper the page lacks.)
    const missing = await page.evaluate(async (families: string[]) => {
      const faces = [...document.fonts];
      await Promise.all(faces.map((f) => f.load().catch(() => undefined)));
      await document.fonts.ready;
      return families.filter(
        (family) => !faces.some((f) => f.family.replace(/^["']|["']$/g, '') === family && f.status === 'loaded'),
      );
    }, fonts.map((f) => f.family));
    if (missing.length) throw new Error(`font(s) did not load: ${missing.join(', ')}`);
    return await use(page);
  } finally {
    await browser.close();
  }
}

/** Renders an HTML document to PNG bytes. */
export async function renderHtml(html: string, options: RenderOptions = {}): Promise<Buffer> {
  const selector = options.selector ?? 'body';
  return withPage(html, options, async (page) => {
    await options.prepare?.(page);
    const element = await page.$(selector);
    if (!element) throw new Error(`nothing in the template matches "${selector}"`);
    const png = await element.screenshot({ type: 'png', omitBackground: false });
    return Buffer.from(png);
  });
}

export interface PdfOptions extends RenderOptions {
  /** Page size in CSS pixels. */
  pageWidth: number;
  pageHeight: number;
  /** Elements that must each be exactly one page; checked before printing. */
  pageSelector: string;
}

/** Renders an HTML document to PDF bytes, one page per `pageSelector` element, each checked to be the page size. */
export async function renderPdf(html: string, options: PdfOptions): Promise<{ pdf: Buffer; pages: number }> {
  const { pageWidth: w, pageHeight: h, pageSelector } = options;
  const css = `@page { size: ${w}px ${h}px; margin: 0; } html, body { margin: 0; padding: 0; } ${pageSelector} { break-after: page; }`;
  return withPage(withHeadStyle(html, css), { ...options, width: w, height: h, scale: 1 }, async (page) => {
    const sizes = await page.$$eval(pageSelector, (els) => els.map((e) => [Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)]));
    if (!sizes.length) throw new Error(`nothing in the document matches "${pageSelector}"`);
    const wrong = sizes.findIndex(([sw, sh]) => sw !== w || sh !== h);
    if (wrong >= 0) throw new Error(`page ${wrong + 1} is ${sizes[wrong]![0]} by ${sizes[wrong]![1]}, not ${w} by ${h}`);
    const pdf = await page.pdf({ width: `${w}px`, height: `${h}px`, printBackground: true, preferCSSPageSize: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
    return { pdf: Buffer.from(pdf), pages: sizes.length };
  });
}

/**
 * A 64-bit difference hash ("dHash") of each image, as 16 hex digits, or null for
 * bytes Chrome can't decode. Each image is shrunk to 9×8 grey pixels and each bit
 * says whether a pixel is brighter than the one to its right, so the same picture
 * at another size or quality gives nearly the same hash; a cropped one doesn't.
 * Decoding is Chrome's, sandboxed and with the network off.
 */
export async function fingerprintImages(images: Buffer[], options: RenderOptions = {}): Promise<(string | null)[]> {
  if (!images.length) return [];
  const urls = images.map((b) => `data:${sniffImageType(b)};base64,${b.toString('base64')}`);
  return withPage('<!doctype html><html><body></body></html>', { ...options, allowNetwork: false, scale: 1 }, (page) =>
    page.evaluate(async (list: string[]) => {
      const canvas = document.createElement('canvas');
      canvas.width = 9;
      canvas.height = 8;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      const out: (string | null)[] = [];
      for (const url of list) {
        try {
          const img = new Image();
          img.src = url;
          await img.decode();
          ctx.clearRect(0, 0, 9, 8);
          ctx.drawImage(img, 0, 0, 9, 8);
          const px = ctx.getImageData(0, 0, 9, 8).data;
          // Grey levels, inline: a named helper here gets wrapped by some bundlers in a call the page doesn't have.
          const grey: number[] = [];
          for (let i = 0; i < 72; i++) grey.push(0.299 * px[i * 4]! + 0.587 * px[i * 4 + 1]! + 0.114 * px[i * 4 + 2]!);
          let hex = '';
          for (let y = 0; y < 8; y++) {
            let byte = 0;
            for (let x = 0; x < 8; x++) byte = (byte << 1) | (grey[y * 9 + x]! > grey[y * 9 + x + 1]! ? 1 : 0);
            hex += byte.toString(16).padStart(2, '0');
          }
          out.push(hex);
        } catch {
          out.push(null);
        }
      }
      return out;
    }, urls),
  );
}

/**
 * Each image as a JPEG at most `width` by `height`, on white, or null for bytes
 * Chrome can't decode. As with fingerprints, Chrome decodes them with the network off.
 */
export async function shrinkImages(images: Buffer[], options: RenderOptions = {}, width = 340, height = 260): Promise<(Buffer | null)[]> {
  if (!images.length) return [];
  const urls = images.map((b) => `data:${sniffImageType(b)};base64,${b.toString('base64')}`);
  const out = await withPage('<!doctype html><html><body></body></html>', { ...options, allowNetwork: false, scale: 1 }, (page) =>
    page.evaluate(
      async (list: string[], w: number, h: number) => {
        const small: (string | null)[] = [];
        for (const url of list) {
          try {
            const img = new Image();
            img.src = url;
            await img.decode();
            const by = Math.min(1, w / img.naturalWidth, h / img.naturalHeight);
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.naturalWidth * by));
            canvas.height = Math.max(1, Math.round(img.naturalHeight * by));
            const ctx = canvas.getContext('2d')!;
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            small.push(canvas.toDataURL('image/jpeg', 0.8).split(',')[1]!);
          } catch {
            small.push(null);
          }
        }
        return small;
      },
      urls,
      width,
      height,
    ),
  );
  return out.map((b) => (b === null ? null : Buffer.from(b, 'base64')));
}

export interface ConvertedPicture {
  bytes: Buffer;
  type: 'image/png' | 'image/jpeg';
  /** The original moves, and this is its first frame. */
  still: boolean;
}

/**
 * A WebP as a PNG or JPEG of the same size in pixels, or null for bytes Chrome
 * can't decode. One saved without loss, or with any see-through part, becomes a
 * PNG; any other, usually a photo, a JPEG, which is far smaller. The turn in
 * its EXIF is made here, because Chrome doesn't, and the copy carries no EXIF.
 */
export async function convertWebp(webp: Buffer, options: RenderOptions = {}): Promise<ConvertedPicture | null> {
  const { orientation, lossless, moving } = webpTraits(webp);
  const url = await withPage('<!doctype html><html><body></body></html>', { ...options, allowNetwork: false, scale: 1 }, (page) =>
    page.evaluate(
      async (src: string, turn: number, png: boolean) => {
        const img = new Image();
        img.src = src;
        try {
          await img.decode();
        } catch {
          return null;
        }
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const canvas = document.createElement('canvas');
        canvas.width = turn >= 5 ? h : w;
        canvas.height = turn >= 5 ? w : h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        // Where each EXIF orientation puts the stored picture's x and y.
        const moves: [number, number, number, number, number, number][] = [
          [1, 0, 0, 1, 0, 0],
          [-1, 0, 0, 1, w, 0],
          [-1, 0, 0, -1, w, h],
          [1, 0, 0, -1, 0, h],
          [0, 1, 1, 0, 0, 0],
          [0, 1, -1, 0, h, 0],
          [0, -1, -1, 0, h, w],
          [0, -1, 1, 0, 0, w],
        ];
        ctx.setTransform(...moves[turn - 1]!);
        ctx.drawImage(img, 0, 0);
        let asPng = png;
        // In strips, so a large photo isn't copied whole.
        for (let y = 0; !asPng && y < canvas.height; y += 256) {
          const px = ctx.getImageData(0, y, canvas.width, Math.min(256, canvas.height - y)).data;
          for (let i = 3; i < px.length; i += 4) {
            if (px[i]! < 255) {
              asPng = true;
              break;
            }
          }
        }
        return asPng ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.95);
      },
      `data:image/webp;base64,${webp.toString('base64')}`,
      orientation,
      lossless,
    ),
  );
  const made = /^data:(image\/(?:png|jpeg));base64,(.+)$/s.exec(url ?? '');
  return made ? { bytes: Buffer.from(made[2]!, 'base64'), type: made[1] as ConvertedPicture['type'], still: moving } : null;
}

/** The image type of some bytes when they are a PNG, JPEG, GIF or WebP. */
export function imageType(b: Buffer): string | undefined {
  const type = sniffImageType(b);
  return type.startsWith('image/') ? type : undefined;
}

/** The image type of some bytes, by their first bytes; Chrome sniffs anyway, so this only needs to be plausible. */
export function sniffImageType(b: Buffer): string {
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return 'application/octet-stream';
}

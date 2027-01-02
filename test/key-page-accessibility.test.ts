// The page a buyer gets their pack key on (key-page/), in a real browser: every
// state of it, by keyboard, heard through its live region, with scripts off,
// small, large, light and dark. The Worker's own code answers; Stripe and the
// order log are stand-ins (key-shop.ts), and every key is made up.
// What a real screen reader says is for a person to hear.

import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';

import puppeteer, { type Browser, type Page, type SerializedAXNode } from 'puppeteer-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { handle, type Env } from '../key-page/worker.js';
import { newPackKeyPair } from '../src/pack-license.js';
import { ID, item, newShop, session } from './key-shop.js';
import { testBrowserPath } from './test-browser.js';

vi.setConfig({ testTimeout: 60_000 });

interface State {
  /** Changes the shop before the page is opened. */
  shop?: (env: Env) => void | Promise<void>;
  stripe?: () => Response;
  address?: string;
  status: number;
  keys?: number;
  /** What the buyer is told to do. */
  next: RegExp;
}

const paid = (product: string) => () => Response.json(session({ line_items: { has_more: false, data: [item(product)] } }));
const SUPPORT = 'help-with-draftsman-pack-keys@example.com';
const STATES: Record<string, State> = {
  'one seat': { stripe: paid('prod_one'), status: 200, keys: 1, next: /Save this key now.*paste the key in the Pack key box/s },
  'ten seats': { stripe: paid('prod_ten'), status: 200, keys: 10, next: /Give one key to each person.*Save these keys now.*paste your key in the Pack key box/s },
  'not paid yet': { stripe: () => Response.json(session({ payment_status: 'unpaid' })), status: 402, next: /don’t need to pay again.*Bookmark this page.*Try again/s },
  'an address with no order': { address: '/', status: 400, next: /Open the full address/ },
  'a page that isn’t there': { address: '/keys', status: 404, next: /Open the address you were sent to/ },
  'an order Stripe doesn’t know': { stripe: () => Response.json({}, { status: 404 }), status: 404, next: /Open the full address/ },
  'an order from another shop': { stripe: () => Response.json(session({ livemode: true })), status: 404, next: /Open the full address/ },
  'an order for something else': { stripe: paid('prod_other'), status: 404, next: /If you did buy the pack, ask us/ },
  'a signing key that doesn’t match': {
    stripe: paid('prod_one'),
    shop: async (env) => void (env.PACK_PRIVATE_KEY = JSON.stringify((await newPackKeyPair()).privateKey)),
    status: 500,
    next: /fault is ours.*don’t need to pay again.*Write to us.*this same page/s,
  },
  'Stripe being down': { stripe: () => new Response('', { status: 503 }), status: 502, next: /don’t need to pay again.*Try again/s },
  'the order log being down': { shop: (env) => void (env.DB.prepare = () => { throw new Error('down'); }), status: 500, next: /don’t need to pay again.*Try again/s },
};
const NAMES = Object.keys(STATES);

let browser: Browser;
let server: Server;
let base: string;
let axe: string;
let current: { env: Env; state: State };

beforeAll(async () => {
  axe = await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  browser = await puppeteer.launch({ executablePath: testBrowserPath(), headless: true, args: process.platform === 'linux' ? ['--no-sandbox'] : [] });
  server = createServer((req, res) => {
    const { env, state } = current;
    void handle(new Request(`https://keys.example${req.url}`), env, async () => state.stripe!(), '2027-01-12').then(async (r) => {
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(await r.text());
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60_000);
afterAll(async () => {
  await browser?.close();
  server?.close();
});

let page: Page;
/** Every address the page asked for. */
let asked: string[];
beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const context = await browser.createBrowserContext();
  // Reading is for the test. Naming any permission refuses the others, so the one a page has anyway is named too.
  await context.overridePermissions(base, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  page = await context.newPage();
  asked = [];
  page.on('request', (r) => asked.push(r.url()));
});
afterEach(async () => {
  await page.browserContext().close();
  vi.restoreAllMocks();
});

async function open(name: string, { support = true } = {}): Promise<void> {
  const state = STATES[name]!;
  const { env } = await newShop();
  if (support) env.SUPPORT_EMAIL = SUPPORT;
  await state.shop?.(env);
  current = { env, state };
  const r = await page.goto(base + (state.address ?? `/?session_id=${ID}`));
  expect(r!.status()).toBe(state.status);
}

const words = () => page.$eval('main', (e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim());
const keys = () => page.$$eval('.key textarea', (all) => all.map((e) => (e as HTMLTextAreaElement).value));
/** What was copied. Windows keeps the lines of copied text with \r\n ends. */
const clipboard = async () => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
/** What has focus: its name for a screen reader. */
const focused = () =>
  page.evaluate(() => {
    const a = document.activeElement as HTMLElement;
    return a.getAttribute('aria-label') ?? (a instanceof HTMLTextAreaElement ? a.labels[0]!.textContent! : a === document.body ? '' : a.textContent!.trim());
  });
/** Every stop of the Tab key, from the top of the page. */
async function stops(): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const now = await focused();
    if (!now) break;
    out.push(now);
  }
  return out;
}
async function tabTo(name: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    if ((await focused()) === name) return;
  }
  throw new Error(`Tab never reached “${name}”`);
}
const heard = () => page.$eval('[role=status]', (e) => e.textContent!);
async function press(): Promise<string> {
  await page.$eval('[role=status]', (e) => void (e.textContent = ''));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('[role=status]')!.textContent !== '');
  return heard();
}

describe('every state of the key page', () => {
  it.each(NAMES)('%s: says what to do next, and loads nothing from elsewhere', async (name) => {
    await open(name);
    const text = await words();
    expect(text).toMatch(STATES[name]!.next);
    expect(text).toContain(SUPPORT);
    expect(await keys()).toHaveLength(STATES[name]!.keys ?? 0);
    // Nobody is told off, and nothing is said in the words of the code.
    expect(text).not.toMatch(/\b(invalid|illegal|you failed|your mistake|error \d|session|null|undefined)\b/i);
    expect(asked.filter((u) => !u.startsWith(base))).toEqual([]);
    expect(asked).toHaveLength(1);
  });

  it.each(NAMES)('%s: axe finds nothing, in light and dark', async (name) => {
    for (const scheme of ['light', 'dark']) {
      await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
      await open(name);
      await page.evaluate(axe);
      const found = await page.evaluate(async () => {
        const run = (window as unknown as { axe: { run(o: object): Promise<{ violations: { id: string; nodes: { html: string }[] }[] }> } }).axe.run;
        return (await run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`);
      });
      expect(found, scheme).toEqual([]);
    }
  });

  it.each(NAMES)('%s: text is at least 4.5 to 1, and controls and the focus ring 3 to 1', async (name) => {
    const papers: number[] = [];
    for (const scheme of ['light', 'dark']) {
      await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
      await open(name);
      await page.keyboard.press('Tab');
      const c = await page.evaluate(() => {
        const rgb = (color: string) => color.match(/[\d.]+/g)!.map(Number);
        const light = (v: number[]) => v.slice(0, 3).map((x) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i]!, 0);
        const behind = (e: Element | null): number[] => {
          for (; e; e = e.parentElement) {
            const b = rgb(getComputedStyle(e).backgroundColor);
            if (b[3] !== 0) return b;
          }
          return [255, 255, 255];
        };
        const ratio = (a: number[], b: number[]) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
        const text: [string, number][] = [];
        const edges: [string, number][] = [];
        for (const e of document.querySelectorAll('main *')) {
          const style = getComputedStyle(e);
          if (e.closest('svg') || !e.checkVisibility()) continue;
          if (e.matches('textarea') || [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) text.push([e.outerHTML.slice(0, 60), ratio(rgb(style.color), behind(e))]);
          if (e.matches('button, textarea')) edges.push([e.outerHTML.slice(0, 60), ratio(rgb(style.borderTopColor), behind(e.parentElement))]);
        }
        const ring = getComputedStyle(document.activeElement!);
        edges.push(['focus ring', ring.outlineStyle === 'none' ? 0 : ratio(rgb(ring.outlineColor), behind(document.activeElement!.parentElement))]);
        return { text, edges, paper: light(behind(document.body)) };
      });
      papers.push(c.paper);
      expect(c.text.length).toBeGreaterThan(4);
      expect(c.text.filter(([, r]) => r < 4.5), scheme).toEqual([]);
      expect(c.edges.filter(([, r]) => r < 3), scheme).toEqual([]);
    }
    expect(papers[0]).toBeGreaterThan(0.8);
    expect(papers[1]).toBeLessThan(0.05);
  });

  it.each(NAMES)('%s: fits 320 pixels, text at 200 percent, and both', async (name) => {
    await open(name);
    const was = await page.$eval('h1', (e) => Number.parseFloat(getComputedStyle(e).fontSize));
    for (const [width, root] of [[320, 100], [640, 200], [320, 200]] as const) {
      await page.setViewport({ width, height: 800 });
      await page.$eval(':root', (e, size) => void ((e as HTMLElement).style.fontSize = `${size}%`), root);
      const r = await page.evaluate(() => ({
        wide: document.documentElement.scrollWidth - innerWidth,
        cut: [...document.querySelectorAll<HTMLElement>('main *')]
          .filter((e) => !e.closest('svg') && e.checkVisibility() && !e.matches('[role=status]'))
          .filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5 || (e.clientWidth && e.scrollWidth > e.clientWidth + 1) || (e.matches('textarea') && e.scrollHeight > e.clientHeight + 1))
          .map((e) => e.outerHTML.slice(0, 80)),
        h1: Number.parseFloat(getComputedStyle(document.querySelector('h1')!).fontSize),
        body: Number.parseFloat(getComputedStyle(document.querySelector('p')!).fontSize),
      }));
      expect(r.h1 / was, 'headings grow').toBeCloseTo(root / 100);
      expect(r.body, 'text grows').toBeCloseTo((17 * root) / 100, 0);
      expect(r.cut, `${width} wide at ${root}%`).toEqual([]);
      expect(r.wide, `${width} wide at ${root}%`).toBeLessThanOrEqual(0);
    }
  });

  it.each(NAMES)('%s: is read in the order it is seen, with a name for every control', async (name) => {
    await open(name);
    const tops = await page.$$eval('main h1, main h2, main p, main li, main label, main textarea, main button', (all) => all.filter((e) => e.checkVisibility() && !e.matches('[role=status]')).map((e) => Math.round(e.getBoundingClientRect().top)));
    expect(tops).toEqual(tops.toSorted((a, b) => a - b));
    const all = (n: SerializedAXNode): SerializedAXNode[] => [n, ...(n.children ?? []).flatMap(all)];
    const nodes = all((await page.accessibility.snapshot({ interestingOnly: false }))!);
    expect(nodes.filter((n) => n.role === 'heading').map((n) => n.level)).toEqual(STATES[name]!.keys ? [1, 2] : [1]);
    const controls = nodes.filter((n) => ['button', 'textbox'].includes(n.role)).map((n) => `${n.role} ${n.name}`);
    expect(controls).toHaveLength(new Set(controls).size);
    expect(await page.title()).toBe(`${await page.$eval('h1', (e) => e.textContent)} · Draftsman`);
  });

  it.each(NAMES.filter((n) => STATES[n]!.next.source.includes('Try again')))('%s: Try again loads the same address, without scripts', async (name) => {
    await page.setJavaScriptEnabled(false);
    await open(name);
    current.state = STATES['one seat']!;
    current.env = (await newShop()).env;
    await tabTo('Try again');
    await Promise.all([page.waitForNavigation(), page.keyboard.press('Enter')]);
    expect(await keys()).toHaveLength(1);
  });

  it('with no support address, points to Draftsman’s page', async () => {
    await open('Stripe being down', { support: false });
    expect(await page.$eval('.quiet a', (e) => (e as HTMLAnchorElement).href)).toBe('https://owensappliedthinking.com/tools/draftsman/');
  });
});

describe('copying keys', () => {
  it('by keyboard: every stop has a name of its own, in order', async () => {
    await open('one seat');
    expect(await stops()).toEqual(['Pack key', 'Copy', 'Draftsman’s page', SUPPORT]);
    await open('ten seats');
    const each = Array.from({ length: 10 }, (_, i) => [`Key ${i + 1} of 10`, `Copy key ${i + 1} of 10`]).flat();
    expect(await stops()).toEqual(['Copy all keys', ...each, 'Draftsman’s page', SUPPORT]);
  });

  it('Copy puts the key on the clipboard, says so, and keeps focus', async () => {
    await open('ten seats');
    const all = await keys();
    await tabTo('Copy key 3 of 10');
    expect(await press()).toBe('Copied key 3 of 10.');
    expect(await clipboard()).toBe(all[2]);
    expect(await focused()).toBe('Copy key 3 of 10');
    // Again right away: said again, and the button's own word comes back.
    expect(await press()).toBe('Copied key 3 of 10.');
    const word = () => page.evaluate(() => document.activeElement!.textContent);
    expect(await word()).toBe('Copied');
    await page.waitForFunction(() => document.activeElement!.textContent === 'Copy', { timeout: 6000 });
    expect(await focused()).toBe('Copy key 3 of 10');
  });

  it('Copy all keys copies them one to a line', async () => {
    await open('ten seats');
    await tabTo('Copy all keys');
    expect(await press()).toBe('Copied all 10 keys.');
    expect((await clipboard()).split(/\r?\n/)).toEqual(await keys()); // Windows gives CRLF back
    expect(await focused()).toBe('Copy all keys');
  });

  it('when the browser won’t copy: the key is selected to copy by hand, and all keys are never mistaken for one', async () => {
    await open('ten seats');
    const all = await keys();
    await page.evaluate(() => (navigator.clipboard.writeText = () => Promise.reject(new Error('no'))));
    await tabTo('Copy key 2 of 10');
    expect(await press()).toBe('Your browser didn’t let this page copy. Key 2 of 10 is selected: press Ctrl+C, or Cmd+C on a Mac.');
    expect(await focused()).toBe('Key 2 of 10');
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyC', { commands: ['Copy'] });
    await page.keyboard.up('Control');
    expect(await clipboard()).toBe(all[1]);

    await page.focus('button[data-copy=".key textarea"]');
    expect(await press()).toBe('Your browser didn’t let this page copy. Copy the keys one at a time.');
    expect(await focused()).toBe('Copy all keys');
  });

  it('what is announced is also in view, and covers no focus, on a phone', async () => {
    await open('ten seats');
    await page.setViewport({ width: 320, height: 640 });
    await page.evaluate(() => (navigator.clipboard.writeText = () => Promise.reject(new Error('no'))));
    await tabTo('Copy key 7 of 10');
    await press();
    const box = (of: string) => page.evaluate((s) => { const r = (s ? document.querySelector(s)! : document.activeElement!).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }, of);
    const said = await box('[role=status]');
    expect([said.top >= 0, said.bottom <= 640, said.bottom - said.top > 20]).toEqual([true, true, true]);
    for (let i = 0; i < 8; i++) {
      const at = await box('');
      expect(at.bottom, await focused()).toBeGreaterThan(said.bottom);
      expect(at.top).toBeLessThan(640);
      await page.keyboard.press('Tab');
    }
    // Backward is where a line that stays at the top could hide it.
    for (let i = 0; i < 12; i++) {
      await page.keyboard.down('Shift');
      await page.keyboard.press('Tab');
      await page.keyboard.up('Shift');
      expect((await box('')).bottom, await focused()).toBeGreaterThan((await box('[role=status]')).bottom);
    }
  });

  it.each(['one seat', 'ten seats'])('%s, with scripts off: the keys are there, and can be copied by keyboard', async (name) => {
    await page.setJavaScriptEnabled(false);
    await open(name);
    const all = await keys();
    expect(all).toHaveLength(STATES[name]!.keys!);
    // No button that would do nothing; the page says how instead.
    expect(await page.$$eval('button', (b) => b.filter((e) => e.checkVisibility()).length)).toBe(0);
    expect(await words()).toMatch(/To copy a key, .*Ctrl\+A.*Ctrl\+C/);
    await tabTo(name === 'one seat' ? 'Pack key' : 'Key 1 of 10');
    await page.keyboard.press('KeyA', { commands: ['SelectAll'] });
    await page.keyboard.press('KeyC', { commands: ['Copy'] });
    await page.setJavaScriptEnabled(true);
    await page.goto(base);
    expect(await clipboard()).toBe(all[0]);
  });
});

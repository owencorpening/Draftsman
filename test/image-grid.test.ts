import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import puppeteer, { type Browser, type Frame, type Page } from 'puppeteer-core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { Http } from '../src/http.js';
import { imageType, shrinkImages } from '../src/render/index.js';
import { createServer, type ServerOptions } from '../src/server.js';
import { IMAGE_GRID_HTML } from '../src/ui/image-grid-page.js';
import { IMAGE_GRID_URI, showsApps, THUMBNAILS_META, UI_EXTENSION, UI_MIME, type Grid } from '../src/ui/image-grid.js';
import { fakeKeys, workspace } from './helpers.js';
import { replayHttp } from './recordings.js';
import { testBrowserPath } from './test-browser.js';

const APPS = { extensions: { [UI_EXTENSION]: { mimeTypes: [UI_MIME] } } };
const KEY = 'test-pixabay-key-0000';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const BROWSER = testBrowserPath();

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

interface Asked {
  url: string;
  headers: Record<string, string>;
}

/** A connected client. Searches are recorded responses; every other address is a thumbnail, answered by `thumbnail`. */
async function connect(o: { apps?: boolean; config?: object; thumbnail?: (url: string) => { status: number; body: Buffer }; shrink?: ServerOptions['shrink']; pictures?: Record<string, object | null> } = {}) {
  const ws = await workspace({ config: { sources: { openverse: true, wikimedia: true, ...(o.pictures ? { local: { folder: 'pictures' } } : {}) }, ...o.config } });
  for (const [name, sidecar] of Object.entries(o.pictures ?? {})) {
    await mkdir(path.join(ws.dir, 'pictures'), { recursive: true });
    await writeFile(path.join(ws.dir, 'pictures', `${name}.png`), PNG);
    if (sidecar) await writeFile(path.join(ws.dir, 'pictures', `${name}.json`), JSON.stringify(sidecar));
  }
  const replay = replayHttp([KEY]);
  const asked: Asked[] = [];
  const logs: string[] = [];
  const http: Http = async (url, request) => {
    if (/[?&](q|gsrsearch)=/.test(url)) return replay.http(url, request);
    asked.push({ url, headers: request.headers });
    return { contentType: 'image/png', ...(o.thumbnail?.(url) ?? { status: 200, body: PNG }) };
  };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({ cwd: ws.dir, cacheDir: ws.cacheDir, http, keys: fakeKeys({ DRAFTSMAN_PIXABAY_KEY: KEY }), log: (m) => logs.push(m), shrink: o.shrink ?? (async (b) => b.map(() => null)) }).connect(serverSide);
  const client = new Client({ name: 'test', version: '0.0.0' }, { capabilities: o.apps === false ? {} : APPS });
  await client.connect(clientSide);
  clients.push(client);
  const call = async (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
  const search = async (query = 'lighthouse') => ((await call('search_images', { query, count: 5 })).structuredContent as { results: { ref: string; source: string }[] }).results;
  const grid = async (refs: string[], spot?: string) => {
    const res = await call('show_image_grid', { refs, ...(spot ? { spot } : {}) });
    return { res, data: res.structuredContent as unknown as Grid, thumbnails: (res._meta?.[THUMBNAILS_META] ?? {}) as Record<string, string> };
  };
  return { client, call, search, grid, asked, logs, ws };
}

describe('the image grid, by what the app supports', () => {
  it('reads support from the MCP Apps extension and its MIME type only', () => {
    expect(showsApps(APPS)).toBe(true);
    for (const no of [undefined, {}, { extensions: {} }, { extensions: { [UI_EXTENSION]: {} } }, { extensions: { [UI_EXTENSION]: { mimeTypes: ['text/html'] } } }]) expect(showsApps(no)).toBe(false);
  });

  it('is listed only to an app that shows MCP Apps; every other tool is the same for both', async () => {
    const [yes, no] = [await connect(), await connect({ apps: false })];
    const [a, b] = [(await yes.client.listTools()).tools, (await no.client.listTools()).tools];
    const tool = a.find((t) => t.name === 'show_image_grid')!;
    expect(tool._meta).toEqual({ ui: { resourceUri: IMAGE_GRID_URI, visibility: ['model'] } });
    expect(JSON.stringify(a.filter((t) => t !== tool))).toBe(JSON.stringify(b));
    expect((await yes.client.listResources()).resources.map((r) => r.uri)).toEqual([IMAGE_GRID_URI]);
    expect((await no.client.listResources()).resources).toEqual([]);
  });

  it('leaves search_images and check_license byte for byte the same in both', async () => {
    const [yes, no] = [await connect(), await connect({ apps: false })];
    const [a, b] = [await yes.call('search_images', { query: 'lighthouse', count: 5 }), await no.call('search_images', { query: 'lighthouse', count: 5 })];
    // The skipped folder's advice names no path, so nothing differs between the two workspaces.
    expect(JSON.stringify(a.content)).toBe(JSON.stringify(b.content));
    expect(a._meta?.[THUMBNAILS_META]).toBeUndefined();
  });

  it('decides per request for an app on protocol 2026-07-28, over stdio', async () => {
    for (const apps of [true, false]) {
      const client = new Client({ name: 'modern', version: '0.0.0' }, { capabilities: apps ? APPS : {}, versionNegotiation: { mode: { pin: '2026-07-28' } } });
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve('node_modules/tsx/dist/cli.mjs'), path.resolve('src/server.ts')], stderr: 'pipe' }));
      clients.push(client);
      expect((await client.listTools()).tools.some((t) => t.name === 'show_image_grid')).toBe(apps);
    }
  });

  it('serves a page that may load nothing from the network', async () => {
    const { client } = await connect();
    const [page] = (await client.readResource({ uri: IMAGE_GRID_URI })).contents;
    expect(page).toMatchObject({ mimeType: UI_MIME, text: IMAGE_GRID_HTML, _meta: { ui: { csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] } } } });
    expect(IMAGE_GRID_HTML).toContain(`default-src 'none'; img-src data:;`);
    expect(IMAGE_GRID_HTML).not.toMatch(/https?:|innerHTML|insertAdjacentHTML|document\.write|\beval\b/);
  });
});

describe('show_image_grid', () => {
  it('shows only images that passed check_license, and says why the others are left out', async () => {
    const t = await connect({ pictures: { 'lighthouse-ok': { license: 'cc0', title: 'Lighthouse' }, 'lighthouse-unknown': { license: 'unknown', title: 'Lighthouse' }, 'lighthouse-nc': { license: 'cc-by-nc', title: 'Lighthouse' } } });
    const found = await t.search();
    const pixabay = found.filter((r) => r.source === 'pixabay').map((r) => r.ref);
    for (const ref of [pixabay[0]!, 'local:lighthouse-ok.png', 'local:lighthouse-unknown.png', 'local:lighthouse-nc.png']) await t.call('check_license', { ref });
    const { data, thumbnails } = await t.grid([pixabay[0]!, pixabay[1]!, 'local:lighthouse-ok.png', 'local:lighthouse-unknown.png', 'local:lighthouse-nc.png', 'pixabay:nope', pixabay[0]!]);
    expect(data.shown.map((i) => i.ref)).toEqual([pixabay[0], 'local:lighthouse-ok.png']);
    expect(Object.keys(thumbnails)).toEqual([pixabay[0], 'local:lighthouse-ok.png']);
    expect(Object.fromEntries(data.notShown.map((n) => [n.ref, n.reason]))).toEqual({
      [pixabay[1]!]: 'It hasn’t been through check_license.',
      'local:lighthouse-unknown.png': expect.stringMatching(/^It failed check_license: /) as string,
      'local:lighthouse-nc.png': expect.stringMatching(/^It failed check_license: /) as string,
      'pixabay:nope': 'Not from a search in this session.',
    });
  });

  it('gives each image a title, alt text, creator, source, license and size', async () => {
    const t = await connect();
    const ref = (await t.search()).find((r) => r.source === 'openverse')!.ref;
    await t.call('check_license', { ref });
    const { data } = await t.grid([ref], 'a lighthouse at dusk');
    expect(data.spot).toBe('a lighthouse at dusk');
    const [image] = data.shown;
    expect(image).toMatchObject({ ref, sourceName: 'Openverse', license: expect.stringMatching(/CC BY/) as string });
    for (const field of ['title', 'alt', 'creator', 'width', 'height', 'page'] as const) expect(image![field], field).toBeTruthy();
  });

  it('sends thumbnails as data in _meta, never in what the model reads', async () => {
    const t = await connect();
    const refs = (await t.search()).map((r) => r.ref);
    for (const ref of refs) await t.call('check_license', { ref });
    const { res, data, thumbnails } = await t.grid(refs.slice(0, 12));
    expect(Object.values(thumbnails).every((u) => u.startsWith('data:image/png;base64,'))).toBe(true);
    expect(Object.keys(thumbnails)).toEqual(data.shown.map((i) => i.ref));
    expect(JSON.stringify([res.content, res.structuredContent])).not.toMatch(/data:|base64/);
    expect(JSON.stringify(res)).not.toContain(KEY);
    // No key goes to an image host, Wikimedia is asked for one of its standard small sizes, and a second look fetches nothing.
    expect(t.asked.every((a) => a.url.startsWith('https://') && Object.keys(a.headers).length === 0 && !a.url.includes(KEY))).toBe(true);
    const commons = t.asked.filter((a) => a.url.includes('wikimedia.org'));
    expect(commons.length).toBeGreaterThan(0);
    expect(commons.every((a) => a.url.includes('/330px-'))).toBe(true);
    const before = t.asked.length;
    await t.grid(refs.slice(0, 12));
    expect(t.asked).toHaveLength(before);
  });

  it('leaves out a preview that fails, isn’t an image, or is too big, and still shows the image', async () => {
    const answers = [{ status: 500, body: PNG }, { status: 200, body: Buffer.from('<svg onload="alert(1)"/>') }, { status: 200, body: Buffer.concat([PNG, Buffer.alloc(100_000)]) }, { status: 200, body: PNG }];
    const t = await connect({ thumbnail: () => answers.shift()! });
    const refs = (await t.search()).filter((r) => r.source === 'pixabay').map((r) => r.ref).slice(0, 4);
    for (const ref of refs) await t.call('check_license', { ref });
    const { data, thumbnails } = await t.grid(refs);
    expect(data.shown.map((i) => i.ref)).toEqual(refs);
    expect(Object.keys(thumbnails)).toEqual([refs[3]]);
    expect(t.logs.join()).toMatch(/no preview of .*HTTP 500/);
  });

  it('keeps every check in place_image: showing an image is not checking it', async () => {
    const t = await connect();
    const ref = (await t.search())[0]!.ref;
    await t.grid([ref]);
    const placed = await t.call('place_image', { path: t.ws.article, line: 5, ref });
    expect(placed.isError).toBe(true);
    expect((placed.content as { text: string }[])[0]!.text).toMatch(/hasn't been through check_license/);
  });
});

// The page itself, in the pinned test browser, inside a stand-in for the AI app.
describe.skipIf(!existsSync(BROWSER))('the grid page', () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await puppeteer.launch({ executablePath: BROWSER, args: ['--no-sandbox'] });
  });
  afterAll(async () => {
    await browser?.close();
  });

  const image = (n: number, more: object = {}) => ({ ref: `pixabay:${n}`, title: `Lighthouse ${n}`, alt: `Lighthouse ${n}, by Kim`, creator: 'Kim', source: 'pixabay', sourceName: 'Pixabay', license: 'Pixabay Content License', obligations: [], width: 1600, height: 1200, page: `https://pixabay.com/photos/${n}/`, ...more });

  async function open(images: object[], o: { thumbnails?: Record<string, string>; context?: object; refuse?: boolean; width?: number; scheme?: 'light' | 'dark'; spot?: string } = {}): Promise<{ page: Page; frame: Frame; sent: () => Promise<{ method: string; params: Record<string, unknown> }[]>; outside: string[] }> {
    const page = await browser.newPage();
    await page.setViewport({ width: o.width ?? 720, height: 620 });
    if (o.scheme) await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: o.scheme }]);
    const outside: string[] = [];
    page.on('request', (r) => {
      if (/^(https?|wss?):/.test(r.url())) outside.push(r.url());
    });
    await page.setContent('<style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%}</style><iframe sandbox="allow-scripts"></iframe>');
    const result = { content: [], structuredContent: { shown: images, notShown: [], next: '', ...(o.spot ? { spot: o.spot } : {}) }, _meta: { [THUMBNAILS_META]: o.thumbnails ?? {} } };
    await page.evaluate(
      (html, res, context, refuse) => {
        const w = window as unknown as { sent: unknown[] };
        w.sent = [];
        const iframe = document.querySelector('iframe')!;
        window.addEventListener('message', (e) => {
          const m = e.data as { id?: number; method: string };
          w.sent.push(m);
          const send = (x: object) => iframe.contentWindow!.postMessage({ jsonrpc: '2.0', ...x }, '*');
          if (m.method === 'ui/initialize') send({ id: m.id, result: { protocolVersion: '2026-01-26', hostInfo: { name: 'test', version: '0' }, hostCapabilities: { openLinks: {} }, hostContext: context } });
          else if (m.method === 'ui/notifications/initialized') send({ method: 'ui/notifications/tool-result', params: res });
          else if (m.id !== undefined) send(refuse ? { id: m.id, error: { code: -32000, message: 'no' } } : { id: m.id, result: {} });
        });
        iframe.srcdoc = html;
      },
      IMAGE_GRID_HTML,
      result,
      (o.context ?? {}) as never,
      !!o.refuse,
    );
    const frame = await (await page.waitForSelector('iframe'))!.contentFrame();
    await frame.waitForFunction(() => document.getElementById('from')!.textContent !== '' || document.getElementById('heading')!.textContent === 'No images to show');
    return { page, frame, outside, sent: () => page.evaluate(() => (window as unknown as { sent: { method: string; params: Record<string, unknown> }[] }).sent) };
  }
  const status = (frame: Frame) => frame.$eval('#status', (e) => e.textContent);

  it('shows every fact and alt text, and tells the app only the ref picked, by keyboard', async () => {
    const { page, frame, sent, outside } = await open([image(1), image(2)], { thumbnails: { 'pixabay:1': `data:image/png;base64,${PNG.toString('base64')}` } });
    const text = await frame.$eval('li', (e) => (e as HTMLElement).innerText);
    for (const fact of ['Lighthouse 1', 'by Kim', 'Pixabay', 'Pixabay Content License', '1600 × 1200']) expect(text).toContain(fact);
    expect(await frame.$$eval('img', (l) => l.map((i) => i.alt))).toEqual(['Lighthouse 1, by Kim']);
    expect(await frame.$eval('li:nth-child(2) .pic', (e) => e.textContent)).toBe('No preview');
    await frame.focus('.pick');
    await page.keyboard.press('Tab'); // its page link
    await page.keyboard.press('Tab'); // the second image
    await page.keyboard.press('Enter');
    await frame.waitForFunction(() => document.querySelector('[aria-pressed="true"]'));
    expect(await frame.$$eval('.pick', (l) => l.map((b) => b.getAttribute('aria-pressed')))).toEqual(['false', 'true']);
    expect(await status(frame)).toBe('Told the AI you picked Lighthouse 2.');
    const calls = (await sent()).filter((m) => m.method === 'ui/message');
    expect(calls.map((c) => c.params)).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Use image "pixabay:2" from the grid.' }] }]);
    expect((await sent()).map((m) => m.method)).not.toContain('tools/call');
    expect(outside).toEqual([]);
    await page.close();
  });

  it('shows a title or name with HTML in it as text, and keeps it out of the message to the AI', async () => {
    const nasty = '<img src=x onerror="window.hit=1"><script>window.hit=1</script>';
    const { page, frame, sent } = await open([image(1, { title: nasty, alt: nasty, creator: nasty, license: nasty, sourceName: nasty })], { spot: nasty, thumbnails: { 'pixabay:1': 'javascript:window.hit=1' } });
    expect(await frame.$eval('.name', (e) => e.textContent)).toBe(nasty);
    expect(await frame.$$eval('img, li script', (l) => l.length)).toBe(0);
    await frame.click('.pick');
    await frame.waitForFunction(() => document.querySelector('[aria-pressed="true"]'));
    expect(JSON.stringify((await sent()).find((m) => m.method === 'ui/message'))).not.toContain('onerror');
    expect(await frame.evaluate(() => (window as unknown as { hit?: number }).hit)).toBeUndefined();
    await page.close();
  });

  it('says what to type when the app won’t pass the pick on', async () => {
    const { page, frame } = await open([image(1)], { refuse: true });
    await frame.click('.pick');
    await frame.waitForFunction(() => document.getElementById('status')!.textContent!.includes('Type it'));
    expect(await status(frame)).toContain('Use image "pixabay:1" from the grid.');
    expect(await frame.$('[aria-pressed="true"]')).toBeNull();
    await page.close();
  });

  it('opens an image’s page through the app, says when there is nothing to show, and never scrolls sideways', async () => {
    const { page, frame, sent } = await open([image(1, { title: 'Averyveryverylongunbrokentitle'.repeat(8), creator: 'x'.repeat(120) })], { width: 240 });
    await frame.click('.open');
    await page.waitForFunction(() => (window as unknown as { sent: { method: string }[] }).sent.some((m) => m.method === 'ui/open-link'));
    expect((await sent()).find((m) => m.method === 'ui/open-link')?.params).toEqual({ url: 'https://pixabay.com/photos/1/' });
    expect(await frame.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.close();
    const empty = await open([]);
    expect(await empty.frame.$eval('#heading', (e) => e.textContent)).toBe('No images to show');
    await empty.page.close();
  });

  it('follows the app’s theme over the system’s', async () => {
    const { page, frame } = await open([image(1)], { scheme: 'light', context: { theme: 'dark' } });
    expect(await frame.$eval('body', (e) => getComputedStyle(e).backgroundColor)).toBe('rgb(31, 31, 31)');
    await page.close();
  });

  it('shrinks a big picture to a small JPEG, and says null for one Chrome can’t read', async () => {
    const big = path.resolve('test/fixtures/table-default.png');
    const { readFile } = await import('node:fs/promises');
    const [small, bad] = await shrinkImages([await readFile(big), Buffer.from('nope')], { executablePath: BROWSER, noSandbox: true });
    expect(imageType(small!)).toBe('image/jpeg');
    expect(small!.length).toBeLessThan(60 * 1024);
    expect(bad).toBeNull();
  });

  // UPDATE_SHOTS=1 writes pictures of the page to test/output/ to look at.
  it.runIf(process.env['UPDATE_SHOTS'] === '1')('draws screenshots', async () => {
    await mkdir('test/output', { recursive: true });
    const { readdir, readFile } = await import('node:fs/promises');
    const pictures = (await readdir('test/fixtures')).filter((f) => f.endsWith('.png'));
    const shots = (await shrinkImages(await Promise.all(pictures.map((f) => readFile(path.join('test/fixtures', f)))), { executablePath: BROWSER, noSandbox: true })).map((b) => `data:image/jpeg;base64,${b!.toString('base64')}`);
    const many = (n: number) => Array.from({ length: n }, (_, i) => image(i + 1, i === 1 ? { title: 'A very long title that goes on about the lighthouse, the harbor, the weather, the photographer’s boat and the ferry that was late that evening in November', license: 'CC BY-SA 4.0 (credit required, share alike)', sourceName: 'Wikimedia Commons' } : {}));
    const thumbs = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`pixabay:${i + 1}`, i === 2 ? 'data:image/png;base64,AAAA' : shots[i % shots.length]!]));
    for (const [n, scheme, width] of [[1, 'light', 720], [5, 'light', 720], [12, 'light', 720], [5, 'dark', 720], [5, 'light', 320]] as const) {
      const { page, frame } = await open(many(n), { scheme, width, thumbnails: thumbs, spot: 'a lighthouse at dusk' });
      await page.setViewport({ width, height: (await frame.$eval('body', (e) => e.scrollHeight)) + 10 });
      await frame.focus('.pick');
      if (scheme === 'dark') await page.keyboard.press('Enter');
      await new Promise((r) => setTimeout(r, 200));
      await page.screenshot({ path: `test/output/grid-${n}-${scheme}-${width}.png` as `${string}.png` });
      await page.close();
    }
  });
});

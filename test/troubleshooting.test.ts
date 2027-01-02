// docs/troubleshooting.md quotes messages word for word. Each one is made to
// appear here, by the code a user would meet it in, and every quote on the
// page must be part of one that appeared; a reworded message fails the page.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { commandLine } from '../src/command-line.js';
import { loadConfig, loadSources, setImageFolder, workingFolder } from '../src/config.js';
import { Exporter } from '../src/export.js';
import { Articles } from '../src/articles.js';
import { markdownAdapter } from '../src/formats/index.js';
import { readDocx } from '../src/formats/docx.js';
import { writeDocx } from '../src/formats/docx-write.js';
import { cannotKeepSignIn, Google, keychainStore, NOT_SET_UP, signIn, waitForCode } from '../src/google.js';
import { howToAddKey } from '../src/keys.js';
import { windowsKeys } from '../src/windows-keys.js';
import { notPicked } from '../src/gdoc-adapter.js';
import { NetworkError, type Http } from '../src/http.js';
import { ImageService } from '../src/images.js';
import { BrowserStartError, findBrowser } from '../src/render/browser.js';
import { fakeKeys } from './helpers.js';

const PAGE = 'docs/troubleshooting.md';
const page = readFileSync(PAGE, 'utf8');
const quotes = [...page.matchAll(/^```text\n([\s\S]*?)\n```$/gm)].map((m) => m[1]!);

const said = async (f: () => unknown): Promise<string> => {
  try {
    await f();
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error('nothing was refused');
};

/** What a user sees, by what they did. Paths are written as on the page. */
const seen: Record<string, string> = {};

beforeAll(async () => {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), 'draftsman-trouble-')));
  const as = (text: string) => text.replaceAll(dir, '/home/you').replaceAll('\\', '/');
  const posts = path.join(dir, 'posts');
  await mkdir(path.join(posts, '.draftsman'), { recursive: true });
  const settings = (text: string) => writeFile(path.join(posts, '.draftsman', 'config.json'), text);
  const add = async (name: string, f: () => unknown) => void (seen[name] = as(await said(f)));

  // Starting
  seen['no npx'] = await new Promise<string>((done) => void spawn('npx', ['-y', 'draftsman'], { env: { PATH: dir } }).on('error', (e) => done(e.message)));
  seen['typed in a terminal'] = commandLine([], true, '1.0.0').note!;
  await settings('{ "style": "default", }');
  await add('settings with a stray comma', () => loadConfig(posts));
  await settings('{ "style": 3 }');
  await add('settings with a wrong value', () => loadConfig(posts));
  await settings('{ "sources": { "pixabey": true } }');
  await add('settings with a typing error', () => loadSources(posts));
  await add('a writing folder that is gone', () => workingFolder({ DRAFTSMAN_FOLDER: path.join(dir, 'old-posts') }));

  // The browser
  await add('no browser', () => findBrowser({ env: {}, platform: 'linux', kind: () => 'missing' }));
  await add('a wrong DRAFTSMAN_BROWSER', () => findBrowser({ env: { DRAFTSMAN_BROWSER: '/opt/chrome' }, platform: 'linux', kind: () => 'missing' }));
  // test/installed-browser.test.ts starts real programs that fail.
  seen['a browser that fails'] = new BrowserStartError('/usr/bin/google-chrome', new Error('Failed to launch')).message;

  // The article
  await settings('{}');
  await add('no such markdown file', () => markdownAdapter.read('artcle.md', posts));
  await add('no such Word file', () => readDocx('artcle.docx', posts));
  await writeFile(path.join(dir, 'outside.md'), '# A\n\nText.\n');
  await add('an article outside the folder', () =>
    new Exporter({ cwd: posts, articles: new Articles(posts), imagesFolder: 'images', review: async () => ({ findings: [], notes: [] }) as never }).export({ path: path.join(dir, 'outside.md') }),
  );
  const docx = path.join(posts, 'article.docx');
  await copyFile(path.join(import.meta.dirname, 'fixtures', 'docx', 'features.docx'), docx);
  const { view } = await readDocx(docx, posts);
  await writeFile(path.join(posts, '~$ticle.docx'), '');
  await add('a Word file that is open', () => writeDocx(view, view.text.replace('Features', 'Feature')));

  // Images
  const images = (http: Http, keys: Record<string, string>) => {
    const { sources, config } = loadSources(posts);
    return new ImageService({ sources, config, cwd: posts, http, keys: fakeKeys(keys), cacheDir: path.join(dir, 'cache'), sleep: async () => undefined });
  };
  const offline: Http = async () => {
    throw new NetworkError("the host doesn't resolve (ENOTFOUND)", 'dns');
  };
  const none = await images(offline, {}).search('lighthouse', 5);
  expect(none.skipped.find((s) => s.source === 'pixabay')!.reason).toMatch(/^Pixabay needs an API key/);
  seen['offline'] = none.errors.find((s) => s.source === 'wikimedia')!.message;
  const refused: Http = async () => ({ status: 400, contentType: 'text/plain', body: Buffer.from('[ERROR 400] Invalid or missing API key') });
  seen['a wrong key'] = (await images(refused, { DRAFTSMAN_PIXABAY_KEY: 'wrong-key-0000' }).search('lighthouse', 5, ['pixabay'])).errors[0]!.message;
  await add('a source that is off', () => images(offline, {}).search('lighthouse', 5, ['openverse']));
  await add('a picture folder that is gone', () => setImageFolder(posts, loadSources(posts).sources, { folder: path.join(dir, 'old-pictures') }));

  // Google
  const client = { id: '1-a.apps.googleusercontent.com', from: 'env' as const };
  const google = (keys: Record<string, string>, http: Http = offline) => new Google({ http, keys: fakeKeys(keys), client });
  seen['not signed in'] = (await google({}).unavailable())!;
  seen['not set up'] = NOT_SET_UP;
  const expired: Http = async () => ({ status: 400, contentType: 'application/json', body: Buffer.from('{"error":"invalid_grant"}') });
  await add('an expired sign-in', () => google({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 't', DRAFTSMAN_GOOGLE_CLIENT_SECRET: 's' }, expired).docs().get('x'));
  await add('a no on Google’s page', () =>
    signIn({ http: offline, clientId: client.id, store: async () => undefined, open: (url) => void fetch(`${new URL(url).searchParams.get('redirect_uri')}/?error=access_denied`) }),
  );
  await add('a sign-in left alone', async () => (await waitForCode('state', 10)).code);
  await add('Linux with no secret-tool', () => keychainStore(async () => false, 'linux')('t'));
  await add('a locked Mac keychain', () => keychainStore(async () => false, 'darwin')('t'));
  const blocked = windowsKeys({ LOCALAPPDATA: dir }, async () => undefined);
  await add('Windows with no PowerShell', () => keychainStore(async () => false, 'win32', blocked)('t'));
  seen['no key on Windows'] = howToAddKey({ id: 'pixabay', name: 'Pixabay', env: 'DRAFTSMAN_PIXABAY_KEY', getKeyUrl: 'https://pixabay.com/api/docs/' }, 'win32');
  seen['no key'] = howToAddKey({ id: 'pixabay', name: 'Pixabay', env: 'DRAFTSMAN_PIXABAY_KEY', getKeyUrl: 'https://pixabay.com/api/docs/' }, 'linux');
  seen['a Doc not picked'] = notPicked('the Doc');
}, 60_000);

/** From a run on Node 18.20.8, which the tests can't run on. */
const OLD_NODE = "SyntaxError: The requested module 'node:zlib' does not provide an export named 'crc32'";

describe('the troubleshooting page', () => {
  it('quotes only messages that appear, word for word', () => {
    expect(quotes.length).toBeGreaterThan(20);
    const all = Object.values(seen);
    expect(quotes.filter((q) => q !== OLD_NODE && !all.some((m) => m.includes(q)))).toEqual([]);
    expect(quotes).toContain(OLD_NODE);
    expect(readFileSync('src/figure-size.ts', 'utf8')).toContain("import { crc32 } from 'node:zlib'");
  });

  it('has each of the messages made to appear here', () => {
    const left = Object.entries(seen).filter(([name, m]) => name !== 'no such Word file' && !quotes.some((q) => m.includes(q)));
    expect(left).toEqual([]);
  });

  it('is about messages that say what to do next', () => {
    // npx's own message is the one Draftsman can't word.
    const next = /\b(Install|Set|set|Press|Correct|Choose|Check|Start|start|Close|copy|add|Run|install|Unlock|Pick|download)\b/;
    expect(Object.entries(seen).filter(([name, m]) => name !== 'no npx' && !next.test(m))).toEqual([]);
  });

  it('where a sign-in can’t be kept it is turned down before the browser opens', async () => {
    const windows = (works: boolean) => ({ ...windowsKeys({}), works: async () => works });
    expect(await cannotKeepSignIn('win32', windows(false))).toMatch(/PowerShell.* is missing or blocked/);
    expect(await cannotKeepSignIn('win32', windows(true))).toBeUndefined();
    expect(await cannotKeepSignIn('freebsd')).toMatch(/on this system yet/);
    for (const p of ['linux', 'darwin'] as const) expect(await cannotKeepSignIn(p, windows(false))).toBeUndefined();
    const server = readFileSync('src/server.ts', 'utf8');
    // Both ways in ask first: the tool and the terminal command.
    expect(server.match(/cannotKeepSignIn\(\)/g)).toHaveLength(2);
  });

  it('is linked from the README, the docs list and each guide, and its own links go somewhere', () => {
    expect(readFileSync('README.md', 'utf8')).toContain('](docs/troubleshooting.md)');
    expect(readFileSync('docs/README.md', 'utf8')).toContain('](troubleshooting.md)');
    for (const g of ['vscode', 'word', 'google-docs']) expect(readFileSync(`docs/getting-started/${g}.md`, 'utf8')).toContain('](../troubleshooting.md)');
    const slug = (h: string) => h.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');
    const headings = (file: string) => [...readFileSync(file, 'utf8').matchAll(/^#+ (.+)$/gm)].map((m) => slug(m[1]!));
    for (const [, target] of page.matchAll(/\]\((?!https?:)([^)]+)\)/g)) {
      const [file, anchor] = target!.split('#') as [string, string?];
      const at = file ? path.join('docs', file) : PAGE;
      expect(existsSync(at), target).toBe(true);
      if (anchor) expect(headings(at), target).toContain(anchor);
    }
  });
});

// How the browser is found, on every system from any system, and what happens
// when it doesn't start. test/installed-browser.test.ts draws with a real one.

import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';

import { BrowserNotFoundError, BrowserStartError, findBrowser, renderHtml, type RenderOptions } from '../src/render/index.js';
import { createServer } from '../src/server.js';
import { workspace } from './helpers.js';

/** Looks on a made-up machine that has only these files (a path ending in / is a folder). */
const look = (platform: NodeJS.Platform, files: string[], env: NodeJS.ProcessEnv) =>
  findBrowser({ platform, env, kind: (p) => (files.includes(p) ? 'file' : files.includes(`${p}/`) ? 'folder' : 'missing') });

const WINDOWS = { PROGRAMFILES: 'C:\\Program Files', 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\kim\\AppData\\Local' };
const CHROME = '\\Google\\Chrome\\Application\\chrome.exe';
const EDGE = '\\Microsoft\\Edge\\Application\\msedge.exe';
const MAC = { HOME: '/Users/kim' };
const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MAC_EDGE = '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge';
const LINUX = { HOME: '/home/kim' };

describe('finding the browser', () => {
  it.each<[string, NodeJS.Platform, NodeJS.ProcessEnv, string[], string]>([
    ['Windows: Chrome in Program Files', 'win32', WINDOWS, [`C:\\Program Files${CHROME}`], `C:\\Program Files${CHROME}`],
    ['Windows: Chrome in the 32-bit folder', 'win32', WINDOWS, [`C:\\Program Files (x86)${CHROME}`], `C:\\Program Files (x86)${CHROME}`],
    ['Windows: Chrome in the user’s own folder', 'win32', WINDOWS, [`${WINDOWS.LOCALAPPDATA}${CHROME}`], `${WINDOWS.LOCALAPPDATA}${CHROME}`],
    ['Windows: Edge only', 'win32', WINDOWS, [`C:\\Program Files (x86)${EDGE}`], `C:\\Program Files (x86)${EDGE}`],
    ['Windows: both, wherever Chrome is', 'win32', WINDOWS, [`C:\\Program Files (x86)${EDGE}`, `${WINDOWS.LOCALAPPDATA}${CHROME}`], `${WINDOWS.LOCALAPPDATA}${CHROME}`],
    ['Windows on another drive', 'win32', { PROGRAMFILES: 'D:\\Programs' }, [`D:\\Programs${CHROME}`], `D:\\Programs${CHROME}`],
    // What an app that passes on few variables leaves.
    ['Windows: Edge, with PROGRAMFILES(X86) not passed on', 'win32', { PROGRAMFILES: 'C:\\Program Files' }, [`C:\\Program Files (x86)${EDGE}`], `C:\\Program Files (x86)${EDGE}`],
    ['Windows: Chrome, with only the drive passed on', 'win32', { SYSTEMDRIVE: 'E:' }, [`E:\\Program Files${CHROME}`], `E:\\Program Files${CHROME}`],
    ['Windows: the user’s own Chrome, with LOCALAPPDATA not passed on', 'win32', { USERPROFILE: 'C:\\Users\\kim' }, [`${WINDOWS.LOCALAPPDATA}${CHROME}`], `${WINDOWS.LOCALAPPDATA}${CHROME}`],
    ['macOS: Chrome in /Applications', 'darwin', MAC, [MAC_CHROME], MAC_CHROME],
    ['macOS: Chrome in ~/Applications', 'darwin', MAC, [`/Users/kim${MAC_CHROME}`], `/Users/kim${MAC_CHROME}`],
    ['macOS: Edge only', 'darwin', MAC, [MAC_EDGE], MAC_EDGE],
    ['macOS: both, wherever Chrome is', 'darwin', MAC, [MAC_EDGE, `/Users/kim${MAC_CHROME}`], `/Users/kim${MAC_CHROME}`],
    ['Linux: Chrome', 'linux', LINUX, ['/usr/bin/google-chrome'], '/usr/bin/google-chrome'],
    ['Linux: Edge only', 'linux', LINUX, ['/usr/bin/microsoft-edge-stable'], '/usr/bin/microsoft-edge-stable'],
    ['Linux: both', 'linux', LINUX, ['/usr/bin/microsoft-edge-stable', '/usr/bin/google-chrome-stable'], '/usr/bin/google-chrome-stable'],
    ['Linux: Chromium from Snap, before Ubuntu’s pointer to it', 'linux', LINUX, ['/usr/bin/chromium-browser', '/snap/bin/chromium'], '/snap/bin/chromium'],
    ['Linux: Chromium from the distribution', 'linux', LINUX, ['/usr/bin/chromium'], '/usr/bin/chromium'],
    ['Linux: Chrome from Flatpak', 'linux', LINUX, ['/var/lib/flatpak/exports/bin/com.google.Chrome'], '/var/lib/flatpak/exports/bin/com.google.Chrome'],
    ['Linux: Chrome from the user’s own Flatpak', 'linux', LINUX, ['/home/kim/.local/share/flatpak/exports/bin/com.google.Chrome'], '/home/kim/.local/share/flatpak/exports/bin/com.google.Chrome'],
    ['Linux: Chromium from Flatpak', 'linux', LINUX, ['/var/lib/flatpak/exports/bin/org.chromium.Chromium'], '/var/lib/flatpak/exports/bin/org.chromium.Chromium'],
  ])('%s', (_, platform, env, files, expected) => {
    expect(look(platform, files, env)).toBe(expected);
  });

  it.each<[NodeJS.Platform, NodeJS.ProcessEnv, string]>([
    ['win32', WINDOWS, `C:\\Program Files (x86)${EDGE}`],
    ['darwin', MAC, MAC_CHROME],
    ['linux', LINUX, '/snap/bin/chromium'],
  ])('with neither on %s, says what to install and where it looked, each place once', (platform, env, place) => {
    let message = '';
    try {
      look(platform, [], env);
    } catch (e) {
      expect(e).toBeInstanceOf(BrowserNotFoundError);
      message = (e as Error).message;
    }
    expect(message).toContain('Install Google Chrome or Microsoft Edge');
    const places = message.split('Looked in:\n')[1]!.split('\n').map((l) => l.trim());
    expect(places).toContain(place);
    expect(new Set(places).size).toBe(places.length);
  });

  it('a folder with a browser’s name isn’t a browser', () => {
    expect(() => look('linux', ['/usr/bin/chromium/'], LINUX)).toThrow(BrowserNotFoundError);
  });
});

describe('DRAFTSMAN_BROWSER', () => {
  it('wins over an installed browser', () => {
    expect(look('win32', [`C:\\Program Files${CHROME}`, 'D:\\my\\chrome.exe'], { ...WINDOWS, DRAFTSMAN_BROWSER: 'D:\\my\\chrome.exe' })).toBe('D:\\my\\chrome.exe');
  });

  it('a wrong path is reported as wrong, not passed over for an installed browser', () => {
    expect(() => look('linux', ['/usr/bin/google-chrome'], { DRAFTSMAN_BROWSER: '/opt/x/chrome' })).toThrow(/^DRAFTSMAN_BROWSER is set to \/opt\/x\/chrome, and there is no file there\. Correct it/);
  });

  it('the app on macOS is a folder: says so, and where the program is', () => {
    const app = '/Applications/Google Chrome.app';
    expect(() => look('darwin', [`${app}/`, MAC_CHROME], { ...MAC, DRAFTSMAN_BROWSER: app })).toThrow(/is a folder, not a program\. The program is inside it, for example Contents\/MacOS\/Google Chrome/);
  });
});

// Stand-ins for a broken browser: a script on Linux and macOS. Windows can't
// start a script as a program, so there Node itself is the program that is no browser.
const script = async (body: string) => {
  const file = path.join((await workspace()).dir, 'chrome');
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
};
const windows = process.platform === 'win32';
const broken = () => (windows ? Promise.resolve(process.execPath) : script('echo "cannot open shared library libnss3.so" >&2; exit 127'));
const failure = (options: RenderOptions) => renderHtml('<p>x</p>', options).then(() => { throw new Error('it drew'); }, (e: Error) => e);

describe('a browser that is there but doesn’t start', () => {
  it('says which one, why, and what to install or set', async () => {
    const executablePath = await broken();
    const e = await failure({ executablePath });
    expect(e).toBeInstanceOf(BrowserStartError);
    expect(e.message).toContain(`The browser didn't start, so no picture was made: ${executablePath}`);
    if (!windows) expect(e.message).toContain('libnss3.so');
    expect(e.message).toContain('Install Google Chrome or Microsoft Edge');
    expect(e.message).toContain('set DRAFTSMAN_BROWSER');
    expect(e.message).not.toContain('TROUBLESHOOTING');
  });

  it.skipIf(windows)('stops waiting for one that takes too long, and stops it', async () => {
    const executablePath = await script('echo $$ > "$0.pid"; exec sleep 60');
    const e = await failure({ executablePath, startTimeout: 1000 });
    expect(e).toBeInstanceOf(BrowserStartError);
    expect(e.message).toContain('Timed out after 1000 ms');
    const pid = Number(readFileSync(`${executablePath}.pid`, 'utf8'));
    await expect.poll(() => { try { return process.kill(pid, 0); } catch { return false; } }, { timeout: 15_000 }).toBe(false); // puppeteer gives it 5 s to close by itself
  }, 30_000);

  it('a file that can’t be run is reported the same way', async () => {
    const { article } = await workspace();
    expect(await failure({ executablePath: article })).toBeInstanceOf(BrowserStartError);
  });

  it('leaves no picture, no folder and the article as it was, in every tool that draws', async () => {
    const article = '# Lights\n\n## Executive Summary\n\n- Point one\n\nA quote worth pulling out of the text.\n\n| Light | Height |\n| --- | --- |\n| Skerryvore | 48 m |\n';
    const ws = await workspace({ article });
    const before = readdirSync(ws.dir);
    const server = createServer({ cwd: ws.dir, renderOptions: { executablePath: await broken() } });
    const client = new Client({ name: 'test', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    try {
      const calls: [string, Record<string, unknown>][] = [
        ['render_table', { path: 'post.md', line: 9, caption: 'Lights' }],
        ['render_pullquote', { path: 'post.md', quote: 'A quote worth pulling out of the text.' }],
        ['render_cover', { path: 'post.md', place: true }],
        ['build_carousel', { path: 'post.md' }],
      ];
      for (const [name, args] of calls) {
        const r = await client.callTool({ name, arguments: args });
        expect(r.isError, name).toBe(true);
        expect(JSON.stringify(r.content), name).toContain('no picture was made');
      }
    } finally {
      await client.close();
    }
    expect(readdirSync(ws.dir)).toEqual(before);
    expect(existsSync(path.join(ws.dir, 'images'))).toBe(false);
    expect(readFileSync(ws.article, 'utf8')).toBe(article);
  });
});

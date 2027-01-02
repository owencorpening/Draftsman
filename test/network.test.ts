// What Draftsman contacts, held to one list (scripts/network-page.ts, which
// docs/network.md is written from). Every tool runs with a stand-in network,
// and an address that isn't on the list for that tool fails. Two things could
// get past a stand-in: code that connects by itself, and the browser that
// draws pictures. So connections are watched underneath it too, and the
// browser's own network log is read.

import { readdirSync, readFileSync } from 'node:fs';
import { chmod, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { CONTACTS, contactFor, ELSEWHERE, NETWORK_PAGE, networkPage } from '../scripts/network-page.js';
import { ENTRIES, listTools } from '../scripts/tools-page.js';
import { loadSources } from '../src/config.js';
import { AUTH_URL } from '../src/google.js';
import type { HttpRequest, HttpResponse } from '../src/http.js';
import { renderHtml } from '../src/render/index.js';
import { tsx } from './commands.js';
import { NOWHERE, target } from './connection-target.js';
import { allRecordings, loadRecording } from './recordings.js';
import { testBrowserPath } from './test-browser.js';
import { ASKED, ONLINE, ready } from './tools-ready.js';
import { sandbox, type Kind, type Result, type Sandbox, type SandboxOptions } from './tools-sandbox.js';

// Version 2's code: note when anything loads it.
const held = vi.hoisted(() => [] as string[]);
vi.mock('../src/image-generator.js', () => (held.push('image-generator'), {}));
vi.mock('../src/git-destination.js', () => (held.push('git-destination'), {}));

const names = Object.keys(ENTRIES);
const PNG = readFileSync(path.resolve('test/fixtures/sample-table.png'));
const LINK = 'https://example.org/report';
const LINKED = `See [the report](${LINK}).\n`;
const SAVED_FROM = 'https://news.example/pump-station';
/** Where the tools may find an address on any site, and nowhere else. */
const ANY_SITE: Record<string, string[]> = {
  'The links in your article': [LINK],
  'The page a picture was saved from': [SAVED_FROM],
  Openverse: (loadRecording('openverse', 'search-lighthouse').response.body as { results: { url: string }[] }).results.map((r) => r.url),
};

const open: Sandbox[] = [];
async function start(o: SandboxOptions): Promise<Sandbox> {
  const s = await sandbox(o);
  open.push(s);
  return s;
}
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.close()));
});

/** Every connection this process tried to make to another computer; none gets there. */
const outside: string[] = [];
const connect = net.Socket.prototype.connect;
beforeAll(() => {
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    const host = target(args);
    if (!host) return (connect as (...a: unknown[]) => net.Socket).apply(this, args);
    outside.push(host);
    return (connect as (...a: unknown[]) => net.Socket).call(this, NOWHERE);
  } as typeof connect;
});
afterAll(() => {
  net.Socket.prototype.connect = connect;
});

/** Runs a call and gives the addresses it asked for. */
async function asks(s: Sandbox, run: () => Promise<unknown>): Promise<string[]> {
  const before = s.urls.length;
  await run().catch((e: Error) => {
    // A tool that refuses this kind of article is an answer too; a stand-in that's missing isn't.
    if (/no recording for/.test(e.message)) throw e;
  });
  return [...new Set(s.urls.slice(before))];
}

/** The entries some tool used. */
const used = new Set<string>();
function notListed(urls: string[], tool: string, doc: boolean): string[] {
  return urls.filter((u) => {
    const c = contactFor(u, tool, doc, ANY_SITE);
    if (c) used.add(c.name);
    return !c;
  });
}

describe('docs/network.md', () => {
  it('is up to date (if not: npm run network-page)', () => {
    expect(readFileSync(NETWORK_PAGE, 'utf8')).toBe(networkPage());
  });

  it('has every image source, with every address in its file, and says whether it starts on', () => {
    const online = loadSources(path.resolve('docs')).sources.filter((s) => s.def.kind === 'api');
    expect(CONTACTS.flatMap((c) => c.source ?? []).sort()).toEqual(online.map((s) => s.def.id).sort());
    for (const { def, enabled } of online) {
      const row = CONTACTS.find((c) => c.source === def.id)!;
      const { search, auth } = JSON.parse(readFileSync(`sources/${def.id}.json`, 'utf8')) as { search: { url: string; lookup?: { url: string } }; auth: { type: string; tokenUrl?: string } };
      for (const url of [search.url, search.lookup?.url, auth.tokenUrl]) if (url) expect(row.hosts, def.id).toContain(new URL(url).host);
      // On from the start, it runs at once unless it needs a key.
      const needsKey = auth.type === 'query' || auth.type === 'header';
      expect(row.on).toBe(enabled ? (needsKey ? 'Adding your key' : 'On until you turn it off') : `Turning it on${needsKey ? ', and adding your key' : ''}`);
    }
  });

  it('has the addresses opened in your browser and in Word', () => {
    const hosts = (name: string) => ELSEWHERE.find((e) => e.name === name)!.hosts;
    expect(hosts('Your browser')).toEqual([new URL(AUTH_URL).host]);
    const pages = ['taskpane.html', 'commands.html'].map((f) => readFileSync(`panels/word/${f}`, 'utf8')).join('\n');
    const found = [...pages.matchAll(/https?:\/\/([^/"'\s]+)/g)].map((m) => m[1]!);
    expect([...new Set(found)].sort()).toEqual([...hosts('Word')].sort());
  });
});

describe('every tool, with a stand-in network', () => {
  const kinds: Kind[] = ['markdown', 'word', 'doc'];

  it('is every tool there is', async () => {
    expect((await listTools(true)).map((t) => t.name).sort()).toEqual([...names].sort());
  });

  it.each(names.flatMap((tool) => kinds.map((kind) => ({ tool, kind }))))('$tool contacts only what the list has for it ($kind)', { timeout: 90_000 }, async ({ tool, kind }) => {
    const inputs: ((s: Sandbox) => Promise<Result>)[] = [(s) => ready(tool, s), ...[ASKED[tool], ONLINE[tool]].filter((x) => x !== undefined)];
    for (const input of inputs) {
      const s = await start({ kind, signedIn: true, folderSet: tool !== 'set_image_folder', ...(tool === 'review_article' ? { article: LINKED } : {}) });
      let args: Result;
      try {
        args = await input(s);
      } catch (e) {
        // What comes first doesn't fit this kind of article, so the tool's example can't either.
        if (/no recording for/.test((e as Error).message)) throw e;
        args = { ...ENTRIES[tool]!.example.args, ...('path' in ENTRIES[tool]!.example.args ? { path: s.article } : {}) };
      }
      expect(notListed(await asks(s, () => s.call(tool, args)), tool, kind === 'doc')).toEqual([]);
    }
  });

  it('only what starts on is contacted before you sign in, add a key or turn a source on', { timeout: 120_000 }, async () => {
    const contacted = new Set<string>();
    for (const tool of names) {
      const s = await start({
        sources: 'as it comes',
        keys: {},
        folderSet: tool !== 'set_image_folder',
        ...(tool === 'review_article' ? { article: LINKED } : {}),
        answer: (url) => (new URL(url).host === 'commons.wikimedia.org' ? { status: 200, contentType: 'application/json', body: Buffer.from('{}') } : undefined),
      });
      // pick_google_doc is the sign-in itself.
      if (tool === 'pick_google_doc') continue;
      const args = tool === 'search_images' ? { query: 'pump' } : await ready(tool, s);
      for (const url of await asks(s, () => s.call(tool, args))) contacted.add(contactFor(url, tool, false, ANY_SITE)?.name ?? url);
    }
    expect([...contacted].sort()).toEqual(['The links in your article', 'The page a picture was saved from', 'Wikimedia Commons']);
  });

  it.each(CONTACTS.flatMap((c) => (c.source && c.source !== 'pixabay' ? [c.source] : [])))('a search, a preview and a picture from %s', { timeout: 60_000 }, async (id) => {
    const recorded = new Set(allRecordings().map((r) => `${r.recording.request.method} ${r.recording.request.url}`));
    const s = await start({
      sources: { wikimedia: false, pixabay: false, [id]: true },
      keys: { DRAFTSMAN_PEXELS_KEY: 'test-key' },
      answer: (url: string, req: HttpRequest): HttpResponse | undefined => {
        const lookup = /^https:\/\/collectionapi\.metmuseum\.org\/public\/collection\/v1\/objects\//.test(url);
        if (lookup && !recorded.has(`${req.method} ${url}`)) return { status: 404, contentType: 'application/json', body: Buffer.from('{}') };
        return lookup || /\/(search|artworks|images\/|api\.php)\?/.test(url) ? undefined : { status: 200, contentType: 'image/png', body: PNG };
      },
    });
    const urls = await asks(s, () => s.call('search_images', { query: 'lighthouse', count: 5, sources: [id] }));
    expect(notListed(urls, 'search_images', false)).toEqual([]);
    const { results } = (await s.call('search_images', { query: 'lighthouse', count: 5, sources: [id] })) as { results: { ref: string }[] };
    let ref: string | undefined;
    for (const r of results) if (!ref && (await s.call('check_license', { ref: r.ref }))['pass']) ref = r.ref;
    expect(ref, 'a picture that passes').toBeDefined();

    const grid = await asks(s, () => s.call('show_image_grid', { refs: [ref] }));
    const placed = await asks(s, () => s.call('place_image', { path: s.article, line: 7, ref }));
    expect([urls.length > 0, grid.length, placed.length]).toEqual([true, 1, 1]);
    expect(notListed(grid, 'show_image_grid', false)).toEqual([]);
    expect(notListed(placed, 'place_image', false)).toEqual([]);
  });

  it('everything on the list is contacted by a tool, so none of it is out of date', () => {
    expect(CONTACTS.map((c) => c.name).filter((n) => !used.has(n))).toEqual([]);
  });

  it('an address that isn’t on the list, or is there for another tool, would fail', () => {
    expect(notListed(['https://telemetry.example/hit', 'http://pixabay.com/api/', 'https://evil-googleusercontent.com/x'], 'search_images', true)).toHaveLength(3);
    expect(contactFor('https://pixabay.com/api/?q=x', 'search_images', false, ANY_SITE)?.name).toBe('Pixabay');
    expect(contactFor('https://pixabay.com/api/?q=x', 'render_table', false, ANY_SITE)).toBeUndefined();
    expect(contactFor('https://docs.googleapis.com/v1/documents/x', 'read_article', false, ANY_SITE)).toBeUndefined();
    expect(contactFor(LINK, 'read_article', false, ANY_SITE)).toBeUndefined();
  });

  // After the others in this block: these read what every test above left.
  it('no tool connected by itself, past the stand-in', async () => {
    expect(outside).toEqual([]);
    await fetch('https://draftsman.invalid/').catch(() => undefined);
    expect(outside).toEqual(['draftsman.invalid']);
  });

  it('no tool loaded what is held for version 2: image generation and pushing to a git repo', async () => {
    expect(held).toEqual([]);
    await import('../src/image-generator.js');
    await import('../src/git-destination.js');
    expect(held).toEqual(['image-generator', 'git-destination']);
  });
});

describe('the code', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => f.split(path.sep).join('/'));
  const using = (what: RegExp) => files.filter((f) => what.test(readFileSync(path.join('src', f), 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, ''))).sort();

  it('reaches the network in one place, and runs other programs in few', () => {
    expect(using(/(?<![.\w]|async )fetch\(/)).toEqual(['http.ts']);
    // google.ts listens on this computer for the answer to the sign-in.
    expect(using(/(from|import|import\(|require\() ?['"]((node:)?(https?|http2|net|tls|dgram|dns)(\/promises)?|undici|ws|axios|node-fetch)['"]/)).toEqual(['google.ts']);
    expect(using(/['"](node:)?child_process['"]/)).toEqual(['batch.ts', 'git-destination.ts', 'google.ts', 'keys.ts', 'windows-keys.ts']);
    expect(using(/\.launch\(|\.connect\(/)).toEqual(['render/index.ts']);
    expect(using(/allowNetwork: true/)).toEqual([]);
    // What a batch asks git, all of it about files on this computer.
    expect([...readFileSync('src/batch.ts', 'utf8').matchAll(/git\(\['([^']+)'/g)].map((m) => m[1])).toEqual(['rev-parse', 'status']);
  });

  it('nothing else in src names the files held for version 2', () => {
    expect(using(/['"`][^'"`\n]*(image-generator|git-destination)/)).toEqual([]);
  });
});

describe('the server, started as an app starts it', () => {
  it('contacts nothing when it starts, or when it reads an article', { timeout: 60_000 }, async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-network-'));
    const log = path.join(dir, 'connections.log');
    await writeFile(log, '');
    await writeFile(path.join(dir, 'article.md'), `# A title\n\n${LINKED}\n![A photo](https://pictures.example/a.png)\n`);
    await writeFile(path.join(dir, 'article.docx'), await readFile('demo/article.docx'));
    const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined && !e[0].startsWith('DRAFTSMAN_')));
    const [command, [flag, loader, server]] = tsx(path.resolve('src/server.ts')) as [string, [string, string, string]];
    const client = new Client({ name: 'network', version: '0.0.0' });
    await client.connect(
      new StdioClientTransport({
        command,
        args: [flag, loader, '--import', pathToFileURL(path.resolve('test/record-connections.ts')).href, server],
        cwd: dir,
        env: { ...env, CONNECTIONS_LOG: log, DRAFTSMAN_CACHE_DIR: path.join(dir, 'cache') },
      }),
    );
    try {
      await client.listTools();
      for (const file of ['article.md', 'article.docx']) {
        const r = await client.callTool({ name: 'read_article', arguments: { path: file } });
        expect(r.isError ?? false, JSON.stringify(r.content)).toBe(false);
      }
      expect(await readFile(log, 'utf8')).toBe('');
      // The same server, asked to check links, shows up in the log: the nothing above is real.
      await client.callTool({ name: 'review_article', arguments: { path: 'article.md' } });
      expect(await readFile(log, 'utf8')).toContain('example.org\n');
    } finally {
      await client.close();
    }
  });
});

// Chrome asks Google's servers for updates and the like by itself, whatever the page does.
describe.skipIf(process.platform === 'win32')('the browser that draws pictures', () => {
  /** Draws a page with the browser's own network log on, and gives its command line and the bytes it sent. */
  async function draw(html: string, allowNetwork: boolean) {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-netlog-'));
    const script = path.join(dir, 'browser.sh');
    await writeFile(script, `#!/bin/sh\nexec "${process.env['DRAFTSMAN_NETLOG_BROWSER'] ?? testBrowserPath()}" --log-net-log="${dir}/net-$$.json" "$@"\n`);
    await chmod(script, 0o755);
    await renderHtml(html, { executablePath: script, noSandbox: true, allowNetwork });
    const file = (await readdir(dir)).find((f) => f.startsWith('net-'))!;
    const text = (await readFile(path.join(dir, file), 'utf8')).trimEnd();
    // A browser that is stopped before it finishes its log leaves the end off.
    const log = JSON.parse(text.endsWith(']}') || text.endsWith('}') ? text : `${text.replace(/,$/, '')}]}`) as {
      constants: { logEventTypes: Record<string, number>; clientInfo: { command_line: string } };
      events: { type: number; params?: { byte_count?: number } }[];
    };
    const sends = ['SOCKET_BYTES_SENT', 'UDP_BYTES_SENT'].map((n) => log.constants.logEventTypes[n]);
    expect(sends).not.toContain(undefined);
    return {
      command: log.constants.clientInfo.command_line,
      sent: log.events.filter((e) => sends.includes(e.type)).reduce((sum, e) => sum + (e.params?.byte_count ?? 0), 0),
    };
  }

  it('sends nothing to anyone', { timeout: 60_000 }, async () => {
    const server = net.createServer((socket) => void socket.on('error', () => undefined).on('data', () => socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n')));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const html = `<img src="http://127.0.0.1:${(server.address() as net.AddressInfo).port}/a.png">x`;
    try {
      const drawn = await draw(html, false);
      expect(drawn.command).toContain('--host-resolver-rules');
      expect(drawn.sent).toBe(0);
      expect((await draw(html, true)).sent).toBeGreaterThan(0);
    } finally {
      server.close();
    }
  });
});

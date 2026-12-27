// A scripted agent takes the demo article through Draftsman's jobs once for
// each MCP app in test/clients/profiles.ts, over stdio, the way that app
// would: it lists the tools, rewrites their names and schemas as the app's
// docs say it does, checks every call against the rewritten schema the model
// would see, and reads each result the way the app passes it on. Every app
// must end with the same article. Nothing here needs a key, an account or
// the network; the images come from a local folder.
//
// Which tool calls a real model makes is up to the model, so this can't show
// that Gemini or GPT picks the right tool. It shows that each app can start
// Draftsman, find every tool under the name it gives it, send arguments that
// match what its model was shown, and hand the model the whole result.
// docs/manual-client-checks.md is the check with a real model.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client, SUPPORTED_PROTOCOL_VERSIONS } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { Ajv } from '@modelcontextprotocol/client/validators/ajv';
import { afterAll, describe, expect, it } from 'vitest';

import { MCP_APPS_PROFILE, PROFILES, type ClientProfile } from './clients/profiles.js';
import { testBrowserPath } from './test-browser.js';

type Schema = Record<string, unknown>;
type Args = Record<string, unknown>;

const mcpJson = JSON.parse(readFileSync(path.resolve('mcp.json'), 'utf8')) as { mcpServers: Record<string, { command: string; args: string[] }> };
const SERVER = Object.keys(mcpJson.mcpServers)[0]!;

// The pinned test browser, when `npm run test-browser` has fetched it (CI
// does). Without it the tables and the pull quote aren't rendered.
const BROWSER = testBrowserPath();
const CAN_RENDER = existsSync(BROWSER);

// Three images with CC0 sidecars, one per image spot in the demo article.
const PICTURES = {
  'water-tower': 'A water tower at sunrise',
  'pump-gauge': 'An operator checking a water pump gauge',
  'water-map': 'A hand-drawn map of water lines',
};

/** A fresh writing folder: the demo article as post.md, and a local image folder as the only source. */
async function writingFolder(): Promise<{ dir: string; cacheDir: string }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-client-'));
  await writeFile(path.join(dir, 'post.md'), readFileSync('demo/article.md', 'utf8'));
  await mkdir(path.join(dir, '.draftsman'));
  await writeFile(path.join(dir, '.draftsman', 'config.json'), JSON.stringify({ sources: { pixabay: false, wikimedia: false, local: { folder: 'pictures' } } }, null, 2));
  await mkdir(path.join(dir, 'pictures'));
  for (const [name, title] of Object.entries(PICTURES)) {
    await cp('test/fixtures/table-default.png', path.join(dir, 'pictures', `${name}.png`));
    await writeFile(path.join(dir, 'pictures', `${name}.json`), JSON.stringify({ license: 'cc0', title, creator: 'Draftsman tests' }));
  }
  return { dir, cacheDir: path.join(dir, '.cache') };
}

/** What a model behind one app would see, and how that app routes its calls back. */
interface AppView {
  /** The model-facing name of each tool, keyed by Draftsman's name. */
  callNames: Map<string, string>;
  /** Draftsman's name for each model-facing name. */
  route: Map<string, string>;
  /** The schema the model sees, by model-facing name. */
  schemas: Map<string, Schema>;
}

function appView(profile: ClientProfile, tools: { name: string; inputSchema: Schema }[]): AppView {
  const callNames = new Map<string, string>();
  const route = new Map<string, string>();
  const schemas = new Map<string, Schema>();
  for (const t of tools) {
    const call = profile.callName(SERVER, t.name);
    callNames.set(t.name, call);
    route.set(call, t.name);
    schemas.set(call, profile.view(t.inputSchema));
  }
  return { callNames, route, schemas };
}

/** Tools whose text result is a summary in sentences rather than the JSON of structuredContent. */
const SUMMARY_TOOLS = new Set(['list_setup']);

const ajv = new Ajv({ strict: false, allErrors: true });

interface Session {
  client: Client;
  view: AppView;
  startedMs: number;
  listedMs: number;
  /** Every call made, as the model made it. */
  calls: { as: string; tool: string; args: Args; ms: number; textBytes: number }[];
  call(tool: string, args: Args): Promise<Record<string, unknown>>;
}

const open: Client[] = [];
afterAll(async () => {
  await Promise.all(open.map((c) => c.close().catch(() => undefined)));
});

async function startSession(profile: ClientProfile, cwd: string, cacheDir: string): Promise<Session> {
  const env: Record<string, string> = {
    PATH: process.env['PATH'] ?? '',
    HOME: cwd,
    DRAFTSMAN_CACHE_DIR: cacheDir,
    FONTCONFIG_FILE: path.resolve('test/fixtures/fonts.conf'),
  };
  if (process.platform === 'win32') for (const k of ['SystemRoot', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) if (process.env[k]) env[k] = process.env[k]!;
  if (CAN_RENDER) Object.assign(env, { DRAFTSMAN_BROWSER: BROWSER, DRAFTSMAN_NO_SANDBOX: '1' });

  const t0 = Date.now();
  const capabilities = profile.apps ? { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } } } : {};
  const client = new Client({ name: `${profile.id}-profile`, version: '0.0.0' }, { capabilities });
  const tsx = path.resolve('node_modules/.bin/tsx');
  await client.connect(new StdioClientTransport({ command: tsx, args: [path.resolve('src/server.ts')], cwd, env, stderr: 'pipe' }));
  open.push(client);
  const startedMs = Date.now() - t0;
  const t1 = Date.now();
  const { tools } = await client.listTools();
  const listedMs = Date.now() - t1;
  const view = appView(profile, tools as { name: string; inputSchema: Schema }[]);

  const session: Session = {
    client,
    view,
    startedMs,
    listedMs,
    calls: [],
    async call(tool, args) {
      // The model calls the tool by the name its app gave it, with arguments
      // that fit the schema it was shown.
      const as = view.callNames.get(tool);
      expect(as, `${profile.name} has no tool for ${tool}`).toBeDefined();
      // Ajv here is draft-07; the keywords Draftsman uses mean the same in 2020-12.
      const { $schema: _dialect, ...schema } = view.schemas.get(as!)!;
      const validate = ajv.compile(schema);
      expect(validate(args), `${profile.name}: ${as} arguments don't fit its schema: ${ajv.errorsText(validate.errors)}`).toBe(true);
      // The app routes the call back to Draftsman's own name.
      const routed = view.route.get(as!)!;
      const t = Date.now();
      const res = await client.callTool({ name: routed, arguments: args }, { timeout: (profile.toolSeconds ?? 60) * 1000 });
      const ms = Date.now() - t;
      const content = res.content as { type: string; text?: string }[];
      const text = content.filter((c) => c.type === 'text').map((c) => c.text ?? '').join('\n');
      expect(res.isError, `${profile.name}: ${as} failed: ${text}`).toBeFalsy();
      // What an app that passes on only the content blocks gives its model
      // must hold everything structuredContent does.
      // view_picture alone adds a picture, and its text says what to do when the app drops it.
      expect(content.every((c) => c.type === 'text' || (tool === 'view_picture' && c.type === 'image')), `${as} returned a non-text block`).toBe(true);
      // list_setup alone answers in sentences, written for the model to read.
      let fromText: Record<string, unknown> = {};
      if (SUMMARY_TOOLS.has(tool)) expect(text.trim().length, `${as} returned no text`).toBeGreaterThan(0);
      else {
        fromText = JSON.parse(text) as Record<string, unknown>;
        if (res.structuredContent !== undefined) expect(fromText, `${as}: the text result differs from structuredContent`).toEqual(res.structuredContent);
      }
      session.calls.push({ as: as!, tool, args, ms, textBytes: Buffer.byteLength(text) });
      return profile.textOnly ? fromText : (res.structuredContent as Record<string, unknown>);
    },
  };
  return session;
}

/**
 * The jobs a model would run on the demo article, in a fixed order: review,
 * fill each image spot from the local folder, make both tables figures and
 * style the blockquote (when a browser can render), renumber, review again.
 */
async function placeDemoArticle(s: Session, apps = false): Promise<{ before: Record<string, number>; after: Record<string, number> }> {
  await s.call('list_setup', {});
  const before = ((await s.call('review_article', { path: 'post.md' })) as { counts: Record<string, number> }).counts;

  const { results } = (await s.call('search_images', { query: 'water', count: 10 })) as { results: { ref: string; title?: string }[] };
  const order = Object.values(PICTURES).map((title) => results.find((r) => r.title === title)?.ref);
  expect(order.every(Boolean), `local search found ${JSON.stringify(results.map((r) => r.title))}`).toBe(true);
  for (const ref of order as string[]) {
    const { slots } = (await s.call('find_slots', { path: 'post.md' })) as { slots: { line: number }[] };
    await s.call('check_license', { ref });
    if (apps) expect(((await s.call('show_image_grid', { refs: [ref] })) as { shown: { ref: string }[] }).shown.map((i) => i.ref)).toEqual([ref]);
    await s.call('place_image', { path: 'post.md', line: slots[0]!.line, ref, caption: 'A picture for the spot' });
  }
  if (CAN_RENDER) {
    for (const caption of ['Operators by town size', 'Where a small system’s budget goes']) {
      const { tables } = (await s.call('find_tables', { path: 'post.md' })) as { tables: { startLine: number }[] };
      await s.call('render_table', { path: 'post.md', line: tables[0]!.startLine, caption });
    }
    const { blockquotes } = (await s.call('find_blockquotes', { path: 'post.md' })) as { blockquotes: { startLine: number }[] };
    await s.call('render_pullquote', { path: 'post.md', line: blockquotes[0]!.startLine });
  } else {
    await s.call('find_tables', { path: 'post.md' });
    await s.call('find_blockquotes', { path: 'post.md' });
  }
  // Read it back and look at a picture in it, as a model would before it writes alt text.
  const { pictures } = (await s.call('read_article', { path: 'post.md' })) as { pictures: { line: number }[] };
  expect(pictures.length).toBeGreaterThanOrEqual(3);
  expect(await s.call('view_picture', { path: 'post.md', line: pictures[0]!.line })).toMatchObject({ shown: true, message: expect.stringMatching(/If you can’t see it/) as string });
  await s.call('renumber_figures', { path: 'post.md' });
  const after = ((await s.call('review_article', { path: 'post.md' })) as { counts: Record<string, number> }).counts;
  return { before, after };
}

/** The finished article and the names of every file beside it, for comparing runs. */
async function result(dir: string): Promise<{ article: string; files: string[] }> {
  const files = (await readdir(dir, { recursive: true }))
    .map((f) => f.split(path.sep).join('/'))
    .filter((f) => !f.startsWith('.cache') && !f.startsWith('.draftsman/') && !f.startsWith('pictures/'))
    .sort();
  return { article: await readFile(path.join(dir, 'post.md'), 'utf8'), files };
}

describe('the client profiles themselves', () => {
  it('rewrite schemas the way Gemini CLI says it does', async () => {
    const { geminiView } = await import('./clients/profiles.js');
    expect(
      geminiView({
        $schema: 'x',
        type: 'object',
        additionalProperties: false,
        properties: { a: { anyOf: [{ type: 'string', default: 'x' }], default: 'y' }, b: { type: 'object', additionalProperties: { type: 'string' } } },
      }),
    ).toEqual({ type: 'object', properties: { a: { anyOf: [{ type: 'string' }], default: 'y' }, b: { type: 'object' } } });
  });
});

const finished = new Map<string, { article: string; files: string[] }>();

describe.each([...PROFILES, MCP_APPS_PROFILE])('the demo article, placed through $name', (profile) => {
  it('works end to end', { timeout: 120_000 }, async () => {
    const ws = await writingFolder();
    const s = await startSession(profile, ws.dir, ws.cacheDir);

    // Every tool is reachable under one name that fits the app's limit, and
    // no two tools collide after the app renames them.
    expect(s.view.route.size).toBe(s.view.callNames.size);
    for (const call of s.view.route.keys()) if (profile.maxCallName) expect(call.length, `${call} is longer than ${profile.name} takes`).toBeLessThanOrEqual(profile.maxCallName);

    // Startup and the tool list come in well inside the app's default waits.
    if (profile.startupSeconds) expect(s.startedMs, `${profile.name} waits ${profile.startupSeconds} s for a server to start`).toBeLessThan((profile.startupSeconds * 1000) / 2);
    if (profile.discoverySeconds) expect(s.listedMs).toBeLessThan((profile.discoverySeconds * 1000) / 2);

    const { before, after } = await placeDemoArticle(s, profile.apps);
    expect(before).toEqual({ placeholder: 3, 'table-not-figure': 2 });
    expect(after).toEqual(CAN_RENDER ? {} : { 'table-not-figure': 2 });

    // Every call finished inside half the app's default wait for one call.
    if (profile.toolSeconds) for (const c of s.calls) expect(c.ms, `${c.as} took ${c.ms} ms`).toBeLessThan((profile.toolSeconds * 1000) / 2);

    const done = await result(ws.dir);
    expect(done.article).not.toMatch(/draftsman:pending/);
    finished.set(profile.id, done);
  });
});

describe('every app', () => {
  it('ends with the same article and the same files', () => {
    expect([...finished.keys()].sort()).toEqual([...PROFILES, MCP_APPS_PROFILE].map((p) => p.id).sort());
    const [first, ...rest] = [...finished.values()];
    for (const other of rest) expect(other).toEqual(first);
  });
});

describe('protocol versions', () => {
  // Apps open with whichever protocol version they were built for. The
  // client SDK pins only 2026-07-28 and later, so older openings are sent by
  // hand, as plain JSON-RPC lines over stdio, the way an older app sends them.
  async function handshake(version: string): Promise<{ negotiated: string; tools: number; setupOk: boolean }> {
    // Node itself runs tsx's CLI, so this works on Windows too, where .bin/tsx is a .cmd.
    const child = spawn(process.execPath, [path.resolve('node_modules/tsx/dist/cli.mjs'), path.resolve('src/server.ts')], { stdio: ['pipe', 'pipe', 'pipe'] });
    const pending = new Map<number, (msg: { result?: Record<string, unknown>; error?: unknown }) => void>();
    let buffer = '';
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const msg = JSON.parse(line) as { id?: number; result?: Record<string, unknown>; error?: unknown };
        if (typeof msg.id === 'number') pending.get(msg.id)?.(msg);
      }
    });
    let next = 1;
    const request = (method: string, params: object) =>
      new Promise<{ result?: Record<string, unknown>; error?: unknown }>((resolve) => {
        const id = next++;
        pending.set(id, resolve);
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });
    try {
      const init = await request('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'older-app', version: '0.0.0' } });
      expect(init.error, JSON.stringify(init.error)).toBeUndefined();
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      const list = await request('tools/list', {});
      const setup = await request('tools/call', { name: 'list_setup', arguments: {} });
      return {
        negotiated: init.result!['protocolVersion'] as string,
        tools: (list.result!['tools'] as unknown[]).length,
        setupOk: !setup.error && !(setup.result?.['isError'] as boolean | undefined),
      };
    } finally {
      child.kill();
    }
  }

  it.each(SUPPORTED_PROTOCOL_VERSIONS)('serves its tools to an app that opens with %s', async (version) => {
    const got = await handshake(version);
    expect(got.negotiated).toBe(version);
    expect(got.tools).toBeGreaterThan(0);
    expect(got.setupOk).toBe(true);
  });

  it('serves its tools to an app that opens with 2026-07-28', async () => {
    const client = new Client({ name: 'version-test', version: '0.0.0' }, { versionNegotiation: { mode: { pin: '2026-07-28' } } });
    const tsx = path.resolve('node_modules/.bin/tsx');
    await client.connect(new StdioClientTransport({ command: tsx, args: [path.resolve('src/server.ts')], stderr: 'pipe' }));
    open.push(client);
    expect(client.getNegotiatedProtocolVersion()).toBe('2026-07-28');
    expect((await client.listTools()).tools.length).toBeGreaterThan(0);
    expect((await client.callTool({ name: 'list_setup', arguments: {} })).isError).toBeFalsy();
  });
});

describe('docs/works-with.md', () => {
  // Every setup on the page must start the server the way mcp.json does,
  // apart from the version pin (draftsman@x.y.z there, draftsman here).
  const page = readFileSync(path.resolve('docs/works-with.md'), 'utf8');
  const entry = mcpJson.mcpServers[SERVER]!;
  const unpinned = (args: string[]) => args.map((a) => a.replace(/^draftsman@.+$/, 'draftsman'));
  const expected = { command: entry.command, args: unpinned(entry.args) };

  it('gives JSON setups (mcpServers or VS Code\'s servers) that match mcp.json', () => {
    const blocks = [...page.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]!) as Record<string, Record<string, { command: string; args: string[] }>>);
    expect(blocks.length).toBeGreaterThanOrEqual(4);
    for (const block of blocks) {
      const server = (block['mcpServers'] ?? block['servers'])?.[SERVER];
      expect(server, `a json block without ${SERVER}: ${JSON.stringify(block)}`).toBeDefined();
      expect({ command: server!.command, args: unpinned(server!.args) }).toEqual(expected);
    }
  });

  it('gives "mcp add" lines that match mcp.json', () => {
    const lines = [...page.matchAll(/^(\w+) mcp add (\S+) -- (.+)$/gm)];
    expect(lines.map((m) => m[1]).sort()).toEqual(['claude', 'codex', 'grok']);
    for (const [, , name, command] of lines) {
      expect(name).toBe(SERVER);
      const [cmd, ...args] = command!.trim().split(/\s+/);
      expect({ command: cmd, args: unpinned(args) }).toEqual(expected);
    }
  });

  it('gives a Codex config.toml entry that matches mcp.json', () => {
    const toml = page.match(/```toml\n([\s\S]*?)```/)?.[1];
    expect(toml).toContain(`[mcp_servers.${SERVER}]`);
    expect(toml).toContain(`command = ${JSON.stringify(expected.command)}`);
    expect(toml).toContain(`args = ${JSON.stringify(expected.args).replace(/,/g, ', ')}`);
  });

  it('names every app that has a client profile', () => {
    for (const p of PROFILES) expect(page, `works-with.md doesn't mention ${p.name}`).toContain(`### ${p.name}`);
  });
});

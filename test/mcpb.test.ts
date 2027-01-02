// The Claude Desktop package: built, unpacked into a folder with a space in its
// name, and started from there with the command in its own manifest.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { Ajv } from 'ajv';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildMcpb, type BuiltMcpb } from '../scripts/build-mcpb.js';
import { builtIn } from '../scripts/license-notice.js';
import { dropUnfilledSettings, FolderError, workingFolder } from '../src/config.js';
import { tsx } from './commands.js';
import { workspace } from './helpers.js';

interface Setting {
  type: string;
  title: string;
  description: string;
  required?: boolean;
  sensitive?: boolean;
  default?: string;
}
interface Manifest {
  version: string;
  tools: { name: string }[];
  server: { entry_point: string; mcp_config: { command: string; args: string[]; env: Record<string, string> } };
  user_config: Record<string, Setting>;
}

const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as unknown;
const pkg = readJson('package.json') as { version: string; mcpName: string };
// Set while the package is built, to show that nothing from the builder's environment gets in.
const BUILDERS_KEY = 'a-key-of-the-person-who-built-it';

let root: string;
let unpacked: string;
let built: BuiltMcpb;
let manifest: Manifest;
let names: string[];

beforeAll(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), 'draftsman mcpb ')));
  const before = process.env['DRAFTSMAN_PIXABAY_KEY'];
  process.env['DRAFTSMAN_PIXABAY_KEY'] = BUILDERS_KEY;
  try {
    built = await buildMcpb(path.join(root, 'out'));
  } finally {
    if (before === undefined) delete process.env['DRAFTSMAN_PIXABAY_KEY'];
    else process.env['DRAFTSMAN_PIXABAY_KEY'] = before;
  }
  unpacked = path.join(root, 'Claude Extensions', 'draftsman');
  const zip = await JSZip.loadAsync(readFileSync(built.file));
  names = Object.keys(zip.files);
  for (const name of names) {
    const to = path.join(unpacked, name);
    await mkdir(path.dirname(to), { recursive: true });
    await writeFile(to, await zip.files[name]!.async('nodebuffer'));
  }
  manifest = readJson(path.join(unpacked, 'manifest.json')) as Manifest;
}, 180_000);

afterAll(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** The command an app runs: the manifest's, with its variables filled in. A setting with no value stays as the manifest has it. */
function command(settings: Record<string, string>) {
  const fill = (s: string) =>
    s.replaceAll('${__dirname}', unpacked).replace(/\$\{user_config\.([^}]+)\}/g, (whole, key: string) => settings[key] ?? whole);
  const { command, args, env } = manifest.server.mcp_config;
  return { command, args: args.map(fill), env: Object.fromEntries(Object.entries(env).map(([k, v]) => [k, fill(v)])) };
}

async function start<T>(how: { command: string; args: string[]; env?: Record<string, string>; cwd?: string }, use: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'test', version: '0' });
  // An app starts the server somewhere of its own, not in the writer's folder.
  await client.connect(new StdioClientTransport({ cwd: root, stderr: 'pipe', ...how }));
  try {
    return await use(client);
  } finally {
    await client.close();
  }
}

describe('the package', () => {
  it('has a manifest that passes the published schema, with the version and tools of this build', async () => {
    const validate = new Ajv({ strict: false, validateFormats: false }).compile(readJson('test/fixtures/schemas/mcpb-manifest-v0.3.schema.json') as object);
    expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true);
    expect(manifest.version).toBe(pkg.version);
    expect(names).toContain(manifest.server.entry_point);
  });

  it('holds only what the server needs at run time', () => {
    const top = [...new Set(names.map((n) => n.split('/')[0]!))].sort();
    const expected = ['LICENSE', 'THIRD-PARTY-LICENSES.txt', 'criteria', 'dist', 'manifest.json', 'node_modules', 'package.json', 'sources', 'styles'];
    if (existsSync('google-client.json')) expected.push('google-client.json');
    expect(top).toEqual(expected.sort());
    expect(names.filter((n) => /\.(map|ts|mts|cts|node)$/.test(n))).toEqual([]);
    const { packages } = readJson('package-lock.json') as { packages: Record<string, { dev?: boolean }> };
    const dev = Object.keys(packages).filter((p) => p && packages[p]!.dev);
    expect(dev.filter((d) => names.some((n) => n.startsWith(`${d}/`)))).toEqual([]);
  });

  it('carries the licence of every dependency in it', () => {
    const notice = readFileSync(path.join(unpacked, 'THIRD-PARTY-LICENSES.txt'), 'utf8');
    const { packages } = readJson('package-lock.json') as { packages: Record<string, { version: string; license: string; dev?: boolean }> };
    const production = Object.entries(packages).filter(([dir, p]) => dir && !p.dev);
    expect(production.length).toBeGreaterThan(20);
    for (const [dir, p] of production) expect(notice).toContain(`${dir.split('node_modules/').pop()} ${p.version} (${p.license})\n\n`);
    // Some dependencies have other projects built into their files, which npm doesn't list.
    expect(builtIn('node_modules/@modelcontextprotocol/server')).toContain('ajv');
    const named = new Set([...notice.matchAll(/^(\S+) (?:\d\S* )?\(/gm)].map((m) => m[1]!));
    for (const [dir] of production) for (const name of builtIn(dir)) expect(named, `${name}, built into ${dir}`).toContain(name);
    // puppeteer-core carries four more, each file with its own licence at its top; none has a source map that says so.
    const third = path.join(unpacked, 'node_modules/puppeteer-core/lib/third_party');
    for (const name of readdirSync(third)) {
      const code = readFileSync(path.join(third, name, `${name}.js`), 'utf8');
      expect(code, name).toMatch(/permission is hereby granted|Apache License/i);
    }
  });

  it('carries Draftsman’s own licence and the fonts’, and its manifests name no open-source licence', () => {
    expect(readFileSync(path.join(unpacked, 'LICENSE'), 'utf8')).toBe(readFileSync('LICENSE', 'utf8'));
    expect(names.some((n) => n.endsWith('.ttf'))).toBe(true);
    expect(readFileSync(path.join(unpacked, 'styles/fonts/DejaVu-LICENSE.txt'), 'utf8')).toContain('Bitstream');
    for (const f of ['manifest.json', 'package.json']) expect(readJson(path.join(unpacked, f)), f).toMatchObject({ license: 'UNLICENSED' });
  });

  it('holds nothing from the environment of whoever built it', () => {
    for (const f of readdirSync(unpacked, { recursive: true, withFileTypes: true })) {
      if (f.isFile()) expect(readFileSync(path.join(f.parentPath, f.name)).includes(BUILDERS_KEY), f.name).toBe(false);
    }
  });

  it('asks for settings in plain words, needs only the writing folder, and marks every key as secret', () => {
    const settings = manifest.user_config;
    expect(Object.keys(settings).filter((k) => settings[k]!.required)).toEqual(['writing_folder']);
    for (const [key, s] of Object.entries(settings)) {
      expect(s.description.length, key).toBeGreaterThan(20);
      expect(s.sensitive ?? false, key).toBe(/_key$|_secret$/.test(key));
      expect(Object.values(manifest.server.mcp_config.env)).toContain(`\${user_config.${key}}`);
    }
  });
});

describe('the server in the package', () => {
  it('starts with the manifest’s command, from a path with a space, and lists the same tools as the checkout', async () => {
    const ws = await workspace();
    const list = async (c: Client) => (await c.listTools()).tools;
    const [command_, args] = tsx(path.resolve('src/server.ts'));
    const [fromPackage, fromCheckout] = await Promise.all([
      start(command({ writing_folder: ws.dir }), list),
      start({ command: command_, args, cwd: ws.dir }, list),
    ]);
    expect(fromPackage).toEqual(fromCheckout);
    expect(manifest.tools.map((t) => t.name)).toEqual(fromCheckout.map((t) => t.name));
  });

  it('reads nothing outside its own folder and the writing folder to start and list its tools', async () => {
    const ws = await workspace();
    const how = command({ writing_folder: ws.dir });
    const dir = await realpath(ws.dir);
    // Node itself refuses every other read, the checkout's files included.
    // Node 22.12 has this under its older name, and crashes on a folder given twice.
    const limit = [process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission', ...[...new Set([root, dir, ws.dir])].map((d) => `--allow-fs-read=${d}`)];
    const count = await start({ ...how, args: [...limit, ...how.args] }, async (c) => (await c.listTools()).tools.length);
    expect(count).toBe(manifest.tools.length);
  });

  it('works in the writing folder, with every key left empty or not filled in', async () => {
    const ws = await workspace();
    const empty = Object.fromEntries(Object.keys(manifest.user_config).map((k) => [k, '']));
    for (const settings of [{ writing_folder: ws.dir }, { ...empty, writing_folder: ws.dir }]) {
      await start(command(settings), async (c) => {
        const slots = await c.callTool({ name: 'find_slots', arguments: { path: 'post.md' } });
        expect(slots.isError ?? false).toBe(false);
        expect(JSON.stringify(slots.structuredContent)).toContain('a lighthouse at dusk');
      });
    }
  });

  it('gets a key typed into the settings form, and says no more than that it has one', async () => {
    const ws = await workspace();
    const typed = 'typed-into-the-form';
    await start(command({ writing_folder: ws.dir, pixabay_key: typed }), async (c) => {
      const setup = await c.callTool({ name: 'list_setup', arguments: {} });
      const { sources } = setup.structuredContent as { sources: { id: string; keyFrom?: string }[] };
      expect(sources.find((s) => s.id === 'pixabay')).toMatchObject({ keyFrom: 'env' });
      expect(JSON.stringify(setup)).not.toContain(typed);
    });
  });

  it('without Chrome or Edge, says what to install, leaves the article alone and keeps working', async () => {
    const article = '# Lights\n\n| Light | Height |\n| --- | --- |\n| Skerryvore | 48 m |\n';
    const ws = await workspace({ article });
    const how = command({ writing_folder: ws.dir });
    await start({ ...how, env: { ...how.env, DRAFTSMAN_BROWSER: path.join(root, 'no-browser-here') } }, async (c) => {
      const figure = await c.callTool({ name: 'render_table', arguments: { path: 'post.md', line: 3, caption: 'Lights' } });
      expect(figure.isError).toBe(true);
      expect(JSON.stringify(figure.content)).toContain('Install Google Chrome or Microsoft Edge');
      expect(readFileSync(ws.article, 'utf8')).toBe(article);
      const tables = await c.callTool({ name: 'find_tables', arguments: { path: 'post.md' } });
      expect(tables.isError ?? false).toBe(false);
    });
  });
});

describe('the registry entry', () => {
  it('passes the registry’s published schema and names this build’s file', () => {
    const entry = readJson(built.serverJson) as { name: string; version: string; packages: { registryType: string; identifier: string; version?: string; fileSha256?: string }[] };
    const validate = new Ajv({ strict: false, validateFormats: false }).compile(readJson('test/fixtures/schemas/registry-server-2025-12-11.schema.json') as object);
    expect(validate(entry), JSON.stringify(validate.errors)).toBe(true);
    expect(entry.version).toBe(pkg.version);
    // The registry checks npm ownership by this match.
    expect(entry.name).toBe(pkg.mcpName);
    const [mcpb, npm] = entry.packages;
    expect(mcpb).toMatchObject({ registryType: 'mcpb', fileSha256: built.sha256 });
    expect(mcpb!.identifier).toBe(`https://github.com/owencorpening/Draftsman/releases/download/v${pkg.version}/${path.basename(built.file)}`);
    expect(npm).toMatchObject({ registryType: 'npm', identifier: 'draftsman', version: pkg.version });
  });
});

describe('settings from an app', () => {
  it('a field left empty isn’t a key, even when the app passes the manifest’s own text on', () => {
    const env = { DRAFTSMAN_PIXABAY_KEY: '${user_config.pixabay_key}', DRAFTSMAN_PEXELS_KEY: 'real', OTHER: '${user_config.other}' };
    dropUnfilledSettings(env);
    expect(env).toEqual({ DRAFTSMAN_PEXELS_KEY: 'real', OTHER: '${user_config.other}' });
  });

  it('the writing folder must exist, and none set leaves the folder as it was', async () => {
    const ws = await workspace();
    expect(workingFolder({})).toBeUndefined();
    expect(workingFolder({ DRAFTSMAN_FOLDER: ' ' })).toBeUndefined();
    expect(workingFolder({ DRAFTSMAN_FOLDER: ws.dir })).toBe(ws.dir);
    expect(() => workingFolder({ DRAFTSMAN_FOLDER: path.join(ws.dir, 'gone') })).toThrow(FolderError);
    expect(() => workingFolder({ DRAFTSMAN_FOLDER: ws.article })).toThrow(/isn't a folder/);
  });
});

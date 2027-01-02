// The two commands that put a release of the Word panel on the site
// (docs/word-panel-hosting.md): the copy is made from tags in a throwaway
// clone of this repo, and the check asks a web server on this computer. npm
// and Microsoft's validator need the network, so they are stand-ins here.

import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildWordPanel, DEFAULT_BASE, PANEL_FILES } from '../scripts/build-word-panel.js';
import { checkWordPanel, readManifest } from '../scripts/check-word-panel.js';
import { copyWordPanel, VALIDATOR } from '../scripts/copy-word-panel.js';

const ROOT = path.join(import.meta.dirname, '..');
let dir: string;
let clone: string;
/** A build of the panel as it is now. */
let good: string;
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: clone, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const list = async (folder: string) => (await readdir(folder, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.relative(folder, path.join(e.parentPath, e.name)).split(path.sep).join('/')).sort();

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'draftsman-panel-release-'));
  good = path.join(dir, 'good');
  clone = path.join(dir, 'clone');
  await buildWordPanel({ base: DEFAULT_BASE, out: good });
  // The files as they are now, committed or not, in a repo of their own.
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src', 'scripts', 'panels', 'package.json', 'package-lock.json', 'LICENSE', 'tsconfig.json'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');
  for (const f of files) await cp(path.join(ROOT, f), path.join(clone, f));
  git('init', '--quiet');
  // Byte for byte on Windows too, where Git may change line endings.
  git('config', 'core.autocrlf', 'false');
  const release = (tag: string) => {
    git('add', '-A');
    git('commit', '--quiet', '-m', tag);
    git('tag', '-a', tag, '-m', tag);
  };
  const edit = async (file: string, from: string, to: string) => {
    const text = await readFile(path.join(clone, file), 'utf8');
    expect(text).toContain(from);
    await writeFile(path.join(clone, file), text.replace(from, to));
  };
  release('v1.0.0');
  await edit('scripts/build-word-panel.ts', DEFAULT_BASE, 'https://elsewhere.test/panel/');
  release('v1.0.1-elsewhere');
  git('reset', '--quiet', '--hard', 'v1.0.0');
  await writeFile(path.join(clone, 'panels/word/taskpane.css'), '/* not released */');
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

/** The installed packages these need, found as npm lays them out: at the top, or inside the one that needs them. */
async function packages(names: string[]): Promise<string[]> {
  const lock = (JSON.parse(await readFile(path.join(ROOT, 'package-lock.json'), 'utf8')) as { packages: Record<string, { dependencies?: object; optionalDependencies?: object }> }).packages;
  const found = new Set<string>();
  const add = (name: string, from: string): void => {
    const inside = `${from}/node_modules/${name}`;
    const at = lock[inside] ? inside : `node_modules/${name}`;
    if (!lock[at] || found.has(at) || !existsSync(path.join(ROOT, at))) return;
    found.add(at);
    for (const d of Object.keys({ ...lock[at].dependencies, ...lock[at].optionalDependencies })) add(d, at);
  };
  for (const n of names) add(n, '');
  return [...found];
}

/** The packages of the build from this checkout, and a validator that says yes. */
const steps = {
  // Copied, not linked: the build finds each licence by its path under node_modules.
  install: async (worktree: string) => {
    for (const p of await packages(['tsx', 'esbuild', 'jszip', '@xmldom/xmldom', 'zod'])) await cp(path.join(ROOT, p), path.join(worktree, p), { recursive: true });
  },
  validate: () => Promise.resolve(),
};
const copy = (folder: string, tag = 'v1.0.0', more: Partial<typeof steps> = {}) => copyWordPanel({ tag, folder, repo: clone, steps: { ...steps, ...more } });
/** Nothing is left of the throwaway worktree, and the clone is as it was. */
const cleanedUp = () => {
  expect(git('worktree', 'list').trim().split('\n')).toHaveLength(1);
  expect(git('status', '--porcelain').trim()).toBe('M panels/word/taskpane.css');
};

describe('copying a release to a folder', () => {
  it('copies what the tag builds, not what is in the working folder, over an earlier build or into a new folder', async () => {
    const folder = path.join(dir, 'site', 'draftsman', 'word-panel');
    let validated = '';
    const r = await copy(folder, 'v1.0.0', { validate: async (...args: unknown[]) => void (validated = await readFile(args[0] as string, 'utf8')) });
    expect(r.files).toEqual(PANEL_FILES);
    expect(await list(folder)).toEqual(PANEL_FILES);
    for (const f of PANEL_FILES) expect((await readFile(path.join(folder, f))).equals(await readFile(path.join(good, f))), f).toBe(true);
    expect(validated).toBe(await readFile(path.join(folder, 'manifest.xml'), 'utf8'));

    await writeFile(path.join(folder, 'taskpane.js'), 'an older build');
    await rm(path.join(folder, 'LICENSE.txt'));
    await copy(folder);
    expect(await list(folder)).toEqual(PANEL_FILES);
    expect(await readFile(path.join(folder, 'taskpane.js'), 'utf8')).not.toBe('an older build');
    cleanedUp();
  }, 60_000);

  it('refuses a folder with anything else in it, before it builds, and leaves it alone', async () => {
    const never = { install: () => Promise.reject(new Error('it started to build')) };
    const make = async (name: string, files: Record<string, string>) => {
      const folder = path.join(dir, name);
      await mkdir(folder);
      for (const [f, text] of Object.entries(files)) {
        await mkdir(path.dirname(path.join(folder, f)), { recursive: true });
        await writeFile(path.join(folder, f), text);
      }
      return folder;
    };
    const manifest = await readFile(path.join(good, 'manifest.xml'), 'utf8');
    for (const [name, files, why] of [
      ['other', { 'index.html': 'a page' }, /index\.html/],
      ['mixed', { 'manifest.xml': manifest, 'assets/photo.png': 'mine' }, /assets\/photo\.png/],
      ['nested', { 'manifest.xml': manifest, 'old/taskpane.js': 'mine' }, /old/],
      ['repo', { 'manifest.xml': manifest, '.git/HEAD': 'ref' }, /\.git/],
      ['no-manifest', { 'taskpane.html': 'mine' }, /no manifest of this panel/],
      ['other-manifest', { 'manifest.xml': '<OfficeApp><Id>1</Id></OfficeApp>' }, /no manifest of this panel/],
    ] as const) {
      const folder = await make(name, files);
      await expect(copy(folder, 'v1.0.0', never), name).rejects.toThrow(why);
      expect(await list(folder)).toEqual(Object.keys(files).sort());
    }
    await expect(copy(path.join(dir, 'other', 'index.html'), 'v1.0.0', never)).rejects.toThrow(/is a file/);
    cleanedUp();
  });

  it('refuses a tag that isn’t there, a branch too', async () => {
    const folder = path.join(dir, 'never');
    for (const tag of ['v9.9.9', 'HEAD', git('branch', '--show-current').trim(), '--all', '']) await expect(copy(folder, tag), tag).rejects.toThrow(/There is no tag/);
    await expect(list(folder)).rejects.toThrow(/ENOENT/);
  });

  it('copies nothing when the addresses are others, the validator says no, or a step fails, and cleans up', async () => {
    const folder = path.join(dir, 'kept');
    await cp(good, folder, { recursive: true });
    await writeFile(path.join(folder, 'taskpane.js'), 'the build before');
    await expect(copy(folder, 'v1.0.1-elsewhere')).rejects.toThrow(/aren't under https:\/\/owensappliedthinking\.com.*elsewhere\.test/s);
    await expect(copy(folder, 'v1.0.0', { validate: () => Promise.reject(new Error('The manifest is not valid.')) })).rejects.toThrow(/not valid/);
    await expect(copy(folder, 'v1.0.0', { install: () => Promise.reject(new Error('npm is down')) })).rejects.toThrow(/npm is down/);
    expect(await readFile(path.join(folder, 'taskpane.js'), 'utf8')).toBe('the build before');
    cleanedUp();
  }, 60_000);

  it('uses the version of the validator that CI runs', async () => {
    expect(await readFile(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')).toContain(`npx --yes ${VALIDATOR} validate`);
  });
});

describe('checking what a server has', () => {
  const MIME: Record<string, string> = { '.xml': 'application/xml', '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'application/javascript', '.png': 'image/png', '.txt': 'text/plain' };
  let server: Server;
  let root: string;
  let types: Record<string, string>;
  let asked: string[];
  let at: string;
  beforeAll(async () => {
    server = createServer((req, res) => {
      asked.push(`${req.method} ${req.url}`);
      const file = req.url!.replace('/draftsman/word-panel/', '');
      readFile(path.join(root, file)).then(
        (body) => res.writeHead(200, { 'content-type': types[file] ?? MIME[path.extname(file)]! }).end(body),
        () => res.writeHead(404, { 'content-type': 'text/html' }).end('<p>Not found</p>'),
      );
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/draftsman/word-panel/manifest.xml`;
  });
  afterAll(() => new Promise((done) => server.close(done)));

  const serve = async (name: string, change: (folder: string) => Promise<unknown> = () => Promise.resolve(), t: Record<string, string> = {}) => {
    root = path.join(dir, `served-${name}`);
    await cp(good, root, { recursive: true });
    await change(root);
    types = t;
    asked = [];
  };
  const check = (o: { sameAs?: string } = { sameAs: good }) => checkWordPanel(at, { builtFor: DEFAULT_BASE, ...o });
  const problems = (r: Awaited<ReturnType<typeof check>>) => r.results.filter((f) => f.problem).map((f) => [f.file, f.status, f.problem]);

  it('a good copy passes, each file asked for once and only read', async () => {
    await serve('good');
    const r = await check();
    expect(problems(r)).toEqual([]);
    expect(r).toMatchObject({ ok: true, version: '1.0.0.0', links: ['https://github.com/owencorpening/Draftsman'] });
    expect(r.results.map((f) => f.file).sort()).toEqual(PANEL_FILES);
    expect(asked.sort()).toEqual(PANEL_FILES.map((f) => `GET /draftsman/word-panel/${f}`));
  });

  it('a missing file fails, one only the manifest or only the layout names too', async () => {
    for (const file of ['assets/icon-80.png', 'taskpane.js', 'LICENSE.txt']) {
      await serve(`missing-${path.basename(file)}`, (f) => rm(path.join(f, file)));
      expect(problems(await check({}))).toEqual([[file, 404, 'answers 404, not 200']]);
    }
    await serve('no-manifest', (f) => rm(path.join(f, 'manifest.xml')));
    expect(problems(await check({}))).toEqual([['manifest.xml', 404, 'answers 404, not 200']]);
  });

  it('a wrong type fails', async () => {
    await serve('type', undefined, { 'taskpane.js': 'text/plain', 'manifest.xml': 'text/html' });
    expect(problems(await check())).toEqual([['manifest.xml', 200, 'should be application/xml or text/xml'], ['taskpane.js', 200, 'should be text/javascript or application/javascript']]);
  });

  it('an old build fails when it is compared with the new one', async () => {
    await serve('old', (f) => writeFile(path.join(f, 'taskpane.js'), 'older'));
    expect((await check({})).ok).toBe(true); // nothing to tell it by
    const r = await check();
    expect(r.ok).toBe(false);
    expect(problems(r)).toEqual([['taskpane.js', 200, 'differs from the build: an old one, or still in a cache']]);
  });

  it('a manifest that sends Word elsewhere, an empty one or a web page fails', async () => {
    await serve('elsewhere');
    const r = await checkWordPanel(at);
    expect(r.ok).toBe(false);
    expect(problems(r).map((p) => p[0])).toEqual(readManifest(await readFile(path.join(good, 'manifest.xml'), 'utf8')).files);
    for (const text of ['<!doctype html><p>Hello', 'plain words', '']) {
      await serve(`not-a-manifest-${text.length}`, (f) => writeFile(path.join(f, 'manifest.xml'), text));
      expect(problems(await check({})).map((p) => p[0]), text).toEqual(['manifest.xml']);
    }
  });

  it('no server at all is a failure, and a wrong address an error', async () => {
    const r = await checkWordPanel('http://127.0.0.1:1/manifest.xml');
    expect(r.ok).toBe(false);
    expect(r.results[0]).toMatchObject({ file: 'manifest.xml', status: 0, problem: expect.stringMatching(/^no answer/) as string });
    for (const a of ['manifest.xml', 'ftp://example.test/manifest.xml', 'https://example.test/panel/', 'http://example.test/manifest.xml']) await expect(checkWordPanel(a), a).rejects.toThrow();
    await expect(checkWordPanel(at, { sameAs: path.join(dir, 'clone') })).rejects.toThrow(/no build of the panel/);
  });

  it('as a command, ends with PASS or FAIL and an exit code', async () => {
    // Not execFileSync: this process is the server.
    const command = (...args: string[]) =>
      new Promise<[number | null, string]>((done) => {
        const p = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(ROOT, 'scripts', 'check-word-panel.ts'), ...args]);
        let out = '';
        for (const s of [p.stdout, p.stderr]) s.on('data', (d: Buffer) => (out += d.toString()));
        p.on('close', (code) => done([code, out.trim()]));
      });
    await serve('command');
    const [code, out] = await command(at, '--for', DEFAULT_BASE, '--same-as', good);
    expect(out.split('\n').at(-1)).toBe('PASS: all 13 files are there, panel version 1.0.0.0. Each is the same as in the build.');
    expect(code).toBe(0);
    await rm(path.join(root, 'taskpane.css'));
    const [bad, said] = await command(at, '--for', DEFAULT_BASE);
    expect(said).toMatch(/^FAIL {2}404 {2}taskpane\.css .*\n(?:.*\n)*FAIL: 1 of 13 files\./m);
    expect(bad).toBe(1);
  }, 60_000);
});

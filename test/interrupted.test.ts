// A job can be cut off at any moment, and the same article can be open in two
// AI apps. These start the real server, kill it at each step that changes the
// disk, and check that the article is the old one or the new one, and that the
// next server can review it, undo in it and do the job again.

import { existsSync } from 'node:fs';
import { chmod, cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { describe, expect, it } from 'vitest';

import { Articles } from '../src/articles.js';
import { Changes } from '../src/changes.js';
import { replaceFile, SavedFiles, withLock } from '../src/safe-write.js';
import { createServer } from '../src/server.js';
import { tsx } from './commands.js';

const PNG = await readFile('test/fixtures/sample-table.png');
const MARKDOWN = ['# Water', '', 'The river is low.', '', '![a water tower](draftsman:pending)', '', 'More text.', ''].join('\n');
const temp = async (name: string) => realpath(await mkdtemp(path.join(os.tmpdir(), name)));

interface Folder {
  root: string;
  dir: string;
  cacheDir: string;
  file: string;
}

/** A writing folder with an article and a picture of the user's own, and its cache beside it. */
async function folderWith(file: 'article.md' | 'article.docx'): Promise<Folder> {
  const root = await temp('draftsman-stop-');
  const dir = path.join(root, 'posts');
  await mkdir(path.join(dir, 'pictures'), { recursive: true });
  await mkdir(path.join(dir, '.draftsman'));
  await writeFile(path.join(dir, '.draftsman', 'config.json'), JSON.stringify({ sources: { pixabay: false, wikimedia: false, local: { folder: 'pictures' } } }));
  await writeFile(path.join(dir, 'pictures', 'tower.png'), PNG);
  await writeFile(path.join(dir, 'pictures', 'tower.json'), JSON.stringify({ license: 'cc0', title: 'Water tower', creator: 'Sam Lee' }));
  if (file === 'article.md') await writeFile(path.join(dir, file), MARKDOWN);
  else await cp('demo/article.docx', path.join(dir, file));
  return { root, dir, cacheDir: path.join(root, 'cache'), file };
}

interface Answer {
  isError: boolean;
  text: string;
  out: Record<string, unknown>;
}

async function callTool(client: Client, name: string, args: Record<string, unknown>): Promise<Answer> {
  const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: { text: string }[]; structuredContent?: Record<string, unknown> };
  return { isError: !!r.isError, text: r.content.map((c) => c.text).join('\n'), out: r.structuredContent ?? {} };
}

/** What comes before place_image in every session: the search and the license check. */
async function pickPicture(call: (name: string, args: Record<string, unknown>) => Promise<Answer>): Promise<void> {
  const found = await call('search_images', { query: 'tower' });
  expect(found.text).toContain('local:tower.png');
  expect((await call('check_license', { ref: 'local:tower.png' })).isError).toBe(false);
}

/** A server in this process: the one the user has after the stop. One for each folder, since each takes memory for good. */
const servers = new Map<string, ReturnType<typeof newServer>>();
function serverIn(f: Folder) {
  const s = servers.get(f.root) ?? newServer(f);
  servers.set(f.root, s);
  return s;
}

async function newServer(f: Folder) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer({ cwd: f.dir, cacheDir: f.cacheDir, env: {}, keys: async () => undefined, log: () => undefined, http: async () => ({ status: 404, contentType: '', body: Buffer.alloc(0) }) }).connect(b);
  const client = new Client({ name: 'interrupted', version: '0.0.0' });
  await client.connect(a);
  return {
    pick: () => pickPicture((name, args) => callTool(client, name, args)), call: (name: string, args: Record<string, unknown> = {}) => callTool(client, name, { path: f.file, ...args }),
    close: () => client.close(),
  };
}

/** A server of its own process, which can be told to stop at a step. */
async function serverToStop(f: Folder, diskFull = false) {
  const own = await temp('draftsman-steps-');
  const [log, at] = [path.join(own, 'steps.log'), path.join(own, 'stop-at')];
  const [command, [flag, loader, server]] = tsx(path.resolve('src/server.ts')) as [string, [string, string, string]];
  const env = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined && !e[0].startsWith('DRAFTSMAN_')));
  const client = new Client({ name: 'interrupted', version: '0.0.0' });
  await client.connect(
    new StdioClientTransport({
      command,
      args: [flag, loader, '--import', pathToFileURL(path.resolve('test/stop-at.ts')).href, server],
      cwd: f.dir,
      stderr: 'ignore',
      env: { ...env, DRAFTSMAN_CACHE_DIR: f.cacheDir, STEPS_FOLDER: f.root, STEPS_LOG: log, STOP_AT: at, ...(diskFull ? { DISK_FULL: '1' } : {}) },
    }),
  );
  await pickPicture((name, args) => callTool(client, name, args));
  return {
    /** Makes a call that stops at a step (0: none). Gives the steps it came to, and its answer if it lived. */
    async call(name: string, args: Record<string, unknown>, stopAt = 0): Promise<{ steps: string[]; answer?: Answer }> {
      await writeFile(at, String(stopAt));
      await writeFile(log, '');
      const answer = await callTool(client, name, { path: f.file, ...args }).catch(() => undefined);
      return { steps: (await readFile(log, 'utf8')).split('\n').filter(Boolean), ...(answer ? { answer } : {}) };
    },
    close: () => client.close().catch(() => undefined),
  };
}

async function callStopped(f: Folder, name: string, args: Record<string, unknown>, stopAt = 0) {
  const s = await serverToStop(f);
  const r = await s.call(name, args, stopAt);
  await s.close();
  return r;
}

const view = async (f: Folder) => (await new Articles(f.dir).open(f.file)).text;
const leftovers = async (f: Folder) => (await readdir(f.root, { recursive: true })).filter((n) => /\.tmp$|\.lock$/.test(n));

/**
 * Runs `job` for each step, two at a time, each time in a folder `make` made, put back as it was. Only two, because
 * each starts a server: more ran a laptop out of memory.
 */
async function each<T extends { f: Folder }>(steps: number[], make: () => Promise<T>, job: (n: number, made: T) => Promise<void>): Promise<void> {
  const left = [...steps];
  await Promise.all([1, 2].map(async () => {
    const made = await make();
    const copy = path.join(await temp('draftsman-copy-'), 'root');
    await cp(made.f.root, copy, { recursive: true });
    for (let n = left.shift(); n !== undefined; n = left.shift()) {
      await job(n, made);
      for (const name of await readdir(made.f.root)) await rm(path.join(made.f.root, name), { recursive: true, force: true, maxRetries: 5 });
      await cp(copy, made.f.root, { recursive: true });
    }
  }));
}

/** The article with one change in it already, so there is always something to undo. */
async function started(file: 'article.md' | 'article.docx') {
  const f = await folderWith(file);
  const original = await view(f);
  const s = await serverIn(f);
  const first = await s.call('apply_change', { startLine: 1, endLine: 1, original: original.split('\n')[0]!, replacement: '# Water, again' });
  expect(first.isError, first.text).toBe(false);
  const slots = await s.call('find_slots');
  const line = (slots.out['slots'] as { line: number }[])[0]!.line;
  return { f, original, before: await view(f), place: { line, ref: 'local:tower.png', alt: 'A water tower at sunrise' } };
}

/** The numbers of the steps a pattern names. */
const numbered = (steps: string[], which: RegExp) => steps.flatMap((s, n) => (which.test(s) ? [n + 1] : []));
/** Windows starts a process slowly, and only writing and moving differ there. */
const STEPS = process.platform === 'win32' ? /^(?:write|rename)/ : /./;

const KINDS = ['article.md', 'article.docx'] as const;

describe.each(KINDS)('a job stopped at each step, in %s', (file) => {
  it('place_image leaves the old article or the new one, and undo and review still work', { timeout: 600_000 }, async () => {
    const whole = await started(file);
    const { steps, answer } = await callStopped(whole.f, 'place_image', whole.place);
    expect(answer?.isError, answer?.text).toBe(false);
    const after = await view(whole.f);
    // The steps are the ones meant: the picture, its record, the history, then the article.
    const at = (re: RegExp) => steps.findIndex((s) => re.test(s));
    const picture = at(/^rename posts\/images\/[^/]+\.png$/);
    const record = at(/^rename posts\/images\/[^/]+\.provenance\.json$/);
    const history = at(/^rename cache\/changes\//);
    const article = steps.indexOf(`rename posts/${file}`);
    expect(picture).toBeGreaterThanOrEqual(0);
    expect(record).toBeGreaterThan(picture);
    expect(history).toBeGreaterThan(record);
    expect(article).toBeGreaterThan(history);

    const seen = { old: 0, new: 0 };
    await each(numbered(steps, STEPS), () => started(file), async (n, { f, original, before, place }) => {
      const where = `stopped at step ${n}, ${steps[n - 1]}`;
      const stopped = await callStopped(f, 'place_image', place, n);
      expect(stopped.steps, where).toHaveLength(n);
      const now = await view(f);
      const isNew = now === after;
      if (!isNew) expect(now, where).toBe(before);
      seen[isNew ? 'new' : 'old']++;

      const s = await serverIn(f);
      const review = await s.call('review_article');
      expect(review.isError, `${where}: ${review.text}`).toBe(false);
      if (isNew) {
        const undone = await s.call('undo_change');
        expect(undone.isError, `${where}: ${undone.text}`).toBe(false);
        expect(undone.out['tool'], where).toBe('place_image');
        expect(await view(f), where).toBe(before);
      }
      if (file === 'article.docx' && !/^(?:write|rename)/.test(steps[n - 1]!)) {
        // A Word edit takes half a second, so the rest only where a file was being written.
        const undone = await s.call('undo_change');
        expect(undone.isError, `${where}: ${undone.text}`).toBe(false);
        expect(await view(f), where).toBe(original);
        return;
      }
      // The job can be done again, and both changes taken back.
      await s.pick();
      const again = await s.call('place_image', place);
      expect(again.isError, `${where}: ${again.text}`).toBe(false);
      for (const text of [before, original]) {
        const undone = await s.call('undo_change');
        expect(undone.isError, `${where}: ${undone.text}`).toBe(false);
        expect(await view(f), where).toBe(text);
      }
      expect((await s.call('undo_change')).text, where).toContain('no change to undo');
      expect((await leftovers(f)).filter((l) => l.includes(file)), where).toEqual([]);
    });
    expect(seen.old).toBeGreaterThan(0);
    expect(seen.new).toBeGreaterThan(0);
  });

  it('undo_change does too', { timeout: 600_000 }, async () => {
    const whole = await started(file);
    const { steps, answer } = await callStopped(whole.f, 'undo_change', {});
    expect(answer?.isError, answer?.text).toBe(false);
    expect(await view(whole.f)).toBe(whole.original);
    // Word differs from markdown only in how the article is written.
    await each(numbered(steps, file === 'article.md' ? STEPS : /^rename/), () => started(file), async (n, { f, original, before }) => {
      const where = `stopped at step ${n}, ${steps[n - 1]}`;
      await callStopped(f, 'undo_change', {}, n);
      const now = await view(f);
      expect([original, before], where).toContain(now);
      const s = await serverIn(f);
      const undone = await s.call('undo_change');
      if (now === before) expect(undone.isError, `${where}: ${undone.text}`).toBe(false);
      else expect(undone.text, where).toContain('no change to undo');
      expect(await view(f), where).toBe(original);
    });
  });

  it('a full disk gives a plain message and leaves the folder as it was', { timeout: 120_000 }, async () => {
    const whole = await started(file);
    const { steps } = await callStopped(whole.f, 'place_image', whole.place);
    const writes = numbered(steps.slice(0, steps.indexOf(`rename posts/${file}`)), /^write/);
    expect(writes.length).toBeGreaterThan(3);

    // All in one folder: each failure has to leave it ready for the next.
    const { f, original, before, place } = await started(file);
    const bytes = await readFile(path.join(f.dir, file));
    const full = await serverToStop(f, true);
    for (const n of writes) {
      const where = `full at step ${n}, ${steps[n - 1]}`;
      const { answer } = await full.call('place_image', place, n);
      expect(answer?.isError, where).toBe(true);
      expect(answer!.text, where).toMatch(/couldn’t be saved: the disk is full\. Free some space and try again\.$/);
      expect((await readFile(path.join(f.dir, file))).equals(bytes), where).toBe(true);
      expect(await readdir(path.join(f.dir, 'images')).catch(() => []), where).toEqual([]);
      expect(await leftovers(f), where).toEqual([]);
      const s = await serverIn(f);
      const undone = await s.call('undo_change');
      expect(undone.isError, `${where}: ${undone.text}`).toBe(false);
      expect(await view(f), where).toBe(original);
      const redone = await s.call('apply_change', { startLine: 1, endLine: 1, original: original.split('\n')[0]!, replacement: '# Water, again' });
      expect(redone.isError, `${where}: ${redone.text}`).toBe(false);
      await writeFile(path.join(f.dir, file), bytes);
      expect(await view(f), where).toBe(before);
    }
    await full.close();
  });

  // Windows has no read-only folders, and root may write anywhere.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('a folder or file that can only be read gives a plain message too', async () => {
    const { f, before, place } = await started(file);
    const s = await serverIn(f);
    await s.pick();
    const change = { startLine: 1, endLine: 1, original: '# Water, again', replacement: '# Rivers' };
    try {
      await chmod(f.dir, 0o555);
      for (const [tool, args] of [['place_image', place], ['apply_change', change], ['undo_change', {}]] as const) {
        const r = await s.call(tool, args);
        expect(r.isError, tool).toBe(true);
        expect(r.text, tool).toMatch(/couldn’t be saved: this computer doesn’t let Draftsman write there/);
      }
      expect(await view(f)).toBe(before);
      await chmod(f.dir, 0o755);
      await chmod(path.join(f.dir, file), 0o444);
      expect((await s.call('place_image', place)).text).toContain('doesn’t let Draftsman write there');
      expect(await readdir(path.join(f.dir, 'images'))).toEqual([]);
      expect(await view(f)).toBe(before);
    } finally {
      await chmod(f.dir, 0o755);
      await chmod(path.join(f.dir, file), 0o644);
    }
    // Nothing in the history got in the way: the change that is in can still be undone.
    expect((await s.call('undo_change')).isError).toBe(false);
  });

  it('two servers: the second is told the article changed, and no change is lost', { timeout: 60_000 }, async () => {
    const f = await folderWith(file);
    const first = (await view(f)).split('\n')[0]!;
    const four = await Promise.all([1, 2, 3, 4].map(() => newServer(f)));
    const answers = await Promise.all(four.map((s, i) => s.call('apply_change', { startLine: 1, endLine: 1, original: first, replacement: `# Title ${i + 1}` })));
    const won = answers.flatMap((a, i) => (a.isError ? [] : [i + 1]));
    expect(won).toHaveLength(1);
    for (const a of answers.filter((x) => x.isError)) expect(a.text).toMatch(/changed since it was read|don’t read as expected|no longer|now read/i);
    expect((await view(f)).split('\n')[0]).toBe(`# Title ${won[0]}`);
    // Their histories are one: any of them undoes the change that is in.
    expect((await four[won[0]! % 4]!.call('undo_change')).isError).toBe(false);
    expect((await view(f)).split('\n')[0]).toBe(first);
    await Promise.all(four.map((s) => s.close()));
  });
});

it('export_article stopped at a step can be done again', { timeout: 300_000 }, async () => {
  const f = await folderWith('article.md');
  const { steps, answer } = await callStopped(f, 'export_article', {});
  expect(answer?.isError, answer?.text).toBe(false);
  await each(numbered(steps, /^(?:write|rename|rm)/), async () => ({ f: await folderWith('article.md') }), async (n, { f: g }) => {
    const where = `stopped at step ${n}, ${steps[n - 1]}`;
    await callStopped(g, 'export_article', {}, n);
    const s = await serverIn(g);
    const again = await s.call('export_article');
    expect(again.isError, `${where}: ${again.text}`).toBe(false);
  });
});

describe('two servers on one article', () => {
  it('a change made between another’s reading and writing is never overwritten', async () => {
    for (const file of KINDS) {
      const f = await folderWith(file);
      const [a, b] = [new Articles(f.dir), new Articles(f.dir)];
      const [mine, theirs] = [await a.open(f.file), await b.open(f.file)];
      const title = mine.text.split('\n')[0]!;
      const results = await Promise.allSettled([a.write(mine, mine.text.replace(title, '# Mine')), b.write(theirs, theirs.text.replace(title, '# Theirs'))]);
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect((refused.reason as Error).message).toContain('changed since it was read');
      expect((await view(f)).split('\n')[0]).toBe(results[0]!.status === 'fulfilled' ? '# Mine' : '# Theirs');
    }
  });

  it('keeps every entry when both write histories at once', async () => {
    const f = await folderWith('article.md');
    const two = [new Changes({ cwd: f.dir, cacheDir: f.cacheDir }), new Changes({ cwd: f.dir, cacheDir: f.cacheDir })];
    const file = path.join(f.dir, f.file);
    await Promise.all(Array.from({ length: 20 }, (_, n) => two[n % 2]!.record(file, `x${n}\n`, `y${n}\n`, 'render_table')));
    expect((await two[0]!.list(file)).map((e) => e.replacement[0]).sort()).toEqual(Array.from({ length: 20 }, (_, n) => `y${n}`).sort());
  });
});

describe('replaceFile and withLock', () => {
  it('keeps a link a link, and the file’s permissions', async () => {
    const dir = await temp('draftsman-safe-');
    const file = path.join(dir, 'real.md');
    await writeFile(file, 'old');
    if (process.platform === 'win32') {
      await replaceFile(file, 'new');
    } else {
      await chmod(file, 0o640);
      await symlink(file, path.join(dir, 'link.md'));
      await replaceFile(path.join(dir, 'link.md'), 'new');
      expect((await lstat(path.join(dir, 'link.md'))).isSymbolicLink()).toBe(true);
      expect((await stat(file)).mode & 0o777).toBe(0o640);
    }
    expect(await readFile(file, 'utf8')).toBe('new');
  });

  it('putBack takes new files away, puts replaced ones back and leaves one that was the same', async () => {
    const dir = await temp('draftsman-safe-');
    await writeFile(path.join(dir, 'same'), 'same');
    await writeFile(path.join(dir, 'old'), 'old');
    const saved = new SavedFiles();
    await saved.write(path.join(dir, 'same'), 'same');
    await saved.write(path.join(dir, 'old'), 'new');
    await saved.write(path.join(dir, 'more', 'new'), 'new');
    await saved.putBack();
    expect(await readFile(path.join(dir, 'same'), 'utf8')).toBe('same');
    expect(await readFile(path.join(dir, 'old'), 'utf8')).toBe('old');
    expect(existsSync(path.join(dir, 'more', 'new'))).toBe(false);
  });

  it('one job at a time, and a lock left by a stopped process or by another computer long ago is no lock', async () => {
    const dir = await temp('draftsman-lock-');
    const file = path.join(dir, 'a.md');
    const lock = path.join(dir, '.a.md.draftsman.lock');
    await writeFile(file, '0');
    const add = () =>
      withLock(file, async () => {
        const n = Number(await readFile(file, 'utf8'));
        await new Promise((r) => setTimeout(r, 2));
        await writeFile(file, String(n + 1));
      });
    await writeFile(lock, JSON.stringify({ pid: 2 ** 30, host: os.hostname(), id: 'x' }));
    await Promise.all(Array.from({ length: 25 }, add));
    expect(await readFile(file, 'utf8')).toBe('25');

    await writeFile(lock, JSON.stringify({ pid: 1, host: 'another-computer', id: 'x' }));
    const long = new Date(Date.now() - 120_000);
    await utimes(lock, long, long);
    await add();
    expect(await readFile(file, 'utf8')).toBe('26');
    expect(existsSync(lock)).toBe(false);

    // Stopped while it was taking a lock away: both files are left.
    await writeFile(lock, JSON.stringify({ pid: 2 ** 30, host: os.hostname(), id: 'x' }));
    const turn = path.join(dir, '.a.md.taking.draftsman.lock');
    await writeFile(turn, '');
    await utimes(turn, long, long);
    await Promise.all(Array.from({ length: 5 }, add));
    expect(await readFile(file, 'utf8')).toBe('31');
    expect(existsSync(lock) || existsSync(turn)).toBe(false);
  });
});

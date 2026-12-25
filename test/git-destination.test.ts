// The git destination, against real git and bare repos in a temporary folder.
// Nothing here reaches a real remote: GitHub's address is given by a stand-in
// for the one git command that reports it, and its answers by a fake Http.

import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { Config } from '../src/config.js';
import { GitDestination, GitDestinationSettings, parseRemote, publicAddress, publicProvenance, type RunGit } from '../src/git-destination.js';
import type { Http } from '../src/http.js';

// The tests' git reads none of the settings of whoever runs them.
const ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};
const saved: Record<string, string | undefined> = {};
let base: string;
beforeAll(async () => {
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  base = await mkdtemp(path.join(tmpdir(), 'draftsman-git-'));
});
afterAll(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await rm(base, { recursive: true, force: true });
});

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const png = (text: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), Buffer.from(text)]);

/** Real git, except that the remote says it is on GitHub. */
const calls: string[][] = [];
const asGitHub =
  (address = 'git@github.com:kim/pictures.git'): RunGit =>
  (args, cwd, timeout) => {
    calls.push(args);
    if (args[0] === 'remote' && args[1] === 'get-url') return Promise.resolve({ ok: true, out: Buffer.from(address + '\n'), err: '' });
    return new Promise((resolve) =>
      execFile('git', args, { cwd, encoding: 'buffer', timeout, env: { ...process.env, GIT_LITERAL_PATHSPECS: '1' } }, (e, out, err) => resolve({ ok: !e, out, err: err.toString() })),
    );
  };

interface World {
  bare: string;
  clone: string;
  /** Finished images, as Draftsman leaves them beside an article. */
  image: (name: string, text?: string, more?: Record<string, unknown>) => Promise<string>;
  /** Serves the bare repo's files at GitHub's raw address, as a public repo does. */
  http: Http;
  asked: string[];
  destination: (o?: { settings?: Partial<GitDestinationSettings>; http?: Http; git?: RunGit }) => GitDestination;
}

let worlds = 0;
async function world(): Promise<World> {
  const dir = path.join(base, `w${++worlds}`);
  const bare = path.join(dir, 'remote.git');
  const clone = path.join(dir, 'clone');
  await mkdir(path.join(dir, 'article', 'images'), { recursive: true });
  git(dir, 'init', '--quiet', '--bare', '--initial-branch=main', bare);
  git(dir, 'clone', '--quiet', bare, clone);
  await writeFile(path.join(clone, 'README.md'), 'Pictures\n');
  git(clone, 'add', '.');
  git(clone, 'commit', '--quiet', '-m', 'First');
  git(clone, 'push', '--quiet', '-u', 'origin', 'HEAD:main');
  const asked: string[] = [];
  const http: Http = async (url) => {
    asked.push(url);
    const m = /^https:\/\/raw\.githubusercontent\.com\/kim\/pictures\/refs\/heads\/(.+?)\/(.+)$/.exec(url);
    if (!m) return { status: 404, contentType: 'text/plain', body: Buffer.from('no') };
    const body = execFileSync('git', ['cat-file', 'blob', `${m[1]}:${m[2]!.split('/').map(decodeURIComponent).join('/')}`], { cwd: bare });
    return { status: 200, contentType: 'image/png', body };
  };
  return {
    bare,
    clone,
    asked,
    http,
    image: async (name, text = name, more = {}) => {
      const file = path.join(dir, 'article', 'images', name);
      const bytes = png(text);
      await writeFile(file, bytes);
      const record = { draftsman: '0', article: { file: '../post.md', line: 3 }, image: { file: name, sha256: createHash('sha256').update(bytes).digest('hex') }, credit: 'Image by Kim', ...more };
      await writeFile(file.replace(/\.[^.]+$/, '.provenance.json'), JSON.stringify(record));
      return file;
    },
    destination: (o = {}) =>
      new GitDestination({ settings: GitDestinationSettings.parse({ clone, ...o.settings }), http: o.http ?? http, git: o.git ?? asGitHub(), sleep: async () => undefined }),
  };
}
const commits = (w: World) => Number(git(w.bare, 'rev-list', '--count', 'main'));
/** Everything a refusal must leave as it was: the last commit, the index, the files and the remote. */
const state = (w: World) => [git(w.clone, 'rev-parse', 'HEAD'), git(w.clone, 'status', '--porcelain=v1', '--untracked-files=all'), git(w.bare, 'for-each-ref')].join('\n');

describe('pushing an image', () => {
  it('commits the image and its provenance file, pushes them and gives an address that opens', async () => {
    const w = await world();
    const r = await w.destination().push(await w.image('harbour view.png'));
    expect(r).toEqual({
      image: 'images/harbour view.png',
      provenance: 'images/harbour view.provenance.json',
      remote: 'origin',
      branch: 'main',
      commit: git(w.clone, 'rev-parse', 'HEAD'),
      pushed: true,
      url: 'https://raw.githubusercontent.com/kim/pictures/refs/heads/main/images/harbour%20view.png',
      opens: true,
      notes: [],
    });
    expect(git(w.bare, 'rev-parse', 'main')).toBe(r.commit);
    expect(git(w.bare, 'show', '--name-only', '--format=', 'main').split('\n').sort()).toEqual(['images/harbour view.png', 'images/harbour view.provenance.json']);
    expect(JSON.parse(git(w.bare, 'show', 'main:images/harbour view.provenance.json'))).toMatchObject({ credit: 'Image by Kim', article: { file: 'post.md' } });
    expect(git(w.clone, 'status', '--porcelain')).toBe('');
  });

  it('makes no second commit for the same image, and none for the same image placed in another article', async () => {
    const w = await world();
    const file = await w.image('a.png');
    const first = await w.destination().push(file);
    const before = state(w);
    expect(await w.destination().push(file)).toEqual({ ...first, commit: null, pushed: false });
    await w.image('a.png', 'a.png', { article: { file: '../other.md', line: 9 } });
    expect(await w.destination().push(file)).toMatchObject({ commit: null, pushed: false, url: first.url });
    expect(state(w)).toBe(before);
  });

  it('gives a different image with a taken name a name of its own, the same one each time', async () => {
    const w = await world();
    await w.destination().push(await w.image('a.png', 'one'));
    const other = await w.image('a.png', 'two');
    const r = await w.destination().push(other);
    expect(r.image).toMatch(/^images\/a-[0-9a-f]{8}\.png$/);
    expect(await w.destination().push(other)).toMatchObject({ image: r.image, commit: null });
    expect(readFileSync(path.join(w.clone, 'images/a.png'))).toEqual(png('one'));
  });

  it('never overwrites a file of the user’s that git doesn’t have yet', async () => {
    const w = await world();
    await mkdir(path.join(w.clone, 'images'));
    await writeFile(path.join(w.clone, 'images/a.png'), 'mine');
    expect((await w.destination().push(await w.image('a.png'))).image).toMatch(/a-[0-9a-f]{8}\.png$/);
    expect(await readFile(path.join(w.clone, 'images/a.png'), 'utf8')).toBe('mine');
  });

  it('leaves the user’s other changes as they were: staged, unstaged and untracked', async () => {
    const w = await world();
    await writeFile(path.join(w.clone, 'staged.txt'), 'staged');
    git(w.clone, 'add', 'staged.txt');
    await writeFile(path.join(w.clone, 'README.md'), 'Edited\n');
    await writeFile(path.join(w.clone, 'new.txt'), 'new');
    const before = git(w.clone, 'status', '--porcelain');
    await w.destination().push(await w.image('a.png'));
    expect(git(w.clone, 'status', '--porcelain')).toBe(before);
    expect(git(w.bare, 'ls-tree', '-r', '--name-only', 'main').split('\n')).toEqual(['README.md', 'images/a.png', 'images/a.provenance.json']);
  });

  it('passes names as arguments, never to a shell or as a pattern or an option', async () => {
    const w = await world();
    const names = ['$(touch pwned).png', '; touch pwned;.png', '--force.png', ...(process.platform === 'win32' ? [] : [':(top)*.png']), "it's `x` é.png"];
    await writeFile(path.join(w.clone, 'mine.png'), 'mine');
    for (const n of names) expect(await w.destination({ settings: { folder: '.' } }).push(await w.image(n))).toMatchObject({ image: n, opens: true });
    expect(existsSync(path.join(w.clone, 'pwned')) || existsSync('pwned')).toBe(false);
    expect(git(w.clone, 'status', '--porcelain')).toBe('?? mine.png');
  });

  it('pushes to the upstream branch, whatever the local one is called, and no tags', async () => {
    const w = await world();
    git(w.clone, 'push', '--quiet', 'origin', 'HEAD:refs/heads/art/2026');
    git(w.clone, 'fetch', '--quiet');
    git(w.clone, 'switch', '--quiet', '-c', 'local', '--track', 'origin/art/2026');
    git(w.clone, 'config', 'push.followTags', 'true');
    git(w.clone, 'tag', '-a', 'mine', '-m', 'mine');
    const main = git(w.bare, 'rev-parse', 'main');
    // The fake raw address can't tell where a branch with a slash ends, so any answer will do here.
    const r = await w.destination({ http: async () => ({ status: 200, contentType: 'image/png', body: png('a.png') }) }).push(await w.image('a.png'));
    expect(r).toMatchObject({ branch: 'art/2026', opens: true, url: 'https://raw.githubusercontent.com/kim/pictures/refs/heads/art/2026/images/a.png' });
    expect(git(w.bare, 'rev-parse', 'art/2026')).toBe(r.commit);
    expect(git(w.bare, 'rev-parse', 'main')).toBe(main);
    expect(git(w.bare, 'tag')).toBe('');
  });

  it('takes several images at once, one after the other', async () => {
    const w = await world();
    const files = await Promise.all(['a.png', 'b.png', 'c.png'].map((n) => w.image(n)));
    const d = w.destination();
    const all = await Promise.all(files.map((f) => d.push(f)));
    expect(all.every((r) => r.commit && r.opens)).toBe(true);
    expect(commits(w)).toBe(4);
  });
});

describe('refusals change nothing', () => {
  async function refused(w: World, message: RegExp, o: Parameters<World['destination']>[0] = {}): Promise<void> {
    const file = await w.image('a.png');
    const before = state(w);
    await expect(w.destination(o).push(file)).rejects.toThrow(message);
    expect(state(w)).toBe(before);
    expect(existsSync(path.join(w.clone, 'images/a.png'))).toBe(false);
  }

  async function diverge(w: World): Promise<void> {
    git(w.clone, 'switch', '--quiet', '-c', 'side');
    await writeFile(path.join(w.clone, 'README.md'), 'Side\n');
    git(w.clone, 'commit', '--quiet', '-am', 'Side');
    git(w.clone, 'switch', '--quiet', 'main');
    await writeFile(path.join(w.clone, 'README.md'), 'Main\n');
    git(w.clone, 'commit', '--quiet', '-am', 'Main');
    git(w.clone, 'push', '--quiet');
  }

  it('in the middle of a merge', async () => {
    const w = await world();
    await diverge(w);
    expect(() => git(w.clone, 'merge', 'side')).toThrow();
    await refused(w, /in the middle of a merge.*Nothing was changed/);
  });

  it('in the middle of a rebase', async () => {
    const w = await world();
    await diverge(w);
    expect(() => git(w.clone, 'rebase', 'side')).toThrow();
    await refused(w, /in the middle of a rebase/);
  });

  it('on a detached HEAD', async () => {
    const w = await world();
    git(w.clone, 'switch', '--quiet', '--detach');
    await refused(w, /detached HEAD/);
  });

  it('with no remote, or several and none chosen', async () => {
    const w = await world();
    git(w.clone, 'remote', 'remove', 'origin');
    await refused(w, /no remote/);
    git(w.clone, 'remote', 'add', 'one', w.bare);
    git(w.clone, 'remote', 'add', 'two', w.bare);
    await refused(w, /2 remotes/);
  });

  it('when the remote can’t be reached, without showing the sign-in in its address', async () => {
    const w = await world();
    git(w.clone, 'remote', 'set-url', 'origin', 'https://kim:hunter2@127.0.0.1:9/pictures.git');
    const file = await w.image('a.png');
    const e = await w.destination().push(file).catch((x: Error) => x.message);
    expect(e).toMatch(/can’t be reached\. Git said.*Nothing was changed/);
    expect(e).not.toMatch(/hunter2/);
  });

  it('when the branch isn’t on the remote, or the remote is ahead', async () => {
    const w = await world();
    git(w.clone, 'switch', '--quiet', '-c', 'fresh');
    await refused(w, /no branch fresh yet/);
    git(w.clone, 'switch', '--quiet', 'main');
    const other = path.join(w.clone, '..', 'other');
    git(w.clone, 'clone', '--quiet', w.bare, other);
    git(other, 'commit', '--quiet', '--allow-empty', '-m', 'Elsewhere');
    git(other, 'push', '--quiet');
    await refused(w, /has commits your clone doesn’t.*git pull/);
  });

  it('when the push would publish the user’s own commits too', async () => {
    const w = await world();
    git(w.clone, 'commit', '--quiet', '--allow-empty', '-m', 'Not ready');
    await refused(w, /1 commit of your own that isn’t on origin yet/);
  });

  it('for a folder that isn’t a clone, or is inside one', async () => {
    const w = await world();
    await mkdir(path.join(w.clone, 'sub'));
    await refused(w, /inside another git repo/, { settings: { clone: path.join(w.clone, 'sub') } });
    await refused(w, /isn’t a git clone/, { settings: { clone: path.join(base) } });
    await refused(w, /no folder at/, { settings: { clone: path.join(base, 'nowhere') } });
    await refused(w, /isn’t a full path/, { settings: { clone: 'clone' } });
  });

  it('for a folder setting that leaves the clone, even through a link', async () => {
    const w = await world();
    for (const folder of ['../out', 'images/../../out', '/etc', '.git/hooks', 'C:\\x']) await refused(w, /isn’t inside the clone/, { settings: { folder } });
    await symlink(base, path.join(w.clone, 'link'));
    await refused(w, /isn’t inside the clone/, { settings: { folder: 'link/out' } });
  });

  it('for a folder git ignores or keeps in LFS', async () => {
    const w = await world();
    await writeFile(path.join(w.clone, '.gitignore'), 'images/\n');
    await refused(w, /ignored by one of your \.gitignore files.*nothing was pushed/);
    await rm(path.join(w.clone, '.gitignore'));
    await writeFile(path.join(w.clone, '.gitattributes'), '*.png filter=lfs\n');
    await refused(w, /Git LFS/);
  });

  it('for an image with no provenance file, or another image’s', async () => {
    const w = await world();
    const file = await w.image('a.png');
    await writeFile(file, png('changed since'));
    await expect(w.destination().push(file)).rejects.toThrow(/isn’t the image its provenance file describes/);
    await rm(file.replace('.png', '.provenance.json'));
    await expect(w.destination().push(file)).rejects.toThrow(/no readable provenance file/);
  });

  it('for a host whose public address isn’t known', async () => {
    const w = await world();
    await refused(w, /isn’t on github\.com.*publicUrl/, { git: asGitHub('git@git.example.org:kim/pictures.git') });
  });

  it('when a hook refuses the commit, and takes its files out again', async () => {
    const w = await world();
    const hook = path.join(w.clone, '.git/hooks/pre-commit');
    await writeFile(hook, '#!/bin/sh\necho "no pictures on Fridays" >&2\nexit 1\n');
    await chmod(hook, 0o755);
    await refused(w, /no pictures on Fridays.*nothing was pushed/);
    expect(readdirSync(w.clone).sort()).toEqual(['.git', 'README.md']);
  });
});

describe('a push that fails', () => {
  it('says what state things are in, and the next try pushes the same commit', async () => {
    const w = await world();
    const hook = path.join(w.bare, 'hooks/pre-receive');
    await writeFile(hook, '#!/bin/sh\necho "protected branch" >&2\nexit 1\n');
    await chmod(hook, 0o755);
    const file = await w.image('a.png');
    const e = await w.destination().push(file).catch((x: Error) => x.message);
    const head = git(w.clone, 'rev-parse', 'HEAD');
    expect(e).toMatch(/push was rejected.*protected branch.*isn’t on origin\. Nothing was forced/);
    expect(e).toContain(`${head.slice(0, 7)} on main, images/a.png`);
    expect(commits(w)).toBe(1);

    await rm(hook);
    expect(await w.destination().push(file)).toMatchObject({ commit: null, pushed: true, opens: true });
    expect(git(w.bare, 'rev-parse', 'main')).toBe(head);
  });

  it('because someone else pushed in between: nothing of theirs is lost', async () => {
    const w = await world();
    const other = path.join(w.clone, '..', 'other');
    git(w.clone, 'clone', '--quiet', w.bare, other);
    const real = asGitHub();
    const racing: RunGit = async (args, cwd, t) => {
      if (args[0] === 'push') {
        git(other, 'commit', '--quiet', '--allow-empty', '-m', 'Elsewhere');
        git(other, 'push', '--quiet');
      }
      return real(args, cwd, t);
    };
    const file = await w.image('a.png');
    await expect(w.destination({ git: racing }).push(file)).rejects.toThrow(/got new commits meanwhile.*Nothing was forced.*git pull and git push/);
    expect(git(w.bare, 'rev-parse', 'main')).toBe(git(other, 'rev-parse', 'HEAD'));
    git(w.clone, 'pull', '--quiet', '--no-rebase', '--no-edit');
    git(w.clone, 'push', '--quiet');
    expect(await w.destination().push(file)).toMatchObject({ commit: null, pushed: false, opens: true });
  });

  it('counts as done when the commit arrived and only the answer was lost', async () => {
    const w = await world();
    const real = asGitHub();
    const deaf: RunGit = async (args, cwd, t) => {
      const r = await real(args, cwd, t);
      return args[0] === 'push' ? { ...r, ok: false, timedOut: true } : r;
    };
    expect(await w.destination({ git: deaf }).push(await w.image('a.png'))).toMatchObject({ pushed: true, opens: true });
  });

  it('never forces a push or rewrites history, in any of these tests', () => {
    expect(calls.length).toBeGreaterThan(100);
    const banned = calls.filter((a) => a.some((x, i) => i < a.indexOf('--') && /^(-f|--force.*|--amend|--hard|--mirror)$/.test(x)) || a.some((x) => x.startsWith('+')) || ['rebase', 'filter-branch', 'stash', 'checkout', 'switch', 'merge', 'pull', 'config'].includes(a[0]!) && !(a[0] === 'config' && a[1] === '--get'));
    expect(banned).toEqual([]);
  });
});

describe('the public address', () => {
  it('says when the repo is private', async () => {
    const w = await world();
    const none: Http = async () => ({ status: 404, contentType: 'text/plain', body: Buffer.from('404') });
    const r = await w.destination({ http: none }).push(await w.image('a.png'));
    expect(r).toMatchObject({ opens: false, pushed: true, notes: [expect.stringMatching(/kim\/pictures is private/)] });
  });

  it('waits for a slow host, and says so when the address never shows the image', async () => {
    const w = await world();
    let n = 0;
    const slow: Http = async (url, q) => (url.startsWith('https://github.com/') ? { status: 200, contentType: 'text/html', body: Buffer.from('') } : ++n < 3 ? { status: 404, contentType: '', body: Buffer.from('') } : w.http(url, q));
    expect(await w.destination({ http: slow }).push(await w.image('a.png'))).toMatchObject({ opens: true, notes: [] });
    const signIn: Http = async () => ({ status: 200, contentType: 'text/html', body: Buffer.from('<html>Sign in') });
    expect(await w.destination({ http: signIn }).push(await w.image('b.png'))).toMatchObject({ opens: false, notes: [expect.stringMatching(/perhaps a sign-in page/)] });
  });

  it('uses the user’s pattern for another host', async () => {
    const w = await world();
    const asked: string[] = [];
    const http: Http = async (url) => (asked.push(url), { status: 200, contentType: 'image/png', body: png('a.png') });
    const r = await w.destination({ http, git: asGitHub('ssh://git@git.example.org/team/kim/pictures.git'), settings: { publicUrl: 'https://{host}/{owner}/{repo}/raw/{branch}/{path}' } }).push(await w.image('a.png'));
    expect(r).toMatchObject({ url: 'https://git.example.org/team/kim/pictures/raw/main/images/a.png', opens: true });
    expect(asked).toEqual([r.url]);
  });

  it('reads a remote’s address in any of git’s forms', () => {
    const kim = { host: 'github.com', owner: 'kim', repo: 'pictures' };
    for (const a of ['git@github.com:kim/pictures.git', 'https://github.com/kim/pictures', 'https://kim:token@github.com/kim/pictures.git/', 'ssh://git@ssh.github.com:443/kim/pictures.git']) expect(parseRemote(a), a).toEqual(kim);
    for (const a of ['/srv/pictures.git', '../pictures', 'C:\\repos\\pictures', 'C:/repos/pictures', 'file:///srv/a/b.git']) expect(parseRemote(a), a).toBeUndefined();
    expect(publicAddress(kim, 'main', 'images/50% é #1?.png')).toBe('https://raw.githubusercontent.com/kim/pictures/refs/heads/main/images/50%25%20%C3%A9%20%231%3F.png');
    expect(publicAddress(undefined, 'main', 'a.png', 'https://example.com/{path}')).toBe('https://example.com/a.png');
    expect(publicAddress(undefined, 'main', 'a.png', 'https://example.com/{repo}/{path}')).toBeUndefined();
  });

  it('refuses a pattern that can’t work', () => {
    const ok = (publicUrl: string) => GitDestinationSettings.safeParse({ clone: '~/x', publicUrl }).success;
    expect(ok('https://example.com/{path}')).toBe(true);
    for (const p of ['https://example.com/', 'example.com/{path}', 'javascript:{path}', 'https://example.com/{file}/{path}', 'https://{path}']) expect(ok(p), p).toBe(false);
  });
});

describe('the published provenance file', () => {
  it('leaves out what only concerns the user: local paths, their Doc, a Sheet they didn’t share', () => {
    const record = {
      article: { file: 'https://docs.google.com/document/d/SECRET/edit', line: 3 },
      image: { file: 'a.png', alt: 'A ship' },
      original: { imageUrl: 'file:///home/kim/Pictures/a.png', pageUrl: 'https://example.com/a', id: 'a' },
      license: { url: 'https://creativecommons.org/licenses/by/4.0/', obligations: ['credit the author'] },
      sheet: { id: 's', url: 'https://docs.google.com/spreadsheets/d/s', shared: false },
      more: [{ at: '/home/kim/x' }, 'C:\\Users\\kim', '~/x'],
    };
    const out = publicProvenance(record);
    expect(JSON.stringify(out)).not.toMatch(/kim|SECRET|spreadsheets/);
    expect(out).toMatchObject({ article: { line: 3 }, original: { imageUrl: null, pageUrl: 'https://example.com/a', id: 'a' }, license: record.license, image: record.image });
    expect(publicProvenance({ article: { file: '../drafts/post.md' }, sheet: { ...record.sheet, shared: true } })).toEqual({ article: { file: 'post.md' }, sheet: { ...record.sheet, shared: true } });
  });

  it('notes an image placed with its license unknown', async () => {
    const w = await world();
    const r = await w.destination().push(await w.image('a.png', 'a', { license: { pass: false, unknown: { note: 'x' } } }));
    expect(r.notes).toEqual([expect.stringMatching(/license is unknown/)]);
  });
});

// Decision 8: version 2 opens this door, not 1.0.
describe('behind the door', () => {
  /** Every file of ours that the server loads, straight or through another. */
  function loaded(file: string, seen = new Set<string>()): Set<string> {
    if (seen.has(file)) return seen;
    seen.add(file);
    for (const m of readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)\.js['"]/g)) loaded(path.resolve(path.dirname(file), `${m[1]}.ts`), seen);
    return seen;
  }

  it('the server loads none of it, so its tools, their descriptions and list_setup can’t have changed', () => {
    const files = [...loaded(path.resolve('src/server.ts'))].map((f) => path.relative('src', f));
    expect(files).toContain('setup.ts');
    expect(files.length).toBeGreaterThan(40);
    expect(files).not.toContain('git-destination.ts');
  });

  it('the config has no setting for it', () => {
    for (const key of ['gitDestination', 'git', 'destination', 'destinations']) expect(Config.safeParse({ [key]: { clone: '~/x' } }).success, key).toBe(false);
  });
});

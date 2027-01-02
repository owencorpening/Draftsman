// npm run release:check, each answer with a stand-in for git, gh and the web.

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { checkRelease, report, type CheckDeps, type Item, type Ran } from '../scripts/check-release.js';

const MAIN = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const NPM = 'https://registry.npmjs.org/draftsman';
const MARKETPLACE = 'https://marketplace.visualstudio.com/_apis/public/gallery/publishers/owencorpening/vsextensions/draftsman-mark/1.0.0/vspackage';
const OPEN_VSX = 'https://open-vsx.org/api/owencorpening/draftsman-mark/1.0.0';
const SITE = 'https://owensappliedthinking.com/tools/draftsman/';
const RUNS = ['claude-code-markdown.md', 'vscode-markdown.md', 'claude-code-word.md', 'claude-code-gdocs.md'];
const SECRETS = ['CLAUDE_CODE_OAUTH_TOKEN', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'NPM_TOKEN', 'OVSX_PAT', 'PRIVATE_NAMES'];
/** npm's real answer for the name on January 2, 2027: one version, unpublished in 2020. */
const NPM_2020 = { name: 'draftsman', time: { created: '2020-10-11T18:14:49.396Z', '0.1.0': '2020-10-11T18:14:49.513Z', unpublished: { time: '2020-10-12T06:40:30.715Z', versions: ['0.1.0'] } } };

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

const said = (out: string): Ran => ({ ok: true, out, err: '' });
const failed = (err: string): Ran => ({ ok: false, out: '', err });

interface World {
  /** Answers over the usual, by the start of the command: "gh run", "git status". */
  commands?: Record<string, Ran>;
  /** Answers over the usual, by address: a status, a status and a body, or no answer. */
  web?: Record<string, number | [number, unknown] | Error>;
  runs?: string[];
  version?: string;
  over?: Partial<CheckDeps>;
}

/** Everything ready, but for what `w` says. Also gives every command that was run. */
async function world(w: World = {}): Promise<{ deps: CheckDeps; ran: string[] }> {
  const root = await mkdtemp(path.join(tmpdir(), 'draftsman-check-'));
  dirs.push(root);
  await mkdir(path.join(root, 'extension'));
  await mkdir(path.join(root, 'demo/runs'), { recursive: true });
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ version: w.version ?? '0.0.0' }));
  await writeFile(path.join(root, 'extension/package.json'), JSON.stringify({ name: 'draftsman-mark', publisher: 'owencorpening' }));
  for (const f of w.runs ?? RUNS) await writeFile(path.join(root, 'demo/runs', f), 'A run');

  const commands: Record<string, Ran> = {
    'git ls-remote origin refs/heads/main': said(`${MAIN}\trefs/heads/main\n`),
    'git ls-remote --tags': said(''),
    'git rev-parse HEAD': said(`${MAIN}\n`),
    'git --no-optional-locks status': said(''),
    'gh run list': said(JSON.stringify([{ status: 'completed', conclusion: 'success', url: 'https://github.com/run/1' }])),
    'gh secret list': said(JSON.stringify(SECRETS.map((name) => ({ name, updatedAt: '2026-11-28T19:29:14Z' })))),
    'gh repo view': said('{"visibility":"PUBLIC"}'),
  };
  const web: NonNullable<World['web']> = { [NPM]: [200, NPM_2020], [MARKETPLACE]: 404, [OPEN_VSX]: 404, [SITE]: 200, [`${SITE}privacy/`]: 200, ...w.web };
  const ran: string[] = [];
  const deps: CheckDeps = {
    root,
    now: new Date('2027-01-02T12:00:00Z'),
    run: async (command, args) => {
      const line = [command, ...args].join(' ');
      ran.push(line);
      const all = { ...commands, ...w.commands };
      const key = Object.keys(all).filter((k) => line.startsWith(k)).sort((a, b) => a.length - b.length)[0];
      if (!key) throw new Error(`no stand-in for: ${line}`);
      return all[key]!;
    },
    ask: async (url) => {
      const a = web[url];
      if (a === undefined) throw new Error(`no stand-in for ${url}`);
      if (a instanceof Error) throw a;
      const [status, body] = typeof a === 'number' ? [a, ''] : a;
      return { status, text: async () => JSON.stringify(body) };
    },
    plan: async () => undefined,
    panel: async () => ({ ok: true, results: Array.from({ length: 13 }, (_, i) => ({ file: `${i}`, status: 200, problem: '' })) }),
    packKey: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
    ...w.over,
  };
  return { deps, ran };
}

async function check(w: World = {}, version = '1.0.0'): Promise<{ items: Item[]; ok: boolean; text: string; item: (name: string) => Item }> {
  const items = await checkRelease(version, (await world(w)).deps);
  return {
    items,
    ...report(version, items),
    item: (name) => {
      const found = items.filter((i) => i.name.startsWith(name));
      if (found.length !== 1) throw new Error(`${found.length} items start with "${name}"`);
      return found[0]!;
    },
  };
}

const offline = Object.assign(new TypeError('fetch failed'), { cause: new Error('getaddrinfo ENOTFOUND') });

describe('npm run release:check', () => {
  it('says yes when all a program can see is ready, and still names what only Owen can see', async () => {
    const { ok, text, items } = await check();
    expect(items.filter((i) => i.state !== 'ready' && i.state !== 'owen')).toEqual([]);
    expect(ok).toBe(true);
    expect(text).toMatch(/\n\nYES: everything a program can see is ready for 1\.0\.0\. 8 things only you can see: check those yourself\.$/);
    expect(text.split('\n\n')[0]!.split('\n')).toHaveLength(items.length);
    expect(items.filter((i) => i.state === 'owen').every((i) => i.says)).toBe(true);
  });

  const missing: [string, World, string, RegExp][] = [
    ['the checkout is behind', { commands: { 'git rev-parse HEAD': said(OTHER) } }, 'This checkout', /this is bbbbbbb, GitHub’s main is aaaaaaa/],
    ['files aren’t committed', { commands: { 'git --no-optional-locks status': said(' M README.md\n?? x\n') } }, 'This checkout', /2 changed files/],
    ['CI failed', { commands: { 'gh run list': said('[{"status":"completed","conclusion":"failure","url":"https://github.com/run/1"}]') } }, 'Main is green', /ended with failure/],
    ['CI is running', { commands: { 'gh run list': said('[{"status":"in_progress","conclusion":"","url":"https://github.com/run/1"}]') } }, 'Main is green', /still running/],
    ['CI hasn’t run', { commands: { 'gh run list': said('[]') } }, 'Main is green', /hasn’t run/],
    ['the prep stops', { over: { plan: async () => Promise.reject(new Error('Release prep stopped, nothing written:\n- README.md: expected 1\n- CHANGELOG.md: no')) } }, '1.0.0 can be prepared', /2 things stop it, first: README\.md: expected 1/],
    ['the tag is there', { commands: { 'git ls-remote --tags': said(`${MAIN}\trefs/tags/v1.0.0`) } }, 'Tag v1.0.0', /already/],
    ['npm has the version', { web: { [NPM]: [200, { versions: { '1.0.0': {} }, repository: { url: 'git+https://github.com/owencorpening/Draftsman.git' } }] } }, 'Name and version on npm', /there already/],
    ['the version was used and unpublished', { web: { [NPM]: [200, { time: { unpublished: { versions: ['1.0.0'] } } }] } }, 'Name and version on npm', /can’t be used again/],
    ['somebody else took the name', { web: { [NPM]: [200, { versions: { '0.0.1': {} }, repository: { url: 'https://github.com/x/y' } }] } }, 'Name and version on npm', /somebody else/],
    ['the Marketplace has the version', { web: { [MARKETPLACE]: 200 } }, 'Name and version on the Marketplace', /there already/],
    ['Open VSX has the version', { web: { [OPEN_VSX]: 200 } }, 'Name and version on Open VSX', /there already/],
    ['the site’s page is gone', { web: { [SITE]: 404 } }, 'The site’s Draftsman page', /answers 404/],
    ['the privacy page is gone', { web: { [`${SITE}privacy/`]: 500 } }, 'The site’s privacy page', /answers 500/],
    ['a run isn’t recorded', { runs: RUNS.filter((f) => f !== 'vscode-markdown.md') }, 'Recorded run: Markdown in VS Code', /no demo\/runs\/vscode-markdown\.md/],
    ['a secret isn’t stored', { commands: { 'gh secret list': said('[]') } }, 'Secret NPM_TOKEN', /has none/],
    ['the repo is private', { commands: { 'gh repo view': said('{"visibility":"PRIVATE"}') } }, 'The repo stays public', /private/],
    ['the pack’s private key is in the code', { over: { packKey: { kty: 'EC', d: 'very-secret' } } }, 'The pack’s public key', /PRIVATE/],
  ];
  it.each(missing)('no: %s', async (_, w, name, says) => {
    const r = await check(w);
    expect(r.item(name)).toMatchObject({ state: 'missing', says: expect.stringMatching(says) as string, todo: expect.any(String) as string });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/\n\nNO: 1\.0\.0 isn’t ready\. \d missing\./);
    expect(r.text).not.toContain('very-secret');
  });

  it('the pack’s key and the panel can wait: missing, and still a yes', async () => {
    const gone = Array.from({ length: 13 }, (_, i) => ({ file: `${i}`, status: 404, problem: 'answers 404, not 200' }));
    const r = await check({ over: { packKey: null, panel: async () => ({ ok: false, results: gone }) } });
    expect(r.item('The pack’s public key')).toMatchObject({ state: 'missing', canWait: true });
    expect(r.item('The Word panel')).toMatchObject({ state: 'missing', canWait: true, says: 'it isn’t online yet' });
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/YES: .* 2 more can wait/);
    const broken = await check({ over: { panel: async () => ({ ok: false, results: [...gone.slice(1).map((f) => ({ ...f, problem: '' })), { file: 'taskpane.js', status: 200, problem: 'is empty' }] }) } });
    expect(broken.item('The Word panel').says).toBe('1 of 13 files are wrong, first: taskpane.js is empty');
  });

  it('without internet: what it couldn’t check is not ready, and says so', async () => {
    const noGit = failed('fatal: unable to access: Could not resolve host: github.com');
    const noGh = failed('error connecting to api.github.com\ncheck your internet connection');
    const r = await check({
      commands: { 'git ls-remote origin refs/heads/main': noGit, 'git ls-remote --tags': noGit, 'gh run list': noGh, 'gh secret list': noGh, 'gh repo view': noGh },
      web: { [NPM]: offline, [MARKETPLACE]: offline, [OPEN_VSX]: offline, [SITE]: offline, [`${SITE}privacy/`]: offline },
      over: { panel: async () => ({ ok: false, results: [{ file: 'manifest.xml', status: 0, problem: 'no answer: getaddrinfo ENOTFOUND' }] }) },
    });
    const local = ['1.0.0 can be prepared', 'The pack’s public key', ...r.items.filter((i) => i.name.startsWith('Recorded run')).map((i) => i.name)];
    expect(r.items.filter((i) => i.state === 'ready').map((i) => i.name)).toEqual(local);
    const unchecked = r.items.filter((i) => i.state === 'unchecked');
    expect(unchecked).toHaveLength(11);
    for (const i of unchecked) expect(i).toMatchObject({ says: expect.stringMatching(/^couldn’t check: /) as string, todo: expect.any(String) as string });
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/NO: 1\.0\.0 isn’t ready\. 10 not checked\. 1 more can wait/);
  });

  it('without gh, or signed out of it: the same for what only gh knows', async () => {
    const absent: Ran = { ok: false, out: '', err: '', absent: true };
    const r = await check({ commands: { 'gh run list': absent, 'gh secret list': absent, 'gh repo view': absent } });
    for (const name of ['Main is green', 'Secrets on GitHub', 'The repo stays public']) expect(r.item(name)).toMatchObject({ state: 'unchecked', says: 'couldn’t check: gh isn’t installed', todo: expect.stringContaining('cli.github.com') as string });
    expect(r.ok).toBe(false);
    const out = await check({ commands: { 'gh secret list': failed('To get started with GitHub CLI, please run:  gh auth login') } });
    expect(out.item('Secrets on GitHub')).toMatchObject({ state: 'unchecked', says: expect.stringContaining('gh auth login') as string });
    expect(out.ok).toBe(false);
  });

  it('a store in trouble isn’t a free name', async () => {
    const r = await check({ web: { [NPM]: 503, [MARKETPLACE]: 429, [OPEN_VSX]: 500 } });
    for (const where of ['npm', 'the Marketplace', 'Open VSX']) expect(r.item(`Name and version on ${where}`).state).toBe('unchecked');
    expect(r.ok).toBe(false);
  });

  it('gives each secret the release uses by name and date, and never asks for more', async () => {
    const { deps, ran } = await world();
    const items = await checkRelease('1.0.0', deps);
    expect(items.filter((i) => i.name.startsWith('Secret ')).map((i) => `${i.name}: ${i.says}`)).toEqual(
      ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'NPM_TOKEN', 'OVSX_PAT', 'PRIVATE_NAMES'].map((n) => `Secret ${n}: stored 2026-11-28, 34 days ago`),
    );
    expect(ran.find((r) => r.startsWith('gh secret'))).toMatch(/--json name,updatedAt$/);
    // Only reads: nothing but these is ever run.
    for (const line of ran) expect(line).toMatch(/^(git (ls-remote|rev-parse|--no-optional-locks status)|gh (run list|secret list|repo view)) /);
  });

  it('knows the release after the first, and a version that is prepared already', async () => {
    const ours = { versions: { '1.0.0': {} }, time: { '1.0.0': 'x' }, repository: { url: 'git+https://github.com/owencorpening/Draftsman.git' } };
    const next = await check({ web: { [NPM]: [200, ours], [MARKETPLACE.replace('1.0.0', '1.0.1')]: 404, [OPEN_VSX.replace('1.0.0', '1.0.1')]: 404 } }, '1.0.1');
    expect(next.ok).toBe(true);
    const prepared = await check({ version: '1.0.0', over: { plan: async () => Promise.reject(new Error('no heading')) } });
    expect(prepared.item('1.0.0 can be prepared')).toMatchObject({ state: 'ready', says: 'it is prepared already' });
    await expect(check({}, 'v1')).rejects.toThrow(/isn't a version/);
  });
});

// Is the next release ready? Run by hand, any day:
//
//   npm run release:check            (1.0.0)
//   npm run release:check -- 1.0.1
//
// One line per item of docs/release-day.md's table, then yes or no. It only
// reads: it changes no file, pushes nothing and publishes nothing. What it
// can't find out, with no internet or without gh, it says, and then the answer
// isn't yes. Secrets are listed by name and date; GitHub gives nobody a value.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PACK_PUBLIC_KEY } from '../src/pack-license.js';
import { checkWordPanel } from './check-word-panel.js';
import { planRelease } from './prepare-release.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'owencorpening/Draftsman';
const SITE = 'https://owensappliedthinking.com/tools/draftsman/';
const DAY = 24 * 60 * 60 * 1000;

/** unchecked: it couldn't be found out now. owen: no program can see it. */
export type State = 'ready' | 'missing' | 'unchecked' | 'owen';

export interface Item {
  name: string;
  state: State;
  says: string;
  /** What to do about it. */
  todo?: string;
  /** The release can go out without it. */
  canWait?: true;
}

export interface Ran {
  ok: boolean;
  out: string;
  err: string;
  /** The program isn't installed. */
  absent?: boolean;
}

export interface CheckDeps {
  root: string;
  now: Date;
  run: (command: 'git' | 'gh', args: string[]) => Promise<Ran>;
  /** Asks a web address. Throws when there is no answer. */
  ask: (url: string) => Promise<{ status: number; text: () => Promise<string> }>;
  plan: (root: string, version: string) => Promise<unknown>;
  panel: () => Promise<{ ok: boolean; results: { file: string; status: number; problem: string }[] }>;
  packKey: JsonWebKey | null;
}

const firstLine = (s: string) => s.trim().split('\n')[0]!.slice(0, 160);

/** Why a command gave nothing, and what to do about it. */
function couldNot(command: string, r: Ran): Pick<Item, 'state' | 'says' | 'todo'> {
  if (r.absent) return { state: 'unchecked', says: `couldn’t check: ${command} isn’t installed`, todo: command === 'gh' ? 'install it from cli.github.com, then run gh auth login' : `install ${command}` };
  return { state: 'unchecked', says: `couldn’t check: ${firstLine(r.err) || `${command} failed`}`, todo: command === 'gh' ? 'check your internet connection and gh auth status, then run this again' : 'check your internet connection, then run this again' };
}

const AGAIN = 'check your internet connection, then run this again';

/** Asks an address and turns the answer into an item's state; no answer, or a service in trouble, is "couldn't check". */
async function asked(d: CheckDeps, url: string, answer: (status: number, text: () => Promise<string>) => Promise<Pick<Item, 'state' | 'says' | 'todo'>>): Promise<Pick<Item, 'state' | 'says' | 'todo'>> {
  try {
    const { status, text } = await d.ask(url);
    return await answer(status, text);
  } catch (e) {
    const cause = (e as Error).cause;
    return { state: 'unchecked', says: `couldn’t check: ${firstLine(cause instanceof Error && cause.message ? cause.message : (e as Error).message)}`, todo: AGAIN };
  }
}
const strange = (status: number) => ({ state: 'unchecked' as const, says: `couldn’t check: it answers ${status}`, todo: 'run this again later' });

async function repoItems(d: CheckDeps, version: string): Promise<Item[]> {
  const [remote, head, changed, tag] = await Promise.all([
    d.run('git', ['ls-remote', 'origin', 'refs/heads/main']),
    d.run('git', ['rev-parse', 'HEAD']),
    d.run('git', ['--no-optional-locks', 'status', '--porcelain']),
    d.run('git', ['ls-remote', '--tags', 'origin', `refs/tags/v${version}`]),
  ]);
  const main = /^[0-9a-f]{40}/.exec(remote.out)?.[0];
  const here = head.out.trim();
  const items: Item[] = [];

  const same: Item = { name: 'This checkout is GitHub’s main', state: 'ready', says: `at ${here.slice(0, 7)}` };
  if (!remote.ok || !main) Object.assign(same, couldNot('git', remote));
  else if (!head.ok || !changed.ok) Object.assign(same, couldNot('git', head.ok ? changed : head));
  else if (here !== main) Object.assign(same, { state: 'missing', says: `this is ${here.slice(0, 7)}, GitHub’s main is ${main.slice(0, 7)}`, todo: 'git switch main && git pull, then run this again' });
  else if (changed.out.trim()) Object.assign(same, { state: 'missing', says: `${changed.out.trim().split('\n').length} changed files aren’t committed`, todo: 'see git status' });
  items.push(same);

  const green: Item = { name: 'Main is green', state: 'unchecked', says: 'couldn’t check: GitHub’s main isn’t known', todo: AGAIN };
  if (main) {
    const runs = await d.run('gh', ['run', 'list', '-R', REPO, '--workflow', 'ci.yml', '--branch', 'main', '--commit', main, '--limit', '1', '--json', 'status,conclusion,url']);
    if (!runs.ok) Object.assign(green, couldNot('gh', runs));
    else {
      const [r] = JSON.parse(runs.out || '[]') as { status: string; conclusion: string; url: string }[];
      if (!r) Object.assign(green, { state: 'missing', says: `CI hasn’t run on ${main.slice(0, 7)}`, todo: 'wait a minute and run this again' });
      else if (r.status !== 'completed') Object.assign(green, { state: 'missing', says: `CI is still running on ${main.slice(0, 7)}`, todo: `wait for ${r.url}` });
      else if (r.conclusion !== 'success') Object.assign(green, { state: 'missing', says: `CI ended with ${r.conclusion} on ${main.slice(0, 7)}`, todo: `read ${r.url}` });
      else {
        Object.assign(green, { state: 'ready', says: `CI passed on ${main.slice(0, 7)}` });
        delete green.todo;
      }
    }
  }
  items.push(green);

  const prepared: Item = { name: `${version} can be prepared`, state: 'ready', says: 'npm run release:prepare would finish' };
  try {
    const now = (JSON.parse(await readFile(path.join(d.root, 'package.json'), 'utf8')) as { version: string }).version;
    if (now === version) prepared.says = 'it is prepared already';
    else await d.plan(d.root, version);
  } catch (e) {
    const lines = (e as Error).message.split('\n- ');
    Object.assign(prepared, { state: 'missing', says: lines.length > 1 ? `${lines.length - 1} things stop it, first: ${lines[1]}` : firstLine(lines[0]!), todo: 'correct what it names, and try it in a throwaway worktree (step 1)' });
  }
  items.push(prepared);

  const tagged: Item = { name: `Tag v${version} is free`, state: 'ready', says: 'nobody has pushed it' };
  if (!tag.ok) Object.assign(tagged, couldNot('git', tag));
  else if (tag.out.trim()) Object.assign(tagged, { state: 'missing', says: 'it is on GitHub already', todo: 'see “If it stops halfway” in docs/release-day.md' });
  items.push(tagged);
  return items;
}

async function storeItems(d: CheckDeps, version: string): Promise<Item[]> {
  const { name, publisher } = JSON.parse(await readFile(path.join(d.root, 'extension/package.json'), 'utf8')) as { name: string; publisher: string };
  const taken = { state: 'missing' as const, says: `${version} is there already`, todo: 'see “If it stops halfway” in docs/release-day.md' };
  const free = (status: number): Pick<Item, 'state' | 'says' | 'todo'> => (status === 404 ? { state: 'ready', says: `${publisher}.${name} ${version} is free` } : status === 200 ? taken : strange(status));
  return Promise.all([
    asked(d, 'https://registry.npmjs.org/draftsman', async (status, text) => {
      if (status === 404) return { state: 'ready', says: `draftsman ${version} is free` };
      if (status !== 200) return strange(status);
      const doc = JSON.parse(await text()) as { time?: Record<string, unknown> & { unpublished?: { versions?: string[] } }; versions?: Record<string, unknown>; repository?: { url?: string } | string };
      const live = Object.keys(doc.versions ?? {});
      const repository = typeof doc.repository === 'string' ? doc.repository : (doc.repository?.url ?? '');
      if (live.length && !repository.toLowerCase().includes(REPO.toLowerCase())) return { state: 'missing', says: 'somebody else has the name draftsman', todo: 'choose another name: nothing can be published as draftsman' };
      if (live.includes(version)) return taken;
      // A version number is used up for good, even after it is unpublished.
      const used = [...Object.keys(doc.time ?? {}), ...(doc.time?.unpublished?.versions ?? [])];
      if (used.includes(version)) return { state: 'missing', says: `${version} was used once and can’t be used again`, todo: 'take the next version' };
      return { state: 'ready', says: `draftsman ${version} is free` };
    }).then((r) => ({ name: 'Name and version on npm', ...r })),
    asked(d, `https://marketplace.visualstudio.com/_apis/public/gallery/publishers/${publisher}/vsextensions/${name}/${version}/vspackage`, async (s) => free(s)).then((r) => ({ name: 'Name and version on the Marketplace', ...r })),
    asked(d, `https://open-vsx.org/api/${publisher}/${name}/${version}`, async (s) => free(s)).then((r) => ({ name: 'Name and version on Open VSX', ...r })),
  ]);
}

const NEEDED_SECRETS = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'NPM_TOKEN', 'OVSX_PAT', 'PRIVATE_NAMES'];

async function secretItems(d: CheckDeps): Promise<Item[]> {
  const r = await d.run('gh', ['secret', 'list', '-R', REPO, '--json', 'name,updatedAt']);
  if (!r.ok) return [{ name: 'Secrets on GitHub', ...couldNot('gh', r) }];
  const stored = new Map((JSON.parse(r.out) as { name: string; updatedAt: string }[]).map((s) => [s.name, new Date(s.updatedAt)]));
  return NEEDED_SECRETS.map((name): Item => {
    const at = stored.get(name);
    if (!at) return { name: `Secret ${name}`, state: 'missing', says: 'GitHub has none', todo: `gh secret set ${name}` };
    const days = Math.floor((d.now.getTime() - at.getTime()) / DAY);
    return { name: `Secret ${name}`, state: 'ready', says: `stored ${at.toISOString().slice(0, 10)}, ${days} ${days === 1 ? 'day' : 'days'} ago` };
  });
}

/** The recorded runs SPEC.md's definition of done asks for, each a file in demo/runs/. */
const RUNS: [string, string][] = [
  ['Markdown in Claude Code', 'claude-code-markdown.md'],
  ['Markdown in VS Code', 'vscode-markdown.md'],
  ['Word in Claude Code', 'claude-code-word.md'],
  ['Google Docs in Claude Code', 'claude-code-gdocs.md'],
];

function packItem(key: JsonWebKey | null): Item {
  const item = { name: 'The pack’s public key', canWait: true as const };
  if (!key) return { ...item, state: 'missing', says: 'PACK_PUBLIC_KEY is null, so the pack can’t be sold until a release has it', todo: 'docs/pack-license.md, step 1' };
  if (key.d !== undefined) return { name: item.name, state: 'missing', says: 'src/pack-license.ts holds the PRIVATE key', todo: 'don’t release. Make a new pair: this one can’t be used any more' };
  return { ...item, state: 'ready', says: 'it is in src/pack-license.ts' };
}

async function panelItem(d: CheckDeps): Promise<Item> {
  const item = { name: 'The Word panel answers', canWait: true as const };
  try {
    const { ok, results } = await d.panel();
    if (ok) return { ...item, state: 'ready', says: `all ${results.length} files are there` };
    const bad = results.filter((f) => f.problem);
    if (bad.some((f) => f.problem.startsWith('no answer'))) return { ...item, state: 'unchecked', says: `couldn’t check: ${bad.find((f) => f.problem.startsWith('no answer'))!.problem}`, todo: AGAIN };
    if (bad.length === results.length && bad[0]!.status === 404) return { ...item, state: 'missing', says: 'it isn’t online yet', todo: 'docs/word-panel-hosting.md, “Owen’s steps”' };
    return { ...item, state: 'missing', says: `${bad.length} of ${results.length} files are wrong, first: ${bad[0]!.file} ${bad[0]!.problem}`, todo: 'npm run word-panel:check lists every file' };
  } catch (e) {
    return { ...item, state: 'unchecked', says: `couldn’t check: ${firstLine((e as Error).message)}`, todo: 'npm run word-panel:check' };
  }
}

/** What no program can see, and where Owen can, as the table in docs/release-day.md has it. */
const OWENS: [string, string][] = [
  ['Google has verified the app’s brand', 'Google Cloud console, Google Auth Platform, Branding. SPEC.md calls it the release blocker'],
  ['The npm token still works', 'npmjs.com, Access Tokens: not expired, may publish new packages, “Bypass 2FA” on'],
  ['The Marketplace trusts the release workflow', 'marketplace.visualstudio.com/manage, Trusted Publishing: owencorpening/Draftsman, release.yml'],
  ['The Open VSX token still works', 'open-vsx.org, Access Tokens'],
  ['A new user finished in under 15 minutes', 'SPEC.md, definition of done, item 1. Nothing in the repo records such a run'],
  ['Three real articles made with it are published', 'SPEC.md, definition of done, item 16'],
  ['You opened the Word result in Word', 'SPEC.md, definition of done, item 17. The file is demo/runs/word/article.docx'],
];

async function publicItem(d: CheckDeps): Promise<Item> {
  const name = 'The repo stays public';
  const r = await d.run('gh', ['repo', 'view', REPO, '--json', 'visibility']);
  if (!r.ok) return { name, ...couldNot('gh', r) };
  if ((JSON.parse(r.out) as { visibility: string }).visibility !== 'PUBLIC') return { name, state: 'missing', says: 'it is private, and npm refuses the release as the workflow is', todo: 'docs/release-day.md, “If the repo goes private”' };
  return { name, state: 'owen', says: 'it is public now. Decide before the tag that it stays so' };
}

export async function checkRelease(version: string, d: CheckDeps): Promise<Item[]> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`"${version}" isn't a version like 1.0.0.`);
  const page = (name: string, url: string) =>
    asked(d, url, async (status) => (status === 200 ? { state: 'ready', says: url } : { state: 'missing', says: `${url} answers ${status}`, todo: 'see the site’s last deploy in oat-tools' })).then((r): Item => ({ name, ...r }));
  const parts = await Promise.all([
    repoItems(d, version),
    storeItems(d, version),
    page('The site’s Draftsman page', SITE),
    page('The site’s privacy page', `${SITE}privacy/`),
    packItem(d.packKey),
    panelItem(d),
    RUNS.map(([what, file]): Item => {
      const name = `Recorded run: ${what}`;
      return existsSync(path.join(d.root, 'demo/runs', file)) ? { name, state: 'ready', says: `demo/runs/${file}` } : { name, state: 'missing', says: `there is no demo/runs/${file}`, todo: 'docs/manual-client-checks.md has the prompt and what to record' };
    }),
    secretItems(d),
    publicItem(d),
    OWENS.map(([name, where]): Item => ({ name, state: 'owen', says: where })),
  ]);
  return parts.flat();
}

const WORD: Record<State, string> = { ready: 'ready', missing: 'MISSING', unchecked: 'NOT CHECKED', owen: 'only you' };

/** The lines to print, and whether the answer is yes. */
export function report(version: string, items: Item[]): { ok: boolean; text: string } {
  const wide = Math.max(...items.map((i) => i.name.length));
  const lines = items.map((i) => `${WORD[i.state].padEnd(11)}  ${i.name.padEnd(wide)}  ${i.says}${i.canWait && i.state !== 'ready' ? ' (can wait)' : ''}${i.todo ? `. To do: ${i.todo}` : ''}`);
  const count = (s: State, wait: boolean) => items.filter((i) => i.state === s && !!i.canWait === wait).length;
  const [missing, unchecked, owen] = [count('missing', false), count('unchecked', false), count('owen', false)];
  const waits = count('missing', true) + count('unchecked', true);
  const ok = !missing && !unchecked;
  const later = waits ? ` ${waits} more can wait: the release can go out without.` : '';
  const own = ` ${owen} ${owen === 1 ? 'thing' : 'things'} only you can see: check those yourself.`;
  const why = [missing ? `${missing} missing` : '', unchecked ? `${unchecked} not checked` : ''].filter(Boolean).join(', ');
  return { ok, text: `${lines.join('\n')}\n\n${ok ? `YES: everything a program can see is ready for ${version}.` : `NO: ${version} isn’t ready. ${why}.`}${later}${own}` };
}

const run: CheckDeps['run'] = (command, args) =>
  new Promise((resolve) => {
    // No prompt for a password: a command that would ask fails instead.
    execFile(command, args, { cwd: ROOT, timeout: 30_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' } }, (e, out, err) => {
      resolve({ ok: !e, out, err: err || (e?.killed ? 'no answer in 30 seconds' : ''), ...((e as NodeJS.ErrnoException | null)?.code === 'ENOENT' ? { absent: true } : {}) });
    });
  });

const ask: CheckDeps['ask'] = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  // Only npm's answer is read: a store's can be the whole extension.
  return { status: res.status, text: () => res.text() };
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = process.argv[2] ?? '1.0.0';
  try {
    const { ok, text } = report(version, await checkRelease(version, { root: ROOT, now: new Date(), run, ask, plan: planRelease, panel: () => checkWordPanel(), packKey: PACK_PUBLIC_KEY }));
    console.log(text);
    process.exit(ok ? 0 : 1);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }
}

// The git destination (SPEC.md, Version 2): copies a finished image and its
// provenance file into a clone the user named, commits those two files, pushes
// them with the user's own git, and returns the image's public address.
//
// Behind the door until version 2 (Decision 8): nothing the server loads
// imports this file. The design is in docs/git-destination.md.
//
// It never forces a push, never rewrites history, and never publishes a commit
// or a change it didn't make. Git runs without a shell, on a list of arguments.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, realpath, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { z } from 'zod';

import type { Http } from './http.js';

/** The message is for the user. It says what state their clone is in whenever something was changed. */
export class GitDestinationError extends Error {}

const PLACEHOLDERS = ['host', 'owner', 'repo', 'branch', 'path'];

export const GitDestinationSettings = z.strictObject({
  /** The user's clone: an absolute path, or one starting with ~. */
  clone: z.string().min(1),
  /** The folder in the clone that images go to. */
  folder: z.string().min(1).default('images'),
  /**
   * The public address of a file, for a host other than GitHub or a site of the
   * user's own, such as "https://example.com/{path}". It can use {host},
   * {owner}, {repo}, {branch} and {path}.
   */
  publicUrl: z
    .string()
    .refine((s) => /^https?:\/\/[^/{}\s]+/.test(s.replace('{host}', 'host')) && s.includes('{path}'), { message: 'must be a web address with {path} in it' })
    .refine((s) => [...s.matchAll(/\{([^}]*)\}/g)].every((m) => PLACEHOLDERS.includes(m[1]!)), { message: `can only use ${PLACEHOLDERS.map((p) => `{${p}}`).join(', ')}` })
    .optional(),
});
export type GitDestinationSettings = z.infer<typeof GitDestinationSettings>;

export interface GitResult {
  ok: boolean;
  out: Buffer;
  err: string;
  /** Git isn't installed. */
  missing?: boolean;
  timedOut?: boolean;
}
export type RunGit = (args: string[], cwd: string, timeoutMs: number) => Promise<GitResult>;

export interface GitDestinationOptions {
  settings: GitDestinationSettings;
  http: Http;
  git?: RunGit;
  sleep?: (ms: number) => Promise<void>;
}

export interface PushedImage {
  /** Where the image and its record are in the repo. */
  image: string;
  provenance: string;
  remote: string;
  branch: string;
  /** The commit made now; null when the image was already committed. */
  commit: string | null;
  /** Whether anything was pushed now. */
  pushed: boolean;
  url: string;
  /** Whether the address answered with this very image, to someone who isn't signed in. */
  opens: boolean;
  /** What the user should know, such as a private repo. */
  notes: string[];
}

const LOCAL_MS = 60_000; // a commit runs the user's own hooks
const NETWORK_MS = 120_000;
/** A host can take a few seconds to serve a file just pushed. */
const CHECK_WAITS = [0, 2, 4, 8];
/** Names the files of a commit Draftsman made, so a later run knows its own unpushed commit from the user's. */
const TRAILER = 'Draftsman-File';

const liveGit: RunGit = (args, cwd, timeoutMs) =>
  new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0', // nobody can answer a password prompt here
      GIT_LITERAL_PATHSPECS: '1', // a file name is a name, never a pattern
    };
    // Set when Draftsman itself was started from a git hook; they would point at another repo.
    for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX', 'GIT_OBJECT_DIRECTORY']) delete env[name];
    const child = execFile('git', args, { cwd, env, encoding: 'buffer', timeout: timeoutMs, maxBuffer: 128 << 20, windowsHide: true }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        out: stdout,
        err: stderr.toString('utf8'),
        ...((error as NodeJS.ErrnoException | null)?.code === 'ENOENT' ? { missing: true } : {}),
        ...(error?.killed ? { timedOut: true } : {}),
      });
    });
    child.stdin?.end();
  });

const posix = (p: string) => p.split(path.sep).join('/');
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What git said, short, without the sign-in a remote's address can hold. */
function gitSaid(r: GitResult): string {
  if (r.timedOut) return 'Git took too long and was stopped.';
  const text = r.err
    .replace(/(\w+:\/\/)[^/\s@]+@/g, '$1')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('hint:'))
    .slice(-6)
    .join(' ')
    .slice(0, 600);
  return text ? `Git said: ${text}` : 'Git gave no reason.';
}

export interface RemoteRepo {
  host: string;
  owner: string;
  repo: string;
}

/** Host, owner and repo from a remote's address, in any of git's forms; undefined for a local path. */
export function parseRemote(address: string): RemoteRepo | undefined {
  let host: string;
  let rest: string;
  if (/^(https?|ssh|git):\/\//i.test(address)) {
    let u: URL;
    try {
      u = new URL(address);
      rest = decodeURIComponent(u.pathname);
    } catch {
      return undefined;
    }
    host = u.hostname;
  } else {
    const m = /^(?:[^@/\s]+@)?([^:/\s]{2,}):(?!\/\/)(.+)$/.exec(address); // git@host:owner/repo; two letters, so C:\ isn't a host
    if (!m) return undefined;
    host = m[1]!;
    rest = m[2]!;
  }
  const parts = rest.replace(/\/+$/, '').replace(/\.git$/i, '').split('/').filter(Boolean);
  if (parts.length < 2) return undefined;
  host = host.toLowerCase();
  if (host === 'www.github.com' || host === 'ssh.github.com') host = 'github.com';
  return { host, owner: parts.slice(0, -1).join('/'), repo: parts.at(-1)! };
}

const GITHUB_RAW = 'https://raw.githubusercontent.com/{owner}/{repo}/refs/heads/{branch}/{path}';

/** The address of a file, or undefined where the host isn't GitHub and no pattern is set. */
export function publicAddress(remote: RemoteRepo | undefined, branch: string, file: string, pattern?: string): string | undefined {
  const p = pattern ?? (remote?.host === 'github.com' ? GITHUB_RAW : undefined);
  if (!p) return undefined;
  const values: Record<string, string | undefined> = { ...remote, branch, path: file };
  let known = true;
  const url = p.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = values[name];
    if (v === undefined) known = false;
    return (v ?? '').split('/').map(encodeURIComponent).join('/');
  });
  return known ? url : undefined;
}

/**
 * The provenance file as it goes into the repo, which may be public: without
 * paths on the user's computer, the link to their Google Doc, or a Sheet they
 * didn't share. What the image is, its license and its credit stay.
 */
export function publicProvenance(json: Record<string, unknown>): Record<string, unknown> {
  const isLocal = (s: string) => /^file:/i.test(s) || path.isAbsolute(s) || /^[a-z]:[\\/]/i.test(s) || /^~[\\/]/.test(s) || /^https:\/\/docs\.google\.com\/document\//i.test(s);
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return isLocal(v) ? null : v;
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  const out = walk(json) as Record<string, unknown>;
  const article = out['article'] as { file?: unknown } | null | undefined;
  if (article && typeof article === 'object' && typeof article.file === 'string') article.file = path.posix.basename(article.file.replace(/\\/g, '/'));
  const sheet = out['sheet'] as { shared?: unknown } | null | undefined;
  if (sheet && typeof sheet === 'object' && sheet.shared !== true) out['sheet'] = null;
  return out;
}

/** One push at a time in each clone. */
const queues = new Map<string, Promise<unknown>>();

export class GitDestination {
  private readonly git: RunGit;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly o: GitDestinationOptions) {
    this.git = o.git ?? liveGit;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Copies, commits and pushes one finished image. Running it again after a failed push finishes that push. */
  async push(imageFile: string): Promise<PushedImage> {
    const root = await this.clone();
    const before = queues.get(root) ?? Promise.resolve();
    const run = before.then(() => this.pushNow(root, imageFile));
    queues.set(root, run.catch(() => undefined));
    return run;
  }

  private async run(root: string, args: string[], timeoutMs = LOCAL_MS): Promise<GitResult> {
    const r = await this.git(args, root, timeoutMs);
    if (r.missing) throw new GitDestinationError('Git isn’t installed, or isn’t on the PATH. Nothing was changed.');
    return r;
  }

  /** One line of git's answer, or undefined when git has none. */
  private async line(root: string, args: string[]): Promise<string | undefined> {
    const r = await this.run(root, args);
    return r.ok ? r.out.toString('utf8').trim().split('\n')[0] || undefined : undefined;
  }

  private async clone(): Promise<string> {
    const named = this.o.settings.clone.replace(/^~(?=$|[/\\])/, os.homedir());
    if (!path.isAbsolute(named)) throw new GitDestinationError(`"${this.o.settings.clone}" isn’t a full path. Give the clone’s full path, or one starting with ~.`);
    const isFolder = await stat(named).then((s) => s.isDirectory(), () => false);
    if (!isFolder) throw new GitDestinationError(`There’s no folder at ${named}.`);
    const root = await realpath(named);
    const top = await this.line(root, ['rev-parse', '--show-toplevel']);
    if (!top) throw new GitDestinationError(`${named} isn’t a git clone with files in it. Clone the repo first, then name that folder.`);
    if ((await realpath(top)) !== root) throw new GitDestinationError(`${named} is inside another git repo, ${top}. Name the clone’s top folder, and use the folder setting for a folder in it.`);
    return root;
  }

  /** The folder setting, checked to be inside the clone even through symbolic links. */
  private async folder(root: string): Promise<string> {
    const given = this.o.settings.folder;
    const folder = path.posix.normalize(given.replace(/\\/g, '/')).replace(/\/$/, '');
    const refuse = () => new GitDestinationError(`The folder "${given}" isn’t inside the clone. Give a folder in it, such as "images". Nothing was changed.`);
    if (path.isAbsolute(given) || /^[a-z]:/i.test(given) || folder.split('/').some((p) => p === '..' || p.toLowerCase() === '.git')) throw refuse();
    let at = path.join(root, folder);
    while (!existsSync(at)) at = path.dirname(at);
    const real = await realpath(at);
    if (real !== root && !real.startsWith(root + path.sep)) throw refuse();
    if (!(await stat(real)).isDirectory()) throw new GitDestinationError(`${posix(path.relative(root, at))} in the clone is a file, not a folder. Nothing was changed.`);
    return folder === '.' ? '' : folder;
  }

  /** The branch to push, once it's sure that a commit made now would be an ordinary one. */
  private async branch(root: string): Promise<string> {
    const busy: [string, string][] = [
      ['MERGE_HEAD', 'a merge'],
      ['rebase-merge', 'a rebase'],
      ['rebase-apply', 'a rebase'],
      ['CHERRY_PICK_HEAD', 'a cherry-pick'],
      ['REVERT_HEAD', 'a revert'],
      ['BISECT_LOG', 'a bisect'],
    ];
    for (const [name, what] of busy) {
      const p = await this.line(root, ['rev-parse', '--git-path', name]);
      if (p && existsSync(path.resolve(root, p))) throw new GitDestinationError(`The clone is in the middle of ${what}. Finish or cancel it, then try again. Nothing was changed.`);
    }
    if (await this.line(root, ['ls-files', '--unmerged'])) throw new GitDestinationError('The clone has files with merge conflicts. Settle them, then try again. Nothing was changed.');
    const branch = await this.line(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
    if (!branch) throw new GitDestinationError('The clone isn’t on a branch (a detached HEAD), so there’s nowhere to push to. Switch to a branch, then try again. Nothing was changed.');
    if (!(await this.line(root, ['rev-parse', '--verify', '--quiet', 'HEAD']))) throw new GitDestinationError(`The branch ${branch} has no commits yet. Make the first one and push it, then try again. Nothing was changed.`);
    return branch;
  }

  /** Where the branch is pushed: its upstream, or the only remote. */
  private async upstream(root: string, branch: string): Promise<{ remote: string; branch: string; ref: string }> {
    const remotes = (await this.run(root, ['remote'])).out.toString('utf8').split('\n').filter(Boolean);
    if (!remotes.length) throw new GitDestinationError('The clone has no remote, so there’s nowhere to push to. Add one with git remote add, then try again. Nothing was changed.');
    const set = await this.line(root, ['config', '--get', `branch.${branch}.remote`]);
    const merge = await this.line(root, ['config', '--get', `branch.${branch}.merge`]);
    if (set && remotes.includes(set)) {
      const ref = merge ?? `refs/heads/${branch}`;
      return { remote: set, branch: ref.replace(/^refs\/heads\//, ''), ref };
    }
    if (remotes.length > 1) throw new GitDestinationError(`The clone has ${remotes.length} remotes and ${branch} isn’t linked to one. Link it with git push -u, then try again. Nothing was changed.`);
    return { remote: remotes[0]!, branch, ref: `refs/heads/${branch}` };
  }

  /** The remote branch's commit now, asked of the remote itself. */
  private async remoteTip(root: string, remote: string, ref: string): Promise<{ tip?: string } | GitResult> {
    const r = await this.run(root, ['ls-remote', '--', remote, ref], NETWORK_MS);
    if (!r.ok) return r;
    const line = r.out.toString('utf8').split('\n').find((l) => l.endsWith(`\t${ref}`));
    return line ? { tip: line.split('\t')[0]! } : {};
  }

  /** The files a commit changed. */
  private async filesOf(root: string, commit: string): Promise<string[]> {
    const r = await this.run(root, ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', '--root', commit]);
    return r.out.toString('utf8').split('\0').filter(Boolean).sort();
  }

  /** Refuses unless every commit the push would publish is one Draftsman made: the user's own are theirs to push. */
  private async onlyOurs(root: string, tip: string, remote: string, branch: string): Promise<number> {
    const r = await this.run(root, ['rev-list', `${tip}..HEAD`]);
    const waiting = r.out.toString('utf8').split('\n').filter(Boolean);
    let theirs = 0;
    for (const c of waiting) {
      const t = await this.run(root, ['log', '-1', `--format=%(trailers:key=${TRAILER},valueonly)`, c]);
      const named = t.out.toString('utf8').split('\n').filter(Boolean).sort();
      if (!named.length || JSON.stringify(named) !== JSON.stringify(await this.filesOf(root, c))) theirs++;
    }
    if (theirs) throw new GitDestinationError(`${branch} has ${plural(theirs, 'commit')} of your own that ${theirs === 1 ? 'isn’t' : 'aren’t'} on ${remote} yet, and pushing the image would publish ${theirs === 1 ? 'it' : 'them'} too. Push ${theirs === 1 ? 'it' : 'them'} yourself first, then try again. Nothing was changed.`);
    return waiting.length;
  }

  private async pushNow(root: string, imageFile: string): Promise<PushedImage> {
    // 1. The image and its record.
    const bytes = await readFile(imageFile).catch(() => {
      throw new GitDestinationError(`There’s no image at ${imageFile}. Nothing was changed.`);
    });
    const recordFile = imageFile.replace(/\.[^./\\]+$/, '') + '.provenance.json';
    let record: Record<string, unknown> & { image?: { sha256?: unknown }; license?: { unknown?: unknown } };
    try {
      record = JSON.parse(await readFile(recordFile, 'utf8')) as typeof record;
    } catch {
      throw new GitDestinationError(`${path.basename(imageFile)} has no readable provenance file beside it, so it isn’t an image Draftsman finished. Nothing was changed.`);
    }
    if (record?.image?.sha256 !== sha256(bytes)) throw new GitDestinationError(`${path.basename(imageFile)} isn’t the image its provenance file describes. Nothing was changed.`);
    const recordBytes = Buffer.from(JSON.stringify(publicProvenance(record), null, 2) + '\n');

    // 2. Everything that could stop it, before anything is written.
    const folder = await this.folder(root);
    const branch = await this.branch(root);
    const up = await this.upstream(root, branch);
    const address = (await this.line(root, ['remote', 'get-url', '--push', up.remote])) ?? '';
    const remoteRepo = parseRemote(address);
    if (!publicAddress(remoteRepo, up.branch, 'x', this.o.settings.publicUrl)) {
      throw new GitDestinationError(
        this.o.settings.publicUrl
          ? `The publicUrl pattern needs a host, owner or repo that ${up.remote}’s address doesn’t give. Write them out in the pattern. Nothing was changed.`
          : `${up.remote} isn’t on github.com, so Draftsman doesn’t know the public address of a file there. Set publicUrl, such as "https://example.com/{path}". Nothing was changed.`,
      );
    }
    const at = await this.remoteTip(root, up.remote, up.ref);
    if ('ok' in at) throw new GitDestinationError(`${up.remote} can’t be reached. ${gitSaid(at)} Check that git fetch works in ${root}, then try again. Nothing was changed.`);
    if (!at.tip) throw new GitDestinationError(`${up.remote} has no branch ${up.branch} yet. Push it once yourself, then try again. Nothing was changed.`);
    const has = await this.run(root, ['merge-base', '--is-ancestor', at.tip, 'HEAD']);
    if (!has.ok) throw new GitDestinationError(`${up.branch} on ${up.remote} has commits your clone doesn’t. Run git pull in ${root}, then try again. Nothing was changed.`);
    const waiting = await this.onlyOurs(root, at.tip, up.remote, branch);

    // 3. Its place: its own name, or that name with the start of its hash where another file has it.
    const ext = path.extname(imageFile);
    const stem = path.basename(imageFile, ext);
    const inRepo = (name: string) => (folder ? `${folder}/${name}` : name);
    let target: { image: string; record: string; committed: boolean } | undefined;
    for (const base of [stem, `${stem}-${sha256(bytes).slice(0, 8)}`]) {
      const image = inRepo(base + ext);
      const rec = inRepo(`${base}.provenance.json`);
      const committed = await this.committed(root, image);
      if (committed?.equals(bytes)) {
        target = { image, record: rec, committed: true };
        break;
      }
      const free = async (p: string, want: Buffer) => !(await this.committed(root, p)) && (!existsSync(path.join(root, p)) || (await readFile(path.join(root, p)).catch(() => undefined))?.equals(want));
      if (!committed && (await free(image, bytes)) && (await free(rec, recordBytes))) {
        target = { image, record: rec, committed: false };
        break;
      }
    }
    if (!target) throw new GitDestinationError(`${inRepo(stem + ext)} in the clone is another file, and so is the name Draftsman would use instead. Rename one, then try again. Nothing was changed.`);
    if (!this.o.settings.publicUrl && (await this.line(root, ['check-attr', 'filter', '--', target.image]))?.endsWith(': lfs')) {
      throw new GitDestinationError(`The clone keeps ${target.image} in Git LFS, and GitHub’s raw links don’t show those. Choose a folder that isn’t in LFS, or set publicUrl. Nothing was changed.`);
    }

    // 4. The commit, then the push.
    const commit = target.committed ? null : await this.commit(root, target, bytes, recordBytes);
    const pushed = commit !== null || waiting > 0;
    if (pushed) await this.send(root, up, at.tip, branch, target.image);

    // 5. The address, opened the way a reader would.
    const url = publicAddress(remoteRepo, up.branch, target.image, this.o.settings.publicUrl)!;
    const check = await this.check(url, bytes, this.o.settings.publicUrl ? undefined : remoteRepo);
    const notes = check.note ? [check.note] : [];
    if (record.license?.unknown) notes.push('This image’s license is unknown, and it’s now in a repo others may be able to see.');
    return { image: target.image, provenance: target.record, remote: up.remote, branch: up.branch, commit, pushed, url, opens: check.opens, notes };
  }

  /** A file's bytes in the last commit. */
  private async committed(root: string, file: string): Promise<Buffer | undefined> {
    const r = await this.run(root, ['cat-file', 'blob', `HEAD:${file}`]);
    return r.ok ? r.out : undefined;
  }

  private async commit(root: string, target: { image: string; record: string }, image: Buffer, record: Buffer): Promise<string> {
    const files = [target.image, target.record];
    const made: string[] = [];
    const dir = path.dirname(path.join(root, target.image));
    // Worked out here, because on Windows mkdir reports the folders it made in another form.
    const madeFolders: string[] = [];
    for (let d = dir; !existsSync(d); d = path.dirname(d)) madeFolders.push(d);
    const undo = async () => {
      await this.run(root, ['reset', '--quiet', '--', ...files]);
      for (const f of made) await rm(f, { force: true });
      // Only the folders made just now, and only while they're empty.
      for (const d of madeFolders) {
        if (!(await rmdir(d).then(() => true, () => false))) break;
      }
    };
    try {
      await mkdir(dir, { recursive: true });
      for (const [f, b] of [[target.image, image], [target.record, record]] as const) {
        const full = path.join(root, f);
        if (existsSync(full)) continue; // the same bytes, checked above
        await writeFile(full, b, { flag: 'wx' });
        made.push(full);
      }
    } catch (e) {
      await undo();
      throw new GitDestinationError(`The files couldn’t be written to the clone (${(e as Error).message}). Nothing was changed.`);
    }
    const message = [`Add ${path.posix.basename(target.image)}`, files.map((f) => `${TRAILER}: ${f}`).join('\n')];
    let r = await this.run(root, ['add', '--', ...files]);
    // --only leaves whatever else the user has staged staged, and out of this commit.
    if (r.ok) r = await this.run(root, ['commit', '--quiet', '--only', ...message.flatMap((m) => ['-m', m]), '--', ...files]);
    if (!r.ok) {
      await undo();
      throw new GitDestinationError(`Git wouldn’t make the commit. ${gitSaid(r)} The image was taken out of the clone again, and nothing was pushed.`);
    }
    const commit = (await this.line(root, ['rev-parse', 'HEAD']))!;
    const changed = await this.filesOf(root, commit);
    if (JSON.stringify(changed) !== JSON.stringify([...files].sort())) {
      throw new GitDestinationError(`A hook in the clone changed what was committed: ${commit.slice(0, 7)} holds ${changed.join(', ')}. It’s in your clone and wasn’t pushed. Look at it, then push it yourself.`);
    }
    return commit;
  }

  private async send(root: string, up: { remote: string; branch: string; ref: string }, tip: string, branch: string, image: string): Promise<void> {
    // The commit by its ID and the branch by its full name, with no force. The user's settings can't add tags or submodules to it.
    const head = (await this.line(root, ['rev-parse', 'HEAD']))!;
    const r = await this.run(root, ['push', '--quiet', '--no-follow-tags', '--recurse-submodules=no', '--', up.remote, `${head}:${up.ref}`], NETWORK_MS);
    if (r.ok) return;
    const now = await this.remoteTip(root, up.remote, up.ref);
    const known = !('ok' in now);
    if (known && now.tip === head) return; // it arrived, and only the answer was lost
    const state = `The image is committed in your clone (${head.slice(0, 7)} on ${branch}, ${image})`;
    if (!known) throw new GitDestinationError(`The push failed. ${gitSaid(r)} ${state}. ${up.remote} can’t be reached now, so whether the commit arrived isn’t known. Nothing was forced. Try again later: it finishes this push and makes no second commit.`);
    if (now.tip !== tip) throw new GitDestinationError(`The push was rejected, because ${up.branch} on ${up.remote} got new commits meanwhile. ${state}, and isn’t on ${up.remote}. Nothing was forced. Run git pull and git push in ${root}, then try again to get the image’s address.`);
    throw new GitDestinationError(`The push was rejected. ${gitSaid(r)} ${state}, and isn’t on ${up.remote}. Nothing was forced. Once that’s fixed, try again: it pushes this commit and makes no second one.`);
  }

  /** Opens the address with no sign-in, and says why when it doesn't show the image. */
  private async check(url: string, bytes: Buffer, github?: RemoteRepo): Promise<{ opens: boolean; note?: string }> {
    let why = '';
    for (const wait of CHECK_WAITS) {
      if (wait) await this.sleep(wait * 1000);
      try {
        const res = await this.o.http(url, { method: 'GET', headers: { Accept: 'image/*,*/*;q=0.8' }, timeoutMs: 20_000 });
        if (res.status === 200 && res.body.equals(bytes)) return { opens: true };
        why = res.status !== 200 ? `it answered ${res.status}` : res.contentType.startsWith('image/') ? 'it shows a different picture, perhaps an older copy' : 'it shows something that isn’t the picture, perhaps a sign-in page';
        if (res.status === 404 && github && (await this.isPrivate(github))) {
          return { opens: false, note: `The repo ${github.owner}/${github.repo} is private, so readers can’t open the address. The image is pushed. Make the repo public or use another one.` };
        }
      } catch (e) {
        why = (e as Error).message;
      }
    }
    return { opens: false, note: `The image is pushed, but its address doesn’t open yet: ${why}. A site can take a few minutes to publish. Open it yourself before using it.` };
  }

  /** GitHub hides a private repo's page from anyone not signed in; the push just now showed the repo is there. */
  private async isPrivate(r: RemoteRepo): Promise<boolean> {
    const page = await this.o.http(`https://github.com/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.repo)}`, { method: 'GET', headers: { Accept: 'text/html' }, timeoutMs: 20_000 });
    return page.status === 404;
  }
}

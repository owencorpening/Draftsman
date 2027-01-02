// Batch mode: plan_batch finds the articles under a folder or glob and dry-runs
// the whole job without changing anything; summarize_batch reports, per
// article, what changed since the plan. The AI does the work in between, one
// article and one job at a time, with the user's auto-accept settings.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { DEFAULT_SUMMARY_HEADINGS, findSummary } from './carousel.js';
import { EXPORT_RECORD } from './export.js';
import { textHash, type Changes, type ChangeTool, type Entry } from './changes.js';
import { renumberFigures } from './figures.js';
import { Articles } from './articles.js';
import { FormatError, lockFiles, looksLikeGoogleDoc, notAnArticle } from './formats/index.js';
import { ImageError } from './images.js';
import { findLists } from './lists.js';
import { findBlockquotes } from './quotes.js';
import { findSlots } from './slots.js';
import { autoAcceptSettings, type AutoAccept, type Config } from './config.js';
import { makeFolder, replaceFile } from './safe-write.js';
import { findTables } from './tables.js';
import { plainLine } from './where.js';

/** Folders a batch never walks into, besides any whose name starts with a dot. */
export const SKIPPED_FOLDERS = new Set([
  'node_modules',
  'bower_components',
  'src',
  'lib',
  'dist',
  'build',
  'out',
  'vendor',
  'target',
  'coverage',
  '__pycache__',
  'venv',
]);

export const MAX_ARTICLES = 200;

const ARTICLE = /\.(md|markdown|docx)$/i;
/** Word's and LibreOffice's lock files beside an open document. */
const LOCK = /^(~\$|\.~lock\.)/;
/** Carousel decks build_carousel wrote beside an article. */
const DECK = /-carousel\.md$/i;
const GLOB_CHARS = /[*?{[]/;

export const skipFolder = (name: string): boolean => name.startsWith('.') || SKIPPED_FOLDERS.has(name);

/** A glob over forward-slash paths: *, **, ?, {a,b} and [abc]. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  let depth = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        const slash = glob[i + 2] === '/';
        re += slash ? '(?:.*/)?' : '.*';
        i += slash ? 2 : 1;
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else if (c === '{') {
      re += '(?:';
      depth++;
    } else if (c === '}' && depth) {
      re += ')';
      depth--;
    } else if (c === ',' && depth) re += '|';
    else if (c === '[') {
      const end = glob.indexOf(']', i + 1);
      if (end < 0) re += '\\[';
      else {
        re += '[' + glob.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']';
        i = end;
      }
    } else re += c.replace(/[.+^$()|\\\]]/g, '\\$&');
  }
  if (depth) throw new ImageError(`The pattern ${glob} has an unclosed {.`);
  return new RegExp(`^${re}$`);
}

const posix = (p: string) => p.split(path.sep).join('/');

async function walk(dir: string, out: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  // A copy export_article made isn't an article to work on.
  if (entries.some((e) => e.name === EXPORT_RECORD)) return;
  for (const e of entries) {
    const full = path.join(dir, e.name);
    // Symlinks aren't followed, so a link can't loop or lead out of the tree.
    if (e.isDirectory()) {
      if (!skipFolder(e.name)) await walk(full, out);
    } else if (e.isFile() && ARTICLE.test(e.name) && !DECK.test(e.name) && !LOCK.test(e.name)) out.push(full);
  }
}

/** The articles (markdown and Word files) a folder, file or glob names, sorted by path. */
export async function findArticles(target: string, cwd: string): Promise<string[]> {
  const found = await findUnsorted(target, cwd);
  return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

async function findUnsorted(target: string, cwd: string): Promise<string[]> {
  const t = target.trim();
  if (!t) throw new ImageError('Give a folder or a file pattern, like "posts" or "posts/**/*.md".');
  if (!GLOB_CHARS.test(t)) {
    const full = path.resolve(cwd, t);
    const s = await stat(full).catch(() => undefined);
    if (!s) throw new ImageError(`${full} does not exist.`);
    if (s.isFile()) {
      if (!ARTICLE.test(full)) throw new ImageError(notAnArticle(t));
      return [full];
    }
    const out: string[] = [];
    await walk(full, out);
    return out;
  }
  // The fixed part before the first wildcard is walked as given, even a dot folder the user named.
  const parts = posix(t).split('/');
  const first = parts.findIndex((p) => GLOB_CHARS.test(p));
  const base = path.resolve(cwd, parts.slice(0, first).join('/') || '.');
  const match = globToRegExp(parts.slice(first).join('/'));
  const out: string[] = [];
  await walk(base, out);
  return out.filter((f) => match.test(posix(path.relative(base, f))));
}

type Git = (args: string[], cwd: string) => Promise<{ ok: boolean; out: string; missing?: boolean }>;

const liveGit: Git = (args, cwd) =>
  new Promise((resolve) => {
    execFile('git', args, { cwd, maxBuffer: 1 << 20 }, (err, stdout) => {
      const missing = (err as NodeJS.ErrnoException | null)?.code === 'ENOENT';
      resolve({ ok: !err, out: String(stdout), ...(missing ? { missing } : {}) });
    });
  });

/** Git's view of an article; a Google Doc has no git copy at all. */
export type GitState = 'clean' | 'modified' | 'untracked' | 'ignored' | 'not under git' | 'git not installed' | 'google doc';

/** Whether git has an article committed exactly as it stands. */
export async function gitState(file: string, git: Git = liveGit): Promise<GitState> {
  const dir = path.dirname(file);
  const top = await git(['rev-parse', '--show-toplevel'], dir);
  if (top.missing) return 'git not installed';
  if (!top.ok) return 'not under git';
  const s = await git(['status', '--porcelain=v1', '--ignored', '--', path.basename(file)], dir);
  if (!s.ok) return 'not under git';
  const line = s.out.split('\n').find((l) => l.trim());
  if (!line) return 'clean';
  if (line.startsWith('??')) return 'untracked';
  if (line.startsWith('!!')) return 'ignored';
  return 'modified';
}

const REFUSALS: Partial<Record<GitState, string>> = {
  modified: 'It has uncommitted changes. Commit or stash them first, so the batch’s changes stand apart.',
  untracked: 'Git doesn’t have it yet. Commit it first, so the batch’s changes stand apart.',
  ignored: 'Git ignores it, so there is no committed copy to go back to.',
};

export interface Work {
  imageSpots: number;
  tables: number;
  lists: number;
  blockquotes: number;
  figuresOutOfOrder: boolean;
  summaryBlock: boolean;
}

export function workIn(text: string, summaryHeadings = DEFAULT_SUMMARY_HEADINGS): Work {
  let summaryBlock = false;
  try {
    summaryBlock = findSummary(text, summaryHeadings) !== null;
  } catch {
    // A malformed summary is the carousel job's to report.
  }
  return {
    imageSpots: findSlots(text).length,
    tables: findTables(text).length,
    lists: findLists(text).length,
    blockquotes: findBlockquotes(text).filter((b) => b.kind !== 'alert').length,
    figuresOutOfOrder: renumberFigures(text).text !== text,
    summaryBlock,
  };
}

/**
 * What the plan says about pull quotes. They're always on offer: they come
 * from the article's own sentences, so a plan with no quotes set apart
 * still has them. Says how to turn on what isn't on.
 */
export function pullQuoteNote(blockquotes: number, googleDocs: boolean, quoteStyle: boolean, autoAccepted: boolean): string {
  const parts = ['Pull quotes: Draftsman can suggest pull quotes from each article’s own sentences, by your rules for picking them, and place the ones you choose as styled images.'];
  if (blockquotes) parts.push(`It also found ${blockquotes} quote${blockquotes === 1 ? '' : 's'} already set apart, which it can turn into the same images.`);
  if (googleDocs && !quoteStyle) {
    parts.push(
      'In a Google Doc it can’t yet tell which paragraphs are quotes you set apart, because no quote style is named. To turn that on, add the paragraph style you set quotes in to .draftsman/config.json, like { "google": { "quoteStyle": "Heading 6" } }.',
    );
  }
  parts.push(
    autoAccepted
      ? 'They are on auto-accept, so a batch places them without asking.'
      : 'They are suggested for you to choose; to let a batch place them without asking, set { "autoAccept": { "pullquotes": true } } in .draftsman/config.json.',
  );
  return parts.join(' ');
}

interface SavedPlan {
  batch: string;
  createdAt: string;
  target: string;
  articles: { path: string; hash: string; git: GitState }[];
  refused: { path: string; reason: string }[];
  /** For a batch that goes on with one that was stopped: when the first of them was planned. Its changes count as this one's. */
  since?: string;
  /** When summarize_batch ended it, or a later batch took it over. One without was stopped. */
  ended?: string;
}

/** What a batch that was stopped had done, for the one that goes on with it. */
export interface Earlier {
  batch: string;
  planned: string;
  /** Articles it changed. Work still to do in them is in the new plan. */
  changed: { path: string; summary: string; changes: string[] }[];
  /** Articles it hadn't changed. */
  notChanged: string[];
  say: string;
}

export interface BatchOptions {
  cwd: string;
  cacheDir: string;
  config: Pick<Config, 'autoAccept' | 'carousel'> & { google?: { quoteStyle?: string | undefined } };
  changes: Changes;
  /** Opens each article, a Google Doc included; without one, files only. */
  articles?: Articles;
  /** How many review_article findings an article has (without link checks); its count goes in the summary. */
  findings?: (path: string) => Promise<number>;
  git?: Git;
  now?: () => Date;
}

export class Batch {
  private readonly articles: Articles;

  constructor(private readonly o: BatchOptions) {
    this.articles = o.articles ?? new Articles(o.cwd);
  }

  private planFile(id: string): string {
    if (!/^[a-f0-9]{12}$/.test(id)) throw new ImageError(`${id} isn’t a batch id from plan_batch.`);
    return path.join(this.o.cacheDir, 'batches', `${id}.json`);
  }

  private async savePlan(plan: SavedPlan): Promise<void> {
    const file = this.planFile(plan.batch);
    await makeFolder(path.dirname(file));
    await replaceFile(file, JSON.stringify(plan, null, 2), 'The batch’s plan');
  }

  /** The newest batch with one of these articles in it that was planned, changed something and was never summarized. */
  private async stopped(files: string[]): Promise<{ plan: SavedPlan; changes: Map<string, Entry[]>; texts: Map<string, string> } | undefined> {
    const dir = path.join(this.o.cacheDir, 'batches');
    const plans: SavedPlan[] = [];
    for (const f of (await readdir(dir).catch(() => [])).filter((n) => /^[a-f0-9]{12}\.json$/.test(n))) {
      const p = await readFile(path.join(dir, f), 'utf8').then((t) => JSON.parse(t) as SavedPlan).catch(() => undefined);
      if (p && !p.ended && p.articles.some((a) => files.includes(a.path))) plans.push(p);
    }
    plans.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    for (const plan of plans) {
      const changes = new Map<string, Entry[]>();
      const texts = new Map<string, string>();
      for (const a of plan.articles) {
        const text = await this.articles.open(a.path).then((v) => v.text).catch(() => undefined);
        if (text !== undefined) texts.set(a.path, text);
        const since = (await this.o.changes.list(a.path, text)).filter((e) => e.at >= (plan.since ?? plan.createdAt));
        if (since.length) changes.set(a.path, since);
      }
      if (changes.size) return { plan, changes, texts };
    }
    return undefined;
  }

  /** The dry run: what each article holds and whether it may be changed. Changes nothing in the project. */
  async plan(args: { target: string }) {
    // Google Docs are named one by one, by link: they have no folder to look in.
    const links = args.target.trim().split(/[\s,]+/);
    const doc = links.every(looksLikeGoogleDoc);
    const files = doc ? [...new Set(links.map((l) => this.articles.path(l)))] : await findArticles(args.target, this.o.cwd);
    if (!files.length) throw new ImageError(`No articles (markdown or Word files) found for ${args.target} (node_modules, dot folders and code folders are skipped).`);
    const listed = files.slice(0, MAX_ARTICLES);
    const autoAccept: AutoAccept = autoAcceptSettings(this.o.config);
    const headings = this.o.config.carousel.summaryHeadings ?? DEFAULT_SUMMARY_HEADINGS;

    const articles: { path: string; git: GitState; work: Work }[] = [];
    const refused: { path: string; reason: string }[] = [];
    const saved: SavedPlan['articles'] = [];
    const outsideGit = new Set<string>();
    let gitMissing = false;

    const docs: string[] = [];
    const before = await this.stopped(files);

    for (const file of listed) {
      const state: GitState = doc ? 'google doc' : await gitState(file, this.o.git);
      // A batch that was stopped left its own changes uncommitted: they're no reason to refuse the article, if they're all there is.
      const reason = state === 'modified' && before && onlyOurs(before, file) ? undefined : REFUSALS[state];
      if (reason) {
        refused.push({ path: file, reason });
        continue;
      }
      const lock = await openLock(file);
      if (lock) {
        refused.push({ path: file, reason: `open in Word or LibreOffice (its lock file ${path.basename(lock)} is beside it); close it there and plan again` });
        continue;
      }
      if (state === 'not under git') outsideGit.add(path.dirname(file));
      if (state === 'git not installed') gitMissing = true;
      if (state === 'google doc') docs.push(file);
      let text: string;
      try {
        text = (await this.articles.open(file)).text;
      } catch (e) {
        if (!(e instanceof FormatError)) throw e;
        refused.push({ path: file, reason: e.message });
        continue;
      }
      articles.push({ path: file, git: state, work: workIn(text, headings) });
      saved.push({ path: file, hash: before?.plan.articles.find((a) => a.path === file)?.hash ?? textHash(text), git: state });
    }

    const warnings: string[] = [];
    if (gitMissing) warnings.push('Git isn’t installed, so nothing could be checked for uncommitted changes. undo_change is the only way back for every article.');
    for (const dir of outsideGit) warnings.push(`${dir} isn’t under git. undo_change is the only way back for its articles.`);
    for (const d of docs) warnings.push(`${d} is a Google Doc, so git has no copy of it to go back to. undo_change is the only way back for it.`);
    if (files.length > listed.length) warnings.push(`Found ${files.length} articles; only the first ${MAX_ARTICLES} are in this batch. Narrow the pattern to reach the rest.`);
    if (autoAccept.tables) warnings.push('Tables are on auto-accept: every table becomes a new Google Sheet that anyone with the link can open.');
    if (autoAccept.images) warnings.push('Images are on auto-accept, but never one whose license is unknown: those fail check_license, and only the user can say yes to one, image by image.');

    const batch = randomBytes(6).toString('hex');
    const pullQuotes = pullQuoteNote(articles.reduce((n, a) => n + a.work.blockquotes, 0), docs.length > 0, !!this.o.config.google?.quoteStyle, autoAccept.pullquotes);
    const plan: SavedPlan = { batch, createdAt: (this.o.now ?? (() => new Date()))().toISOString(), target: args.target, articles: saved, refused, ...(before ? { since: before.plan.since ?? before.plan.createdAt } : {}) };
    if (articles.length) {
      // What the stopped batch has that this one doesn't stays in its own plan, to be found again.
      await this.savePlan(plan);
      if (before) {
        const left = before.plan.articles.filter((a) => !saved.some((s) => s.path === a.path));
        await this.savePlan({ ...before.plan, ...(left.length ? { articles: left } : { ended: plan.createdAt }) });
      }
    }
    return {
      batch: articles.length ? batch : null,
      target: args.target,
      dryRun: true,
      autoAccept,
      articles,
      refused,
      warnings,
      pullQuotes,
      found: files.length,
      ...(before ? { earlier: earlier(before) } : {}),
    };
  }

  /** One entry per article in the batch: what changed through Draftsman's tools since the plan. */
  async summarize(args: { batch: string }) {
    const plan = await readFile(this.planFile(args.batch), 'utf8')
      .then((t) => JSON.parse(t) as SavedPlan)
      .catch(() => {
        throw new ImageError(`There’s no batch ${args.batch}. Start one with plan_batch.`);
      });
    const articles = [];
    for (const a of plan.articles) {
      const text = await this.articles
        .open(a.path)
        .then((v) => v.text)
        .catch(() => undefined);
      const entries = (await this.o.changes.list(a.path, text)).filter((e) => e.at >= (plan.since ?? plan.createdAt));
      const changes = entries.map((e) => ({
        tool: (e.tool ?? 'apply_change') as ChangeTool,
        at: e.at,
        startLine: e.start + 1,
        linesBefore: e.original.length,
        linesAfter: e.replacement.length,
      }));
      let note: string | undefined;
      if (text === undefined) note = a.git === 'google doc' ? 'The Doc can’t be opened.' : 'The file is gone.';
      else if (!changes.length && textHash(text) !== a.hash) note = 'Changed since the plan, but not through a Draftsman tool, so undo_change can’t reverse it.';
      const findings = text !== undefined && this.o.findings ? await this.o.findings(a.path).catch(() => undefined) : undefined;
      articles.push({
        path: a.path,
        summary: summaryOf(changes.map((c) => c.tool)),
        changes,
        ...(findings !== undefined ? { findings } : {}),
        ...(note ? { note } : {}),
      });
    }
    // A summary is how a batch ends: planning the same articles again starts a new one. It can't be lost by this failing.
    await this.savePlan({ ...plan, ended: (this.o.now ?? (() => new Date()))().toISOString() }).catch(() => undefined);
    return {
      batch: plan.batch,
      target: plan.target,
      planned: plan.createdAt,
      articles,
      refused: plan.refused,
      undo: 'Each change above is one edit; undo_change on an article reverses its changes one at a time, newest first.',
      review:
        'The findings counts were counted just now, after the batch’s changes. Earlier review_article results are out of date: ' +
        'run review_article on each article that has findings to list them, rather than going by what was found before.',
    };
  }
}

/** Whether all that changed in an article since a batch was planned is the batch's own changes, one after the other. */
function onlyOurs({ plan, changes, texts }: { plan: SavedPlan; changes: Map<string, Entry[]>; texts: Map<string, string> }, file: string): boolean {
  const planned = plan.articles.find((a) => a.path === file);
  const text = texts.get(file);
  if (!planned || text === undefined) return false;
  let at = planned.hash;
  for (const e of changes.get(file) ?? []) {
    if (!e.to || e.from !== at) return false;
    at = e.to;
  }
  return at === textHash(text);
}

const summaryOf = (tools: ChangeTool[]) => (tools.length ? `${tools.length} change${tools.length > 1 ? 's' : ''}: ${countBy(tools)}` : 'No changes.');

/** The first words a change put in, to tell one from another. */
function wordsOf(e: Entry): string {
  const line = plainLine(e.replacement.find((l) => l.trim() && !/^\s*(-{3,}|\|[-:| ]+\|)\s*$/.test(l)) ?? '');
  const what = CHANGE_WORDS[e.tool ?? 'apply_change'][0];
  return line ? `${what}: ${line.length > 80 ? `${line.slice(0, 79)}…` : line}` : `${what}: text taken out`;
}

function earlier({ plan, changes }: { plan: SavedPlan; changes: Map<string, Entry[]> }): Earlier {
  const changed = [...changes].map(([p, es]) => ({ path: p, summary: summaryOf(es.map((e) => e.tool ?? 'apply_change')), changes: es.map(wordsOf) }));
  const notChanged = plan.articles.map((a) => a.path).filter((p) => !changes.has(p));
  return {
    batch: plan.batch,
    planned: plan.createdAt,
    changed,
    notChanged,
    say:
      `An earlier batch on these articles was stopped before its summary. It had changed ${changed.length} of ${plan.articles.length}; its changes are still there. ` +
      'This plan goes on from there: it lists only the work that is left, and its summary will count both. Tell the user what was done and what wasn’t, and don’t do again what is listed under changed.',
  };
}

/** Each tool's change in the user's words, one and many. */
const CHANGE_WORDS: Record<ChangeTool, [string, string]> = {
  place_image: ['image placed', 'images placed'],
  render_table: ['table made a figure', 'tables made figures'],
  picture_to_table: ['picture replaced by a table', 'pictures replaced by tables'],
  render_pullquote: ['pull quote placed', 'pull quotes placed'],
  set_table_source: ['table source', 'table sources'],
  save_table: ['table figure linked to its data file', 'table figures linked to their data files'],
  render_cover: ['cover placed', 'covers placed'],
  renumber_figures: ['figure renumbering', 'figure renumberings'],
  apply_change: ['text edit', 'text edits'],
};

function countBy(xs: ChangeTool[]): string {
  const counts = new Map<ChangeTool, number>();
  for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1);
  return [...counts].map(([k, n]) => `${n} ${CHANGE_WORDS[k][n === 1 ? 0 : 1]}`).join(', ');
}

/** A Word or LibreOffice lock file beside a .docx, which means the document is open there. */
async function openLock(file: string): Promise<string | undefined> {
  if (!/\.docx$/i.test(file)) return undefined;
  for (const lock of lockFiles(file)) if (existsSync(lock)) return lock;
  return undefined;
}

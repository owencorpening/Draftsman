// apply_change and undo_change: one accepted edit at a time, each reversible.
//
// A change names the exact lines it replaces, so it is never made against a
// stale reading. The history lives in Draftsman's cache folder, one file per
// article, never beside the article.
//
// A change to a file goes in the history just before the file is replaced,
// marked `unsure`, and the mark comes off after. If Draftsman is stopped in
// between, the next look at the article's text tells whether the change is in.

import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { Articles, type Article } from './articles.js';
import type { SavedBlock } from './formats/index.js';
import { ImageError } from './images.js';
import { formatDoc, parseDoc } from './markdown.js';
import { makeFolder, replaceFile, withLock } from './safe-write.js';

/** The tools whose edits go in the undo history. */
export type ChangeTool = 'apply_change' | 'render_pullquote' | 'renumber_figures' | 'place_image' | 'render_table' | 'render_cover' | 'save_table' | 'set_table_source' | 'picture_to_table';

export interface Entry {
  at: string;
  /** The tool that made the change; histories written before this field are apply_change. */
  tool?: ChangeTool;
  /** 0-based line where the change was made. */
  start: number;
  original: string[];
  replacement: string[];
  /** The lines around the change, to find a deletion again. */
  before: string | null;
  after: string | null;
  /** For a Word file, the blocks the change took out, so undo puts them back with their own look. */
  saved?: SavedBlock[];
  /** Hashes of the article's text just before and after the change; histories written before these fields have none. */
  from?: string;
  to?: string;
  /** Names an entry while its change is being written. Left on, Draftsman was stopped and the change may not be in the article. */
  unsure?: string;
  /** The hash of the article's text without this change: set while undo writes that text. */
  undoing?: string;
}

export const textHash = (text: string): string => createHash('sha256').update(text).digest('hex');

const HISTORY = 'Draftsman’s undo history';

/** Lines of a snippet the AI sent: line endings normalized, one trailing newline dropped. */
const linesOf = (s: string): string[] => {
  const t = s.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  return t === '' ? [] : t.split('\n');
};

const same = (a: string[], b: string[]) => a.length === b.length && a.every((l, i) => l === b[i]);

/** What undoing leaves behind, by tool, so the user isn't surprised. */
const UNDO_NOTES: Partial<Record<ChangeTool, string>> = {
  place_image: 'The image file and its provenance file are still in the images folder; delete them if you no longer want them.',
  render_pullquote: 'The pull quote image and its provenance file are still in the images folder; delete them if you no longer want them.',
  render_cover: 'The cover image and its provenance file are still in the images folder; delete them if you no longer want them.',
  save_table: 'The figure’s link is as it was. The data file is still beside the article; delete it if you no longer want it.',
  picture_to_table: 'The picture is back in the article.',
  render_table:
    'The table is back, but the Google Sheet made for it is still in your Drive and anyone with its link can still open it. Delete it in Drive if you no longer want it. The image file is still in the images folder.',
};

export class Changes {
  private readonly articles: Articles;

  constructor(private readonly o: { cwd: string; cacheDir: string; articles?: Articles; now?: () => Date }) {
    this.articles = o.articles ?? new Articles(o.cwd);
  }

  private historyFile(full: string): string {
    return path.join(this.o.cacheDir, 'changes', createHash('sha256').update(full).digest('hex') + '.json');
  }

  /** The changes on file. Given the article's text, without those that text shows never got in, or were undone. */
  private async history(full: string, text?: string): Promise<Entry[]> {
    let changes: Entry[];
    try {
      const h = JSON.parse(await readFile(this.historyFile(full), 'utf8')) as { path: string; changes: Entry[] };
      changes = h.path === full ? h.changes : [];
    } catch {
      return [];
    }
    if (text === undefined) return changes;
    const now = textHash(text);
    for (let last = changes.at(-1); last && ((last.unsure && last.from === now) || last.undoing === now); last = changes.at(-1)) changes.pop();
    return changes;
  }

  /** Changes the history on file, one Draftsman at a time. `text` is the article's text before the change being made. */
  private async update(full: string, change: (history: Entry[]) => Entry[], text?: string): Promise<Entry[]> {
    const file = this.historyFile(full);
    await makeFolder(path.dirname(file));
    return withLock(
      file,
      async () => {
        const changes = change(await this.history(full, text));
        await replaceFile(file, JSON.stringify({ path: full, changes }, null, 2), HISTORY);
        return changes;
      },
      HISTORY,
    );
  }

  /** Writes a change down before the article is replaced. */
  private async begin(full: string, entry: Entry, before: string, after: string): Promise<{ id: string; undoable: number }> {
    const id = randomUUID();
    const history = await this.update(full, (h) => [...h, { ...entry, from: textHash(before), to: textHash(after), unsure: id }], before);
    return { id, undoable: history.length };
  }

  /** The article is written: the change is certain. Failing to say so does no harm, since the article's text says it too. */
  private async settle(full: string, id: string): Promise<void> {
    await this.update(full, (h) =>
      h.map((e) => {
        if (e.unsure !== id) return e;
        const { unsure: _, ...sure } = e;
        return sure;
      }),
    ).catch(() => undefined);
  }

  /** Runs a job that writes an article's file, with its edit recorded as one change. Gives how many can now be undone, or nothing if the text didn't change. */
  async during<T>(tool: ChangeTool, job: () => Promise<T>): Promise<{ done: T; undoable?: number }> {
    const begun: { full: string; id: string; undoable: number }[] = [];
    const done = await this.articles.watch(async (article, now) => {
      const entry = diffEntry(article.text, now.view.text, tool, this.now(), now.saved);
      if (entry) begun.push({ full: article.path, ...(await this.begin(article.path, entry, article.text, now.view.text)) });
    }, job);
    for (const b of begun) await this.settle(b.full, b.id);
    const last = begun.at(-1);
    return last ? { done, undoable: last.undoable } : { done };
  }

  /** Replaces lines startLine..endLine, which must still read `original`, with `replacement`. */
  async apply(args: { path: string; startLine: number; endLine: number; original: string; replacement: string }) {
    const article = await this.articles.open(args.path);
    const full = article.path;
    const doc = parseDoc(article.text);
    const { startLine, endLine } = args;
    if (endLine < startLine || startLine < 1 || endLine > doc.lines.length) {
      throw new ImageError(`Lines ${startLine}–${endLine} aren't in the article, which has ${doc.lines.length} lines.`);
    }
    const current = doc.lines.slice(startLine - 1, endLine);
    if (!same(current, linesOf(args.original))) {
      throw new ImageError(
        `Lines ${startLine}–${endLine} no longer read as expected, so nothing was changed. Read the article again with read_article. They now read:\n${current.join('\n')}`,
      );
    }
    const replacement = linesOf(args.replacement);
    const entry: Entry = {
      at: this.now(),
      tool: 'apply_change',
      start: startLine - 1,
      original: current,
      replacement,
      before: doc.lines[startLine - 2] ?? null,
      after: doc.lines[endLine] ?? null,
    };
    doc.lines.splice(startLine - 1, current.length, ...replacement);
    const text = formatDoc(doc);
    this.articles.takeNotes(full);
    let endAt = startLine + replacement.length - 1;
    let undoable: number;
    if (article.kind === 'gdoc') {
      // History first: if the write fails, the article's text still shows that this change isn't in it.
      const begun = await this.begin(full, entry, article.text, text);
      const written = await this.articles.write(article, text);
      // A Doc may read back a little differently from the markdown written, so the entry is what it now says, with the blocks the write took out.
      const actual = diffEntry(article.text, written.view.text, 'apply_change', this.now(), this.articles.takeSaved(full));
      const sure = { ...(actual ?? entry), from: textHash(article.text), to: textHash(written.view.text) };
      await this.update(full, (h) => h.map((e) => (e.unsure === begun.id ? sure : e)));
      if (actual) endAt = actual.start + actual.replacement.length;
      undoable = begun.undoable;
    } else {
      let begun: { id: string; undoable: number } | undefined;
      await this.articles.write(article, text, undefined, {
        ready: async (now) => {
          // The same goes for a Word file (a picture becomes its media part).
          const actual = article.kind === 'docx' ? diffEntry(article.text, now.view.text, 'apply_change', this.now(), now.saved) : null;
          if (actual) endAt = actual.start + actual.replacement.length;
          begun = await this.begin(full, actual ?? entry, article.text, now.view.text);
        },
      });
      this.articles.takeSaved(full);
      if (begun) await this.settle(full, begun.id);
      undoable = begun?.undoable ?? (await this.history(full, article.text)).length;
    }
    return {
      path: full,
      startLine,
      endLine: endAt,
      replaced: current.length,
      inserted: replacement.length,
      undoable,
      ...this.notes(full),
    };
  }

  /** What the write needs the user to know, such as a picture in a Google Doc that needs its alt text added by hand. */
  private notes(full: string): { notes?: string[] } {
    const notes = this.articles.takeNotes(full);
    return notes.length ? { notes } : {};
  }

  private now(): string {
    return (this.o.now ?? (() => new Date()))().toISOString();
  }

  /**
   * Records an edit another tool already made to an article, as one change
   * undo_change can reverse: the span from the first to the last line that
   * differs. Returns how many changes can now be undone, or null if the text
   * didn't change.
   */
  async record(fullPath: string, beforeText: string, afterText: string, tool: ChangeTool, saved: SavedBlock[] = []): Promise<number | null> {
    const full = articleKey(fullPath);
    const entry = diffEntry(beforeText, afterText, tool, this.now(), saved);
    if (!entry) return null;
    return (await this.update(full, (h) => [...h, { ...entry, from: textHash(beforeText), to: textHash(afterText) }], beforeText)).length;
  }

  /** The changes still in an article's history, oldest first. With the article's text, only those that are in it. */
  async list(fullPath: string, text?: string): Promise<Entry[]> {
    return this.history(articleKey(fullPath), text);
  }

  /** Reverses the last change on the article, where its new text still stands. */
  async undo(args: { path: string }) {
    const full = this.articles.path(args.path);
    const nothing = 'There is no change to undo in this article.';
    if (!(await this.history(full)).length) throw new ImageError(nothing);
    const article: Article = await this.articles.open(args.path);
    const history = await this.history(full, article.text);
    const doc = parseDoc(article.text);
    const { lines } = doc;

    let entry: Entry;
    let spots: number[];
    for (;;) {
      const last = history.at(-1);
      if (!last) throw new ImageError(nothing);
      entry = last;
      spots = standsAt(lines, entry);
      if (spots.length) break;
      // Draftsman was stopped while it wrote this change or took it back, and its text isn't here: the one before is the last.
      if (entry.unsure || entry.undoing) {
        history.pop();
        continue;
      }
      throw new ImageError(
        entry.replacement.length === 0
          ? 'The last change deleted lines, and the text around that spot has been edited since, so it can’t be undone safely. Nothing was changed.'
          : `The last change’s new text has been edited since, so it can’t be undone safely. Nothing was changed. It read:\n${entry.replacement.join('\n')}`,
      );
    }
    const n = entry.replacement.length;
    const at = spots.sort((a, b) => Math.abs(a - entry.start) - Math.abs(b - entry.start))[0]!;
    lines.splice(at, n, ...entry.original);
    this.articles.takeNotes(full);
    const before = history.slice(0, -1);
    const mark = { ...entry, unsure: randomUUID() };
    const marked = (e: Entry) => e.unsure === mark.unsure;
    const write = this.articles.write(article, formatDoc(doc), entry.saved, {
      ready: async (now) => void (await this.update(full, () => [...before, { ...mark, undoing: textHash(now.view.text) }])),
    });
    if (article.kind === 'gdoc') {
      await write;
      await this.update(full, () => before);
    } else {
      try {
        await write;
      } catch (e) {
        // The change is still in, so it is as certain as it was.
        await this.update(full, (h) => h.map((x) => (marked(x) ? entry : x))).catch(() => undefined);
        throw e;
      }
      // If this fails, the article's text says it too: the change is out.
      await this.update(full, (h) => h.filter((x) => !marked(x))).catch(() => undefined);
    }
    this.articles.takeSaved(full);
    const note = UNDO_NOTES[entry.tool ?? 'apply_change'];
    return {
      path: full,
      tool: entry.tool ?? 'apply_change',
      startLine: at + 1,
      endLine: at + entry.original.length,
      restored: entry.original.length,
      undoable: before.length,
      ...(note ? { note } : {}),
      ...this.notes(full),
    };
  }
}

/** Every place a change's new text still stands (0-based; for a deletion, where its neighbors meet). */
function standsAt(lines: string[], entry: Entry): number[] {
  const n = entry.replacement.length;
  const spots: number[] = [];
  for (let p = 0; p + n <= lines.length; p++) {
    if (!same(lines.slice(p, p + n), entry.replacement)) continue;
    if (n === 0 && !((lines[p - 1] ?? null) === entry.before && (lines[p] ?? null) === entry.after)) continue;
    spots.push(p);
  }
  return spots;
}

/**
 * One change from the text before an edit to the text after: the span from the
 * first to the last line that differs. Null when nothing undo can put back by
 * lines changed (no change, or only the line ending or final newline).
 */
/** The key an article's history is kept under: a file's absolute path, or a Google Doc's link as it is. */
const articleKey = (p: string) => (/^https?:\/\//i.test(p) ? p : path.resolve(p));

function diffEntry(beforeText: string, afterText: string, tool: ChangeTool, at: string, saved: SavedBlock[]): Entry | null {
  if (beforeText === afterText) return null;
  const a = parseDoc(beforeText).lines;
  const b = parseDoc(afterText).lines;
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let q = 0;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  if (p === a.length && p === b.length) return null;
  return {
    at,
    tool,
    start: p,
    original: a.slice(p, a.length - q),
    replacement: b.slice(p, b.length - q),
    before: a[p - 1] ?? null,
    after: a[a.length - q] ?? null,
    ...(saved.length ? { saved } : {}),
  };
}

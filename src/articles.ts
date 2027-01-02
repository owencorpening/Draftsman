// Opening and saving the article a tool works on, whatever its format.
//
// Every job reads the article's markdown view and writes its edit back as the
// view's new text (SPEC.md, Decision 7). For a markdown file the view is the
// file's own text and the write is the new text byte for byte, as in every
// earlier version. For a Word file the view is read from the .docx and the
// write rebuilds only the blocks whose lines changed.
//
// One Articles object is shared by the server's jobs, so the blocks a Word
// write took out can go into the undo history with the change that took them.

import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';

import { adapterFor, isArticleFile, notAnArticle, FormatError, type ArticleView, type FormatAdapter, type FormatKind, type SavedBlock, type WriteOptions, type WriteResult } from './formats/index.js';

export interface Article {
  /** Absolute path. */
  path: string;
  kind: FormatKind;
  /** The view the text came from; a write is refused if the file changed since. */
  view: ArticleView;
  /** The article as markdown. Line numbers in tool results refer to this text. */
  text: string;
  /**
   * The folder its own files (pictures, provenance, carousel) go in and are
   * found relative to: beside a file, or .draftsman/gdocs/<document ID> for a Google Doc
   * (and a folder in that for each tab but its first).
   */
  dir: string;
}

/** How a provenance file in `from` names its article: a path relative to it, or a Google Doc's link. */
export function articleRef(article: Pick<Article, 'path' | 'kind'>, from: string): string {
  return article.kind === 'gdoc' ? article.path : path.relative(from, article.path).split(path.sep).join('/');
}

/** Told of a write to an article's file when the new version is ready, before it takes the old one's place. */
export type Ready = (article: Article, now: Pick<WriteResult, 'view' | 'saved'>) => Promise<void>;

export class Articles {
  private readonly watching = new AsyncLocalStorage<Ready>();

  private readonly saved = new Map<string, SavedBlock[]>();
  private readonly notes = new Map<string, string[]>();
  /** Each Google Doc's markdown view as last read or written, for saying where things are in it. */
  private readonly docTexts = new Map<string, string>();

  /** `adapters` are handed to adapterFor beside the built-in ones: the server's Google Docs adapter, or a test's. */
  constructor(
    readonly cwd: string,
    private readonly adapters: FormatAdapter[] = [],
  ) {}

  private adapter(target: string): FormatAdapter {
    return adapterFor(target, this.adapters.find((a) => a.handles(target)));
  }

  /**
   * The article's absolute path, or for a Google Doc its one link (however it
   * was given), refusing anything else. Undo history and notes are keyed by it.
   */
  path(p: string): string {
    const doc = this.adapters.find((a) => a.handles(p));
    if (doc) return doc.key?.(p) ?? p;
    const full = path.resolve(this.cwd, p);
    if (!isArticleFile(full)) throw new FormatError(notAnArticle(p));
    return full;
  }

  async open(p: string): Promise<Article> {
    const full = this.path(p);
    const adapter = this.adapter(full);
    const view = await adapter.read(full, this.cwd);
    if (view.kind === 'gdoc') this.docTexts.set(full, view.text);
    return { path: full, kind: view.kind, view, text: view.text, dir: adapter.folder?.(view) ?? path.dirname(full) };
  }

  /**
   * Writes `text` as the article's new markdown. Refuses, changing nothing, if
   * the file changed since `article` was read. `restore` puts back blocks an
   * earlier write took out, for undo.
   */
  async write(article: Article, text: string, restore?: SavedBlock[], options: Pick<WriteOptions, 'mustKeepPictures' | 'ready'> = {}): Promise<WriteResult> {
    const watch = this.watching.getStore();
    const ready = options.ready ?? (watch && ((now: Pick<WriteResult, 'view' | 'saved'>) => watch(article, now)));
    const result = await this.adapter(article.path).write(article.view, text, { ...options, ...(ready ? { ready } : {}), roots: [this.cwd], ...(restore?.length ? { restore: [...restore] } : {}) });
    if (result.view.kind === 'gdoc') this.docTexts.set(article.path, result.view.text);
    if (result.saved.length) this.saved.set(article.path, [...(this.saved.get(article.path) ?? []), ...result.saved]);
    if (result.notes?.length) this.notes.set(article.path, [...new Set([...(this.notes.get(article.path) ?? []), ...result.notes])]);
    return result;
  }

  /** Runs a job with every write it makes to a file told to `ready` first. */
  watch<T>(ready: Ready, job: () => Promise<T>): Promise<T> {
    return this.watching.run(ready, job);
  }

  /** The bytes of a picture in a Google Doc, from Google. Throws saying why when there are none. */
  async picture(article: Article, url: string): Promise<Buffer> {
    const adapter = this.adapter(article.path);
    if (!adapter.picture) throw new FormatError(`This picture’s address, ${url}, isn’t one Draftsman can open.`);
    return adapter.picture(article.view, url);
  }

  /** A Google Doc's markdown view as last read or written, by its link; undefined for anything else, or a Doc not read yet. */
  docText(p: string): string | undefined {
    return this.docTexts.get(p);
  }

  /** The blocks writes have taken out of an article since the last call, for its undo entry. */
  takeSaved(full: string): SavedBlock[] {
    const s = this.saved.get(full) ?? [];
    this.saved.delete(full);
    return s;
  }

  /**
   * What writes to an article since the last call need the AI to tell the
   * user, such as a picture in a Google Doc that needs its alt text added by hand.
   */
  takeNotes(full: string): string[] {
    const n = this.notes.get(full) ?? [];
    this.notes.delete(full);
    return n;
  }
}

// The markdown adapter: the identity. Its view is the file's own text, each
// view line is the same line of the file, and writing puts the job's new text
// in the file byte for byte, so version 1's behaviour can't change.

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { parseDoc } from '../markdown.js';
import { replaceFile, withLock } from '../safe-write.js';
import { lineSplices } from './diff.js';
import { FormatError, StaleViewError, type ArticleView, type FormatAdapter, type WriteResult } from './types.js';

const EXTENSIONS = new Set(['.md', '.markdown']);

/** A book is about a megabyte of text. Above this it is something else, or has its pictures written into it. */
const MARKDOWN_BYTES = 25 * 1024 * 1024;

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

/** The view of markdown text read from `file`. */
export function markdownView(file: string, text: string): ArticleView {
  const count = parseDoc(text).lines.length;
  return {
    kind: 'markdown',
    target: file,
    text,
    version: hash(text),
    source: (line) => (Number.isInteger(line) && line >= 1 && line <= count ? { kind: 'markdown', line } : undefined),
  };
}

async function readText(file: string): Promise<string> {
  try {
    const { size } = await stat(file);
    if (size > MARKDOWN_BYTES) throw new FormatError(`${file} is over 25 MB, too large for an article. If pictures are written into it, save them as files and link to them.`);
    return await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new FormatError(`${file} does not exist. Check the name, and that your AI app was opened in the folder that holds the article, or give the full path.`);
    throw e;
  }
}

export const markdownAdapter: FormatAdapter = {
  kind: 'markdown',

  handles: (target) => EXTENSIONS.has(path.extname(target).toLowerCase()),

  async read(target, cwd) {
    const file = path.resolve(cwd, target);
    return markdownView(file, await readText(file));
  },

  async write(view, newText, options = {}): Promise<WriteResult> {
    if (view.kind !== 'markdown') throw new FormatError(`A ${view.kind} view can't be written as markdown.`);
    const unchanged = async () => {
      if (hash(await readText(view.target)) !== view.version) throw new StaleViewError(`${view.target} changed since it was read. Read it again and redo the change.`);
    };
    const result: WriteResult = { view: markdownView(view.target, newText), splices: lineSplices(view.text, newText), saved: [] };
    await unchanged();
    if (newText === view.text) return result;
    await withLock(view.target, async () => {
      await unchanged();
      await options.ready?.(result);
      await replaceFile(view.target, newText);
    });
    return result;
  },
};

// Files an article names: its pictures, mostly. An article someone else wrote
// can name any file on the computer, by a path with ../ in it, a whole path or
// a symbolic link, and a picture goes places: into a Word file, a Google Doc,
// an export, the AI's eyes. So a file is read only from the article's own
// folder or the working folder, wherever links lead.

import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

/** A picture or data file larger than this isn't read. */
export const ARTICLE_FILE_BYTES = 100 * 1024 * 1024;

/** missing: no such file, or not a file. outside: it is somewhere the article may not point. large: over the limit. */
export type FileProblem = 'missing' | 'outside' | 'large';

/** Why a file isn't used, to put after its name. */
export const PROBLEM: Record<FileProblem, string> = {
  missing: 'isn’t there',
  outside: 'is outside the article’s folder and the working folder, so Draftsman doesn’t open it. If you want to use it, copy it into the article’s folder',
  large: 'is over 100 MB, too large to use',
};

const under = (root: string, file: string) => {
  const rel = path.relative(root, file);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/**
 * Where a file really is, if it is in one of `roots`. The path as written is
 * looked at first, before the disk is: on Windows, only asking for a file on
 * another computer signs in there.
 */
export async function locate(file: string, roots: readonly string[], limit = ARTICLE_FILE_BYTES): Promise<{ real: string; problem?: undefined } | { problem: FileProblem }> {
  const real = await Promise.all(roots.map((r) => realpath(r).catch(() => path.resolve(r))));
  if (![...roots.map((r) => path.resolve(r)), ...real].some((r) => under(r, file))) return { problem: 'outside' };
  const found = await realpath(file).catch(() => undefined);
  if (!found) return { problem: 'missing' };
  if (!real.some((r) => under(r, found))) return { problem: 'outside' };
  const s = await stat(found).catch(() => undefined);
  if (!s?.isFile()) return { problem: 'missing' };
  return s.size > limit ? { problem: 'large' } : { real: found };
}

/** The file's bytes, or why there are none. */
export async function readArticleFile(file: string, roots: readonly string[], limit = ARTICLE_FILE_BYTES): Promise<Buffer | FileProblem> {
  const at = await locate(file, roots, limit);
  if (at.problem) return at.problem;
  return readFile(at.real).catch(() => 'missing' as const);
}

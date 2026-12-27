// Line splices between two versions of a view.
//
// The Word and Google Docs adapters rewrite only the blocks a job changed,
// so a figure renumbering that touches five captions must come out as five
// small splices, not one splice from the first caption to the last.

import { formatDoc, parseDoc } from '../markdown.js';
import type { Splice } from './types.js';

/** Past this many cells (old lines times new lines, after trimming what's equal at both ends) the diff gives one splice for the middle. */
export const MAX_DIFF_CELLS = 4_000_000;

/**
 * The splices that turn `before` into `after`, comparing lines (line endings
 * and the final newline are not compared). Splices are in document order and
 * don't overlap; each `start` is a line of `before`.
 */
export function lineSplices(before: string, after: string): Splice[] {
  const a = parseDoc(before).lines;
  const b = parseDoc(after).lines;

  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;

  const am = a.slice(head, a.length - tail);
  const bm = b.slice(head, b.length - tail);
  if (am.length === 0 && bm.length === 0) return [];
  if (am.length === 0 || bm.length === 0 || am.length * bm.length > MAX_DIFF_CELLS) {
    return [{ start: head + 1, remove: am, insert: bm }];
  }

  // Longest common subsequence of the middle, by dynamic programming.
  // lcs[i][j] = the weight of the LCS of am[i..] and bm[j..], stored row by row.
  // A line of text outweighs every blank line together: matching a blank line instead
  // of an unchanged paragraph would have that paragraph taken out and written again.
  const n = am.length;
  const m = bm.length;
  const width = m + 1;
  const text = Math.min(n, m) + 1;
  const weight = am.map((line) => (line.trim() === '' ? 1 : text));
  const lcs = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * width + j] = am[i] === bm[j] ? lcs[(i + 1) * width + j + 1]! + weight[i]! : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!);
    }
  }

  const splices: Splice[] = [];
  let open: Splice | undefined;
  const close = () => {
    if (open) splices.push(open);
    open = undefined;
  };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && am[i] === bm[j]) {
      close();
      i++;
      j++;
    } else if (j < m && (i === n || lcs[i * width + j + 1]! >= lcs[(i + 1) * width + j]!)) {
      open ??= { start: head + i + 1, remove: [], insert: [] };
      open.insert.push(bm[j]!);
      j++;
    } else {
      open ??= { start: head + i + 1, remove: [], insert: [] };
      open.remove.push(am[i]!);
      i++;
    }
  }
  close();
  return splices;
}

/** Applies splices made by lineSplices to `before`, keeping its line endings and final newline. */
export function applySplices(before: string, splices: Splice[]): string {
  const doc = parseDoc(before);
  // An empty text has no line ending of its own; new lines end with one, as a markdown file does.
  if (before === '') doc.finalNewline = true;
  for (const s of [...splices].sort((x, y) => y.start - x.start)) {
    const at = s.start - 1;
    const found = doc.lines.slice(at, at + s.remove.length);
    if (at < 0 || at > doc.lines.length || found.length !== s.remove.length || found.some((l, k) => l !== s.remove[k])) {
      throw new Error(`The splice at line ${s.start} doesn't match the text it removes.`);
    }
    doc.lines.splice(at, s.remove.length, ...s.insert);
  }
  return formatDoc(doc);
}

// Which blocks of a document a job's edit touches, for any format's writer.
//
// A job's edit is the view's new text. Each change is widened to whole
// markdown blocks (runs of non-blank lines), so a writer rebuilds whole
// paragraphs and tables and never half of one. Inside a changed region, the
// document's own blocks that still read the same are kept as they are, and the
// rest are paired with new blocks of the same kind, so a rebuilt block can take
// on the look of the one it replaces.

import { CAPTION } from '../figures.js';
import { parseBlocks, plainInline, type Block } from './blocks.js';
import { FormatError, type ArticleView, type SavedBlock, type Splice } from './types.js';

export const linesOf = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'));

/** One of the document's own blocks, with its view lines. */
export interface Unit<E> {
  element: E;
  lines: string[];
}

export interface Region<E> {
  /** First and last old view line (1-based); hi < lo for a pure insert before line lo. */
  lo: number;
  hi: number;
  /** The document's blocks the region's old lines came from, in order. */
  units: Unit<E>[];
  /** The markdown blocks the region becomes. */
  fresh: Block[];
  /** New block index -> unit index, for blocks that read exactly as before. */
  kept: Map<number, number>;
  /** New block index -> unit index of the same kind it replaces, for blocks being rebuilt. */
  pairs: Map<number, number>;
}

/**
 * The regions an edit changes, in document order. `elementAt` gives the
 * document block a view line came from (the same object for every line of it).
 */
export function planRegions<E>(view: ArticleView, splices: Splice[], elementAt: (line: number) => E | undefined): Region<E>[] {
  const old = linesOf(view.text);

  // Markdown blocks in the old view: runs of non-blank lines.
  const groupStart: number[] = [];
  const groupEnd: number[] = [];
  for (let l = 1; l <= old.length; l++) {
    if (old[l - 1]!.trim() === '') continue;
    groupStart[l] = l > 1 && old[l - 2]!.trim() !== '' ? groupStart[l - 1]! : l;
  }
  for (let l = old.length; l >= 1; l--) {
    if (old[l - 1]!.trim() === '') continue;
    groupEnd[l] = l < old.length && old[l]!.trim() !== '' ? groupEnd[l + 1]! : l;
  }

  // Each splice widened to whole blocks; overlapping ones merged.
  const spans: { lo: number; hi: number; splices: Splice[] }[] = [];
  for (const s of splices) {
    let lo = s.start;
    let hi = s.start + s.remove.length - 1;
    if (s.remove.length) {
      if (groupStart[lo]) lo = groupStart[lo]!;
      if (groupEnd[hi]) hi = groupEnd[hi]!;
    } else if (groupStart[lo] && groupStart[lo - 1] && groupStart[lo] === groupStart[lo - 1]) {
      lo = groupStart[s.start]!;
      hi = groupEnd[s.start]!;
    }
    const last = spans[spans.length - 1];
    if (last && lo <= last.hi) {
      last.hi = Math.max(last.hi, hi);
      last.splices.push(s);
    } else spans.push({ lo, hi, splices: [s] });
  }

  return spans.map((span) => {
    // The region's new lines: its old lines with its splices applied.
    const lines = old.slice(span.lo - 1, Math.max(span.lo - 1, span.hi));
    for (const s of [...span.splices].sort((a, b) => b.start - a.start)) lines.splice(s.start - span.lo, s.remove.length, ...s.insert);
    const fresh = parseBlocks(lines);

    const units: Unit<E>[] = [];
    for (let l = span.lo; l <= span.hi; l++) {
      const el = elementAt(l);
      if (el === undefined) continue;
      const last = units[units.length - 1];
      if (last?.element === el) last.lines.push(old[l - 1]!);
      else units.push({ element: el, lines: [old[l - 1]!] });
    }

    const kept = matchUnits(units, fresh);
    return { lo: span.lo, hi: span.hi, units, fresh, kept, pairs: pairUp(units, fresh, kept) };
  });
}

/** A block's kind, for pairing: headings by level, lists by type and level, captions apart from other paragraphs. */
export function kindOf(block: Block): string {
  switch (block.kind) {
    case 'heading':
      return `heading${block.level}`;
    case 'list':
      return `list${block.ordered}${block.level}`;
    case 'paragraph':
      return CAPTION.test(plainInline(block.inline)) ? 'caption' : 'paragraph';
    default:
      return block.kind;
  }
}

/** A unit's kind, from its own view lines. */
export function unitKind<E>(unit: Unit<E>): string {
  return kindOf(parseBlocks(unit.lines)[0] ?? { kind: 'paragraph', inline: [], lines: [], at: 0 });
}

/** New blocks (by index) that read exactly as an old unit, matched in order: new index -> unit index. */
function matchUnits<E>(units: Unit<E>[], fresh: Block[]): Map<number, number> {
  const a = units.map((u) => u.lines.join('\n'));
  const b = fresh.map((f) => f.lines.join('\n'));
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out = new Map<number, number>();
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.set(j, i);
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) i++;
    else j++;
  }
  return out;
}

/** Between kept blocks, each new block takes the look of the old one in its place, when both are the same kind. */
export function pairUp<E>(units: Unit<E>[], fresh: Block[], kept: Map<number, number>): Map<number, number> {
  const pairs = new Map<number, number>();
  let u = 0;
  let pending: number[] = [];
  const flush = (untilUnit: number) => {
    const gone: number[] = [];
    for (; u < untilUnit; u++) gone.push(u);
    pending.forEach((j, k) => {
      const i = gone[k];
      if (i !== undefined && unitKind(units[i]!) === kindOf(fresh[j]!)) pairs.set(j, i);
    });
    pending = [];
  };
  for (let j = 0; j < fresh.length; j++) {
    const i = kept.get(j);
    if (i === undefined) {
      pending.push(j);
      continue;
    }
    flush(i);
    u = i + 1;
  }
  flush(units.length);
  return pairs;
}

/** Refuses a change that would drop something the markdown view can't show, so it is never lost without a word. */
export function refuseLoss(hidden: Iterable<string>, lines: string[], app: 'Word' | 'Google Docs'): void {
  const what = [...new Set(hidden)];
  if (!what.length) return;
  const text = [...lines.join(' ').trim()];
  const start = text.length > 60 ? `${text.slice(0, 60).join('')}…` : text.join('');
  throw new FormatError(
    `The change would lose something the markdown can't show: ${what.join(', ')}, in the part that reads “${start}”. Nothing was changed. ` +
      `Make this change in ${app} yourself, or deal with that first (accept or reject tracked changes and suggestions, for example) and try again.`,
  );
}

/** A saved block whose lines match exactly, taken from the list so it's used once. */
export function takeRestore(restore: SavedBlock[], lines: string[]): string | undefined {
  const key = lines.join('\n');
  const i = restore.findIndex((r) => r.lines.join('\n') === key);
  if (i < 0) return undefined;
  return restore.splice(i, 1)[0]!.data;
}

// Figure numbering. A figure is any caption line starting "Figure N" or
// "Fig. N" (optionally in * or _). Captions are numbered 1, 2, 3 … in
// document order, and references in the text ("Figure 3", "Figures 2 and 3",
// "Figs. 2–4") are rewritten so they still point at the same figures.

import { escapeMarkdown } from './imagelib/index.js';
import { findBlocks, findFences, formatDoc, parseDoc } from './markdown.js';

/**
 * A caption: an optional emphasis marker, then Figure/Fig., a number or "?"
 * (a new figure), and a period or colon. The punctuation is what tells a
 * caption ("Figure 2. Storage") from prose that starts a line ("Figure 2 shows…").
 */
export const CAPTION = /^(\s*(?:\*\*|__|\*|_)?\s*)(Figure|Fig\.)(\s+)(\d+|\?)(?=[.:])/;

/** A line naming whose data a table figure shows, as table-source.ts writes it. */
const SOURCE = /^\s*([*_])Sources?: .*[^\\]\1\s*$/i;

/** Whether line i (0-based) is a figure's source: such a line right under a caption or an image. */
export function isSourceLine(lines: string[], i: number): boolean {
  if (!SOURCE.test(lines[i] ?? '')) return false;
  let above = i - 1;
  while (above >= 0 && !lines[above]!.trim()) above--;
  return above >= 0 && (CAPTION.test(lines[above]!) || /^\s*\[?!\[/.test(lines[above]!));
}

/** A new figure's caption line, numbered by renumberFigures once it's in the article. */
export const newCaption = (words: string): string => `*Figure ?. ${escapeMarkdown(words)}${/[?!…]$/.test(words) ? '' : '.'}*`;

/** A caption's words as given, without a final period or a "Figure N." of their own: Draftsman writes both. */
export const captionWords = (given: string): string => given.trim().replace(CAPTION, '').replace(/^[.:]\s*/, '').replace(/(?<!\.)\.$/, '').trim();

/**
 * The line (1-based) of each block of pictures' caption, by the picture's
 * line. A caption is in the pictures' own block, just above them when it isn't
 * already another picture's, or up to two blocks below (the credit may come
 * first).
 */
export function captionsOf(lines: string[], pictureLines: number[]): Map<number, number> {
  const blocks = findBlocks(lines);
  const pictures = new Set(pictureLines);
  const blockAt = (line: number) => blocks.findIndex(([s, e]) => s <= line - 1 && line - 1 <= e);
  // Worked out once: a long report has hundreds of pictures and thousands of blocks.
  const picturesIn = new Map<number, number[]>();
  for (const l of [...pictures].sort((a, b) => a - b)) {
    const at = blockAt(l);
    picturesIn.set(at, [...(picturesIn.get(at) ?? []), l]);
  }
  const withPicture = new Set([...picturesIn.keys()].filter((at) => at >= 0).map((at) => blocks[at]!));
  const hasPicture = (b: [number, number]) => withPicture.has(b);
  const captionIn = ([s, e]: [number, number]) => {
    for (let i = s; i <= e; i++) if (!pictures.has(i + 1) && CAPTION.test(lines[i]!)) return i + 1;
    return undefined;
  };
  const out = new Map<number, number>();
  const claimed = new Set<number>();
  for (const [at, here] of picturesIn) {
    if (at < 0) continue;
    let caption = captionIn(blocks[at]!);
    const above = blocks[at - 1];
    if (caption === undefined && above && !hasPicture(above)) {
      const c = captionIn(above);
      if (c !== undefined && !claimed.has(c)) caption = c;
    }
    for (const b of blocks.slice(at + 1, at + 3)) {
      if (caption !== undefined || hasPicture(b) || /^ {0,3}#/.test(lines[b[0]]!)) break;
      caption = captionIn(b);
    }
    if (caption === undefined) continue;
    claimed.add(caption);
    for (const l of here) out.set(l, caption);
  }
  return out;
}

/** A reference: Figure(s)/Fig(s). and a list or range of numbers. */
const REFERENCE = /\b(Figures?|Figs?\.)(\s+)(\d+(?:\s*(?:,|and|&|–|—|-|to)\s*\d+)*)\b/g;

export interface Renumbered {
  text: string;
  /** Each caption: its line, the number it had ("?" for a new one) and the number it has now. */
  figures: { line: number; from: string; to: number }[];
  /** References rewritten. */
  updated: { line: number; from: string; to: string }[];
  /** References that couldn't be followed: to a figure that no longer exists, or to a number two captions share. */
  problems: { line: number; reference: string; why: string; kind: 'no-such-figure' | 'shared-number' }[];
}

/** Replaces inline code with spaces so its contents aren't read as references; columns stay put. */
function maskCode(line: string): string {
  return line.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (m) => ' '.repeat(m.length));
}

export function renumberFigures(text: string): Renumbered {
  const doc = parseDoc(text);
  const { fenceOf } = findFences(doc.lines);

  // 1. Captions, in order.
  const figures: Renumbered['figures'] = [];
  doc.lines.forEach((line, i) => {
    if (fenceOf[i]) return;
    const m = CAPTION.exec(line);
    if (m) figures.push({ line: i + 1, from: m[4]!, to: figures.length + 1 });
  });

  // Old number → new number, for numbers exactly one caption had.
  const count = new Map<string, number>();
  for (const f of figures) count.set(f.from, (count.get(f.from) ?? 0) + 1);
  const map = new Map<number, number>();
  for (const f of figures) if (f.from !== '?' && count.get(f.from) === 1) map.set(Number(f.from), f.to);

  const updated: Renumbered['updated'] = [];
  const problems: Renumbered['problems'] = [];

  const sources = new Set([...doc.lines.keys()].filter((i) => isSourceLine(doc.lines, i)));
  doc.lines = doc.lines.map((line, i) => {
    // "Figure 2" in a source is a figure of that source, not of this article.
    if (fenceOf[i] || sources.has(i)) return line;
    let out = line;
    // 2. The caption's own number.
    const cap = CAPTION.exec(out);
    let skip = 0;
    if (cap) {
      const f = figures.find((x) => x.line === i + 1)!;
      out = out.replace(CAPTION, `$1$2$3${f.to}`);
      skip = cap[0].length - cap[4]!.length + String(f.to).length;
    }
    // 3. References elsewhere on the line, read from the original numbers.
    const masked = maskCode(out);
    const pieces: { start: number; end: number; text: string }[] = [];
    for (const m of masked.slice(skip).matchAll(REFERENCE)) {
      const start = skip + m.index;
      const original = out.slice(start, start + m[0].length);
      const numbers = m[3]!.match(/\d+/g)!.map(Number);
      const bad = numbers.filter((n) => !map.has(n));
      if (bad.length) {
        for (const n of bad) {
          const shared = (count.get(String(n)) ?? 0) > 1;
          problems.push({
            line: i + 1,
            reference: original,
            kind: shared ? 'shared-number' : 'no-such-figure',
            why: shared ? `two captions are numbered ${n}, so it's unclear which one this means` : `there's no figure ${n}`,
          });
        }
        continue;
      }
      const replaced = original.replace(/\d+/g, (d) => String(map.get(Number(d))));
      if (replaced !== original) {
        pieces.push({ start, end: start + m[0].length, text: replaced });
        updated.push({ line: i + 1, from: original, to: replaced });
      }
    }
    for (const p of pieces.reverse()) out = out.slice(0, p.start) + p.text + out.slice(p.end);
    return out;
  });

  return { text: formatDoc(doc), figures, updated, problems };
}

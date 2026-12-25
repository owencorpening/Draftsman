// The markdown a job writes into a view, read back as blocks with inline
// runs, so a format's writer can build its own paragraphs and tables from it.
// Only what the views and the jobs produce is understood: headings,
// paragraphs, list items, block quotes, pipe tables, emphasis, links and
// pictures. Anything else is kept as its literal text.

import { splitRow, type Align } from '../tables.js';

export type Inline =
  | { type: 'text'; text: string; bold: boolean; italic: boolean; link?: string }
  | { type: 'image'; alt: string; src: string; link?: string }
  | { type: 'break' };

interface Common {
  /** The block's own view lines, as written. */
  lines: string[];
  /** Where they start in the lines parsed (0-based). */
  at: number;
}

export type Block =
  | (Common & { kind: 'heading'; level: number; inline: Inline[] })
  | (Common & { kind: 'paragraph'; inline: Inline[] })
  | (Common & { kind: 'list'; ordered: boolean; level: number; inline: Inline[] })
  | (Common & { kind: 'quote'; inline: Inline[] })
  | (Common & { kind: 'table'; align: Align[]; header: Inline[][]; rows: Inline[][][] });

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])(?:[ \t]+(.*))?$/;
const QUOTE = /^ {0,3}> ?(.*)$/;
const DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const blank = (l: string) => l.trim() === '';
const startsTable = (lines: string[], i: number) => lines[i]!.includes('|') && i + 1 < lines.length && DELIMITER.test(lines[i + 1]!) && lines[i + 1]!.includes('-');

function alignOf(cell: string): Align {
  const c = cell.trim();
  if (c.startsWith(':') && c.endsWith(':')) return 'center';
  if (c.endsWith(':')) return 'right';
  if (c.startsWith(':')) return 'left';
  return null;
}

/** Splits markdown into blocks. List items are one block each, and each paragraph of a quote is one block. */
export function parseBlocks(lines: string[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  // Indents of the open list levels, for nesting.
  let indents: number[] = [];

  while (i < lines.length) {
    const line = lines[i]!;
    if (blank(line)) {
      i++;
      continue;
    }

    const item = ITEM.exec(line);
    if (!item) indents = [];

    const heading = HEADING.exec(line);
    if (heading) {
      out.push({ kind: 'heading', level: heading[1]!.length, inline: parseInline(heading[2] ?? ''), lines: [line], at: i });
      i++;
      continue;
    }

    if (startsTable(lines, i)) {
      const start = i;
      i += 2;
      while (i < lines.length && !blank(lines[i]!) && lines[i]!.includes('|')) i++;
      const header = splitRow(lines[start]!);
      const width = header.length;
      const fit = (cells: string[]) => [...cells, ...Array.from({ length: Math.max(0, width - cells.length) }, () => '')].slice(0, width);
      out.push({
        kind: 'table',
        align: fit(splitRow(lines[start + 1]!)).map(alignOf),
        header: header.map(parseCell),
        rows: lines.slice(start + 2, i).map((l) => fit(splitRow(l)).map(parseCell)),
        lines: lines.slice(start, i),
        at: start,
      });
      continue;
    }

    if (QUOTE.test(line)) {
      // Consecutive quote lines, split into paragraphs at bare ">" lines.
      let para: string[] = [];
      let from = i;
      const flush = () => {
        if (para.length) out.push({ kind: 'quote', inline: joinLines(para.map((l) => QUOTE.exec(l)![1]!)), lines: para, at: from });
        para = [];
      };
      while (i < lines.length && QUOTE.test(lines[i]!)) {
        if (blank(QUOTE.exec(lines[i]!)![1]!)) {
          flush();
          from = i + 1;
        } else para.push(lines[i]!);
        i++;
      }
      flush();
      continue;
    }

    if (item) {
      const indent = item[1]!.length;
      while (indents.length && indent < indents[indents.length - 1]!) indents.pop();
      if (!indents.length || indent > indents[indents.length - 1]!) indents.push(indent);
      const level = indents.length - 1;
      const at = i;
      const own = [line];
      const text = [item[3] ?? ''];
      i++;
      // Lazy continuation lines: indented text that isn't a new item or block.
      while (i < lines.length && !blank(lines[i]!) && !ITEM.test(lines[i]!) && !QUOTE.test(lines[i]!) && !HEADING.test(lines[i]!) && !startsTable(lines, i)) {
        own.push(lines[i]!);
        text.push(lines[i]!.trim());
        i++;
      }
      out.push({ kind: 'list', ordered: /\d/.test(item[2]!), level, inline: parseInline(text.join(' ')), lines: own, at });
      continue;
    }

    const at = i;
    const own: string[] = [];
    while (i < lines.length && !blank(lines[i]!) && (own.length === 0 || (!HEADING.test(lines[i]!) && !QUOTE.test(lines[i]!) && !ITEM.test(lines[i]!) && !startsTable(lines, i)))) {
      own.push(lines[i]!);
      i++;
    }
    out.push({ kind: 'paragraph', inline: joinLines(own.map((l) => l.trim())), lines: own, at });
  }
  return out;
}

function parseCell(cell: string): Inline[] {
  return parseInline(cell.trim());
}

/** Lines of one paragraph, with a line break between them (as the views write a soft break). */
function joinLines(lines: string[]): Inline[] {
  const out: Inline[] = [];
  lines.forEach((l, i) => {
    if (i) out.push({ type: 'break' });
    out.push(...parseInline(l));
  });
  return out;
}

// ---------------------------------------------------------------------------
// Inline markdown

const ESCAPABLE = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
/** A link's address: brackets in it come in pairs, as in a Wikipedia address ending "_(film)". */
const ADDRESS = String.raw`<?((?:[^()\s<>]|\((?:[^()\s<>]|\([^()\s<>]*\))*\))+)>?`;
const TITLE = String.raw`(?:\s+"(?:[^"\\]|\\.)*")?`;
const LABEL = String.raw`\[((?:\\.|[^\]\\])*)\]`;
const LINK = new RegExp(String.raw`^${LABEL}\(\s*${ADDRESS}${TITLE}\s*\)`);
const IMAGE = new RegExp(`^!${LINK.source.slice(1)}`);
const LINK_END = new RegExp(String.raw`^\]\(\s*${ADDRESS}\s*\)`);

const unescape = (s: string) => s.replace(/\\(.)/g, (m, c: string) => (ESCAPABLE.test(c) ? c : m));

interface Style {
  bold: boolean;
  italic: boolean;
  link?: string;
}

/** Inline markdown as runs. An image placeholder (draftsman:pending) stays literal text. */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  walk(text, { bold: false, italic: false }, out);
  // Merge neighbouring text with the same look.
  const merged: Inline[] = [];
  for (const r of out) {
    const last = merged[merged.length - 1];
    if (r.type === 'text' && last?.type === 'text' && last.bold === r.bold && last.italic === r.italic && last.link === r.link) last.text += r.text;
    else if (r.type !== 'text' || r.text !== '') merged.push(r);
  }
  return merged;
}

function closing(s: string, from: number, marker: string): number {
  for (let j = from; j < s.length; j++) {
    if (s[j] === '\\') {
      j++;
      continue;
    }
    if (s[j] === '`') {
      const end = s.indexOf('`', j + 1);
      if (end > 0) j = end;
      continue;
    }
    // A link's address may hold a "*" or "_" of its own.
    const address = s[j] === ']' ? LINK_END.exec(s.slice(j)) : null;
    if (address) {
      j += address[0].length - 1;
      continue;
    }
    if (s.startsWith(marker, j) && j > from && !/\s/.test(s[j - 1]!)) {
      // "**" inside "***", or a "*" that is really part of "**", isn't this marker's close.
      if (marker.length === 1 && s[j + 1] === marker && s[j + 2] !== marker) {
        const inner = closing(s, j + 2, marker + marker);
        if (inner > 0) {
          j = inner + 1;
          continue;
        }
      }
      if (marker === '_' && /\w/.test(s[j + 1] ?? '')) continue;
      return j;
    }
  }
  return -1;
}

function walk(s: string, style: Style, out: Inline[]): void {
  let text = '';
  const flush = () => {
    if (text) out.push({ type: 'text', text, ...style });
    text = '';
  };
  let i = 0;
  while (i < s.length) {
    const rest = s.slice(i);
    const c = s[i]!;

    if (c === '\\' && i + 1 < s.length && ESCAPABLE.test(s[i + 1]!)) {
      text += s[i + 1];
      i += 2;
      continue;
    }

    if (c === '`') {
      const run = /^`+/.exec(rest)![0];
      const end = s.indexOf(run, i + run.length);
      if (end > 0) {
        text += s.slice(i + run.length, end).replace(/^ (.*) $/, '$1');
        i = end + run.length;
        continue;
      }
    }

    if (c === '!' && s[i + 1] === '[') {
      const m = IMAGE.exec(rest);
      if (m) {
        if (m[2] === 'draftsman:pending') text += m[0];
        else {
          flush();
          out.push({ type: 'image', alt: unescape(m[1]!), src: m[2]!, ...(style.link ? { link: style.link } : {}) });
        }
        i += m[0].length;
        continue;
      }
    }

    if (c === '[') {
      // A linked picture: [![alt](src)](url).
      const image = s[i + 1] === '!' ? IMAGE.exec(s.slice(i + 1)) : null;
      if (image && image[2] !== 'draftsman:pending') {
        const tail = LINK_END.exec(s.slice(i + 1 + image[0].length));
        if (tail) {
          flush();
          out.push({ type: 'image', alt: unescape(image[1]!), src: image[2]!, link: tail[1]! });
          i += 1 + image[0].length + tail[0].length;
          continue;
        }
      }
      const m = LINK.exec(rest);
      if (m) {
        flush();
        walk(m[1]!, { ...style, link: m[2]! }, out);
        i += m[0].length;
        continue;
      }
    }

    if (c === '<') {
      const m = /^<(https?:\/\/[^>\s]+)>/.exec(rest);
      if (m) {
        flush();
        out.push({ type: 'text', text: m[1]!, ...style, link: m[1]! });
        i += m[0].length;
        continue;
      }
    }

    if (c === '*' || c === '_') {
      const run = new RegExp(`^\\${c}{1,3}`).exec(rest)![0];
      const prevWord = c === '_' && /\w/.test(s[i - 1] ?? '');
      if (!prevWord && !/\s/.test(s[i + run.length] ?? ' ')) {
        const end = closing(s, i + run.length, run);
        if (end > 0) {
          flush();
          walk(s.slice(i + run.length, end), { ...style, bold: style.bold || run.length >= 2, italic: style.italic || run.length !== 2 }, out);
          i = end + run.length;
          continue;
        }
      }
      text += run;
      i += run.length;
      continue;
    }

    text += c;
    i++;
  }
  flush();
}

/** The plain text of runs, as a reader sees it. */
export function plainInline(runs: Inline[]): string {
  return runs.map((r) => (r.type === 'text' ? r.text : r.type === 'break' ? '\n' : r.alt)).join('');
}

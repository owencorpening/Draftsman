// Building a markdown view from a document's paragraphs and tables. The Word
// and Google Docs readers both turn their own content into segments of text
// and hand the blocks here, so both views come out alike: the same markers,
// the same escaping, the same blank lines.

import { FormatError } from './types.js';
import { escapeViewLine, escapeViewText } from './escape.js';

/** A stretch of text with one look. */
export interface Segment {
  text: string;
  bold: boolean;
  italic: boolean;
  link?: string;
  /** Already markdown (an image): never escaped or wrapped. */
  raw?: boolean;
}

const PLACEHOLDER = /!\[[^\]\n]*\]\(draftsman:pending\)/g;

/** Backslash-escapes characters markdown would read inline, so the text reads back as itself. */
export const escapeInline = (s: string) => s.replace(/[\\`*_[\]<>]/g, '\\$&');

export const escapeAlt = (s: string) => s.replace(/[\\[\]]/g, '\\$&').replace(/[\r\n]+/g, ' ');

/** An address as a markdown link's target: spaces, angle brackets and brackets without a partner are percent-encoded, so the link ends where it should. */
export function linkTarget(url: string): string {
  const open: number[] = [];
  const alone = new Set<number>();
  [...url].forEach((c, i) => {
    if (c === '(') open.push(i);
    else if (c === ')' && open.pop() === undefined) alone.add(i);
  });
  for (const i of open) alone.add(i);
  return [...url].map((c, i) => (/[\s<>]/.test(c) || alone.has(i) ? `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}` : c)).join('');
}

/** A picture as markdown, linked when it has a link. */
export function imageMarkdown(alt: string, src: string, link?: string): string {
  const image = `![${escapeAlt(alt)}](${src})`;
  return link ? `[${image}](${linkTarget(link)})` : image;
}

/** Segments as one markdown string: emphasis and links kept, text escaped. An image placeholder in the text stays as typed. */
export function inlineMarkdown(segs: Segment[]): string {
  const plain = segs.map((s) => s.text).join('');
  if (PLACEHOLDER.test(plain)) {
    PLACEHOLDER.lastIndex = 0;
    // Keep the placeholder exactly; escape the text around it; drop formatting.
    let out = '';
    let at = 0;
    for (const m of plain.matchAll(PLACEHOLDER)) {
      out += escapeInline(plain.slice(at, m.index)) + m[0];
      at = m.index + m[0].length;
    }
    return out + escapeInline(plain.slice(at));
  }
  PLACEHOLDER.lastIndex = 0;

  // Neighbours with the same emphasis share one pair of markers, with any
  // links inside it, as a credit line is written: *Photo: [license](url)*.
  const out: string[] = [];
  let i = 0;
  const plainSeg = (s: Segment | undefined) => !!s && !s.raw && s.text !== '\n';
  while (i < segs.length) {
    const s = segs[i]!;
    if (!plainSeg(s)) {
      out.push(s.text);
      i++;
      continue;
    }
    let j = i;
    while (plainSeg(segs[j]) && segs[j]!.bold === s.bold && segs[j]!.italic === s.italic) j++;
    let inner = '';
    for (let k = i; k < j; ) {
      const link = segs[k]!.link;
      let text = '';
      while (k < j && segs[k]!.link === link) text += segs[k++]!.text;
      if (!link || !text.trim()) {
        inner += escapeInline(text);
        continue;
      }
      const lead = /^\s*/.exec(text)![0];
      const trail = /\s*$/.exec(text.slice(lead.length))![0];
      inner += `${lead}[${escapeInline(text.slice(lead.length, text.length - trail.length))}](${linkTarget(link)})${trail}`;
    }
    i = j;
    const lead = /^\s*/.exec(inner)![0];
    const trail = /\s*$/.exec(inner.slice(lead.length))![0];
    const core = inner.slice(lead.length, inner.length - trail.length);
    const mark = s.bold && s.italic ? '***' : s.bold ? '**' : s.italic ? '*' : '';
    out.push(core && mark ? lead + mark + core + mark + trail : inner);
  }
  return out.join('');
}

// ---------------------------------------------------------------------------
// Tables

export interface TableLines {
  header: string;
  delimiter: string;
  rows: string[];
}

/** A cell's paragraphs (each already markdown) as one cell of a pipe table. */
export function cellText(paragraphs: string[]): string {
  return paragraphs
    .map((p) => p.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\|/g, '\\|');
}

/**
 * A pipe table from rows of cells. A cell spanning columns is followed by
 * empty ones, so the columns stay lined up; the header row's alignment
 * (left/start, center, right/end) gives the delimiter.
 */
export function tableMarkdown(rows: { text: string; span?: number; align?: string }[][]): TableLines | undefined {
  const grid = rows.map((r) => r.flatMap((c) => [c, ...Array.from({ length: Math.max(0, (c.span ?? 1) - 1) }, () => ({ text: '', align: undefined as string | undefined }))]));
  if (grid.length === 0) return undefined;
  const width = grid.reduce((w, r) => Math.max(w, r.length), 0);
  if (width === 0) return undefined;
  // Short rows are filled up to the widest, so a hostile table grows by both.
  if (width * grid.length > 1_000_000) throw new FormatError('A table in this document is too large to read: over a million cells. Nothing was changed. Split the table, or take it out.');
  const pad = (r: { text: string }[]) => [...r.map((c) => c.text), ...Array.from({ length: width - r.length }, () => '')];
  const line = (cells: string[]) => `| ${cells.map((c) => c || ' ').join(' | ')} |`.replace(/ {2,}\|/g, ' |');
  const delim = Array.from({ length: width }, (_, i) => {
    const align = grid[0]![i]?.align?.toLowerCase();
    return align === 'center' ? ':---:' : align === 'right' || align === 'end' ? '---:' : align === 'left' || align === 'start' ? ':---' : '---';
  });
  return { header: line(pad(grid[0]!)), delimiter: `| ${delim.join(' | ')} |`, rows: grid.slice(1).map((r) => line(pad(r))) };
}

// ---------------------------------------------------------------------------
// The view

export interface ParagraphShape {
  heading?: number;
  quote: boolean;
  /** The list it belongs to (items of one list sit together), its level and whether it is numbered. */
  list?: { id: string; level: number; ordered: boolean };
}

/** Builds a view's text block by block, remembering where each line came from. */
export class ViewBuilder<S> {
  private readonly lines: { text: string; source?: S }[] = [];
  private previous: { list?: string; quote: boolean } = { quote: false };

  private blank(): void {
    const last = this.lines[this.lines.length - 1];
    if (last && last.text !== '') this.lines.push({ text: '' });
  }

  /** A paragraph's markdown (line breaks as "\n"). An empty one is spacing and makes no lines. */
  paragraph(md: string, shape: ParagraphShape, source: (part: number) => S): void {
    if (md.trim() === '') return;
    const oneLine = md.replace(/\s*\n\s*/g, ' ').trim();
    if (shape.heading) {
      this.blank();
      // A "#" that ends the text would read as markdown's closing marks, and be dropped.
      this.lines.push({ text: `${'#'.repeat(Math.min(6, shape.heading))} ${oneLine.replace(/(\s)(#+)$/, '$1\\$2')}`, source: source(0) });
      this.previous = { quote: false };
    } else if (shape.list) {
      if (this.previous.list !== shape.list.id) this.blank();
      this.lines.push({ text: `${'    '.repeat(shape.list.level)}${shape.list.ordered ? '1.' : '-'} ${oneLine}`, source: source(0) });
      this.previous = { list: shape.list.id, quote: false };
    } else if (shape.quote) {
      if (this.previous.quote) this.lines.push({ text: '>' });
      else this.blank();
      escapeViewText(md).forEach((l, i) => this.lines.push({ text: `> ${l}`, source: source(i) }));
      this.previous = { quote: true };
    } else {
      this.blank();
      const parts = md
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      parts.forEach((l, i) => this.lines.push({ text: /^\[?!\[/.test(l) ? l : escapeViewLine(l), source: source(i) }));
      this.previous = { quote: false };
    }
  }

  /** A table; `source` gets the row (0 is the header), or nothing for the delimiter line. */
  table(t: TableLines, source: (row?: number) => S): void {
    this.blank();
    this.lines.push({ text: t.header, source: source(0) });
    this.lines.push({ text: t.delimiter, source: source() });
    t.rows.forEach((r, i) => this.lines.push({ text: r, source: source(i + 1) }));
    this.previous = { quote: false };
  }

  build(): { text: string; source: (line: number) => S | undefined } {
    const lines = [...this.lines];
    while (lines.length && lines[lines.length - 1]!.text === '') lines.pop();
    const text = lines.length ? lines.map((l) => l.text).join('\n') + '\n' : '';
    const sources = lines.map((l) => l.source);
    return { text, source: (line) => sources[line - 1] };
  }
}

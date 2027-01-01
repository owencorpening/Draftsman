// A Word file as the document model of src/document-checks.ts, for the side
// panel's checks. It reads only what the file says itself: a run's own font,
// size, color and highlight, and a paragraph's own spacing. What comes from a
// style, the theme or Word's defaults is left out, as document-checks.md asks.
//
// Paragraphs are counted as the mailbox counts them: every paragraph of the
// main text, in order, empty ones and those in table cells too.

import { A, child, elements, is, kids, W, WP, wval, type DocxPackage } from './docx.js';
import { paragraphKind } from './docx.js';
import type { Block, DocumentModel, Paragraph, ParagraphKind, Picture, Run, Table } from '../document-checks.js';
import type { Element } from '@xmldom/xmldom';

/** Word's decorative mark on a picture (Office 2019 and later). */
const DECORATIVE = 'http://schemas.microsoft.com/office/drawing/2017/decorative';

/** Word's highlight names, as colors. "none" is no highlight. */
const HIGHLIGHTS: Record<string, string> = {
  black: '#000000',
  blue: '#0000ff',
  cyan: '#00ffff',
  darkblue: '#000080',
  darkcyan: '#008080',
  darkgray: '#808080',
  darkgreen: '#008000',
  darkmagenta: '#800080',
  darkred: '#800000',
  darkyellow: '#808000',
  green: '#00ff00',
  lightgray: '#c0c0c0',
  magenta: '#ff00ff',
  red: '#ff0000',
  white: '#ffffff',
  yellow: '#ffff00',
};

/** A six-digit color from Word's hex, or undefined for "auto" and anything else. */
function hexColor(v: string | undefined): string | undefined {
  return v && /^[0-9a-f]{6}$/i.test(v) ? `#${v.toLowerCase()}` : undefined;
}

/**
 * The color a shading shows, when it has one of its own. A plain one shows its
 * fill and a solid one its pattern's color. A pattern of two colors gives
 * "auto", which the contrast check doesn't measure on.
 */
function shading(el: Element | undefined): string | undefined {
  const shd = child(el, 'shd');
  const pattern = wval(shd) ?? 'clear';
  if (!shd || pattern === 'nil') return undefined;
  if (pattern === 'clear') return hexColor(shd.getAttributeNS(W, 'fill') ?? undefined);
  return (pattern === 'solid' && hexColor(shd.getAttributeNS(W, 'color') ?? undefined)) || 'auto';
}

/** Whether a switch such as <w:vanish/> is on. */
const on = (el: Element | undefined) => !!el && !['0', 'false', 'off'].includes((wval(el) ?? '').toLowerCase());

const twips = (v: string | null | undefined) => (v && /^-?\d+$/.test(v) ? Number(v) / 20 : undefined);

function captionStyle(pkg: DocxPackage, p: Element): boolean {
  const seen = new Set<string>();
  for (let id = wval(child(child(p, 'pPr'), 'pStyle')); id && !seen.has(id); id = pkg.styles.get(id)?.basedOn) {
    seen.add(id);
    if (pkg.styles.get(id)?.name === 'caption') return true;
  }
  return false;
}

function kindOf(pkg: DocxPackage, p: Element): ParagraphKind {
  const k = paragraphKind(pkg, p);
  if (k.heading) return 'heading';
  if (k.list) return 'list-item';
  if (k.quote) return 'quote';
  if (captionStyle(pkg, p)) return 'caption';
  return 'text';
}

function picture(drawing: Element): Picture | undefined {
  const frame = elements(drawing).find((c) => is(c, WP, 'inline') || is(c, WP, 'anchor'));
  const docPr = frame && elements(frame).find((c) => is(c, WP, 'docPr'));
  const id = docPr?.getAttribute('id');
  if (!docPr || !id) return undefined;
  const out: Picture = { type: 'picture', id };
  const descr = docPr.getAttribute('descr');
  if (descr) out.altText = descr;
  const extensions = elements(docPr).find((c) => is(c, A, 'extLst'));
  for (const ext of elements(extensions)) {
    for (const mark of elements(ext)) {
      if (mark.namespaceURI === DECORATIVE && mark.localName === 'decorative' && ['1', 'true'].includes(mark.getAttribute('val') ?? '')) out.decorative = true;
    }
  }
  return out;
}

function runContent(r: Element, behind: string | undefined, out: (Run | Picture)[]): void {
  const rPr = child(r, 'rPr');
  const look: Omit<Run, 'type' | 'text'> = {};
  const fonts = child(rPr, 'rFonts');
  const font = fonts?.getAttributeNS(W, 'ascii') || fonts?.getAttributeNS(W, 'hAnsi');
  if (font) look.font = font;
  const size = Number(wval(child(rPr, 'sz')));
  if (size > 0) look.size = size / 2;
  // Hidden text has no color to see.
  const color = on(child(rPr, 'vanish')) ? undefined : hexColor(wval(child(rPr, 'color')));
  if (color) look.color = color;
  const highlight = HIGHLIGHTS[(wval(child(rPr, 'highlight')) ?? '').toLowerCase()] ?? shading(rPr) ?? behind;
  if (highlight) look.highlight = highlight;

  let text = '';
  const flush = () => {
    if (text) out.push({ type: 'text', text, ...look });
    text = '';
  };
  for (const c of elements(r)) {
    if (is(c, W, 't')) text += c.textContent ?? '';
    else if (is(c, W, 'tab')) text += '\t';
    else if (is(c, W, 'br') || is(c, W, 'cr')) text += '\n';
    else if (is(c, W, 'drawing')) {
      flush();
      const p = picture(c);
      if (p) out.push(p);
    }
  }
  flush();
}

/** Runs and pictures, in order, through links, tracked insertions and content controls. Deleted text is left out. */
function paragraphContent(p: Element, cellShade: string | undefined): (Run | Picture)[] {
  const behind = shading(child(p, 'pPr')) ?? cellShade;
  const out: (Run | Picture)[] = [];
  const walk = (el: Element) => {
    for (const c of elements(el)) {
      if (is(c, W, 'r')) runContent(c, behind, out);
      else if (is(c, W, 'del') || is(c, W, 'moveFrom') || is(c, W, 'pPr')) continue;
      else if (is(c, W, 'sdt')) walk(child(c, 'sdtContent') ?? c);
      else walk(c);
    }
  };
  walk(p);
  return out;
}

function paragraph(pkg: DocxPackage, p: Element, cellShade: string | undefined): Paragraph {
  const out: Paragraph = { type: 'paragraph', kind: kindOf(pkg, p), content: paragraphContent(p, cellShade) };
  const spacing = child(child(p, 'pPr'), 'spacing');
  const auto = (side: string) => ['1', 'true', 'on'].includes((spacing?.getAttributeNS(W, `${side}Autospacing`) ?? '').toLowerCase());
  const before = auto('before') ? undefined : twips(spacing?.getAttributeNS(W, 'before'));
  const after = auto('after') ? undefined : twips(spacing?.getAttributeNS(W, 'after'));
  if (before !== undefined) out.spaceBefore = before;
  if (after !== undefined) out.spaceAfter = after;
  return out;
}

function blocks(pkg: DocxPackage, el: Element, cellShade?: string): Block[] {
  const out: Block[] = [];
  for (const c of elements(el)) {
    if (is(c, W, 'p')) out.push(paragraph(pkg, c, cellShade));
    else if (is(c, W, 'tbl')) out.push(table(pkg, c, cellShade));
    else if (is(c, W, 'sdt')) out.push(...blocks(pkg, child(c, 'sdtContent') ?? c, cellShade));
  }
  return out;
}

function table(pkg: DocxPackage, tbl: Element, cellShade: string | undefined): Table {
  const rows = kids(tbl, 'tr');
  const first = child(child(rows[0], 'trPr'), 'tblHeader');
  const header = on(first);
  return {
    type: 'table',
    header,
    rows: rows.map((tr) => kids(tr, 'tc').map((tc) => blocks(pkg, tc, shading(child(tc, 'tcPr')) ?? cellShade))),
  };
}

/** The main text of a Word file as the document checks' model. */
export function docxModel(pkg: DocxPackage): DocumentModel {
  return { blocks: blocks(pkg, pkg.body) };
}

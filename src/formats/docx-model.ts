// A Word file as the document model of src/document-checks.ts, for the side
// panel's checks. It reads only what the file says itself: a run's own font,
// size and color, and a paragraph's own spacing. What comes from a style, the
// theme or Word's defaults is left out, as document-checks.md asks. Only for
// contrast are those followed (docx-colors.ts): a run also says what color it
// shows in, when that isn't its own, and what is behind it.
//
// Paragraphs are counted as the mailbox counts them: every paragraph of the
// main text, in order, empty ones and those in table cells too. Headers,
// footers, notes, comments and text boxes are parts of their own, each with
// its own count (docx-parts.ts).

import { A, child, elements, is, kids, W, WP, wval, type DocxPackage } from './docx.js';
import { paragraphKind } from './docx.js';
import { DOCX_LIMITS } from './safe-docx.js';
import { DocxColors, hexColor, on, type CellLook } from './docx-colors.js';
import { boxFill, otherTexts, textBoxes, type TextBox } from './docx-parts.js';
import type { Block, DocumentModel, DocumentPart, Paragraph, ParagraphKind, Picture, Run, Table } from '../document-checks.js';
import type { Element } from '@xmldom/xmldom';

/** Word's decorative mark on a picture (Office 2019 and later). */
const DECORATIVE = 'http://schemas.microsoft.com/office/drawing/2017/decorative';

const twips = (v: string | null | undefined) => (v && /^-?\d+$/.test(v) ? Number(v) / 20 : undefined);

function captionStyle(pkg: DocxPackage, p: Element): boolean {
  const seen = new Set<string>();
  for (let id = wval(child(child(p, 'pPr'), 'pStyle')); id && !seen.has(id) && seen.size < DOCX_LIMITS.styleDepth; id = pkg.styles.get(id)?.basedOn) {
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

/** What the blocks in one place share. */
interface Here {
  pkg: DocxPackage;
  colors: DocxColors;
  /** The table cell they are in, or what a text box gives them. */
  cell?: CellLook | undefined;
  /** Where they are, when not in the main text. */
  where?: string;
  /** Put before the ids of pictures, for a part of the file with ids of its own. */
  prefix?: string;
  /** Gets the text boxes as they are found. */
  parts: DocumentPart[];
  /** The last words read, to say what a text box is near. */
  last: { words: string };
}

/** What is behind the text and nothing else, as a cell's look. White is left out, as for the page. */
const onto = (behind: string): CellLook => ({ behind: behind === '#ffffff' ? undefined : behind, text: undefined, paragraphShade: undefined, textShade: undefined });

function runContent(r: Element, pPr: Element | undefined, here: Here, out: (Run | Picture)[], boxes: TextBox[]): void {
  const rPr = child(r, 'rPr');
  const look: Omit<Run, 'type' | 'text'> = {};
  const fonts = child(rPr, 'rFonts');
  const font = fonts?.getAttributeNS(W, 'ascii') || fonts?.getAttributeNS(W, 'hAnsi');
  if (font) look.font = font;
  const size = Number(wval(child(rPr, 'sz')));
  if (size > 0) look.size = size / 2;
  const seen = here.colors.text(rPr, pPr, here.cell);
  // Hidden text has no color to see.
  const color = on(child(rPr, 'vanish')) ? undefined : hexColor(wval(child(rPr, 'color')));
  if (color) look.color = color;
  if (seen.color && seen.color !== color) look.shownColor = seen.color;
  if (seen.behind) look.highlight = seen.behind;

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
      if (p) out.push(here.prefix ? { ...p, id: `${here.prefix}:${p.id}` } : p);
    }
    boxes.push(...textBoxes(c));
  }
  flush();
}

/** Runs and pictures, in order, through links, tracked insertions and content controls. Deleted text is left out. */
function paragraphContent(p: Element, here: Here, boxes: TextBox[]): (Run | Picture)[] {
  const pPr = child(p, 'pPr');
  const out: (Run | Picture)[] = [];
  const walk = (el: Element) => {
    for (const c of elements(el)) {
      if (is(c, W, 'r')) runContent(c, pPr, here, out, boxes);
      else if (is(c, W, 'del') || is(c, W, 'moveFrom') || is(c, W, 'pPr')) continue;
      else if (is(c, W, 'sdt')) walk(child(c, 'sdtContent') ?? c);
      else walk(c);
    }
  };
  walk(p);
  return out;
}

function paragraph(p: Element, here: Here): Paragraph {
  const boxes: TextBox[] = [];
  const out: Paragraph = { type: 'paragraph', kind: kindOf(here.pkg, p), content: paragraphContent(p, here, boxes) };
  const words = out.content.map((c) => (c.type === 'text' ? c.text : '')).join('').trim().split(/\s+/).slice(0, 5).join(' ');
  if (words) here.last.words = [...words].slice(0, 40).join('');
  for (const box of boxes) {
    const where = here.where ? `a text box in ${here.where.replace(/^a text box in /, '')}` : here.last.words ? `a text box near “${here.last.words}”` : 'a text box';
    const part: DocumentPart = { where, blocks: [] };
    here.parts.push(part);
    part.blocks = blocks(box.content, { ...here, where, cell: onto(boxFill(box.shape, (name) => here.colors.drawn(name))) });
  }
  const spacing = child(child(p, 'pPr'), 'spacing');
  const auto = (side: string) => ['1', 'true', 'on'].includes((spacing?.getAttributeNS(W, `${side}Autospacing`) ?? '').toLowerCase());
  const before = auto('before') ? undefined : twips(spacing?.getAttributeNS(W, 'before'));
  const after = auto('after') ? undefined : twips(spacing?.getAttributeNS(W, 'after'));
  if (before !== undefined) out.spaceBefore = before;
  if (after !== undefined) out.spaceAfter = after;
  return out;
}

function blocks(el: Element, here: Here): Block[] {
  const out: Block[] = [];
  for (const c of elements(el)) {
    if (is(c, W, 'p')) out.push(paragraph(c, here));
    else if (is(c, W, 'tbl')) out.push(table(c, here));
    else if (is(c, W, 'sdt')) out.push(...blocks(child(c, 'sdtContent') ?? c, here));
  }
  return out;
}

function table(tbl: Element, here: Here): Table {
  const rows = kids(tbl, 'tr');
  const first = child(child(rows[0], 'trPr'), 'tblHeader');
  const header = on(first);
  const looks = here.colors.table(tbl, here.cell);
  return {
    type: 'table',
    header,
    rows: rows.map((tr, r) => kids(tr, 'tc').map((tc, c) => blocks(tc, { ...here, cell: looks[r]![c] }))),
  };
}

/** A Word file as the document checks' model. Headers, footers, notes and comments are in it when the package was opened with them. */
export function docxModel(pkg: DocxPackage): DocumentModel {
  const parts: DocumentPart[] = [];
  const here = { pkg, colors: new DocxColors(pkg), parts };
  const main = blocks(pkg.body, { ...here, last: { words: '' } });
  for (const { where, file, root, offPage } of otherTexts(pkg)) {
    const part: DocumentPart = { where, blocks: [] };
    parts.push(part);
    part.blocks = blocks(root, { ...here, where, prefix: file, last: { words: '' }, ...(offPage && { cell: onto('#ffffff') }) });
  }
  return { blocks: main, ...(parts.length && { parts }) };
}

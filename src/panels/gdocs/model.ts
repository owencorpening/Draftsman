// A Google Doc as the checks' model, read with Apps Script's DocumentApp in
// the Docs side panel (panels spec, job 8). Typed against the little of
// DocumentApp it uses, so tests can give a stand-in. Runs inside Apps Script:
// no Node imports.

import type { Block, DocumentModel, Paragraph, ParagraphKind, Picture, Run } from '../../document-checks.js';

/** DocumentApp's element types, by the names Apps Script gives them. */
export type ElementType = 'PARAGRAPH' | 'LIST_ITEM' | 'TABLE' | 'TABLE_ROW' | 'TABLE_CELL' | 'TEXT' | 'INLINE_IMAGE' | 'HORIZONTAL_RULE' | 'TABLE_OF_CONTENTS' | string;

export interface DocsElement {
  getType(): { toString(): string } | string;
}
export interface DocsContainer extends DocsElement {
  getNumChildren(): number;
  getChild(i: number): DocsElement;
}
export interface DocsParagraph extends DocsContainer {
  /** DocumentApp.ParagraphHeading: NORMAL, HEADING1..6, TITLE, SUBTITLE. */
  getHeading(): { toString(): string } | string;
  getSpacingBefore(): number | null;
  getSpacingAfter(): number | null;
}
export interface DocsText extends DocsElement {
  getText(): string;
  /** Where each run of one look starts. */
  getTextAttributeIndices(): number[];
  getFontFamily(offset: number): string | null;
  getFontSize(offset: number): number | null;
  getForegroundColor(offset: number): string | null;
  getBackgroundColor(offset: number): string | null;
}
export interface DocsInlineImage extends DocsElement {
  getAltDescription(): string | null;
  getAltTitle(): string | null;
}
export interface DocsTable extends DocsContainer {
  getNumRows(): number;
  getRow(i: number): DocsContainer & { getNumCells(): number; getCell(i: number): DocsContainer & { getBackgroundColor(): string | null } };
}

const typeOf = (e: DocsElement) => String(e.getType());

/** Lower case hex, like the Word reader gives; anything else left out. */
const hex = (c: string | null): string | undefined => (c && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : undefined);

function runs(t: DocsText, cellShade: string | undefined): Run[] {
  const text = t.getText();
  const starts = [...t.getTextAttributeIndices(), text.length].filter((n, i, all) => n <= text.length && all.indexOf(n) === i).sort((a, b) => a - b);
  if (starts[0] !== 0) starts.unshift(0);
  const out: Run[] = [];
  for (let i = 0; i + 1 < starts.length; i++) {
    const [from, to] = [starts[i]!, starts[i + 1]!];
    if (from === to) continue;
    const run: Run = { type: 'text', text: text.slice(from, to) };
    const font = t.getFontFamily(from);
    if (font) run.font = font;
    const size = t.getFontSize(from);
    if (size) run.size = size;
    const color = hex(t.getForegroundColor(from));
    if (color) run.color = color;
    const highlight = hex(t.getBackgroundColor(from)) ?? cellShade;
    if (highlight) run.highlight = highlight;
    out.push(run);
  }
  return out;
}

function kindOf(p: DocsParagraph): ParagraphKind {
  if (typeOf(p) === 'LIST_ITEM') return 'list-item';
  const heading = String(p.getHeading());
  return heading === 'NORMAL' || heading === '' ? 'text' : 'heading';
}

function paragraph(p: DocsParagraph, images: { n: number }, cellShade: string | undefined): Paragraph {
  const content: (Run | Picture)[] = [];
  let rule = false;
  for (let i = 0; i < p.getNumChildren(); i++) {
    const c = p.getChild(i);
    const type = typeOf(c);
    if (type === 'TEXT') content.push(...runs(c as DocsText, cellShade));
    else if (type === 'HORIZONTAL_RULE') rule = true;
    else if (type === 'INLINE_IMAGE') {
      const img = c as DocsInlineImage;
      // Apps Script gives an inline image no id, so it is numbered in body order; the alt text is its description, or its title.
      const alt = (img.getAltDescription() ?? '').trim() || (img.getAltTitle() ?? '').trim();
      content.push({ type: 'picture', id: `image-${++images.n}`, ...(alt ? { altText: alt } : {}) });
    }
  }
  const out: Paragraph = { type: 'paragraph', kind: rule && !content.some((c) => c.type === 'text' && c.text.trim()) ? 'rule' : kindOf(p), content };
  const before = p.getSpacingBefore();
  const after = p.getSpacingAfter();
  if (typeof before === 'number') out.spaceBefore = before;
  if (typeof after === 'number') out.spaceAfter = after;
  return out;
}

function blocks(container: DocsContainer, images: { n: number }, cellShade?: string): Block[] {
  const out: Block[] = [];
  for (let i = 0; i < container.getNumChildren(); i++) {
    const c = container.getChild(i);
    const type = typeOf(c);
    if (type === 'PARAGRAPH' || type === 'LIST_ITEM') out.push(paragraph(c as DocsParagraph, images, cellShade));
    else if (type === 'TABLE') {
      const t = c as DocsTable;
      const rows: Block[][][] = [];
      for (let r = 0; r < t.getNumRows(); r++) {
        const row = t.getRow(r);
        const cells: Block[][] = [];
        for (let k = 0; k < row.getNumCells(); k++) {
          const cell = row.getCell(k);
          cells.push(blocks(cell, images, hex(cell.getBackgroundColor())));
        }
        rows.push(cells);
      }
      // Google Docs has no header-row mark that Apps Script reads.
      out.push({ type: 'table', header: false, rows });
    }
  }
  return out;
}

/** The body of the Doc as the checks' model. */
export function docsModel(body: DocsContainer): DocumentModel {
  return { blocks: blocks(body, { n: 0 }) };
}

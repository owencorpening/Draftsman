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
import { isFileName, type Block, type DocumentModel, type DocumentPart, type Paragraph, type ParagraphKind, type Picture, type PictureKind, type Run, type Table } from '../document-checks.js';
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

const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const VML = 'urn:schemas-microsoft-com:vml';
const OFFICE = 'urn:schemas-microsoft-com:office:office';

/** Whether a picture's own properties (docPr, or cNvPr for one in a group) have the decorative mark. */
function decorative(properties: Element | undefined): boolean {
  const extensions = elements(properties).find((c) => is(c, A, 'extLst'));
  return elements(extensions).some((ext) => elements(ext).some((mark) => mark.namespaceURI === DECORATIVE && mark.localName === 'decorative' && ['1', 'true'].includes(mark.getAttribute('val') ?? '')));
}

const textIn = (el: Element): string => Array.from(el.getElementsByTagNameNS(W, 't')).map((t) => t.textContent ?? '').join('');
/** Words or pictures in a text box. They are read, and checked, on their own, so the box needs no alt text. */
const filled = (box: Element): boolean => textIn(box).trim() !== '' || ['drawing', 'pict', 'object'].some((name) => box.getElementsByTagNameNS(W, name).length > 0);
const hasWords = (shape: Element) => elements(shape).some((c) => c.localName === 'txbx' && filled(c));

/** What a drawing shows: the one thing in its graphic. Undefined for an ordinary picture, and for charts and diagrams, which are counted as one. */
function shown(frame: Element): { kind: PictureKind; el: Element } | undefined {
  const data = elements(elements(frame).find((c) => is(c, A, 'graphic'))).find((c) => is(c, A, 'graphicData'));
  const el = elements(data)[0];
  if (/\/wordprocessingInk$/.test(data?.getAttribute('uri') ?? '') || el?.localName === 'contentPart') return { kind: 'ink', el: el ?? frame };
  if (el?.localName === 'wgp' || el?.localName === 'wpc') return { kind: 'group', el };
  if (el?.localName === 'wsp') return { kind: 'shape', el };
  return undefined;
}

/** The things in a group that need alt text, groups in it too, each with the alt text it has. */
function partsOf(group: Element): string[] {
  const out: string[] = [];
  for (const c of elements(group)) {
    if (c.namespaceURI === MC && c.localName === 'AlternateContent') {
      const used = branch(c);
      if (used) out.push(...partsOf(used));
      continue;
    }
    if (!['pic', 'wsp', 'grpSp', 'wgp', 'graphicFrame', 'contentPart'].includes(c.localName ?? '')) continue;
    // A shape has its properties right in it; a picture and ink have them one level down.
    const inner = elements(c).flatMap((x) => [x, ...(/^nv/.test(x.localName ?? '') ? elements(x) : [])]);
    const properties = inner.find((x) => x.localName === 'cNvPr');
    if (decorative(properties)) continue;
    const alt = properties?.getAttribute('descr')?.trim();
    if (alt) out.push(alt);
    else if (c.localName === 'grpSp' || c.localName === 'wgp') out.push(...partsOf(c));
    else if (c.localName !== 'wsp' || !hasWords(c)) out.push('');
  }
  return out;
}

/** A group's alt text from its parts: only when each has some. One that is only a file's name stands for all. */
const fromParts = (parts: string[]) => (parts.length && parts.every(Boolean) ? (parts.find(isFileName) ?? parts.join('; ')) : undefined);

function picture(drawing: Element): Picture | undefined {
  const frame = elements(drawing).find((c) => is(c, WP, 'inline') || is(c, WP, 'anchor'));
  const docPr = frame && elements(frame).find((c) => is(c, WP, 'docPr'));
  const id = docPr?.getAttribute('id');
  if (!frame || !docPr || !id) return undefined;
  const out: Picture = { type: 'picture', id };
  const what = shown(frame);
  if (what) out.kind = what.kind;
  const descr = docPr.getAttribute('descr');
  if (descr) out.altText = descr;
  if (decorative(docPr)) out.decorative = true;
  if (!what || descr?.trim() || out.decorative) return out;
  if (what.kind === 'shape' && hasWords(what.el)) return undefined;
  if (what.kind === 'group') {
    const parts = partsOf(what.el);
    // Nothing but text boxes and decoration.
    if (!parts.length && elements(what.el).some((c) => /^(pic|wsp|grpSp|wgp)$/.test(c.localName ?? ''))) return undefined;
    const alt = fromParts(parts);
    if (alt) out.altText = alt;
  }
  return out;
}

const VML_SHAPES = ['shape', 'rect', 'roundrect', 'oval', 'line', 'polyline', 'curve', 'arc', 'image'];
const vmlShapes = (el: Element): Element[] => elements(el).filter((c) => c.namespaceURI === VML && (c.localName === 'group' || VML_SHAPES.includes(c.localName ?? '')));
/** Words in an old shape: a text box's, or WordArt's. */
const vmlWords = (el: Element) => elements(el).some((c) => c.namespaceURI === VML && ((c.localName === 'textbox' && filled(c)) || (c.localName === 'textpath' && !!c.getAttribute('string')?.trim())));

function vmlParts(group: Element): string[] {
  return vmlShapes(group).flatMap((s) => {
    const alt = s.getAttribute('alt')?.trim();
    if (alt) return [alt];
    if (s.localName === 'group') return vmlParts(s);
    return vmlWords(s) ? [] : [''];
  });
}

/** The pictures and shapes in VML, as old versions of Word save them (w:pict), and as any version saves the picture of an embedded object (w:object). */
function oldPictures(el: Element): Picture[] {
  return vmlShapes(el).flatMap((s): Picture[] => {
    // A horizontal line from Word's borders menu is a shape here.
    if (['t', 'true'].includes(s.getAttributeNS(OFFICE, 'hr') ?? '')) return [];
    const id = s.getAttributeNS(OFFICE, 'spid') || s.getAttribute('id');
    if (!id) return [];
    const group = s.localName === 'group';
    const image = s.localName === 'image' || elements(s).some((c) => c.namespaceURI === VML && c.localName === 'imagedata');
    const out: Picture = { type: 'picture', id, kind: group ? 'group' : image ? 'old' : 'shape' };
    const parts = group ? vmlParts(s) : [];
    const alt = s.getAttribute('alt')?.trim() ? s.getAttribute('alt')! : fromParts(parts);
    if (alt) out.altText = alt;
    else if (group ? !parts.length : vmlWords(s)) return [];
    return [out];
  });
}

/**
 * Word saves what older versions can't read twice: in the new form, and in an
 * old one to fall back on. This is the one to read, the new one if it has
 * anything in it; the other shows the same.
 */
function branch(alternate: Element): Element | undefined {
  const all = elements(alternate).filter((c) => c.namespaceURI === MC);
  return all.find((c) => c.localName === 'Choice' && elements(c).length > 0) ?? all.find((c) => c.localName === 'Fallback');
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
  const named = (p: Picture): Picture => (here.prefix ? { ...p, id: `${here.prefix}:${p.id}` } : p);
  const read = (c: Element): void => {
    if (is(c, W, 't')) text += c.textContent ?? '';
    else if (is(c, W, 'tab')) text += '\t';
    else if (is(c, W, 'br') || is(c, W, 'cr')) text += '\n';
    else if (is(c, W, 'drawing')) {
      flush();
      const p = picture(c);
      if (p) out.push(named(p));
    } else if (is(c, W, 'pict') || is(c, W, 'object')) {
      flush();
      out.push(...oldPictures(c).map(named));
    } else if (is(c, MC, 'AlternateContent')) elements(branch(c)).forEach(read);
  };
  for (const c of elements(r)) {
    read(c);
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
      else if (is(c, MC, 'AlternateContent')) walk(branch(c) ?? c);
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

// Reading a Word (.docx) file as a markdown view.
//
// A .docx is a zip of XML parts. The body (word/document.xml) is a run of
// paragraphs and tables; styles.xml says which paragraph styles are headings,
// quotes or lists, and numbering.xml says whether a list is bulleted or
// numbered. Each paragraph or table becomes one block of the view, and every
// view line maps back to the body block it came from, so the writer (a later
// piece) can change only the blocks a job edited.
//
// Read only: writing Word files comes next, so adapterFor still refuses .docx.

import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { DOMParser, type Document, type Element, type Node } from '@xmldom/xmldom';
import JSZip from 'jszip';

import { checkFileSize, checkXml, DOCX_LIMITS, openZip, readBytes, readText, saveAsDocx } from './safe-docx.js';
import { otherPartNames } from './docx-parts.js';
import { FormatError, type ArticleView, type DocxSource } from './types.js';
import { cellText, imageMarkdown, inlineMarkdown, tableMarkdown, ViewBuilder, type Segment, type TableLines } from './view.js';

export const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
export const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
/** What W is in the strict kind of Open XML, where every other name differs too. */
const STRICT = 'http://purl.oclc.org/ooxml/wordprocessingml/main';
const M = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
export const PR = 'http://schemas.openxmlformats.org/package/2006/relationships';

export const IMAGE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
export const LINK_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink';

/** Where an image in the view points: the media part inside the .docx. */
export const MEDIA_PREFIX = 'docx:';


// ---------------------------------------------------------------------------
// XML helpers

const ELEMENT = 1;

export function elements(node: Node | null | undefined): Element[] {
  const out: Element[] = [];
  for (let c = node?.firstChild; c; c = c.nextSibling) if (c.nodeType === ELEMENT) out.push(c as Element);
  return out;
}

export const is = (el: Element, ns: string, local: string) => el.namespaceURI === ns && el.localName === local;
export const child = (el: Element | undefined, local: string, ns = W) => (el ? elements(el).find((c) => is(c, ns, local)) : undefined);
export const kids = (el: Element | undefined, local: string, ns = W) => (el ? elements(el).filter((c) => is(c, ns, local)) : []);
export const wval = (el: Element | undefined) => el?.getAttributeNS(W, 'val') || undefined;

/** A w:b or w:i toggle: on unless its val says off. */
const toggle = (el: Element | undefined) => !!el && !['0', 'false', 'off'].includes((wval(el) ?? '').toLowerCase());

/** The first descendant with this name, depth first. */
export function find(el: Element, ns: string, local: string): Element | undefined {
  for (const c of elements(el)) {
    if (is(c, ns, local)) return c;
    const deeper = find(c, ns, local);
    if (deeper) return deeper;
  }
  return undefined;
}

/** Reads a part's XML, after checkXml has passed it. `pieces` is how many elements and attributes it may have. */
export function parseXml(text: string, part: string, pieces?: number): Document {
  checkXml(text, part, pieces);
  let error: string | undefined;
  let doc: Document | undefined;
  try {
    doc = new DOMParser({
      onError: (level, message) => {
        if (level !== 'warning') error ??= message;
      },
    }).parseFromString(text, 'application/xml');
  } catch (e) {
    error ??= (e as Error).message;
  }
  if (error || !doc?.documentElement) throw new FormatError(`The Word file's ${part} isn't valid XML${error ? `: ${error.split('\n')[0]}` : ''}.`);
  return doc!;
}

/** The part a relationship points at, from the folder of the part that has it. Without node:path, which the side panel doesn't have. */
export function partOf(folder: string, target: string): string {
  const names: string[] = [];
  for (const name of `${target.startsWith('/') ? '' : `${folder}/`}${target}`.split('/')) {
    // One that leads out of the file keeps its .., so it is never taken for a part.
    if (name === '..' && names.length && names.at(-1) !== '..') names.pop();
    else if (name && name !== '.') names.push(name);
  }
  return names.join('/');
}

// ---------------------------------------------------------------------------
// The package: styles, numbering and relationships

/** Where the parts Draftsman reads and writes are. Word itself sometimes names them document2.xml or styles2.xml. */
export interface PartNames {
  document: string;
  /** The document's relationships. */
  rels: string;
  styles: string;
  numbering: string;
  settings: string;
}

const USUAL: PartNames = { document: 'word/document.xml', rels: 'word/_rels/document.xml.rels', styles: 'word/styles.xml', numbering: 'word/numbering.xml', settings: 'word/settings.xml' };

interface StyleInfo {
  name: string;
  basedOn?: string;
  outlineLevel?: number;
  numId?: string;
  ilvl?: number;
}

export interface ParagraphKind {
  heading?: number;
  quote: boolean;
  list?: { numId: string; ilvl: number; ordered: boolean };
}

export interface DocxPackage {
  zip: JSZip;
  parts: PartNames;
  /** The document's part exactly as stored. */
  documentXml: string;
  document: Document;
  body: Element;
  styles: Map<string, StyleInfo>;
  /** word/styles.xml's root element, for the looks of the styles (docx-colors.ts). */
  stylesRoot: Element | undefined;
  /** The theme and the settings as stored, if the document has them. */
  themeXml: string | undefined;
  settingsXml: string | undefined;
  /** Headers, footers, notes and comments as stored, by name, when the package was opened with them (docx-parts.ts). */
  otherXml?: Map<string, string> | undefined;
  /** numId -> ilvl -> numFmt. */
  numbering: Map<string, Map<number, string>>;
  rels: Map<string, { type: string; target: string; external: boolean }>;
}

function readStyles(root: Element | undefined): Map<string, StyleInfo> {
  const styles = new Map<string, StyleInfo>();
  for (const s of kids(root, 'style')) {
    if ((s.getAttributeNS(W, 'type') ?? '') !== 'paragraph') continue;
    const id = (s.getAttributeNS(W, 'styleId') ?? '');
    if (!id) continue;
    const pPr = child(s, 'pPr');
    const numPr = child(pPr, 'numPr');
    const outline = wval(child(pPr, 'outlineLvl'));
    const ilvl = wval(child(numPr, 'ilvl'));
    styles.set(id, {
      name: (wval(child(s, 'name')) ?? id).toLowerCase(),
      basedOn: wval(child(s, 'basedOn')),
      outlineLevel: outline === undefined ? undefined : Number(outline),
      numId: wval(child(numPr, 'numId')),
      ilvl: ilvl === undefined ? undefined : Number(ilvl),
    });
  }
  return styles;
}

function readNumbering(xml: string | undefined): Map<string, Map<number, string>> {
  const out = new Map<string, Map<number, string>>();
  if (!xml) return out;
  const root = parseXml(xml, 'numbering').documentElement as Element;
  const abstract = new Map<string, Map<number, string>>();
  for (const a of kids(root, 'abstractNum')) {
    const levels = new Map<number, string>();
    // Word's lists have nine levels; each list copies them below.
    for (const l of kids(a, 'lvl').slice(0, 9)) levels.set(Number(l.getAttributeNS(W, 'ilvl') || 0), wval(child(l, 'numFmt')) ?? 'decimal');
    abstract.set((a.getAttributeNS(W, 'abstractNumId') ?? ''), levels);
  }
  for (const n of kids(root, 'num')) {
    const levels = new Map(abstract.get(wval(child(n, 'abstractNumId')) ?? '') ?? []);
    for (const o of kids(n, 'lvlOverride').slice(0, 9)) {
      const fmt = wval(child(child(o, 'lvl'), 'numFmt'));
      if (fmt) levels.set(Number(o.getAttributeNS(W, 'ilvl') || 0), fmt);
    }
    out.set((n.getAttributeNS(W, 'numId') ?? ''), levels);
  }
  return out;
}

export function readRels(xml: string | undefined): DocxPackage['rels'] {
  const rels: DocxPackage['rels'] = new Map();
  if (!xml) return rels;
  for (const r of kids(parseXml(xml, 'relationships').documentElement as Element, 'Relationship', PR)) {
    rels.set(r.getAttribute('Id') ?? '', {
      type: r.getAttribute('Type') ?? '',
      target: r.getAttribute('Target') ?? '',
      external: r.getAttribute('TargetMode') === 'External',
    });
  }
  return rels;
}

/** `others`: with the headers, footers, notes and comments, which only the document checks read. */
export async function openDocx(bytes: Buffer, file = 'the file', { others = false } = {}): Promise<DocxPackage> {
  const zip = await openZip(bytes, file);
  const names = { ...USUAL };
  const main = [...readRels(await readText(zip, '_rels/.rels')).values()].find((r) => r.type.endsWith('/officeDocument') && !r.external);
  const named = main && partOf('', main.target);
  // In another folder than word/, the names of its pictures would be others too; no program is known to do that.
  if (named && /^word\/[^/]+$/.test(named) && zip.file(named)) names.document = named;
  names.rels = names.document.replace(/([^/]+)$/, '_rels/$1.rels');
  const documentXml = await readText(zip, names.document);
  if (documentXml === undefined) throw new FormatError(`${file} has no word/document.xml, so it isn't a Word document.`);
  // Word refuses to open it under this name, so what is done to it here would be lost on the person.
  if (/PartName="\/[^"]*"[^>]*macroEnabled|macroEnabled[^>]*PartName=/i.test((await readText(zip, '[Content_Types].xml')) ?? '')) {
    throw new FormatError(`${file} is a Word document with macros (.docm) that was renamed to .docx, and Word doesn't open those. Nothing was changed. Rename it to .docm, open it in Word, and save it as a Word Document (.docx).`);
  }
  const relsXml = await readText(zip, names.rels);
  for (const r of readRels(relsXml).values()) {
    for (const kind of ['styles', 'numbering', 'settings'] as const) {
      const part = partOf('word', r.target);
      if (r.type.endsWith(`/${kind}`) && !r.external && zip.file(part)) names[kind] = part;
    }
  }
  // Only the contrast check uses these two: a damaged one is no reason to refuse the file.
  const extra = (name: string) => readText(zip, name).catch(() => undefined);
  const otherXml = new Map<string, string>();
  let size = 0;
  for (const name of others ? otherPartNames(readRels(relsXml)) : []) {
    const xml = await readText(zip, name);
    if (xml === undefined) continue;
    size += xml.length;
    if (size > DOCX_LIMITS.otherBytes) throw new FormatError(`The headers, footers, notes and comments in ${file} are too long to read safely. Nothing was changed. If someone sent you the file, ask them for a new copy.`);
    otherXml.set(name, xml);
  }
  return packageFromParts(
    {
      otherXml,
      documentXml,
      stylesXml: await readText(zip, names.styles),
      numberingXml: await readText(zip, names.numbering),
      relsXml,
      themeXml: await extra(themePart(relsXml)),
      settingsXml: await extra(names.settings),
    },
    zip,
    file,
    names,
  );
}

/** The parts of a Word document that Draftsman reads, as text: from a .docx, or from the XML Word's add-in API gives. */
export interface DocxParts {
  documentXml: string;
  stylesXml?: string | undefined;
  numberingXml?: string | undefined;
  relsXml?: string | undefined;
  themeXml?: string | undefined;
  settingsXml?: string | undefined;
  otherXml?: Map<string, string> | undefined;
}

/** Where the document's theme is, by its relationships. */
export function themePart(relsXml: string | undefined): string {
  const target = [...readRels(relsXml).values()].find((r) => r.type.endsWith('/theme'))?.target ?? 'theme/theme1.xml';
  return target.startsWith('/') ? target.slice(1) : `word/${target}`;
}

/** A package from its parts' text. `zip` is the file's, or an empty one when there is no file, as in the side panel. */
export function packageFromParts(parts: DocxParts, zip: JSZip = new JSZip(), file = 'the document', names: PartNames = USUAL): DocxPackage {
  const document = parseXml(parts.documentXml, 'document.xml', DOCX_LIMITS.documentPieces);
  const body = child(document.documentElement as Element, 'body');
  if ((document.documentElement as Element).namespaceURI === STRICT) {
    throw new FormatError(`${file} is saved as Strict Open XML, a kind of Word file Draftsman doesn't read. Nothing was changed. In Word, choose File, Save As, and the type Word Document (.docx), not Strict Open XML Document.`);
  }
  if (!body) throw new FormatError(`${file} has no document body.`);
  const stylesRoot = parts.stylesXml ? (parseXml(parts.stylesXml, 'styles').documentElement as Element) : undefined;
  const rels = readRels(parts.relsXml);
  checkLinks(body, rels);
  return {
    zip,
    parts: names,
    documentXml: parts.documentXml,
    document,
    body,
    styles: readStyles(stylesRoot),
    stylesRoot,
    themeXml: parts.themeXml,
    settingsXml: parts.settingsXml,
    otherXml: parts.otherXml,
    numbering: readNumbering(parts.numberingXml),
    rels,
  };
}

/** One long address used by thousands of links is a few bytes in the file and gigabytes in the view. */
function checkLinks(body: Element, rels: DocxPackage['rels']): void {
  let chars = 0;
  for (const [ns, local, attr] of [[W, 'hyperlink', 'id'], [A, 'hlinkClick', 'id'], [A, 'blip', 'embed']] as const) {
    for (const el of Array.from(body.getElementsByTagNameNS(ns, local))) chars += rels.get(el.getAttributeNS(R, attr) ?? '')?.target.length ?? 0;
  }
  if (chars > DOCX_LIMITS.linkChars) throw new FormatError('The addresses of the links in the Word file are too long to read safely. Nothing was changed. If someone sent you the file, ask them for a new copy.');
}

/** The body's paragraphs and tables in order, with content controls (w:sdt) opened. The writer walks the same list. */
export function bodyBlocks(body: Element): Element[] {
  const out: Element[] = [];
  const walk = (el: Element) => {
    for (const c of elements(el)) {
      if (is(c, W, 'p') || is(c, W, 'tbl')) out.push(c);
      else if (is(c, W, 'sdt')) walk(child(c, 'sdtContent') ?? c);
    }
  };
  walk(body);
  return out;
}

/** Word's names for a quote's style, LibreOffice's (in newer and older versions; it may add "(user)") and pandoc's. */
const QUOTES = new Set(['quote', 'intense quote', 'block quotation', 'quotations', 'block text']);

/** What a paragraph is, from its own properties and its style chain. */
export function paragraphKind(pkg: DocxPackage, p: Element): ParagraphKind {
  const pPr = child(p, 'pPr');
  const chain: StyleInfo[] = [];
  const seen = new Set<string>();
  for (let id = wval(child(pPr, 'pStyle')); id && !seen.has(id) && seen.size < DOCX_LIMITS.styleDepth; id = pkg.styles.get(id)?.basedOn) {
    seen.add(id);
    const s = pkg.styles.get(id);
    if (s) chain.push(s);
  }

  let heading: number | undefined;
  const direct = wval(child(pPr, 'outlineLvl'));
  for (const s of chain) {
    const m = /^heading ([1-9])$/.exec(s.name);
    if (m) heading = Number(m[1]);
    else if (s.name === 'title') heading = 1;
    else if (s.outlineLevel !== undefined && s.outlineLevel < 9) heading = s.outlineLevel + 1;
    if (heading) break;
  }
  if (heading === undefined && direct !== undefined && Number(direct) < 9) heading = Number(direct) + 1;
  if (heading) heading = Math.min(heading, 6);

  const quote = chain.some((s) => QUOTES.has(s.name.replace(/ \(user\)$/, '')));

  const numPr = child(pPr, 'numPr');
  let numId = wval(child(numPr, 'numId'));
  let ilvl = Number(wval(child(numPr, 'ilvl')) ?? NaN);
  for (const s of chain) {
    if (numId === undefined && s.numId) numId = s.numId;
    if (Number.isNaN(ilvl) && s.ilvl !== undefined) ilvl = s.ilvl;
  }
  // Word's lists have nine levels, and each one indents the line.
  ilvl = Number.isInteger(ilvl) ? Math.min(Math.max(ilvl, 0), 8) : 0;
  let list: ParagraphKind['list'];
  if (numId && numId !== '0' && !heading) {
    const levels = pkg.numbering.get(numId);
    // A level the list doesn't define looks like the list's first level.
    const fmt = levels?.get(ilvl) ?? levels?.get(0) ?? 'decimal';
    if (fmt !== 'none') list = { numId, ilvl, ordered: fmt !== 'bullet' };
  }
  return { heading, quote, list };
}

// ---------------------------------------------------------------------------
// Paragraph text with its inline formatting

function segments(pkg: DocxPackage, p: Element): Segment[] {
  const out: Segment[] = [];
  // A complex field (w:fldChar) shows only its result: skip from "begin" to "separate", or to "end" for a
  // field with no result, such as an index entry. Fields nest; each open one says whether its result has begun.
  const fields: boolean[] = [];
  let begun = 0; // how many are still before their result

  const run = (r: Element, link: string | undefined) => {
    const rPr = child(r, 'rPr');
    // Right-to-left text has its own bold and italic.
    const rtl = toggle(child(rPr, 'rtl')) || toggle(child(rPr, 'cs'));
    const bold = toggle(child(rPr, rtl ? 'bCs' : 'b'));
    const italic = toggle(child(rPr, rtl ? 'iCs' : 'i'));
    for (const c of elements(r)) {
      if (is(c, W, 'fldChar')) {
        const type = (c.getAttributeNS(W, 'fldCharType') ?? '');
        if (type === 'begin') {
          fields.push(false);
          begun++;
        } else if (type === 'separate' && fields.length) {
          if (!fields.at(-1)) begun--;
          fields[fields.length - 1] = true;
        } else if (type === 'end' && fields.pop() === false) begun--;
        continue;
      }
      if (begun) continue;
      if (is(c, W, 't')) out.push({ text: c.textContent ?? '', bold, italic, link });
      else if (is(c, W, 'tab')) out.push({ text: ' ', bold, italic, link });
      else if (is(c, W, 'noBreakHyphen')) out.push({ text: '-', bold, italic, link });
      else if (is(c, W, 'cr') || (is(c, W, 'br') && !['page', 'column'].includes((c.getAttributeNS(W, 'type') ?? '')))) out.push({ text: '\n', bold: false, italic: false });
      else if (is(c, W, 'drawing')) {
        const image = drawing(pkg, c, link);
        if (image) out.push({ text: image, bold: false, italic: false, raw: true });
      }
    }
  };

  const walk = (el: Element, link: string | undefined) => {
    for (const c of elements(el)) {
      if (is(c, W, 'r')) run(c, link);
      else if (is(c, W, 'hyperlink')) {
        const rel = pkg.rels.get((c.getAttributeNS(R, 'id') ?? ''));
        walk(c, rel && rel.type === LINK_REL ? rel.target : link);
      } else if (is(c, W, 'del') || is(c, W, 'moveFrom') || is(c, W, 'pPr')) continue;
      else if (is(c, W, 'sdt')) walk(child(c, 'sdtContent') ?? c, link);
      else walk(c, link); // w:ins, w:moveTo, w:smartTag, w:fldSimple and the like hold runs
    }
  };
  walk(p, undefined);
  return out;
}

/** An inline or floating picture as markdown: ![alt](docx:word/media/…), linked when its frame has a link. */
function drawing(pkg: DocxPackage, d: Element, link: string | undefined): string | undefined {
  const frame = child(d, 'inline', WP) ?? child(d, 'anchor', WP);
  if (!frame) return undefined;
  const blip = find(frame, A, 'blip');
  const rel = blip ? pkg.rels.get((blip.getAttributeNS(R, 'embed') ?? '')) : undefined;
  if (!rel || rel.type !== IMAGE_REL || rel.external) return undefined;
  const docPr = child(frame, 'docPr', WP);
  const alt = docPr?.getAttribute('descr') || docPr?.getAttribute('title') || '';
  const src = MEDIA_PREFIX + partOf('word', rel.target);
  const click = docPr ? child(docPr, 'hlinkClick', A) : undefined;
  const clickRel = click ? pkg.rels.get(click.getAttributeNS(R, 'id') ?? '') : undefined;
  return imageMarkdown(alt, src, clickRel?.type === LINK_REL ? clickRel.target : link);
}

// ---------------------------------------------------------------------------
// Tables

/** Children by name, with content controls (w:sdt) opened: one can hold a row, a cell or a cell's text. */
const kidsOpened = (el: Element, local: string): Element[] =>
  elements(el).flatMap((c) => (is(c, W, local) ? [c] : is(c, W, 'sdt') ? kidsOpened(child(c, 'sdtContent') ?? c, local) : []));

function tableLines(pkg: DocxPackage, tbl: Element): TableLines | undefined {
  // A row whose deletion is tracked is gone, as deleted text is.
  const kept = kidsOpened(tbl, 'tr').filter((tr) => !child(child(tr, 'trPr'), 'del'));
  const rows = kept.map((tr) =>
    kidsOpened(tr, 'tc').map((tc) => ({
      text: cellText(kidsOpened(tc, 'p').map((p) => inlineMarkdown(segments(pkg, p)))),
      span: Math.min(Number(wval(child(child(tc, 'tcPr'), 'gridSpan')) ?? 1) || 1, 63), // Word's tables have at most 63 columns
      align: wval(child(child(kidsOpened(tc, 'p')[0], 'pPr'), 'jc')),
    })),
  );
  return tableMarkdown(rows);
}

// ---------------------------------------------------------------------------
// What the view can't show

/** Looks that change what text says ("10²" is not "102"), with what to call them. */
const TELLING_LOOKS: [string, string][] = [
  ['vertAlign', 'superscript or subscript text'],
  ['strike', 'struck-through text'],
  ['dstrike', 'struck-through text'],
  ['vanish', 'hidden text'],
];

const lookOf = (r: Element, name: string) => {
  const el = child(child(r, 'rPr'), name);
  return name === 'vertAlign' ? (wval(el) ?? 'baseline') : String(toggle(el));
};

/**
 * What a paragraph or table holds that its markdown doesn't, and a rebuilt
 * one would drop. `rebuilt` is for a paragraph rewritten in place: it carries
 * its notes, comments and one overall look with it (docx-write.ts).
 */
export function hiddenInWord(pkg: DocxPackage, el: Element, how: 'rebuilt' | 'replaced' | 'deleted'): string[] {
  const found: string[] = [];
  const runs: Element[] = [];
  let instruction = '';
  const walk = (e: Element) => {
    for (const c of elements(e)) {
      if (c.namespaceURI === M) found.push('an equation');
      else if (c.localName === 'AlternateContent') found.push('a drawing or embedded object');
      else if (c.namespaceURI !== W) continue;
      else {
        const name = c.localName ?? '';
        if (name === 'trPr') {
          if (child(c, 'ins') || child(c, 'del')) found.push('a tracked change');
        } else if (/^(p|r|tbl|tc)Pr$/.test(name)) continue;
        else if (['ins', 'del', 'moveFrom', 'moveTo'].includes(name)) found.push('a tracked change');
        else if (name === 'footnoteReference' || name === 'endnoteReference') {
          if (how !== 'rebuilt') found.push('a footnote or endnote');
        } else if (name === 'commentReference') {
          if (how !== 'rebuilt') found.push('a comment');
        } else if (name === 'instrText') instruction += c.textContent ?? '';
        else if (name === 'sym') found.push('a symbol');
        else if (name === 'ruby') found.push('a pronunciation guide');
        else if (name === 'object' || name === 'pict' || (name === 'drawing' && !drawing(pkg, c, undefined))) found.push('a drawing or embedded object');
        else if (name === 'drawing') continue;
        else {
          if (name === 'tbl') found.push('a table inside a table');
          if (name === 'hyperlink' && !c.getAttributeNS(R, 'id')) found.push('a link to another place in the document');
          if (name === 'fldSimple') instruction += c.getAttributeNS(W, 'instr') ?? '';
          if (name === 'r' && child(c, 't')) runs.push(c);
          walk(c);
        }
      }
    }
  };
  walk(el);
  // A caption's number is a field too; the writer makes that one again.
  if (instruction.replace(/^\s*SEQ\s+\w+(\s+\\\*\s+\w+)*\s*$/, '').trim()) found.push('a field, such as a citation, cross-reference or index entry');
  if (how !== 'deleted') {
    for (const [name, label] of TELLING_LOOKS) {
      const looks = new Set(runs.map((r) => lookOf(r, name)));
      if (looks.size > 1 || (how === 'replaced' && looks.size && !looks.has(name === 'vertAlign' ? 'baseline' : 'false'))) found.push(label);
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// The view

/** The markdown view of a .docx package. `file` is its absolute path. */
export function docxViewOf(file: string, pkg: DocxPackage): ArticleView {
  const view = new ViewBuilder<DocxSource>();
  bodyBlocks(pkg.body).forEach((el, block) => {
    if (is(el, W, 'tbl')) {
      const t = tableLines(pkg, el);
      if (t) view.table(t, (row) => ({ kind: 'docx', block, element: 'table', ...(row === undefined ? {} : { row }) }));
      return;
    }
    const kind = paragraphKind(pkg, el);
    view.paragraph(
      inlineMarkdown(segments(pkg, el)),
      { heading: kind.heading, quote: kind.quote, list: kind.list && { id: kind.list.numId, level: kind.list.ilvl, ordered: kind.list.ordered } },
      (part) => ({ kind: 'docx', block, element: 'paragraph', ...(part ? { part } : {}) }),
    );
  });
  const { text, source } = view.build();
  const hidden = (line: number) => {
    const from = source(line);
    return from ? hiddenInWord(pkg, bodyBlocks(pkg.body)[from.block]!, 'replaced') : [];
  };
  return { kind: 'docx', target: file, text, version: createHash('sha256').update(pkg.documentXml).digest('hex'), source, hidden };
}

export async function readDocx(target: string, cwd: string): Promise<{ view: ArticleView; pkg: DocxPackage }> {
  const file = path.resolve(cwd, target);
  if (path.extname(file).toLowerCase() !== '.docx') throw new FormatError(`${target} is not a Word file (.docx).${saveAsDocx(target)}`);
  let bytes: Buffer;
  try {
    bytes = await docxBytes(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new FormatError(`${file} does not exist. Check the name, and that your AI app was opened in the folder that holds the article, or give the full path.`);
    throw e;
  }
  const pkg = await openDocx(bytes, file);
  return { view: docxViewOf(file, pkg), pkg };
}

/** A Word file's bytes, if it isn't too large to open. */
export async function docxBytes(file: string): Promise<Buffer> {
  checkFileSize((await stat(file)).size, file);
  return readFile(file);
}

/** The names of the parts in a .docx, such as word/media/image1.png. */
export async function docxParts(file: string): Promise<Set<string>> {
  return new Set(Object.keys((await openZip(await docxBytes(file), file)).files));
}

/** The bytes of a picture a view names (docx:word/media/…), or undefined when the file has no such part. */
export async function docxPicture(file: string, url: string): Promise<Buffer | undefined> {
  const name = url.slice(MEDIA_PREFIX.length);
  return readBytes(await openZip(await docxBytes(file), file), name);
}

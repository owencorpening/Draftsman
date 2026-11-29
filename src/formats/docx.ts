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
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { DOMParser, type Document, type Element, type Node } from '@xmldom/xmldom';
import JSZip from 'jszip';

import { escapeViewLine, escapeViewText } from './escape.js';
import { FormatError, type ArticleView, type DocxSource } from './types.js';

export const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
export const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
export const PR = 'http://schemas.openxmlformats.org/package/2006/relationships';

export const IMAGE_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';
export const LINK_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink';

/** Where an image in the view points: the media part inside the .docx. */
export const MEDIA_PREFIX = 'docx:';

const PLACEHOLDER = /!\[[^\]\n]*\]\(draftsman:pending\)/g;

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

export function parseXml(text: string, part: string): Document {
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

// ---------------------------------------------------------------------------
// The package: styles, numbering and relationships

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
  /** word/document.xml exactly as stored. */
  documentXml: string;
  document: Document;
  body: Element;
  styles: Map<string, StyleInfo>;
  /** numId -> ilvl -> numFmt. */
  numbering: Map<string, Map<number, string>>;
  rels: Map<string, { type: string; target: string; external: boolean }>;
}

async function part(zip: JSZip, name: string): Promise<string | undefined> {
  return zip.file(name)?.async('string');
}

function readStyles(xml: string | undefined): Map<string, StyleInfo> {
  const styles = new Map<string, StyleInfo>();
  if (!xml) return styles;
  for (const s of kids(parseXml(xml, 'styles').documentElement as Element, 'style')) {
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
    for (const l of kids(a, 'lvl')) levels.set(Number(l.getAttributeNS(W, 'ilvl') || 0), wval(child(l, 'numFmt')) ?? 'decimal');
    abstract.set((a.getAttributeNS(W, 'abstractNumId') ?? ''), levels);
  }
  for (const n of kids(root, 'num')) {
    const levels = new Map(abstract.get(wval(child(n, 'abstractNumId')) ?? '') ?? []);
    for (const o of kids(n, 'lvlOverride')) {
      const fmt = wval(child(child(o, 'lvl'), 'numFmt'));
      if (fmt) levels.set(Number(o.getAttributeNS(W, 'ilvl') || 0), fmt);
    }
    out.set((n.getAttributeNS(W, 'numId') ?? ''), levels);
  }
  return out;
}

function readRels(xml: string | undefined): DocxPackage['rels'] {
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

export async function openDocx(bytes: Buffer, file = 'the file'): Promise<DocxPackage> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new FormatError(`${file} isn't a Word file Draftsman can open (it isn't a valid .docx zip).`);
  }
  const documentXml = await part(zip, 'word/document.xml');
  if (documentXml === undefined) throw new FormatError(`${file} has no word/document.xml, so it isn't a Word document.`);
  const document = parseXml(documentXml, 'document.xml');
  const body = child(document.documentElement as Element, 'body');
  if (!body) throw new FormatError(`${file} has no document body.`);
  return {
    zip,
    documentXml,
    document,
    body,
    styles: readStyles(await part(zip, 'word/styles.xml')),
    numbering: readNumbering(await part(zip, 'word/numbering.xml')),
    rels: readRels(await part(zip, 'word/_rels/document.xml.rels')),
  };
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

/** What a paragraph is, from its own properties and its style chain. */
export function paragraphKind(pkg: DocxPackage, p: Element): ParagraphKind {
  const pPr = child(p, 'pPr');
  const chain: StyleInfo[] = [];
  const seen = new Set<string>();
  for (let id = wval(child(pPr, 'pStyle')); id && !seen.has(id); id = pkg.styles.get(id)?.basedOn) {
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

  const quote = chain.some((s) => s.name === 'quote' || s.name === 'intense quote');

  const numPr = child(pPr, 'numPr');
  let numId = wval(child(numPr, 'numId'));
  let ilvl = Number(wval(child(numPr, 'ilvl')) ?? NaN);
  for (const s of chain) {
    if (numId === undefined && s.numId) numId = s.numId;
    if (Number.isNaN(ilvl) && s.ilvl !== undefined) ilvl = s.ilvl;
  }
  if (Number.isNaN(ilvl)) ilvl = 0;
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

interface Segment {
  text: string;
  bold: boolean;
  italic: boolean;
  link?: string;
  /** Already markdown (an image): never escaped or wrapped. */
  raw?: boolean;
}

/** Backslash-escapes characters markdown would read inline, so the text reads back as itself. */
const escapeInline = (s: string) => s.replace(/[\\`*_[\]<>]/g, '\\$&');

const escapeAlt = (s: string) => s.replace(/[\\[\]]/g, '\\$&').replace(/[\r\n]+/g, ' ');

function segments(pkg: DocxPackage, p: Element): Segment[] {
  const out: Segment[] = [];
  // A complex field (w:fldChar) shows only its result: skip from "begin" to "separate".
  let inInstruction = 0;

  const run = (r: Element, link: string | undefined) => {
    const rPr = child(r, 'rPr');
    const bold = toggle(child(rPr, 'b'));
    const italic = toggle(child(rPr, 'i'));
    for (const c of elements(r)) {
      if (is(c, W, 'fldChar')) {
        const type = (c.getAttributeNS(W, 'fldCharType') ?? '');
        if (type === 'begin') inInstruction++;
        else if (type === 'separate' || type === 'end') inInstruction = Math.max(0, inInstruction - (type === 'separate' ? 1 : 0));
        continue;
      }
      if (inInstruction) continue;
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
  const src = MEDIA_PREFIX + path.posix.normalize(path.posix.join('word', rel.target));
  const image = `![${escapeAlt(alt)}](${src})`;
  const click = docPr ? child(docPr, 'hlinkClick', A) : undefined;
  const clickRel = click ? pkg.rels.get(click.getAttributeNS(R, 'id') ?? '') : undefined;
  const url = clickRel?.type === LINK_REL ? clickRel.target : link;
  return url ? `[${image}](${url})` : image;
}

/** Segments as one markdown string: emphasis and links kept, text escaped. An image placeholder in the text stays as typed. */
function inlineMarkdown(segs: Segment[]): string {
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
      inner += `${lead}[${escapeInline(text.slice(lead.length, text.length - trail.length))}](${link})${trail}`;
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

function tableLines(pkg: DocxPackage, tbl: Element): { header: string; delimiter: string; rows: string[] } | undefined {
  const rows = kids(tbl, 'tr').map((tr) =>
    kids(tr, 'tc').flatMap((tc) => {
      const text = kids(tc, 'p')
        .map((p) => inlineMarkdown(segments(pkg, p)).replace(/\s*\n\s*/g, ' ').trim())
        .filter(Boolean)
        .join(' ')
        .replace(/\|/g, '\\|');
      const span = Number(wval(child(child(tc, 'tcPr'), 'gridSpan')) ?? 1);
      const align = wval(child(child(kids(tc, 'p')[0], 'pPr'), 'jc'));
      return [{ text, align }, ...Array.from({ length: Math.max(0, span - 1) }, () => ({ text: '', align: undefined as string | undefined }))];
    }),
  );
  if (rows.length === 0) return undefined;
  const width = Math.max(...rows.map((r) => r.length));
  if (width === 0) return undefined;
  const pad = (r: { text: string }[]) => [...r.map((c) => c.text), ...Array.from({ length: width - r.length }, () => '')];
  const line = (cells: string[]) => `| ${cells.map((c) => c || ' ').join(' | ')} |`.replace(/ {2,}\|/g, ' |');
  const delim = Array.from({ length: width }, (_, i) => {
    const align = rows[0]![i]?.align;
    return align === 'center' ? ':---:' : align === 'right' || align === 'end' ? '---:' : align === 'left' || align === 'start' ? ':---' : '---';
  });
  return { header: line(pad(rows[0]!)), delimiter: `| ${delim.join(' | ')} |`, rows: rows.slice(1).map((r) => line(pad(r))) };
}

// ---------------------------------------------------------------------------
// The view

interface Line {
  text: string;
  source?: DocxSource;
}

/** The markdown view of a .docx package. `file` is its absolute path. */
export function docxViewOf(file: string, pkg: DocxPackage): ArticleView {
  const lines: Line[] = [];
  const blank = () => {
    if (lines.length && lines[lines.length - 1]!.text !== '') lines.push({ text: '' });
  };
  let previous: { list?: string; quote: boolean } = { quote: false };

  bodyBlocks(pkg.body).forEach((el, block) => {
    if (is(el, W, 'tbl')) {
      const t = tableLines(pkg, el);
      if (!t) return;
      blank();
      lines.push({ text: t.header, source: { kind: 'docx', block, element: 'table', row: 0 } });
      lines.push({ text: t.delimiter, source: { kind: 'docx', block, element: 'table' } });
      t.rows.forEach((r, i) => lines.push({ text: r, source: { kind: 'docx', block, element: 'table', row: i + 1 } }));
      previous = { quote: false };
      return;
    }

    const md = inlineMarkdown(segments(pkg, el));
    if (md.trim() === '') return; // an empty paragraph is spacing, not a block
    const kind = paragraphKind(pkg, el);
    const source = (part: number): DocxSource => ({ kind: 'docx', block, element: 'paragraph', ...(part ? { part } : {}) });
    const oneLine = md.replace(/\s*\n\s*/g, ' ').trim();

    if (kind.heading) {
      blank();
      lines.push({ text: `${'#'.repeat(kind.heading)} ${oneLine}`, source: source(0) });
      previous = { quote: false };
    } else if (kind.list) {
      if (previous.list !== kind.list.numId) blank();
      const marker = kind.list.ordered ? '1.' : '-';
      lines.push({ text: `${'    '.repeat(kind.list.ilvl)}${marker} ${oneLine}`, source: source(0) });
      previous = { list: kind.list.numId, quote: false };
    } else if (kind.quote) {
      if (previous.quote) lines.push({ text: '>' });
      else blank();
      escapeViewText(md).forEach((l, i) => lines.push({ text: `> ${l}`, source: source(i) }));
      previous = { quote: true };
    } else {
      blank();
      const parts = md.split('\n').map((l) => l.trim()).filter(Boolean);
      parts.forEach((l, i) => lines.push({ text: /^\[?!\[/.test(l) ? l : escapeViewLine(l), source: source(i) }));
      previous = { quote: false };
    }
  });

  while (lines.length && lines[lines.length - 1]!.text === '') lines.pop();
  const text = lines.length ? lines.map((l) => l.text).join('\n') + '\n' : '';
  const sources = lines.map((l) => l.source);
  return {
    kind: 'docx',
    target: file,
    text,
    version: createHash('sha256').update(pkg.documentXml).digest('hex'),
    source: (line) => sources[line - 1],
  };
}

export async function readDocx(target: string, cwd: string): Promise<{ view: ArticleView; pkg: DocxPackage }> {
  const file = path.resolve(cwd, target);
  if (path.extname(file).toLowerCase() !== '.docx') throw new FormatError(`${target} is not a Word file (.docx).`);
  let bytes: Buffer;
  try {
    bytes = await readFile(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new FormatError(`${file} does not exist.`);
    throw e;
  }
  const pkg = await openDocx(bytes, file);
  return { view: docxViewOf(file, pkg), pkg };
}

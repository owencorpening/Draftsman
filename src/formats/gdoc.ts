// Reading a Google Doc as a markdown view.
//
// The Docs API's documents.get returns the Doc as JSON: a body of structural
// elements (paragraphs and tables), each with its start and end index in the
// Doc, plus the Doc's lists and inline objects (pictures). Each paragraph or
// table becomes one block of the view, and every view line maps back to the
// index range it came from, so the writer (a later piece) can send edits for
// only the blocks a job changed. The view's version is the Doc's revision ID,
// which an edit sends back so Google refuses it if the Doc changed since.
//
// Read only, and nothing calls the API yet: this takes the JSON. adapterFor
// still refuses Google Docs until a picked Doc can be opened (Docs ship in 1.0, Decision 9).

import { FormatError, type ArticleView, type DocTab, type DocPicture, type GdocSource } from './types.js';
import { cellText, imageMarkdown, inlineMarkdown, tableMarkdown, ViewBuilder, type Segment, type TableLines } from './view.js';

/** Where a picture in the view points: the Doc's inline object. */
export const OBJECT_PREFIX = 'gdoc:';

// ---------------------------------------------------------------------------
// The parts of the Docs API's Document JSON this reads. Google leaves out
// fields that are zero, false or empty, so nearly everything is optional.

export type NamedStyleType = 'NORMAL_TEXT' | 'TITLE' | 'SUBTITLE' | 'HEADING_1' | 'HEADING_2' | 'HEADING_3' | 'HEADING_4' | 'HEADING_5' | 'HEADING_6';

/** The styles a Doc's quotes can be set in, by the names Docs shows. Normal text can't be one: every paragraph would be a quote. */
export const QUOTE_STYLES = ['Title', 'Subtitle', 'Heading 1', 'Heading 2', 'Heading 3', 'Heading 4', 'Heading 5', 'Heading 6'] as const;

/** The named style for a quote style given as Docs shows it ("Heading 6") or as the API names it ("HEADING_6"), case aside. */
export function quoteStyleOf(name: string): NamedStyleType | undefined {
  const key = name.trim().replace(/[_\s]+/g, ' ').toLowerCase();
  const found = QUOTE_STYLES.find((s) => s.toLowerCase() === key);
  return found ? (found.toUpperCase().replace(' ', '_') as NamedStyleType) : undefined;
}

interface Link {
  url?: string;
  headingId?: string;
  bookmarkId?: string;
  tabId?: string;
}

export interface TextStyle {
  bold?: boolean;
  italic?: boolean;
  link?: Link;
  // Font, size, colour and the rest: kept as they are when a block is rebuilt or put back.
  [other: string]: unknown;
}

interface Suggested {
  suggestedInsertionIds?: string[];
  suggestedDeletionIds?: string[];
}

export interface ParagraphElement {
  startIndex?: number;
  endIndex?: number;
  textRun?: Suggested & { content?: string; textStyle?: TextStyle };
  inlineObjectElement?: Suggested & { inlineObjectId?: string; textStyle?: TextStyle };
  // Page breaks, horizontal rules, footnote marks, people chips and the like have no place in the view.
  [other: string]: unknown;
}

export interface Paragraph {
  elements?: ParagraphElement[];
  paragraphStyle?: { namedStyleType?: NamedStyleType; alignment?: 'START' | 'CENTER' | 'END' | 'JUSTIFIED' | 'ALIGNMENT_UNSPECIFIED'; [other: string]: unknown };
  bullet?: { listId?: string; nestingLevel?: number };
  /** Pictures and drawings that float beside it. */
  positionedObjectIds?: string[];
}

export interface TableCell {
  content?: StructuralElement[];
  tableCellStyle?: { columnSpan?: number; rowSpan?: number };
}

export interface Table {
  rows?: number;
  columns?: number;
  tableRows?: { startIndex?: number; endIndex?: number; tableCells?: TableCell[] }[];
}

export interface StructuralElement {
  startIndex?: number;
  endIndex?: number;
  paragraph?: Paragraph;
  table?: Table;
  // A section break, or a table of contents (which Docs writes from the headings), has no place in the view.
  [other: string]: unknown;
}

export interface NestingLevel {
  glyphType?: string;
  glyphSymbol?: string;
}

/** A size as the Docs API gives it. */
export interface Size {
  width?: { magnitude?: number; unit?: string };
  height?: { magnitude?: number; unit?: string };
}

type Dimension = { magnitude?: number; unit?: string };

interface DocumentTabParts {
  body?: { content?: StructuralElement[] };
  documentStyle?: { pageSize?: { width?: Dimension }; marginLeft?: Dimension; marginRight?: Dimension };
  lists?: Record<string, { listProperties?: { nestingLevels?: NestingLevel[] } }>;
  inlineObjects?: Record<string, { inlineObjectProperties?: { embeddedObject?: { title?: string; description?: string; size?: Size; imageProperties?: { contentUri?: string; sourceUri?: string; cropProperties?: Record<string, number>; angle?: number; brightness?: number; contrast?: number; transparency?: number } } } }>;
}

interface Tab {
  tabProperties?: { tabId?: string; title?: string };
  documentTab?: DocumentTabParts;
  childTabs?: Tab[];
}

export interface GoogleDocument extends DocumentTabParts {
  documentId?: string;
  title?: string;
  revisionId?: string;
  tabs?: Tab[];
}

export interface GdocOptions {
  /**
   * Named styles the writer uses for quotes. Docs has no blockquote, so a
   * paragraph counts as one only when it's set in a style named here (for
   * example a heading level they've restyled as their quote).
   */
  quoteStyles?: NamedStyleType[];
  /** Which tab to read, for a Doc fetched with its tabs. When left out: the Doc's only tab, or the one it was made with (t.0). */
  tabId?: string;
}

// ---------------------------------------------------------------------------
// Doc links and IDs

const LINK = /^https:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,})/;
const BARE_ID = /^[A-Za-z0-9_-]{40,}$/;

/** The tab every Doc is made with. Google puts it in most links it copies, so a link naming it and one naming no tab are the same link here. */
export const FIRST_TAB = 't.0';

/** A Doc's one link, or one of its other tabs' own: the form Draftsman keys it by, whatever link or ID it was given as. */
export const gdocLink = (documentId: string, tabId?: string) => `https://docs.google.com/document/d/${documentId}/edit${tabId && tabId !== FIRST_TAB ? `?tab=${tabId}` : ''}`;

/** The tab a Doc link names, or undefined for none or for the tab every Doc is made with. */
export function tabIdOf(target: string): string | undefined {
  const id = LINK.test(target) ? /\?(?:[^#]*&)?tab=([^&#]+)/.exec(target)?.[1] : undefined;
  return id === FIRST_TAB ? undefined : id;
}

/** A Google Doc link (docs.google.com/document/d/<id>) or a bare document ID. */
export function looksLikeGoogleDoc(target: string): boolean {
  return LINK.test(target) || BARE_ID.test(target);
}

/** The document ID in a Doc link, or the ID itself. */
export function docIdOf(target: string): string {
  const id = LINK.exec(target)?.[1] ?? (BARE_ID.test(target) ? target : undefined);
  if (!id) throw new FormatError(`${target} isn't a Google Doc link or document ID.`);
  return id;
}

// ---------------------------------------------------------------------------
// Reading

export interface Parts {
  content: StructuralElement[];
  lists: NonNullable<DocumentTabParts['lists']>;
  objects: NonNullable<DocumentTabParts['inlineObjects']>;
  /** The width between the margins, in points, when the Doc gives its page size and margins. */
  textWidth?: number;
  /** The tab this is, in a Doc fetched with its tabs. */
  tab?: DocTab;
}

const points = (d: Dimension | undefined) => (d?.unit === 'PT' ? (d.magnitude ?? 0) : undefined);

/** A tab's text width: page width less both margins. Docs leaves out a margin of 0. */
function textWidthOf(style: DocumentTabParts['documentStyle']): number | undefined {
  const page = points(style?.pageSize?.width);
  if (!page) return undefined;
  const left = style?.marginLeft ? points(style.marginLeft) : 0;
  const right = style?.marginRight ? points(style.marginRight) : 0;
  if (left === undefined || right === undefined) return undefined;
  const width = page - left - right;
  return width > 0 ? width : undefined;
}

/** Every tab of a Doc fetched with its tabs, in the order Docs shows them: child tabs after their parent. */
function allTabs(doc: GoogleDocument): Tab[] {
  const all: Tab[] = [];
  const walk = (tabs: Tab[]) => tabs.forEach((t) => (all.push(t), walk(t.childTabs ?? [])));
  walk(doc.tabs ?? []);
  return all;
}

/** A Doc's tabs with the link to each, for one fetched with its tabs. */
export const tabLinks = (doc: GoogleDocument): { title: string; link: string }[] =>
  allTabs(doc).map((t) => ({ title: t.tabProperties?.title ?? '', link: gdocLink(doc.documentId ?? '', t.tabProperties?.tabId) }));

/** The tab to work on. One that isn't there is refused, never swapped for another. */
function tabOf(doc: GoogleDocument, tabId: string | undefined): Tab {
  const all = allTabs(doc);
  const found = all.find((t) => t.tabProperties?.tabId === (tabId ?? FIRST_TAB)) ?? (!tabId && all.length === 1 ? all[0] : undefined);
  if (found) return found;
  const links = tabLinks(doc).map((t) => `"${t.title}" ${t.link}`).join(', ');
  // The tab it was made with is gone: a link that names no tab, or names that one, could mean any of those left.
  throw new FormatError(`${tabId ? `The Doc has no tab ${tabId}` : "The Doc's original first tab is gone, and the link doesn't say which other tab to use"}. Use the link of one of its tabs: ${links}.`);
}

/** The body, lists and pictures of the tab being read. */
export function partsOf(doc: GoogleDocument, tabId: string | undefined): Parts {
  let tab: DocumentTabParts | undefined;
  let about: DocTab | undefined;
  if (doc.tabs?.length) {
    const found = tabOf(doc, tabId);
    tab = found.documentTab;
    const { tabId: id, title } = found.tabProperties ?? {};
    if (id) about = { id, title: title ?? '', count: allTabs(doc).length };
  } else {
    if (tabId) throw new FormatError(`The Doc was read without its tabs, so tab ${tabId} isn't in it.`);
    tab = doc;
  }
  if (!tab?.body) throw new FormatError("The Docs API's answer has no document body.");
  const textWidth = textWidthOf(tab.documentStyle ?? doc.documentStyle);
  return { content: tab.body.content ?? [], lists: tab.lists ?? {}, objects: tab.inlineObjects ?? {}, ...(textWidth ? { textWidth } : {}), ...(about ? { tab: about } : {}) };
}

const suggestedDeletion = (s: Suggested | undefined) => !!s?.suggestedDeletionIds?.length;

/** Text the link points to on the web; a link to a heading or bookmark in the Doc is left as text. */
const urlOf = (style: TextStyle | undefined) => style?.link?.url || undefined;

/** A paragraph's text and pictures as segments. Suggested deletions are left out; suggested insertions are kept. */
function segments(parts: Parts, p: Paragraph): Segment[] {
  const out: Segment[] = [];
  for (const el of p.elements ?? []) {
    const run = el.textRun;
    if (run) {
      if (suggestedDeletion(run)) continue;
      const text = (run.content ?? '').replace(/\n$/, '').replace(/\t/g, ' ');
      const style = run.textStyle ?? {};
      // A soft line break (shift+enter) is a vertical tab in the Docs API.
      text.split('\u000b').forEach((piece, i) => {
        if (i) out.push({ text: '\n', bold: false, italic: false });
        if (piece) out.push({ text: piece, bold: !!style.bold, italic: !!style.italic, ...(urlOf(style) ? { link: urlOf(style) } : {}) });
      });
      continue;
    }
    const object = el.inlineObjectElement;
    if (object?.inlineObjectId && !suggestedDeletion(object)) {
      const embedded = parts.objects[object.inlineObjectId]?.inlineObjectProperties?.embeddedObject;
      const alt = embedded?.description || embedded?.title || '';
      out.push({ text: imageMarkdown(alt, OBJECT_PREFIX + object.inlineObjectId, urlOf(object.textStyle)), bold: false, italic: false, raw: true });
    }
  }
  return out;
}

const HEADING: Partial<Record<NamedStyleType, number>> = { TITLE: 1, HEADING_1: 1, HEADING_2: 2, HEADING_3: 3, HEADING_4: 4, HEADING_5: 5, HEADING_6: 6 };
const ORDERED = /DECIMAL|ALPHA|ROMAN/;

function shapeOf(parts: Parts, p: Paragraph, quoteStyles: NamedStyleType[]) {
  const style = p.paragraphStyle?.namedStyleType ?? 'NORMAL_TEXT';
  if (p.bullet?.listId) {
    const level = p.bullet.nestingLevel ?? 0;
    const levels = parts.lists[p.bullet.listId]?.listProperties?.nestingLevels ?? [];
    // A level the list doesn't define looks like its first level.
    const glyph = levels[level] ?? levels[0];
    return { quote: false, list: { id: p.bullet.listId, level, ordered: ORDERED.test(glyph?.glyphType ?? '') } };
  }
  if (quoteStyles.includes(style)) return { quote: true };
  return { quote: false, heading: HEADING[style] };
}

function tableLines(parts: Parts, table: Table): TableLines | undefined {
  const rows = (table.tableRows ?? []).map((row) => {
    const cells = row.tableCells ?? [];
    // Docs keeps the cells a merge covers; they're skipped, and the merged
    // cell's span leaves their columns empty, as in markdown.
    const keepsCovered = cells.length >= (table.columns ?? cells.length);
    let covered = 0;
    return cells.flatMap((cell) => {
      if (covered > 0 && keepsCovered) {
        covered--;
        return [];
      }
      const span = Math.max(1, cell.tableCellStyle?.columnSpan ?? 1);
      covered = span - 1;
      const paragraphs = (cell.content ?? []).flatMap((el) => (el.paragraph ? [el.paragraph] : []));
      const align = paragraphs[0]?.paragraphStyle?.alignment;
      return [
        {
          text: cellText(paragraphs.map((p) => inlineMarkdown(segments(parts, p)))),
          span,
          ...(align && align !== 'ALIGNMENT_UNSPECIFIED' && align !== 'JUSTIFIED' ? { align } : {}),
        },
      ];
    });
  });
  return tableMarkdown(rows);
}

/** Parts of a paragraph the view leaves out, by their name in the Docs API, with what to call them. */
const UNSEEN: Record<string, string> = {
  footnoteReference: 'a footnote',
  equation: 'an equation',
  person: 'a smart chip',
  richLink: 'a smart chip',
  dateElement: 'a smart chip',
  horizontalRule: 'a horizontal line',
  pageBreak: 'a page break',
  columnBreak: 'a column break',
  autoText: 'a page number',
};

/**
 * Characters Google drops from text it is sent: the Private Use Area, where
 * symbol fonts keep theirs (a bullet or arrow pasted from Word), as the API's
 * reference says of InsertTextRequest.
 */
export const UNWRITABLE = /[\ue000-\uf8ff]/;

/**
 * What an element holds that its markdown doesn't, and that writing it again
 * would drop. The Docs API can't put any of these back as they were.
 * `rebuilt` is for a paragraph rewritten in place, which keeps one overall look.
 */
export function hiddenInDoc(el: StructuralElement, how: 'rebuilt' | 'replaced' | 'deleted'): string[] {
  const found: string[] = [];
  const runs: TextStyle[] = [];
  const walk = (e: StructuralElement, inCell: boolean) => {
    if (e.sectionBreak) found.push('a section break');
    if (e.tableOfContents) found.push('a table of contents');
    if (e.table) {
      if (inCell) found.push('a table inside a table');
      for (const row of e.table.tableRows ?? []) for (const cell of row.tableCells ?? []) for (const c of cell.content ?? []) walk(c, true);
    }
    if (e.paragraph?.positionedObjectIds?.length) found.push('a floating picture or drawing');
    for (const part of e.paragraph?.elements ?? []) {
      for (const [name, value] of Object.entries(part)) {
        if (UNSEEN[name]) found.push(UNSEEN[name]);
        const v = value as (Suggested & { suggestedTextStyleChanges?: object; textStyle?: TextStyle }) | undefined;
        if (v?.suggestedInsertionIds?.length || v?.suggestedDeletionIds?.length || v?.suggestedTextStyleChanges) found.push('a suggestion');
        const link = v?.textStyle?.link;
        if (link && !link.url) found.push('a link to another place in the Doc');
      }
      if (UNWRITABLE.test(part.textRun?.content ?? '')) found.push('a character from a symbol font');
      if (part.textRun?.content?.trim()) runs.push(part.textRun.textStyle ?? {});
    }
  };
  walk(el, false);
  if (how !== 'deleted') {
    const raised = new Set(runs.map((s) => (s.baselineOffset === 'SUPERSCRIPT' || s.baselineOffset === 'SUBSCRIPT' ? s.baselineOffset : '')));
    const struck = new Set(runs.map((s) => !!s.strikethrough));
    if (raised.size > 1 || (how === 'replaced' && raised.size && !raised.has(''))) found.push('superscript or subscript text');
    if (struck.size > 1 || (how === 'replaced' && struck.has(true))) found.push('struck-through text');
  }
  return found;
}

/** Where Draftsman's own uploads are inserted from (viewUrl in src/drive-pictures.ts), which Google keeps as the picture's source. */
const OUR_UPLOAD = 'https://drive.google.com/';

/** The Doc's pictures by ID, with what a copy of one needs. */
export function picturesOf(parts: Pick<Parts, 'objects'>): Map<string, DocPicture> {
  return new Map(
    Object.entries(parts.objects).map(([id, o]) => {
      const e = o.inlineObjectProperties?.embeddedObject;
      const image = e?.imageProperties;
      const [w, h] = [points(e?.size?.width), points(e?.size?.height)];
      const adjusted = [image?.angle, image?.brightness, image?.contrast, image?.transparency, ...Object.values(image?.cropProperties ?? {})].some(Boolean);
      return [
        id,
        {
          alt: e?.description || e?.title || '',
          ...(image?.contentUri ? { uri: image.contentUri } : {}),
          ...(w && h ? { size: { width: w, height: h } } : {}),
          ...(adjusted ? { adjusted } : {}),
          ...(image?.sourceUri?.startsWith(OUR_UPLOAD) ? { uploaded: true as const } : {}),
        },
      ];
    }),
  );
}

/** A Doc's JSON (from documents.get) as a markdown view. */
export function gdocViewOf(doc: GoogleDocument, options: GdocOptions = {}): ArticleView {
  if (!doc.documentId) throw new FormatError("The Docs API's answer has no document ID.");
  if (!doc.revisionId) throw new FormatError(`The Docs API's answer for ${doc.documentId} has no revision ID, so an edit couldn't be checked against it.`);
  const parts = partsOf(doc, options.tabId);
  const quoteStyles = options.quoteStyles ?? [];
  const view = new ViewBuilder<GdocSource>();

  for (const el of parts.content) {
    const range = { startIndex: el.startIndex ?? 0, endIndex: el.endIndex ?? 0 };
    if (el.table) {
      const t = tableLines(parts, el.table);
      if (t) view.table(t, (row) => ({ kind: 'gdoc', ...range, element: 'table', ...(row === undefined ? {} : { row }) }));
    } else if (el.paragraph) {
      view.paragraph(inlineMarkdown(segments(parts, el.paragraph)), shapeOf(parts, el.paragraph, quoteStyles), (part) => ({ kind: 'gdoc', ...range, element: 'paragraph', ...(part ? { part } : {}) }));
    }
  }

  const { text, source } = view.build();
  const hidden = (line: number) => {
    const from = source(line);
    const el = from && parts.content.find((e) => (e.startIndex ?? 0) === from.startIndex);
    return el ? hiddenInDoc(el, 'replaced') : [];
  };
  return { kind: 'gdoc', target: doc.documentId, text, version: doc.revisionId, source, hidden, pictures: picturesOf(parts), ...(doc.title ? { title: doc.title } : {}), ...(parts.tab ? { tab: parts.tab } : {}) };
}

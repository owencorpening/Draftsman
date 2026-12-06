// Writing a job's edit into a Google Doc.
//
// The edit (the view's new text) becomes one batchUpdate: a list of Docs API
// requests sent with the revision the view was read at, so Google refuses the
// whole batch if anyone changed the Doc since. As for Word, each change is
// widened to whole blocks; blocks that still read the same are left alone and
// only the rest are deleted and written again. Changes are made from the end
// of the Doc toward its start, so the indices of what comes earlier never move.
//
// Docs has a few rules this follows: text goes inside a paragraph (never at a
// table's start), the last newline of the body and the newline before a table
// can't be deleted, a new table brings a newline before it, and new list
// paragraphs get their nesting from leading tabs. Where a rule leaves an empty
// paragraph behind, it is set back to normal text; the view skips it. Google
// also refuses pageBreakBefore on a paragraph in a table, so a cell leaves it out.
//
// Nothing here talks to Google: a writer passes a client that fetches the Doc
// and sends the batch, and an uploader that gives each new picture an address
// (src/gdoc-adapter.ts passes both). adapterFor still refuses a Doc until a
// picked Doc can be opened.

import { type Block, type Inline } from './blocks.js';
import { lineSplices } from './diff.js';
import { gdocViewOf, OBJECT_PREFIX, partsOf, type GdocOptions, type GoogleDocument, type NamedStyleType, type Parts, type StructuralElement } from './gdoc.js';
import { pairUp, planRegions, takeRestore, type Unit } from './regions.js';
import { FormatError, StaleViewError, type ArticleView, type SavedBlock, type Splice, type WriteOptions, type WriteResult } from './types.js';

/** One request of a batchUpdate, as the Docs API takes it. */
export type DocsRequest = Record<string, unknown>;

export interface DocsBatch {
  requests: DocsRequest[];
  writeControl: { requiredRevisionId: string };
}

/** What a writer needs from Google: fetch a Doc, send it a batch. */
export interface DocsClient {
  get(documentId: string): Promise<GoogleDocument>;
  batchUpdate(documentId: string, batch: DocsBatch): Promise<unknown>;
}

export interface GdocWriteOptions extends WriteOptions, GdocOptions {
  /**
   * A public address Google can fetch a new picture from, given its src in
   * the markdown (a local file or a web address). Uploading to Drive is the
   * caller's job. A picture already in the Doc (gdoc:<id>) needs none.
   */
  imageUri?: (src: string) => Promise<string>;
  /**
   * For a picture that was in the Doc but isn't any more (one an undo puts
   * back), the src it was made from, so it can go in again through imageUri.
   */
  pictureSource?: (objectId: string) => string | undefined;
}

/** A picture a write inserted: the src it came from (a file, a web address, or gdoc:<id> it was copied from) and the ID Google gave it. */
export interface InsertedPicture {
  src: string;
  objectId: string;
}

export interface GdocEdit extends DocsBatch {
  splices: Splice[];
  saved: SavedBlock[];
  /** Each insertInlineImage request, by its place in `requests`, and the src it came from. */
  pictures: { request: number; src: string }[];
}

/** Text style fields a request may set; the rest (such as a link's heading) can't be. */
const TEXT_FIELDS = ['bold', 'italic', 'underline', 'strikethrough', 'smallCaps', 'backgroundColor', 'foregroundColor', 'fontSize', 'weightedFontFamily', 'baselineOffset', 'link'] as const;
/** Paragraph style fields a rebuilt or restored paragraph keeps. Indents are left to the list on list paragraphs. */
const PARAGRAPH_FIELDS = ['alignment', 'lineSpacing', 'direction', 'spacingMode', 'spaceAbove', 'spaceBelow', 'indentFirstLine', 'indentStart', 'indentEnd', 'keepLinesTogether', 'keepWithNext', 'avoidWidowAndOrphan', 'pageBreakBefore'] as const;
const LIST_PARAGRAPH_FIELDS = PARAGRAPH_FIELDS.filter((f) => !f.startsWith('indent'));
/** Google refuses to set or clear pageBreakBefore on a paragraph in a table (found in the Google spike). */
const CELL_PARAGRAPH_FIELDS = PARAGRAPH_FIELDS.filter((f) => f !== 'pageBreakBefore');

const HEADINGS: NamedStyleType[] = ['HEADING_1', 'HEADING_2', 'HEADING_3', 'HEADING_4', 'HEADING_5', 'HEADING_6'];

const range = (startIndex: number, endIndex: number) => ({ startIndex, endIndex });
const pick = (from: Record<string, unknown> | undefined, fields: readonly string[]) => Object.fromEntries(fields.flatMap((f) => (from && from[f] !== undefined ? [[f, from[f]]] : [])));

/** What a saved block holds: the Doc's own element, with the list it was in. */
interface Saved {
  element: StructuralElement;
  ordered?: boolean;
}

/** A piece of a paragraph to write: text with its look, a line break or a picture. */
type Piece = { text: string; style: Record<string, unknown> } | { image: string; src: string; link?: string };

/** One paragraph to write. */
interface NewParagraph {
  pieces: Piece[];
  namedStyleType: NamedStyleType;
  paragraphStyle: Record<string, unknown>;
  /** A text style every run starts from (a rebuilt block's font and the like). */
  base: Record<string, unknown>;
  list?: { level: number; ordered: boolean };
}

type NewBlock = { paragraph: NewParagraph } | { table: { rows: NewParagraph[][]; columns: number } };

class Planner {
  readonly requests: DocsRequest[] = [];
  readonly pictures: { request: number; src: string }[] = [];
  readonly saved: SavedBlock[] = [];
  private readonly restoreLeft: SavedBlock[];
  private readonly quoteStyle?: NamedStyleType;
  private readonly bodyEnd: number;
  private readonly byStart = new Map<number, StructuralElement>();

  constructor(
    private readonly parts: Parts,
    private readonly options: GdocWriteOptions,
  ) {
    this.restoreLeft = [...(options.restore ?? [])];
    this.quoteStyle = options.quoteStyles?.[0];
    for (const el of parts.content) this.byStart.set(el.startIndex ?? 0, el);
    this.bodyEnd = parts.content.at(-1)?.endIndex ?? 1;
  }

  elementAt(view: ArticleView, line: number): StructuralElement | undefined {
    const s = view.source(line);
    return s?.kind === 'gdoc' ? this.byStart.get(s.startIndex) : undefined;
  }

  // -- what to write -------------------------------------------------------

  private async pieces(inline: Inline[]): Promise<Piece[]> {
    const out: Piece[] = [];
    for (const r of inline) {
      if (r.type === 'break') out.push({ text: '\u000b', style: {} });
      else if (r.type === 'image') out.push({ ...(await this.picture(r.src)), ...(r.link ? { link: r.link } : {}) });
      else {
        const style: Record<string, unknown> = {};
        if (r.bold) style.bold = true;
        if (r.italic) style.italic = true;
        if (r.link) style.link = { url: r.link };
        // A tab would start a list's nesting; the views never hold one.
        out.push({ text: r.text.replace(/\t/g, ' '), style });
      }
    }
    return out;
  }

  /**
   * The address to insert a picture from, and the src it stands for. A
   * picture still in the Doc is copied from Google's own address for it; one
   * that has gone (an undo putting it back) goes in again from the file it
   * was made from, when that is known.
   */
  private async picture(src: string): Promise<{ image: string; src: string }> {
    if (src.startsWith(OBJECT_PREFIX)) {
      const id = src.slice(OBJECT_PREFIX.length);
      const uri = this.parts.objects[id]?.inlineObjectProperties?.embeddedObject?.imageProperties?.contentUri;
      if (uri) return { image: uri, src };
      const from = this.options.pictureSource?.(id);
      if (!from) throw new FormatError(`The picture ${src} isn't in the Doc any more, and Draftsman has no file it was made from, so it can't be put back.`);
      return this.picture(from);
    }
    if (!this.options.imageUri) throw new FormatError(`The picture ${src} has to be uploaded before it can go in a Google Doc, and no uploader was given.`);
    return { image: await this.options.imageUri(src), src };
  }

  /** The look a rebuilt block takes from the one it replaces. */
  private look(like: StructuralElement | undefined, list: boolean) {
    const p = like?.paragraph;
    const first = p?.elements?.find((e) => e.textRun?.content?.trim())?.textRun?.textStyle;
    return {
      paragraphStyle: pick(p?.paragraphStyle, list ? LIST_PARAGRAPH_FIELDS : PARAGRAPH_FIELDS),
      base: pick(first, TEXT_FIELDS.filter((f) => f !== 'bold' && f !== 'italic' && f !== 'link')),
    };
  }

  private async paragraph(block: Exclude<Block, { kind: 'table' }>, like: StructuralElement | undefined): Promise<NewParagraph> {
    const look = this.look(like, block.kind === 'list');
    let namedStyleType: NamedStyleType = 'NORMAL_TEXT';
    if (block.kind === 'heading') {
      const was = like?.paragraph?.paragraphStyle?.namedStyleType;
      namedStyleType = block.level === 1 && was === 'TITLE' ? 'TITLE' : HEADINGS[Math.min(6, block.level) - 1]!;
    } else if (block.kind === 'quote') {
      if (!this.quoteStyle) throw new FormatError(
          'Google Docs has no blockquote, and no quote style is named, so the quote has nowhere to go. Name the paragraph style you set quotes in, in .draftsman/config.json: { "google": { "quoteStyle": "Heading 6" } }.',
        );
      namedStyleType = this.quoteStyle;
    }
    return {
      pieces: await this.pieces(block.inline),
      namedStyleType,
      ...look,
      ...(block.kind === 'list' ? { list: { level: block.level, ordered: block.ordered } } : {}),
    };
  }

  /** A saved paragraph put back as it was: its runs with their whole look, its paragraph style. */
  private async restored(data: string): Promise<NewParagraph | undefined> {
    const { element, ordered } = JSON.parse(data) as Saved;
    const p = element.paragraph;
    if (!p) return undefined;
    const pieces: Piece[] = [];
    for (const el of p.elements ?? []) {
      if (el.textRun?.suggestedDeletionIds?.length) continue;
      const text = (el.textRun?.content ?? '').replace(/\n$/, '');
      if (text) pieces.push({ text, style: pick(el.textRun?.textStyle, TEXT_FIELDS) });
      const id = el.inlineObjectElement?.inlineObjectId;
      if (id) {
        const link = el.inlineObjectElement?.textStyle?.link?.url;
        pieces.push({ ...(await this.picture(OBJECT_PREFIX + id)), ...(link ? { link } : {}) });
      }
    }
    const list = p.bullet?.listId ? { level: p.bullet.nestingLevel ?? 0, ordered: !!ordered } : undefined;
    return {
      pieces,
      namedStyleType: p.paragraphStyle?.namedStyleType ?? 'NORMAL_TEXT',
      paragraphStyle: pick(p.paragraphStyle, list ? LIST_PARAGRAPH_FIELDS : PARAGRAPH_FIELDS),
      base: {},
      ...(list ? { list } : {}),
    };
  }

  private async build(block: Block, like: StructuralElement | undefined): Promise<NewBlock> {
    if (block.kind !== 'table') {
      const restore = takeRestore(this.restoreLeft, block.lines);
      return { paragraph: (restore && (await this.restored(restore))) || (await this.paragraph(block, like)) };
    }
    const columns = block.header.length;
    const row = async (cells: Inline[][]) =>
      Promise.all(
        cells.map(async (cell, i) => ({
          pieces: await this.pieces(cell),
          namedStyleType: 'NORMAL_TEXT' as const,
          paragraphStyle: { alignment: block.align[i] === 'center' ? 'CENTER' : block.align[i] === 'right' ? 'END' : 'START' },
          base: {},
        })),
      );
    return { table: { columns, rows: [await row(block.header), ...(await Promise.all(block.rows.map(row)))] } };
  }

  // -- requests --------------------------------------------------------------

  /** Writes one paragraph's pieces at `at` (the start of a paragraph); returns where it ends, past its newline. */
  private writeParagraph(p: NewParagraph, at: number, newline: boolean, inTable = false): number {
    let pos = at;
    const styled: { start: number; end: number; style: Record<string, unknown> }[] = [];
    const tabs = p.list ? '\t'.repeat(p.list.level) : '';
    if (tabs) {
      this.requests.push({ insertText: { location: { index: pos }, text: tabs } });
      pos += tabs.length;
    }
    for (const piece of p.pieces) {
      if ('image' in piece) {
        this.pictures.push({ request: this.requests.length, src: piece.src });
        this.requests.push({ insertInlineImage: { location: { index: pos }, uri: piece.image } });
        if (piece.link) styled.push({ start: pos, end: pos + 1, style: { link: { url: piece.link } } });
        pos += 1;
      } else if (piece.text) {
        this.requests.push({ insertText: { location: { index: pos }, text: piece.text } });
        if (Object.keys(piece.style).length) styled.push({ start: pos, end: pos + piece.text.length, style: piece.style });
        pos += piece.text.length;
      }
    }
    if (newline) {
      this.requests.push({ insertText: { location: { index: pos }, text: '\n' } });
      pos += 1;
    }
    const end = newline ? pos : pos + 1;
    // The newline carries the last run's look (not its link), as it does when the paragraph is typed.
    const last = p.pieces.at(-1);
    if (last && !('image' in last)) {
      const { link: _link, ...rest } = last.style;
      if (Object.keys(rest).length) styled.push({ start: end - 1, end, style: rest });
    }
    // Text takes on the look of what it's typed next to; start it clean, then give each run its own.
    this.requests.push({ updateTextStyle: { range: range(at, end), textStyle: p.base, fields: TEXT_FIELDS.join(',') } });
    for (const s of styled) this.requests.push({ updateTextStyle: { range: range(s.start, s.end), textStyle: s.style, fields: Object.keys(s.style).join(',') } });
    // The same for the paragraph: every field this sets or clears, so nothing of the paragraph it was typed before stays.
    const paragraphStyle = { namedStyleType: p.namedStyleType, ...p.paragraphStyle };
    const fields = ['namedStyleType', ...(p.list ? LIST_PARAGRAPH_FIELDS : inTable ? CELL_PARAGRAPH_FIELDS : PARAGRAPH_FIELDS)];
    this.requests.push({ updateParagraphStyle: { range: range(at, end), paragraphStyle, fields: fields.join(',') } });
    return pos;
  }

  /** Sets an empty paragraph a Docs rule left behind back to plain text. */
  private neutralize(at: number): void {
    this.requests.push({ updateParagraphStyle: { range: range(at, at + 1), paragraphStyle: { namedStyleType: 'NORMAL_TEXT' }, fields: 'namedStyleType' } });
    this.requests.push({ deleteParagraphBullets: { range: range(at, at + 1) } });
  }

  /**
   * Writes new blocks at `at`, the start of an existing paragraph they go
   * before. With `emptyAfter`, that paragraph is an empty one a Docs rule
   * kept: the last block is written into it when it's a paragraph, and
   * otherwise it's set back to plain text.
   */
  private insertBlocks(blocks: NewBlock[], at: number, emptyAfter: boolean): void {
    let pos = at;
    const fill = emptyAfter && !!blocks.length && 'paragraph' in blocks.at(-1)!;
    const lists: { start: number; end: number; ordered: boolean }[] = [];
    let list: { start: number; end: number; ordered: boolean } | undefined;
    blocks.forEach((b, k) => {
      if ('paragraph' in b) {
        const start = pos;
        const into = fill && k === blocks.length - 1;
        pos = this.writeParagraph(b.paragraph, pos, !into);
        if (into) pos += 1; // its newline is the kept paragraph's
        const item = b.paragraph.list;
        if (item && list && list.end === start && (item.level > 0 || item.ordered === list.ordered)) list.end = pos;
        else if (item) lists.push((list = { start, end: pos, ordered: item.ordered }));
        else list = undefined;
        return;
      }
      list = undefined;
      const { rows, columns } = b.table;
      // A new table brings a newline before it: an empty paragraph, then the table.
      this.requests.push({ insertTable: { location: { index: pos }, rows: rows.length, columns } });
      this.neutralize(pos);
      const tableStart = pos + 1;
      const rowLength = 1 + 2 * columns;
      let added = 0;
      for (let r = rows.length - 1; r >= 0; r--) {
        for (let c = columns - 1; c >= 0; c--) {
          const at = tableStart + 3 + r * rowLength + 2 * c;
          added += this.writeParagraph(rows[r]![c]!, at, false, true) - at;
        }
      }
      this.requests.push({ pinTableHeaderRows: { tableStartLocation: { index: tableStart }, pinnedHeaderRowsCount: 1 } });
      pos = tableStart + 1 + rows.length * rowLength + 1 + added;
    });
    if (emptyAfter && !fill) this.neutralize(pos);
    // New paragraphs take on the list of the paragraph they're typed before; take them off it, then make their own lists.
    if (pos > at) this.requests.push({ deleteParagraphBullets: { range: range(at, pos) } });
    for (const l of [...lists].reverse()) {
      this.requests.push({ createParagraphBullets: { range: range(l.start, l.end), bulletPreset: l.ordered ? 'NUMBERED_DECIMAL_ALPHA_ROMAN' : 'BULLET_DISC_CIRCLE_SQUARE' } });
    }
  }

  private elementEndingAt(index: number): StructuralElement | undefined {
    return this.parts.content.find((el) => el.endIndex === index);
  }

  /**
   * Replaces the elements from `start` to `end` (none when they're equal)
   * with new blocks: deletes them, then writes the blocks where they were.
   * Where Docs keeps a paragraph's newline, the last new paragraph is written
   * into it, so no empty paragraph is left behind.
   */
  replace(start: number, end: number, blocks: NewBlock[]): void {
    let at = start;
    let leftover = false;
    const next = this.byStart.get(end);
    // Docs keeps the body's last newline and the newline before a table: keep the last paragraph's, emptied.
    const keepLast = end === this.bodyEnd || !!next?.table;
    if (end > start) {
      const last = this.elementEndingAt(end);
      const trim = keepLast && !!last?.paragraph;
      if (end - (trim ? 1 : 0) > start) this.requests.push({ deleteContentRange: { range: range(start, end - (trim ? 1 : 0)) } });
      leftover = trim;
      // An emptied heading or list item still has its look; with nothing to write into it, set it back to plain text.
      if (trim && !blocks.length) this.neutralize(start);
    } else if (keepLast && blocks.length) {
      // Nothing to delete, and no paragraph here to write before. An empty
      // paragraph before (the only one in a new Doc, or one Docs keeps before
      // a table) is written into; otherwise the paragraph before is split.
      const before = this.elementEndingAt(start);
      if (!before?.paragraph) throw new FormatError('There is no paragraph before this spot in the Doc to write after.');
      if (isEmpty(before)) at = before.startIndex ?? start - 1;
      else {
        this.requests.push({ insertText: { location: { index: start - 1 }, text: '\n' } });
        at = start;
      }
      leftover = true;
    }
    if (blocks.length) this.insertBlocks(blocks, at, leftover);
  }

  // -- one region ------------------------------------------------------------

  async region(units: Unit<StructuralElement>[], fresh: Block[], kept: Map<number, number>, insertAt: number): Promise<void> {
    // A list is written as one list: if any item of it changes, all of it is rewritten.
    let changed = true;
    while (changed) {
      changed = false;
      const keptUnits = new Set(kept.values());
      for (const run of listRuns(fresh)) {
        if (run.some((j) => !kept.has(j)) && run.some((j) => kept.has(j))) {
          run.forEach((j) => kept.delete(j));
          changed = true;
        }
      }
      for (const run of unitListRuns(units)) {
        if (run.some((i) => !keptUnits.has(i)) && run.some((i) => keptUnits.has(i))) {
          for (const [j, i] of kept) if (run.includes(i)) kept.delete(j);
          changed = true;
        }
      }
    }
    const pairs = pairUp(units, fresh, kept);
    const keptUnits = new Set(kept.values());
    units.forEach((u, i) => {
      if (keptUnits.has(i)) return;
      const listId = u.element.paragraph?.bullet?.listId;
      const level = u.element.paragraph?.bullet?.nestingLevel ?? 0;
      const glyph = listId ? (this.parts.lists[listId]?.listProperties?.nestingLevels ?? [])[level] : undefined;
      const saved: Saved = { element: u.element, ...(listId ? { ordered: /DECIMAL|ALPHA|ROMAN/.test(glyph?.glyphType ?? '') } : {}) };
      this.saved.push({ lines: u.lines, data: JSON.stringify(saved) });
    });

    // Gaps between kept units: the old units in each go, the new blocks in each come in.
    const gaps: { removed: number[]; added: number[]; prev?: number; next?: number }[] = [];
    let u = 0;
    let added: number[] = [];
    for (let j = 0; j < fresh.length; j++) {
      const i = kept.get(j);
      if (i === undefined) {
        added.push(j);
        continue;
      }
      gaps.push({ removed: range0(u, i), added, ...(u > 0 ? { prev: u - 1 } : {}), next: i });
      u = i + 1;
      added = [];
    }
    gaps.push({ removed: range0(u, units.length), added, ...(u > 0 ? { prev: u - 1 } : {}) });

    // From the last gap to the first, so earlier indices don't move.
    for (const gap of gaps.reverse()) {
      if (!gap.removed.length && !gap.added.length) continue;
      const blocks: NewBlock[] = [];
      for (const j of gap.added) blocks.push(await this.build(fresh[j]!, pairs.has(j) ? units[pairs.get(j)!]!.element : undefined));
      if (gap.removed.length) {
        const first = units[gap.removed[0]!]!.element;
        const last = units[gap.removed.at(-1)!]!.element;
        this.replace(first.startIndex ?? 0, last.endIndex ?? 0, blocks);
      } else {
        const at = gap.next !== undefined ? (units[gap.next]!.element.startIndex ?? 0) : gap.prev !== undefined ? (units[gap.prev]!.element.endIndex ?? 0) : insertAt;
        this.replace(at, at, blocks);
      }
    }
  }
}

/** A paragraph holding nothing but its newline, which the view skips. */
function isEmpty(el: StructuralElement): boolean {
  const elements = el.paragraph?.elements ?? [];
  return elements.length === 1 && elements[0]!.textRun?.content === '\n';
}

const range0 = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k);

/** Runs of new list blocks written one after another with no blank line, each run one list. */
function listRuns(fresh: Block[]): number[][] {
  const runs: number[][] = [];
  let run: number[] = [];
  let ordered: boolean | undefined;
  fresh.forEach((b, j) => {
    const prev = fresh[j - 1];
    const joins = b.kind === 'list' && prev?.kind === 'list' && prev.at + prev.lines.length === b.at && (b.level > 0 || b.ordered === ordered);
    if (!joins && run.length) {
      runs.push(run);
      run = [];
    }
    if (b.kind === 'list') {
      if (!joins) ordered = b.ordered;
      run.push(j);
    }
  });
  if (run.length) runs.push(run);
  return runs;
}

/** Runs of old units in the same Doc list. */
function unitListRuns(units: Unit<StructuralElement>[]): number[][] {
  const runs: number[][] = [];
  units.forEach((u, i) => {
    const id = u.element.paragraph?.bullet?.listId;
    if (!id) return;
    const last = runs.at(-1);
    const prevId = units[i - 1]?.element.paragraph?.bullet?.listId;
    if (last && prevId === id && last.at(-1) === i - 1) last.push(i);
    else runs.push([i]);
  });
  return runs;
}

/**
 * The batch that makes `doc` read as `newText`. `view` must be a reading of
 * this same revision; a stale one is refused.
 */
export async function planGdocEdit(view: ArticleView, doc: GoogleDocument, newText: string, options: GdocWriteOptions = {}): Promise<GdocEdit> {
  if (view.kind !== 'gdoc') throw new FormatError(`A ${view.kind} view can't be written to a Google Doc.`);
  const now = gdocViewOf(doc, options);
  if (now.target !== view.target || now.version !== view.version || now.text !== view.text) {
    throw new StaleViewError(`The Google Doc ${view.target} changed since it was read. Read it again and redo the change.`);
  }
  const writeControl = { requiredRevisionId: doc.revisionId! };
  const splices = lineSplices(view.text, newText);
  if (!splices.length) return { requests: [], writeControl, splices, saved: [], pictures: [] };

  const parts = partsOf(doc, options.tabId);
  const planner = new Planner(parts, options);
  const regions = planRegions(view, splices, (line) => planner.elementAt(now, line));
  const lineCount = view.text === '' ? 0 : view.text.replace(/\n$/, '').split('\n').length;
  for (const region of [...regions].reverse()) {
    // Where a region with no blocks of its own goes: before the next block, or at the end of the body.
    let insertAt = parts.content.at(-1)?.endIndex ?? 1;
    for (let l = region.hi + 1; l <= lineCount; l++) {
      const el = planner.elementAt(now, l);
      if (el) {
        insertAt = el.startIndex ?? 0;
        break;
      }
    }
    await planner.region(region.units, region.fresh, new Map(region.kept), insertAt);
  }
  return { requests: planner.requests, writeControl, splices, saved: planner.saved, pictures: planner.pictures };
}

/** Writes a job's edit into the Doc: reads it fresh, checks the view isn't stale, sends one batch, reads it back. */
export async function writeGdoc(view: ArticleView, newText: string, client: DocsClient, options: GdocWriteOptions = {}): Promise<WriteResult> {
  const doc = await client.get(view.target);
  const edit = await planGdocEdit(view, doc, newText, options);
  if (!edit.requests.length) return { view: gdocViewOf(doc, options), splices: edit.splices, saved: [] };
  let reply: unknown;
  try {
    reply = await client.batchUpdate(view.target, { requests: edit.requests, writeControl: edit.writeControl });
  } catch (e) {
    // Google's answer when someone changed the Doc between the read and the batch.
    if (/does not match the latest revision/.test((e as Error).message)) throw new StaleViewError(`The Google Doc ${view.target} changed since it was read. Read it again and redo the change.`);
    throw e;
  }
  const pictures = insertedPictures(edit, reply);
  return { view: gdocViewOf(await client.get(view.target), options), splices: edit.splices, saved: edit.saved, ...(pictures.length ? { pictures } : {}) };
}

/** The ID Google gave each inserted picture, from batchUpdate's replies (one per request, in order). */
export function insertedPictures(edit: Pick<GdocEdit, 'pictures'>, reply: unknown): InsertedPicture[] {
  const replies = (reply as { replies?: { insertInlineImage?: { objectId?: unknown } }[] } | undefined)?.replies ?? [];
  return edit.pictures.flatMap(({ request, src }) => {
    const objectId = replies[request]?.insertInlineImage?.objectId;
    return typeof objectId === 'string' ? [{ src, objectId }] : [];
  });
}

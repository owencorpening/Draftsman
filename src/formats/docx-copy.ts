// What a copy of a Word file needs beside its markdown view: the pictures'
// bytes, the lines with Word's list numbers and line breaks written the way
// markdown shows them, and a list of what the copy leaves out or shows
// differently. For export_article. It only reads.

import type { Element } from '@xmldom/xmldom';

import { A, bodyBlocks, child, elements, hiddenInWord, is, MEDIA_PREFIX, paragraphKind, readDocx, W, wval, type DocxPackage } from './docx.js';
import { readBytes } from './safe-docx.js';
import { StaleViewError, type ArticleView } from './types.js';

export interface DocxCopy {
  /** The view's lines, as many as it has, with list numbers and line breaks a page keeps. */
  lines: string[];
  /** What the copy doesn't have, or shows another way, each with the view lines (1-based) it stands at. */
  differs: { what: string; lines: number[] }[];
  /** The bytes of a picture the view names, or undefined when the file has no such part. */
  picture(url: string): Promise<Buffer | undefined>;
}

const NOT_IN = (what: string) => `${what} in the Word file, not in this copy`;

/** How each thing hiddenInWord names comes out in a copy. One that isn't here is said to be left out. */
const COMES_OUT: Record<string, string> = {
  'a comment': NOT_IN('Comments'),
  'a footnote or endnote': NOT_IN('Footnotes or endnotes'),
  'an equation': NOT_IN('Equations'),
  'a symbol': NOT_IN('Symbols from a symbol font'),
  'a pronunciation guide': NOT_IN('Text with a pronunciation guide'),
  'a table inside a table': NOT_IN('Tables inside a table'),
  'a drawing or embedded object': NOT_IN('Drawings, text boxes, charts, linked pictures or embedded objects'),
  'a tracked change': 'Tracked changes in the Word file, which this copy shows as if all were accepted',
  'hidden text': 'Hidden text in the Word file, which this copy shows',
  'superscript or subscript text': 'Superscript or subscript text, which is ordinary text in this copy',
  'struck-through text': 'Struck-through text, which is ordinary text in this copy',
  'a link to another place in the document': 'Links to another place in the Word file, which are only words in this copy',
  'a field, such as a citation, cross-reference or index entry': 'Fields, such as a citation, cross-reference or table of contents, which are only the words Word last showed in this copy',
};

/** Every element under `el` with this local name, tracked deletions left out. */
function under(el: Element, name: string): Element[] {
  return elements(el).flatMap((c) => (is(c, W, 'del') || is(c, W, 'moveFrom') ? [] : [...(c.localName === name ? [c] : []), ...under(c, name)]));
}

const set = (el: Element, name: string) => ![null, '', '0'].includes(el.getAttribute(name));

/** What the block's pictures, links and cells lose that hiddenInWord, which guards edits, has no need to name. */
function alsoDiffers(el: Element): string[] {
  const out: string[] = [];
  for (const d of under(el, 'drawing')) {
    if (under(d, 'srcRect').some((r) => r.namespaceURI === A && ['l', 't', 'r', 'b'].some((side) => set(r, side)))) {
      out.push('CROPPED PICTURES: this copy has the whole picture, with the parts cut off in Word. Crop it yourself if readers mustn’t see them');
    }
    if (under(d, 'xfrm').some((x) => x.namespaceURI === A && ['rot', 'flipH', 'flipV'].some((how) => set(x, how)))) out.push('Pictures turned or flipped in Word, which this copy has as they were before');
  }
  const instructions = under(el, 'instrText').map((i) => i.textContent ?? '').join('') + under(el, 'fldSimple').map((f) => ` ${f.getAttributeNS(W, 'instr') ?? ''}`).join('');
  for (const m of instructions.matchAll(/\bHYPERLINK\s+"([^"]+)"/g)) out.push(`A link to ${m[1]!}, kept in the Word file as a field: this copy has only its words, so add the link again`);
  if (is(el, W, 'tbl') && under(el, 'tcPr').some((c) => child(c, 'vMerge') || Number(wval(child(c, 'gridSpan')) ?? 1) > 1)) out.push('Tables with merged cells, which this copy has as separate cells');
  return out;
}

/** Things in the body that are neither text nor marks, which the view passes over. */
const PASSED_OVER = /^(?:p|tbl|sdt|sectPr|proofErr|(?:bookmark|permStart|permEnd|comment|moveFrom|moveTo|customXml(?:Ins|Del|Move)).*)$/;
function unread(body: Element): boolean {
  return elements(body).some((c) => (is(c, W, 'sdt') ? unread(child(c, 'sdtContent') ?? c) : !PASSED_OVER.test(c.localName ?? '')));
}

/**
 * The view's lines for a page. Markdown would start a list again at 1 after a
 * paragraph between two items, take an indented first item for code, and run a
 * paragraph's own line breaks together.
 */
function pageLines(pkg: DocxPackage, view: ArticleView, blocks: Element[]): string[] {
  const lines = view.text.replace(/\n$/, '').split('\n');
  /** For each list, how many items each level has had since the level above it last had one. */
  const counts = new Map<string, number[]>();
  /** The list just above, its last level as shown, and the levels whose numbers have to be written out. */
  let run: { shown: number; resumed: Set<number> } | undefined;
  return lines.map((line, i) => {
    const from = view.source(i + 1);
    if (from?.kind !== 'docx') return line;
    const next = view.source(i + 2);
    if (from.element === 'paragraph' && next?.kind === 'docx' && next.block === from.block) line += '  ';
    const list = from.element === 'paragraph' ? paragraphKind(pkg, blocks[from.block]!).list : undefined;
    const item = list && /^ *(?:1\.|-) (.*)$/s.exec(line);
    if (!item) {
      run = undefined;
      return line;
    }
    const count = counts.get(list.numId) ?? [];
    counts.set(list.numId, count);
    count.length = Math.min(count.length, list.ilvl + 1);
    const number = (count[list.ilvl] ?? 0) + 1;
    count[list.ilvl] = number;
    const shown = Math.min(list.ilvl, run ? run.shown + 1 : 0);
    if (!run) run = { shown, resumed: new Set() };
    if (number > 1 && lines[i - 1] === '') run.resumed.add(list.ilvl);
    run.shown = shown;
    return `${'    '.repeat(shown)}${list.ordered ? `${run.resumed.has(list.ilvl) ? number : 1}.` : '-'} ${item[1]!}`;
  });
}

/** Refuses when the file changed since `view` was read. */
export async function docxCopy(view: ArticleView): Promise<DocxCopy> {
  const { view: now, pkg } = await readDocx(view.target, '/');
  if (now.version !== view.version) throw new StaleViewError('The Word file changed while it was being read. Nothing was written. Try again.');
  const blocks = bodyBlocks(pkg.body);

  // Where each block starts in the view; one with no words is placed by the text before it.
  const first = new Map<number, number>();
  const count = view.text.split('\n').length;
  for (let line = 1; line <= count; line++) {
    const from = view.source(line);
    if (from?.kind === 'docx' && !first.has(from.block)) first.set(from.block, line);
  }
  const differs = new Map<string, number[]>();
  let at = 1;
  blocks.forEach((el, block) => {
    at = first.get(block) ?? at;
    for (const what of new Set([...hiddenInWord(pkg, el, 'replaced').map((h) => COMES_OUT[h] ?? NOT_IN(h[0]!.toUpperCase() + h.slice(1))), ...alsoDiffers(el)])) {
      differs.set(what, [...new Set([...(differs.get(what) ?? []), at])]);
    }
  });
  if (unread(pkg.body)) differs.set(NOT_IN('A part Draftsman can’t read, such as an inserted document,'), []);

  return {
    lines: pageLines(pkg, view, blocks),
    differs: [...differs].map(([what, lines]) => ({ what, lines })),
    picture: async (url) => readBytes(pkg.zip, url.slice(MEDIA_PREFIX.length)),
  };
}

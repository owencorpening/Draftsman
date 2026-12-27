// Tables that were pasted into an article as a picture: listing the pictures
// that may be one, and putting a typed table in a picture's place.
//
// Draftsman calls no model, so it can't see what a picture shows. It lists the
// pictures nothing is known about; the AI app looks at them, types the table,
// and the user checks it against the picture (skills/tables/SKILL.md).

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import type { Article, Articles } from './articles.js';
import { captionsOf } from './figures.js';
import { ImageError } from './images.js';
import { findBlocks, formatDoc, isBlank, parseDoc } from './markdown.js';
import { findRefs, localPath, type ImageRef } from './review.js';
import { findTables, splitRow } from './tables.js';

/** What the AI types in a cell it can't read in the picture. */
export const UNREAD = '[?]';

export interface TablePicture {
  line: number;
  /** The picture exactly as written; picture_to_table takes it back. */
  markdown: string;
  alt: string;
  /** The image file's absolute path, or its web address. */
  file: string;
  /** False when the image file isn't there, so nobody can look at it. */
  exists: boolean;
  /** The article's own caption for it, if it has one. */
  caption?: { line: number; text: string };
  /** The block before it, or "". */
  before: string;
}

export const PICTURES_NOTE =
  'These pictures have no record of where they came from, so any of them may be a table pasted in as a picture. Draftsman can’t see ' +
  'what a picture shows: look at each one before calling it a table.';
export const PICTURES_NOT_CHECKED = 'Pictures that may be tables are listed for markdown articles only, so far. This one’s pictures weren’t checked.';

const isHttp = (url: string) => /^https?:\/\//i.test(url);
const hasScheme = (url: string) => /^[a-z][a-z0-9+.-]*:/i.test(url);

/** Web pictures Draftsman placed: their record is in the images folder, not beside a file. */
async function recordedAddresses(imagesDir: string): Promise<Set<string>> {
  const out = new Set<string>();
  if (!existsSync(imagesDir)) return out;
  for (const f of (await readdir(imagesDir)).filter((n) => n.endsWith('.provenance.json'))) {
    try {
      const p = JSON.parse(await readFile(path.join(imagesDir, f), 'utf8')) as { image?: { hotlink?: string } } | null;
      if (p?.image?.hotlink) out.add(p.image.hotlink);
    } catch {
      // Not a record that can be read; review_article is where that is reported.
    }
  }
  return out;
}

/** A record beside the image: Draftsman's own, the user's sidecar, or the one CreditLine saves. */
const hasRecord = (file: string): boolean => {
  const base = file.replace(/\.[^./\\]+$/, '');
  return ['.provenance.json', '.json', '.meta.json'].some((end) => existsSync(base + end));
};

/** The pictures of a markdown article that may be tables: those with no record of where they came from. */
export async function findTablePictures(article: Article, imagesFolder: string): Promise<TablePicture[]> {
  if (article.kind !== 'markdown') return [];
  const { lines } = parseDoc(article.text);
  const blocks = findBlocks(lines);
  const { images } = findRefs(article.text);
  const captions = captionsOf(lines, images.map((i) => i.line));
  const recorded = await recordedAddresses(path.join(article.dir, imagesFolder));
  const out: TablePicture[] = [];
  for (const img of images) {
    const web = isHttp(img.url);
    if (web ? recorded.has(img.url) : hasScheme(img.url)) continue; // draftsman: is an image spot, data: has no file to look at
    const file = web ? img.url : path.resolve(article.dir, localPath(img.url));
    if (!web && hasRecord(file)) continue;
    const at = blocks.findIndex(([s, e]) => s <= img.line - 1 && img.line - 1 <= e);
    const above = blocks[at - 1];
    const caption = captions.get(img.line);
    out.push({
      line: img.line,
      markdown: written(lines, img),
      alt: img.text,
      file,
      exists: web || existsSync(file),
      ...(caption ? { caption: { line: caption, text: lines[caption - 1]!.trim() } } : {}),
      before: above ? lines.slice(above[0], above[1] + 1).join('\n') : '',
    });
  }
  return out;
}

const written = (lines: string[], img: ImageRef) => lines[img.line - 1]!.slice(img.start, img.end);

/** A typed table's lines, once it is one whole table with every row as wide as its header. */
function checkedTable(typed: string): { lines: string[]; unread: { row: number; column: string }[]; rows: number; columns: number } {
  const lines = typed.replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd().split('\n');
  const [table, ...more] = findTables(lines.join('\n'));
  if (!table || more.length || table.startLine !== 1 || table.endLine !== lines.length) {
    throw new ImageError('The table must be one markdown table and nothing else: a header row, a row like | --- | --- | of the same width, then the rows, with no blank line between them. Nothing was changed.');
  }
  if (!table.rows.length) throw new ImageError('The table has no rows under its header. Nothing was changed.');
  // Markdown drops a row's extra cells and leaves missing ones empty, so a slip in typing would lose numbers without a word.
  lines.slice(2).forEach((line, i) => {
    const n = splitRow(line).length;
    if (n !== table.header.length) {
      throw new ImageError(`Row ${i + 1} has ${n} cell${n === 1 ? '' : 's'} and the header has ${table.header.length}, so the table can’t be right: ${line.trim()}\nCheck that row against the picture. Leave a cell the picture leaves empty as | |, and write \\| for a | inside a cell. Nothing was changed.`);
    }
  });
  const unread = [table.header, ...table.rows].flatMap((r, row) => r.flatMap((c, k) => (c.includes(UNREAD) ? [{ row, column: table.header[k]! }] : [])));
  return { lines, unread, rows: table.rows.length, columns: table.header.length };
}

/** Refuses anything but a markdown file, by its name alone: before a Google Doc is asked for. */
export function markdownOnly(p: string): void {
  if (!/\.(md|markdown)$/i.test(p)) throw new ImageError('picture_to_table works on markdown articles only, so far. Nothing was changed.');
}

/** Puts a typed table where a picture stands. The picture's file is left alone. */
export async function pictureToTable(articles: Articles, args: { path: string; line: number; picture: string; table: string }) {
  markdownOnly(args.path);
  const article = await articles.open(args.path);
  const doc = parseDoc(article.text);
  const { lines } = doc;
  const { images } = findRefs(article.text);
  const img = images.find((i) => i.line === args.line && written(lines, i) === args.picture.trim());
  if (!img || img.url.startsWith('draftsman:')) {
    throw new ImageError(`Line ${args.line} of ${args.path} doesn't have that picture, so nothing was changed. Use find_tables to list the pictures again.`);
  }
  const line = lines[img.line - 1]!;
  const [left, right] = [line.slice(0, img.start).trim(), line.slice(img.end).trim()];
  // Alone on its line, or alone in a link.
  if (!(left === '' && right === '') && !(left === '[' && /^\]\([^()]*(?:\([^()]*\)[^()]*)*\)$/.test(right))) {
    throw new ImageError(`Line ${args.line} has more on it than the picture, and a table can't stand in a line of text, a list or a quote. Put the picture on a line of its own first. Nothing was changed.`);
  }
  const caption = captionsOf(lines, images.map((i) => i.line)).get(img.line);
  const captionText = caption ? lines[caption - 1]!.trim() : undefined;
  const table = checkedTable(args.table);

  const at = img.line - 1;
  const insert = [...table.lines];
  const gapAbove = at > 0 && !isBlank(lines[at - 1]!);
  if (gapAbove) insert.unshift('');
  if (at + 1 < lines.length && !isBlank(lines[at + 1]!)) insert.push('');
  lines.splice(at, 1, ...insert);
  const text = formatDoc(doc);
  const startLine = at + 1 + (gapAbove ? 1 : 0);
  // The table has to read back as typed where it now stands.
  if (!findTables(text).some((t) => t.startLine === startLine && t.endLine === startLine + table.lines.length - 1)) {
    throw new ImageError(`The table wouldn't read as a table at line ${args.line}. Nothing was changed.`);
  }
  await articles.write(article, text);
  return {
    path: article.path,
    startLine,
    endLine: startLine + table.lines.length - 1,
    rows: table.rows,
    columns: table.columns,
    /** Cells still marked as unreadable; row 0 is the header. */
    unread: table.unread,
    picture: isHttp(img.url) ? img.url : path.resolve(article.dir, localPath(img.url)),
    ...(captionText ? { caption: captionText } : {}),
  };
}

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
import { docxParts, OBJECT_PREFIX } from './formats/index.js';
import { pictureIndex } from './gdoc-pictures.js';
import { ImageError } from './images.js';
import { findBlocks, formatDoc, isBlank, parseDoc } from './markdown.js';
import { underPicture } from './picture-source.js';
import { findRefs, localPath, madeFromArticle, type ImageRef } from './review.js';
import { findTables, splitRow } from './tables.js';
import { isOurWordMedia, isWordMedia, sourcesOf, wordMediaFiles } from './word-media.js';

/** What the AI types in a cell it can't read in the picture. */
export const UNREAD = '[?]';

export interface TablePicture {
  line: number;
  /** Which picture on that line it is, 1 for the first: view_picture takes it. */
  picture: number;
  /** The picture exactly as written; picture_to_table takes it back. */
  markdown: string;
  alt: string;
  /** The image file's absolute path, its web address, or its name inside a Word file (docx:word/media/…) or a Google Doc (gdoc:…). */
  file: string;
  /** False when the image file isn't there, or a Doc's picture is one Google gives no copy of, so nobody can look at it. */
  exists: boolean;
  /** The article's own caption for it, if it has one. */
  caption?: { line: number; text: string };
  /** The block before it, or "". */
  before: string;
}

export const PICTURES_NOTE =
  'These pictures have no record of where they came from, so any of them may be a table pasted in as a picture. Draftsman can’t see ' +
  'what a picture shows: look at each one before calling it a table.';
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

/**
 * The pictures of an article that may be tables: those with no
 * record of where they came from. review_article asks the same of a picture's
 * record, but it also takes a credit under the picture as an answer. That says
 * whose the picture is, not what it shows, so a credited one is listed here.
 */
export async function findTablePictures(article: Article, imagesFolder: string): Promise<TablePicture[]> {
  const { lines } = parseDoc(article.text);
  const blocks = findBlocks(lines);
  const { images } = findRefs(article.text);
  const captions = captionsOf(lines, images.map((i) => i.line));
  const imagesDir = path.join(article.dir, imagesFolder);
  const recorded = await recordedAddresses(imagesDir);
  const word = article.kind === 'docx' ? { parts: await docxParts(article.path), media: await wordMediaFiles(imagesDir) } : undefined;
  const traced = article.kind === 'gdoc' ? await pictureIndex(article.dir) : undefined;
  const nth = new Map<number, number>();
  const out: TablePicture[] = [];
  for (const img of images) {
    if (img.url.startsWith('draftsman:')) continue; // an image spot
    const picture = (nth.get(img.line) ?? 0) + 1;
    nth.set(img.line, picture);
    const inWord = word && isWordMedia(img.url);
    const id = traced && img.url.startsWith(OBJECT_PREFIX) ? img.url.slice(OBJECT_PREFIX.length) : undefined;
    const inDoc = id === undefined ? undefined : (article.view.pictures?.get(id) ?? { alt: '' });
    // The same for a Doc: one Draftsman put in has a record with its ID, unless that is on another computer or lost.
    if (id !== undefined && (traced!.has(id) || (inDoc!.uploaded && madeFromArticle(img.text, underPicture(lines, blocks, img.line).caption, lines)))) continue;
    // One Draftsman put in a Word file: placed or made with a record, or made from the article, whose record is lost.
    if (inWord && isOurWordMedia(img.url) && (sourcesOf(img.url, word.media).some(hasRecord) || madeFromArticle(img.text, underPicture(lines, blocks, img.line).caption, lines))) continue;
    const web = isHttp(img.url);
    if (web ? recorded.has(img.url) : !inWord && !inDoc && hasScheme(img.url)) continue; // data: has no file to look at
    const file = pictureFile(article, img.url);
    if (!web && !inWord && !inDoc && hasRecord(file)) continue;
    const at = blocks.findIndex(([s, e]) => s <= img.line - 1 && img.line - 1 <= e);
    const above = blocks[at - 1];
    const caption = captions.get(img.line);
    out.push({
      line: img.line,
      picture,
      markdown: written(lines, img),
      alt: img.text,
      file,
      exists: web || (inDoc ? !!inDoc.uri : inWord ? word.parts.has(wordPart(img.url)) : existsSync(file)),
      ...(caption ? { caption: { line: caption, text: lines[caption - 1]!.trim() } } : {}),
      before: above ? lines.slice(above[0], above[1] + 1).join('\n') : '',
    });
  }
  return out;
}

/** What a picture's file is called in a result. */
const pictureFile = (article: Article, url: string) => (isHttp(url) || isWordMedia(url) || url.startsWith(OBJECT_PREFIX) ? url : path.resolve(article.dir, localPath(url)));

const written = (lines: string[], img: ImageRef) => lines[img.line - 1]!.slice(img.start, img.end);

const wordPart = (url: string) => url.slice('docx:'.length);

/** How many view lines come from the same paragraph or table of a Word file or Google Doc as `line` does. */
function blockLines(article: Article, count: number, line: number): number {
  const block = (l: number) => {
    const s = article.view.source(l);
    return s?.kind === 'docx' ? s.block : s?.kind === 'gdoc' ? s.startIndex : undefined;
  };
  const own = block(line);
  let n = 0;
  for (let l = 1; l <= count; l++) if (own !== undefined && block(l) === own) n++;
  return n;
}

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

/**
 * Puts a typed table where a picture stands. The picture's file is left alone.
 * In a Word file the picture leaves the text but stays inside the file, as
 * every picture of the writer's own does, and undo has a copy of it
 * (docx-write.ts). Google drops a picture with its text, so in a Doc it is
 * replaced only once undo has a copy of it (gdoc-write.ts).
 */
export async function pictureToTable(articles: Articles, args: { path: string; line: number; picture: string; table: string }) {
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
  // In a Word file or a Google Doc, a line break leaves several lines in one paragraph.
  const paragraph = article.kind !== 'markdown' ? blockLines(article, lines.length, img.line) : 1;
  // Alone on its line, or alone in a link.
  if (!(left === '' && right === '') && !(left === '[' && /^\]\([^()]*(?:\([^()]*\)[^()]*)*\)$/.test(right))) {
    throw new ImageError(`Line ${args.line} has more on it than the picture, and a table can't stand in a line of text, a list or a quote. Put the picture on a line of its own first. Nothing was changed.`);
  }
  if (paragraph > 1) {
    throw new ImageError(`The picture on line ${args.line} shares its paragraph in the ${article.kind === 'gdoc' ? 'Google Doc' : 'Word file'} with other text, and a table can't stand inside a paragraph. In ${article.kind === 'gdoc' ? 'Docs' : 'Word'}, put the picture in a paragraph of its own first. Nothing was changed.`);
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
  const after = (await articles.write(article, text, undefined, { mustKeepPictures: true })).view.text;
  // A Word file or a Doc is read back from the table it now holds, so where it stands is taken from there.
  const stands = findTables(after).find((t) => t.startLine >= startLine) ?? { startLine, endLine: startLine + table.lines.length - 1 };
  return {
    path: article.path,
    startLine: stands.startLine,
    endLine: stands.endLine,
    rows: table.rows,
    columns: table.columns,
    /** Cells still marked as unreadable; row 0 is the header. */
    unread: table.unread,
    picture: pictureFile(article, img.url),
    ...(captionText ? { caption: captionText } : {}),
  };
}

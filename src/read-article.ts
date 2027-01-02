// read_article and view_picture: the article as every other tool sees it, and
// one picture from it.
//
// Many AI apps can't open a Word file, and none can open a Google Doc, so
// without these the AI has only the lines the finders return, and nothing of
// the pictures (issue #105). Both only read, and use no network of their own,
// except to ask Google for a picture in a Google Doc.

import { existsSync } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import type { Article, Articles } from './articles.js';
import { docxPicture, imageSize, OBJECT_PREFIX } from './formats/index.js';
import { pictureIndex } from './gdoc-pictures.js';
import { ImageError } from './images.js';
import { parseDoc } from './markdown.js';
import { imageType } from './render/index.js';
import { findRefs, localPath, type ImageRef } from './review.js';
import { isWordMedia } from './word-media.js';

/** One part of an article holds about this many characters: AI apps cut or refuse much longer results. */
export const PART_CHARS = 20_000;
/** A picture larger than this, in pixels or in bytes, is made smaller before the AI gets it. */
export const PICTURE_SIDE = 1200;
const PICTURE_BYTES = 500 * 1024;
/** No model takes a picture with a longer side than this, however few bytes it has. */
const MODEL_SIDE = 7000;
/** A picture file larger than this isn't opened. */
const OPEN_BYTES = 25 * 1024 * 1024;

/** Opening a picture takes four bytes a pixel, however small its file is: this many are 800 MB. Phones take up to 200 megapixels. */
const MAX_PIXELS = 200_000_000;

/** A picture written into the markdown itself: thousands of characters that say nothing. */
const DATA_URL = /(data:image\/[a-z0-9.+-]+;base64,)[A-Za-z0-9+/=]{40,}/gi;
const shortened = (line: string) => line.replace(DATA_URL, '$1…');

export interface ArticlePart {
  path: string;
  kind: Article['kind'];
  title?: string;
  /** How many lines the whole article has. */
  lines: number;
  startLine: number;
  endLine: number;
  /** Each line as "number: line". */
  text: string;
  /** Pictures on these lines; an image spot still waiting for one isn't listed. */
  pictures: { line: number; picture: number; alt: string }[];
  /** Where the next part starts; absent when this is the last. */
  nextLine?: number;
}

const picturesIn = (text: string): ImageRef[] => findRefs(text).images.filter((i) => !i.url.startsWith('draftsman:'));

export async function readArticlePart(articles: Articles, p: string, startLine = 1, limit = PART_CHARS): Promise<ArticlePart> {
  const article = await articles.open(p);
  const { lines } = parseDoc(article.text);
  if (startLine > Math.max(1, lines.length)) throw new ImageError(`The article has ${lines.length} lines, so there is no line ${startLine}.`);
  const out: string[] = [];
  let size = 0;
  let at = startLine - 1;
  // Whole lines only, and always at least one, so every part gets further.
  for (; at < lines.length; at++) {
    const line = `${at + 1}: ${shortened(lines[at]!)}`;
    if (out.length && size + line.length > limit) break;
    out.push(line);
    size += line.length + 1;
  }
  const nth = new Map<number, number>();
  const pictures = picturesIn(article.text).map((i) => {
    nth.set(i.line, (nth.get(i.line) ?? 0) + 1);
    return { line: i.line, picture: nth.get(i.line)!, alt: i.text };
  });
  return {
    path: article.path,
    kind: article.kind,
    ...(article.view.title ? { title: article.view.title } : {}),
    ...(article.view.tab && article.view.tab.count > 1 ? { tab: article.view.tab.title, tabs: article.view.tab.count } : {}),
    lines: lines.length,
    startLine,
    endLine: at,
    text: out.join('\n'),
    pictures: pictures.filter((i) => i.line >= startLine && i.line <= at),
    ...(at < lines.length ? { nextLine: at + 1 } : {}),
  };
}

export interface PictureInfo {
  path: string;
  line: number;
  alt: string;
  /** Whether the picture itself comes with the result. */
  shown: boolean;
  /** The picture's own size in pixels, before it was made smaller. */
  width?: number;
  height?: number;
  /** For the AI: what it has, or why there is no picture. */
  message: string;
}

export interface PictureOptions {
  articles: Articles;
  cwd: string;
  /** Makes pictures fit `width` by `height`, or null for one it can't; Chrome's by default. */
  shrink: (images: Buffer[], width: number, height: number) => Promise<(Buffer | null)[]>;
}

const SHOWN =
  'The picture comes with this result. If you can’t see it, your app doesn’t pass on pictures from tools: tell the user so and ask what the picture shows. Don’t guess from the text around it.';
const NOT_SHOWN = 'Ask the user what it shows. Don’t guess from the text around it.';

/** One picture from the article, and what to say about it. */
export async function viewPicture(o: PictureOptions, args: { path: string; line: number; picture?: number }): Promise<{ info: PictureInfo; image?: { data: Buffer; mimeType: string } }> {
  const article = await o.articles.open(args.path);
  const all = picturesIn(article.text);
  const here = all.filter((i) => i.line === args.line);
  const nth = args.picture ?? 1;
  const ref = here[nth - 1];
  if (!ref) {
    const lines = [...new Set(all.map((i) => i.line))];
    const where = !lines.length ? 'The article has no pictures.' : `Pictures are on ${lines.length === 1 ? 'line' : 'lines'} ${lines.join(', ')}.`;
    throw new ImageError(here.length ? `Line ${args.line} has ${here.length === 1 ? 'one picture' : `${here.length} pictures`}, so there is no picture ${nth}.` : `There is no picture on line ${args.line}. ${where}`);
  }
  const about = { path: article.path, line: ref.line, alt: ref.text };
  const without = (why: string, size: { width?: number; height?: number } = {}) => ({ info: { ...about, shown: false, ...size, message: `${why} ${NOT_SHOWN}` } });

  const found = await pictureBytes(o.articles, article, ref.url, o.cwd);
  if (typeof found === 'string') return without(found);
  const type = imageType(found);
  if (!type) return without('This picture is in a format that can’t be shown here: only PNG, JPEG, GIF and WebP can.');

  let size: { width?: number; height?: number } = {};
  try {
    const { width, height } = imageSize(found);
    size = { width, height };
  } catch {
    // A WebP, or a header that can't be read: Chrome finds out when it opens it.
  }
  if ((size.width ?? 0) * (size.height ?? 0) > MAX_PIXELS) return without(`This picture says it is ${size.width} by ${size.height} pixels, too large to open.`);
  const side = Math.max(size.width ?? 0, size.height ?? 0);
  let data = found;
  let mimeType = type;
  if (found.length > PICTURE_BYTES || side > PICTURE_SIDE || !side) {
    const [small] = await o.shrink([found], PICTURE_SIDE, PICTURE_SIDE).catch(() => [undefined]);
    if (small) {
      data = small;
      mimeType = 'image/jpeg';
    } else if (small === null) return without('This picture’s file is damaged, so it can’t be shown.', size);
    else if (found.length > PICTURE_BYTES || side > MODEL_SIDE) return without('This picture is too large to show, and making it smaller needs Chrome or Edge, which didn’t start.', size);
  }
  return { info: { ...about, shown: true, ...size, message: SHOWN }, image: { data, mimeType } };
}

/** The picture's bytes, or in words why there are none to show. */
async function pictureBytes(articles: Articles, article: Article, url: string, cwd: string): Promise<Buffer | string> {
  if (isWordMedia(url)) return (await docxPicture(article.path, url)) ?? 'This picture is missing from the Word file, though the text refers to it.';
  const data = /^data:image\/[a-z0-9.+-]+;base64,(.+)$/i.exec(url);
  if (data) return Buffer.from(data[1]!, 'base64');
  if (/^https?:/i.test(url)) return `This picture is on the web, at ${url}, and Draftsman doesn’t download it to show it.`;
  let file: string;
  if (article.kind === 'gdoc' && url.startsWith(OBJECT_PREFIX)) {
    const placed = (await pictureIndex(article.dir)).get(url.slice(OBJECT_PREFIX.length))?.file;
    // The user's own, or one whose file is gone: Google has it.
    if (!placed || !existsSync(placed)) {
      try {
        return await articles.picture(article, url);
      } catch (e) {
        return `This picture couldn’t be fetched from the Google Doc: ${(e as Error).message.replace(/\.$/, '')}.`;
      }
    }
    file = placed;
  } else if (/^[a-z][a-z0-9+.-]+:/i.test(url) && !/^[a-z]:[\\/]/i.test(url)) return `This picture’s address, ${url}, isn’t one Draftsman can open.`;
  else file = path.resolve(article.dir, localPath(url));

  // An article can name any file. Only one beside it, or in the working folder, is opened, wherever links lead.
  let real: string;
  try {
    real = await realpath(file);
  } catch {
    return `This picture’s file, ${file}, isn’t there.`;
  }
  const inside = async (dir: string) => {
    const from = path.relative(await realpath(dir).catch(() => dir), real);
    return from !== '' && from !== '..' && !from.startsWith(`..${path.sep}`) && !path.isAbsolute(from);
  };
  if (!(await inside(article.dir)) && !(await inside(cwd))) return `This picture’s file, ${file}, is outside the article’s folder and the working folder, so Draftsman doesn’t open it.`;
  const s = await stat(real);
  if (!s.isFile()) return `This picture’s address, ${file}, isn’t a file.`;
  if (s.size > OPEN_BYTES) return 'This picture’s file is over 25 MB, too large to show.';
  return readFile(real);
}

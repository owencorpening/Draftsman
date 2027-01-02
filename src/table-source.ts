// Whose data a table figure shows: a line under its caption, written like a
// photo credit (*Source: [text](link)*). render_table writes it with the
// figure; set_table_source adds it to a figure that is already there, or
// records that the user wants none.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { Articles, type Article } from './articles.js';
import { CAPTION, isSourceLine } from './figures.js';
import { OBJECT_PREFIX } from './formats/index.js';
import { pictureIndex } from './gdoc-pictures.js';
import { escapeMarkdown, markdownUrl } from './imagelib/index.js';
import { ImageError } from './images.js';
import { findBlocks, formatDoc, isBlank, parseDoc } from './markdown.js';
import { findRefs, localPath, type ImageRef } from './review.js';
import { replaceFile } from './safe-write.js';
import { isWordMedia, sourcesOf, wordMediaFiles } from './word-media.js';

export interface DataSource {
  text: string;
  link: string | null;
}

/** The source as given, checked: one line of text, and a web address if there is one. */
export function dataSource(text: string | undefined, link: string | undefined): DataSource | null {
  if (text === undefined && link === undefined) return null;
  const words = (text ?? '').trim().replace(/^sources?:\s*/i, '');
  if (!words) throw new ImageError('Give the source’s name in words, such as who published the numbers. A link alone isn’t enough.');
  if (/[\r\n]/.test(words)) throw new ImageError('The source must be one line of text.');
  if (link === undefined) return { text: words, link: null };
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    throw new ImageError(`"${link}" isn’t a web address. Give the whole address, starting with https://, or leave it out.`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ImageError('The source’s link must be a web address, starting with https:// or http://.');
  return { text: words, link: url.href };
}

/** The line under the caption, in the look of a photo credit. */
export function sourceLine(s: DataSource): string {
  const words = escapeMarkdown(s.text);
  return `*Source: ${s.link ? `[${words}](${markdownUrl(s.link).replace(/\*/g, '%2A')})` : words}*`;
}

/** The images at a line, which may also be the line of the figure's caption or source. */
export function figureImages(text: string, line: number): ImageRef[] {
  const { lines } = parseDoc(text);
  let at = line - 1;
  const up = () => {
    at--;
    while (at >= 0 && isBlank(lines[at]!)) at--;
  };
  if (isSourceLine(lines, at)) up();
  if (CAPTION.test(lines[at] ?? '')) up();
  return findRefs(text).images.filter((i) => i.line === at + 1 && !i.url.startsWith('draftsman:'));
}

/** The provenance files that may belong to a picture in the article: more than one when files in the images folder share their bytes. */
export async function provenanceFiles(article: Article, imagesFolder: string, url: string): Promise<string[]> {
  const imagesDir = path.join(article.dir, imagesFolder);
  const beside = (image: string) => image.replace(/\.[^./\\]+$/, '') + '.provenance.json';
  if (isWordMedia(url)) return sourcesOf(url, await wordMediaFiles(imagesDir)).map(beside);
  if (url.startsWith(OBJECT_PREFIX)) {
    const record = (await pictureIndex(article.dir)).get(url.slice(OBJECT_PREFIX.length));
    return record ? [record.provenance] : [];
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return [];
  const image = path.resolve(article.dir, localPath(url));
  return image.startsWith(imagesDir + path.sep) ? [beside(image)] : [];
}

export interface SetSourceResult {
  path: string;
  /** The source now under the caption; null when the user wants none. */
  source: DataSource | null;
  /** The line of the article it is on; left out when there is none. */
  line?: number;
  /** The source line it took the place of. */
  replaced?: string;
}

interface Record_ {
  kind?: unknown;
  figure?: { caption?: unknown };
  [key: string]: unknown;
}

export class TableSources {
  private readonly articles: Articles;

  constructor(private readonly o: { cwd: string; articles?: Articles; imagesFolder: string }) {
    this.articles = o.articles ?? new Articles(o.cwd);
  }

  async set(args: { path: string; line: number; source?: string; sourceLink?: string; none?: boolean }): Promise<SetSourceResult> {
    const source = dataSource(args.source, args.sourceLink);
    if (args.none ? source : !source) throw new ImageError('Give either the source, or none: true if the user says this table needs no source.');
    const article = await this.articles.open(args.path);
    const doc = parseDoc(article.text);
    const { lines } = doc;

    const found = await this.figure(article, args.line);
    if (!found) {
      throw new ImageError(
        `There's no table figure made by Draftsman at line ${args.line} of ${args.path}. Give the line of its image or caption. ` +
          'For a table that isn’t a figure yet, give render_table the source. For a picture made elsewhere, write the line with apply_change.',
      );
    }

    // Under the caption, or under the image when the caption is gone.
    const blocks = findBlocks(lines);
    let at = blocks.findIndex(([s, e]) => s <= found.image.line - 1 && found.image.line - 1 <= e);
    if (!CAPTION.test(lines[blocks[at]![1]]!) && CAPTION.test(lines[blocks[at + 1]?.[0] ?? -1] ?? '')) at++;
    const own = blocks[at]!;
    const next = blocks[at + 1];
    const old = isSourceLine(lines, own[1]) ? own[1] : next && isSourceLine(lines, next[0]) ? next[0] : undefined;

    const result: SetSourceResult = { path: article.path, source };
    if (source) {
      const line = sourceLine(source);
      if (old !== undefined) {
        if (lines[old] !== line) result.replaced = lines[old]!;
        lines[old] = line;
        result.line = old + 1;
      } else {
        const after = own[1] + 1;
        lines.splice(after, 0, '', line, ...(after < lines.length && !isBlank(lines[after]!) ? [''] : []));
        result.line = after + 2;
      }
      await this.articles.write(article, formatDoc(doc));
    } else if (old !== undefined) {
      throw new ImageError(`This figure already names a source, on line ${old + 1}: ${lines[old]!}. If the user wants it gone, take the line out with apply_change first.`);
    }
    found.record['dataSource'] = source ?? { none: true };
    await replaceFile(found.file, JSON.stringify(found.record, null, 2) + '\n');
    return result;
  }

  /** The table figure at a line, with its provenance. Of files that share their bytes, the one with this caption. */
  private async figure(article: Article, line: number): Promise<{ image: ImageRef; file: string; record: Record_ } | undefined> {
    const { lines } = parseDoc(article.text);
    for (const image of figureImages(article.text, line)) {
      const tables: { image: ImageRef; file: string; record: Record_ }[] = [];
      for (const file of await provenanceFiles(article, this.o.imagesFolder, image.url)) {
        try {
          const record = JSON.parse(await readFile(file, 'utf8')) as Record_ | null;
          if (record?.kind === 'table') tables.push({ image, file, record });
        } catch {
          // Missing or not readable: not one of ours any more.
        }
      }
      const below = lines.slice(image.line, image.line + 4).find((l) => CAPTION.test(l)) ?? '';
      const named = tables.find((t) => typeof t.record.figure?.caption === 'string' && below.includes(escapeMarkdown(t.record.figure.caption)));
      if (named ?? tables[0]) return named ?? tables[0];
    }
    return undefined;
  }
}

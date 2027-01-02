// render_cover: the article's title, over a plain background or a photo
// already placed in the article, as its header or link-preview image.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { PROBLEM, readArticleFile } from './article-files.js';
import { articleRef, Articles, type Article } from './articles.js';
import { titleLine } from './carousel.js';
import { OBJECT_PREFIX } from './formats/index.js';
import { pictureIndex } from './gdoc-pictures.js';
import { ImageError } from './images.js';
import { LICENSES, markdownUrl } from './imagelib/index.js';
import { formatDoc, isBlank, parseDoc } from './markdown.js';
import { stripInline } from './quotes.js';
import { coverHtml, fitCover } from './render/cover.js';
import { renderHtml, sniffImageType, type RenderOptions } from './render/index.js';
import { findRefs } from './review.js';
import { coverSizes, DEFAULT_COVER_SIZE, type LoadedStyle } from './styles.js';
import { slug, type Render } from './table-figures.js';
import { VERSION } from './version.js';
import { isWordMedia, sourcesOf, wordMediaFiles } from './word-media.js';

export interface CoverOptions {
  cwd: string;
  /** Opens and saves articles; the server shares one between its jobs. */
  articles?: Articles;
  imagesFolder: string;
  style: LoadedStyle;
  render?: Render;
  renderOptions?: RenderOptions;
  now?: () => Date;
}

export interface RenderCoverArgs {
  path: string;
  /** Default: the article's first level-one heading. */
  title?: string;
  subtitle?: string;
  /** An image placed in the article: its address there, or its file name. */
  photo?: string;
  /** The name of one of the style's sizes. */
  size?: string;
  /** Also put the cover in the article, under its title. */
  place?: boolean;
  alt?: string;
}

export interface RenderCoverResult {
  path: string;
  title: string;
  subtitle: string | null;
  size: { name: string; width: number; height: number };
  image: string;
  alt: string;
  provenance: string;
  /** Whether the cover was put in the article. */
  placed: boolean;
  /** The photo's file and credit, and whether the cover itself shows the credit. */
  photo: { file: string; credit: string | null; creditDrawn: boolean; license: string } | null;
  /** What the photo's license asks of the user. */
  obligations: string[];
}

interface PhotoProvenance {
  kind?: unknown;
  image?: { file?: unknown; sha256?: unknown };
  license?: { pass?: unknown; id?: unknown; name?: unknown; version?: unknown; obligations?: unknown; unknown?: unknown };
  credit?: unknown;
}

interface Photo {
  file: string;
  bytes: Buffer;
  sha256: string;
  credit: string | null;
  creditRequired: boolean;
  license: { id: string; name: string };
  obligations: string[];
}

/** A credit's words, without its markdown links. */
const creditText = (md: string) => md.replace(/\[((?:\\.|[^\]\\])*)\]\((?:<[^>]*>|[^)\s]*)\)/g, '$1').replace(/\\(.)/g, '$1');

const provenanceOf = (file: string) => file.replace(/\.[^./\\]+$/, '') + '.provenance.json';

async function readProvenance(file: string): Promise<PhotoProvenance | undefined> {
  try {
    const p: unknown = JSON.parse(await readFile(provenanceOf(file), 'utf8'));
    return p && typeof p === 'object' ? p : undefined;
  } catch {
    return undefined;
  }
}

export class Covers {
  private readonly articles: Articles;

  constructor(private readonly o: CoverOptions) {
    this.articles = o.articles ?? new Articles(o.cwd);
  }

  async render(args: RenderCoverArgs): Promise<RenderCoverResult> {
    const sizes = coverSizes(this.o.style.style);
    const name = args.size ?? DEFAULT_COVER_SIZE;
    const size = Object.hasOwn(sizes, name) ? sizes[name] : undefined;
    if (!size) throw new ImageError(`The style has no cover size "${name}". It has: ${Object.keys(sizes).join(', ')}. Add your own under cover.sizes in the style file.`);

    const opened = await this.articles.open(args.path);
    const heading = titleLine(opened.text);
    // A title given is taken as it is; the heading is markdown, so it loses its markup and escapes.
    const title = (args.title ?? (heading ? stripInline(heading.markdown) : '')).replace(/\s+/g, ' ').trim();
    if (!title) throw new ImageError('The article has no title (a level-one heading), so give the title to use.');
    const subtitle = args.subtitle?.replace(/\s+/g, ' ').trim() || null;

    const { dir } = opened;
    const imagesDir = path.join(dir, this.o.imagesFolder);
    const files = args.photo !== undefined || args.place ? await this.placedFiles(opened, imagesDir) : [];
    if (args.place) {
      for (const f of files) {
        if (f.file && (await readProvenance(f.file))?.kind === 'cover') {
          throw new ImageError(`The article already has a cover, at line ${f.line}. Undo it or take it out first, or make this one without placing it.`);
        }
      }
    }
    const photo = args.photo !== undefined ? await this.photo(args.photo, files, dir) : null;

    const alt = (args.alt?.trim() || (subtitle ? `${title}: ${subtitle}` : title)).replace(/\s+/g, ' ');
    const stem = slug(title.split(' ').slice(0, 8).join(' '));
    let base = `${stem}-cover`;
    for (let n = 2; existsSync(path.join(imagesDir, `${base}.png`)); n++) base = `${stem}-cover-${n}`;
    const imageFile = path.join(imagesDir, `${base}.png`);
    const provenanceFile = path.join(imagesDir, `${base}.provenance.json`);
    const written: string[] = [];

    try {
      const html = coverHtml(
        {
          title,
          subtitle,
          ...size,
          photo: photo ? `data:${sniffImageType(photo.bytes)};base64,${photo.bytes.toString('base64')}` : null,
          // The photo is cropped and shaded, and a license that asks for credit asks to say so.
          credit: photo?.creditRequired ? `${creditText(photo.credit!)} (cropped and shaded)` : null,
        },
        this.o.style,
      );
      // At scale 1, so the file is exactly the size asked for.
      const png = await (this.o.render ?? renderHtml)(html, { ...size, scale: 1, ...this.o.renderOptions, prepare: fitCover, fonts: this.o.style.fonts });
      await mkdir(imagesDir, { recursive: true });
      written.push(imageFile);
      await writeFile(imageFile, png);

      const provenance = {
        draftsman: VERSION,
        kind: 'cover',
        renderedAt: (this.o.now ?? (() => new Date()))().toISOString(),
        article: { file: articleRef(opened, imagesDir) },
        image: { file: path.basename(imageFile), sha256: createHash('sha256').update(png).digest('hex'), bytes: png.length, alt },
        title,
        subtitle,
        size: { name, ...size },
        photo: photo
          ? {
              file: path.relative(imagesDir, photo.file).split(path.sep).join('/'),
              sha256: photo.sha256,
              license: photo.license,
              obligations: photo.obligations,
              credit: photo.credit,
              creditDrawn: photo.creditRequired,
            }
          : null,
        style: { id: this.o.style.style.id, name: this.o.style.style.name },
      };
      written.push(provenanceFile);
      await writeFile(provenanceFile, JSON.stringify(provenance, null, 2) + '\n');

      // The article, last, and only when asked.
      if (args.place) {
        const rel = path.relative(dir, imageFile).split(path.sep).join('/');
        const doc = parseDoc(opened.text);
        const at = heading ? heading.index + 1 : afterFrontMatter(doc.lines);
        const insert = [`![${alt.replace(/[\\[\]]/g, '\\$&')}](${markdownUrl(rel)})`];
        if (at > 0) insert.unshift('');
        if (at < doc.lines.length && !isBlank(doc.lines[at]!)) insert.push('');
        doc.lines.splice(at, 0, ...insert);
        await this.articles.write(opened, formatDoc(doc));
      }
      return {
        path: opened.path,
        title,
        subtitle,
        size: { name, ...size },
        image: imageFile,
        alt,
        provenance: provenanceFile,
        placed: args.place ?? false,
        photo: photo ? { file: photo.file, credit: photo.credit, creditDrawn: photo.creditRequired, license: photo.license.name } : null,
        obligations: photo?.obligations ?? [],
      };
    } catch (e) {
      await Promise.all(written.map((f) => rm(f, { force: true })));
      throw e instanceof ImageError ? e : new ImageError((e as Error).message);
    }
  }

  /** The article's pictures, each with the file it was placed from when there is one. */
  private async placedFiles(article: Article, imagesDir: string): Promise<{ line: number; url: string; file?: string }[]> {
    const { images } = findRefs(article.text);
    const media = images.some((i) => isWordMedia(i.url)) ? await wordMediaFiles(imagesDir) : undefined;
    const traced = article.kind === 'gdoc' ? await pictureIndex(article.dir) : undefined;
    return images.flatMap(({ line, url }): { line: number; url: string; file?: string }[] => {
      if (isWordMedia(url)) {
        const from = sourcesOf(url, media!);
        return from.length ? from.map((file) => ({ line, url, file })) : [{ line, url }];
      }
      if (traced && url.startsWith(OBJECT_PREFIX)) {
        const file = traced.get(url.slice(OBJECT_PREFIX.length))?.file;
        return [{ line, url, ...(file ? { file } : {}) }];
      }
      if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return [{ line, url }];
      return [{ line, url, file: path.resolve(article.dir, decoded(url)) }];
    });
  }

  /**
   * The photo, if it may be used. Its provenance file must be there, be for
   * these very bytes, and say the image passed the license check; anything
   * missing or unreadable counts as not passed.
   */
  private async photo(asked: string, files: { url: string; file?: string }[], dir: string): Promise<Photo> {
    const full = path.resolve(dir, decoded(asked));
    const found = files.filter((f) => f.url === asked || (f.file && (f.file === full || path.basename(f.file) === asked)));
    if (!found.length) throw new ImageError(`"${asked}" isn't an image in this article. A cover can use only a photo already placed in it: give its address there, or its file name.`);
    const file = found.find((f) => f.file)?.file;
    if (new Set(found.map((f) => f.file)).size > 1 && !found.some((f) => f.url === asked)) {
      throw new ImageError(`More than one image in the article is called "${asked}". Give its address as the article has it.`);
    }
    if (!file) throw new ImageError(`"${asked}" has no file on this computer that Draftsman placed, so its license can't be confirmed and it can't be used on a cover.`);

    const shown = path.basename(file);
    const refuse = (why: string) => new ImageError(`${shown} can't be used on a cover: ${why}. Place an image that passes check_license, or make the cover without a photo.`);
    const bytes = await readArticleFile(file, [dir, this.o.cwd]);
    if (typeof bytes === 'string') throw refuse(bytes === 'missing' ? 'its file is missing' : `it ${PROBLEM[bytes]}`);
    const prov = await readProvenance(file);
    if (!prov) throw refuse('it has no readable provenance file, so nothing shows it passed the license check');
    if (prov.kind !== undefined && prov.kind !== 'image') throw refuse('it isn’t a photo but an image Draftsman drew');
    const id = prov.license?.id;
    const license = typeof id === 'string' && Object.hasOwn(LICENSES, id) ? LICENSES[id] : undefined;
    if (prov.license?.pass !== true || prov.license.unknown || !license || !license.commercial || !license.modify || license.why) {
      throw refuse('its provenance file doesn’t show that it passed the license check');
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (prov.image?.sha256 !== sha256) throw refuse('the file isn’t the one its provenance file describes');
    const credit = typeof prov.credit === 'string' && prov.credit.trim() ? prov.credit.trim() : null;
    if (license.attribution && !credit) throw refuse('its license requires a credit, and its provenance file has none');

    const given = Array.isArray(prov.license.obligations) ? prov.license.obligations.filter((o): o is string => typeof o === 'string') : [];
    // The license's own two, in words for a cover; then whatever else the source asks.
    const obligations = given.filter((o) => !/^(Credit is required|Share-alike:)/.test(o));
    if (license.shareAlike) obligations.unshift(`Share-alike: this cover is a changed version of the photo, so it must be shared under the same license, ${license.name}.`);
    if (license.attribution) {
      obligations.unshift('Credit is required, and the cover shows it. Its links can’t be clicked in an image, so where the cover appears with a caption, add the credit there too.');
    } else if (credit) obligations.push('The license doesn’t require a credit, so the cover doesn’t show one. The credit is returned to add beside the cover if the user wants it.');
    const version = typeof prov.license.version === 'string' ? ` ${prov.license.version}` : '';
    return { file, bytes, sha256, credit, creditRequired: license.attribution, license: { id: license.id, name: `${license.name}${version}` }, obligations };
  }
}

/** A relative address as a path: query and fragment dropped, %-escapes decoded. */
function decoded(url: string): string {
  const bare = url.replace(/[?#].*$/, '');
  try {
    return decodeURIComponent(bare);
  } catch {
    return bare;
  }
}

/** Where an article with no title starts: after its front matter, if it has any. */
function afterFrontMatter(lines: string[]): number {
  if (lines[0]?.trim() !== '---') return 0;
  const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l));
  return end < 0 ? 0 : end + 1;
}

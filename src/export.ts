// export_article: a publish-ready copy of a markdown or Word article, in a folder
// beside it. One HTML page to paste from, the same article as markdown, its
// image files numbered in order, and a list of which goes where. The article
// isn't changed, nothing is published, and nothing here uses the network.
//
// The page is built from the article's own text, which may hold anything, so
// raw HTML is shown as text, every picture is written into the page, and the
// page's own policy stops scripts and anything from the web.
//
// A Word file goes through its markdown view, so both kinds take one road. Its
// pictures come out of the file itself, and what the view can't show (comments,
// footnotes, a crop) is a warning.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, readdir, readFile, realpath, rm, rmdir } from 'node:fs/promises';
import path from 'node:path';

import MarkdownIt from 'markdown-it';

import { locate, PROBLEM, readArticleFile } from './article-files.js';
import { articleRef, Articles, type Article } from './articles.js';
import { titleLine } from './carousel.js';
import { docxCopy, type DocxCopy } from './formats/index.js';
import { ImageError } from './images.js';
import { LICENSES } from './imagelib/index.js';
import { findBlocks, formatDoc, parseDoc } from './markdown.js';
import { saidOwn, sourceProblem, underPicture, type UnderPicture } from './picture-source.js';
import { findRefs, localPath, madeFromArticle, type Finding, type ReviewResult } from './review.js';
import { makeFolder, replaceFile } from './safe-write.js';
import { PENDING } from './slots.js';
import { where } from './where.js';
import { isOurWordMedia, isWordMedia, sourcesOf, wordMediaFiles } from './word-media.js';

/** The record, inside an export folder, of the files the export wrote there. */
export const EXPORT_RECORD = '.draftsman-export.json';
const LIST = 'image-list.txt';
const PICTURES = 'images';
const DATA = 'files';
/** Files a figure may link to that go along with the copy. */
const DATA_FILE = /\.(csv|tsv|xlsx|ods)$/i;

export type ImageStatus = 'copied' | 'on the web' | 'missing' | 'not chosen yet';

export interface ExportedImage {
  number: number;
  /** The line of the article it's on. */
  line: number;
  /** Its place, in words. */
  place: string;
  /** Whether it stands above the article's first paragraph. */
  header: boolean;
  status: ImageStatus;
  /** Its file in the export folder; null when there is none. */
  file: string | null;
  /** The address the article gives it. */
  source: string;
  alt: string;
  caption: string | null;
  /** The credit, as markdown. */
  credit: string | null;
  link: string | null;
  license: string;
}

export interface ExportResult {
  path: string;
  folder: string;
  page: string;
  markdown: string;
  imageList: string;
  images: ExportedImage[];
  /** Data files copied along because the article links to them. */
  dataFiles: string[];
  /** Nothing in warnings and nothing in findings. */
  ready: boolean;
  warnings: string[];
  /** What review_article still finds, links on the web not checked. */
  findings: Finding[];
  notes: string[];
  /** Whether an earlier export was replaced. */
  replaced: boolean;
}

export interface ExportOptions {
  cwd: string;
  articles?: Articles;
  imagesFolder: string;
  review: (path: string) => Promise<ReviewResult>;
}

interface Provenance {
  kind?: string;
  article?: { file?: string };
  image?: { file?: string; hotlink?: string; sha256?: string };
  credit?: string;
  license?: { pass?: boolean; id?: string | null; name?: string | null; version?: string | null };
  photo?: { license?: { name?: string } } | null;
}

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
const isHttp = (url: string) => /^(https?:)?\/\//i.test(url);
const hasScheme = (url: string) => /^[a-z][a-z0-9+.-]*:/i.test(url);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// ---------------------------------------------------------------------------
// Reading the article

/** Where a link's or image's address stands in its paragraph's text: from after the label's "]" to the end. */
interface Tail {
  from: number;
  to: number;
}

type Parser = InstanceType<typeof MarkdownIt>;
type Token = ReturnType<Parser['parse']>[number];
type InlineRule = Parameters<Parser['inline']['ruler']['push']>[1];
type BlockRule = Parameters<Parser['block']['ruler']['push']>[1];
/** The rules a parser holds, by name, which its types leave out. */
const ruleOf = <T>(ruler: unknown, name: string): T => (ruler as { __rules__: { name: string; fn: T }[] }).__rules__.find((r) => r.name === name)!.fn;

/** CommonMark with tables and strikethrough. Each link and image also says where its address stands. */
function parser(): Parser {
  const md = new MarkdownIt({ html: true, linkify: true });
  // Only whole addresses become links; "notes.md" isn't a site in Moldova.
  md.linkify.set({ fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false });
  // A footnote, "[^1]: See.", would pass for a link's address.
  const reference = ruleOf<BlockRule>(md.block.ruler, 'reference');
  md.block.ruler.at('reference', (state, start, end, silent) => !state.src.startsWith('[^', state.bMarks[start]! + state.tShift[start]!) && reference(state, start, end, silent));
  for (const name of ['link', 'image']) {
    const rule = ruleOf<InlineRule>(md.inline.ruler, name);
    md.inline.ruler.at(name, (state, silent) => {
      const [at, count] = [state.pos, state.tokens.length];
      const label = silent ? -1 : state.md.helpers.parseLinkLabel(state, name === 'image' ? at + 1 : at, name === 'link');
      if (!rule(state, silent)) return false;
      // Text before it, not yet a token, goes in first.
      const token = silent ? undefined : state.tokens.slice(count).find((t) => t.type === (name === 'link' ? 'link_open' : 'image'));
      if (token) token.meta = { ...(token.meta as object | null), tail: { from: label + 1, to: state.pos } satisfies Tail };
      return true;
    });
  }
  return md;
}

/** A line of text's plain words, and the links in it. */
function plain(md: Parser, text: string): { text: string; links: { text: string; url: string }[] } {
  const links: { text: string; url: string }[] = [];
  let out = '';
  let from = 0;
  for (const t of md.parseInline(text, {})[0]?.children ?? []) {
    if (t.type === 'link_open') {
      from = out.length;
      links.push({ text: '', url: t.attrGet('href') ?? '' });
    } else if (t.type === 'link_close') links.at(-1)!.text = out.slice(from);
    else out += t.type === 'softbreak' || t.type === 'hardbreak' ? ' ' : t.type === 'html_inline' ? '' : t.content;
  }
  return { text: oneLine(out), links };
}

/** The number of lines of front matter at the top, 0 for none. */
function frontMatter(lines: string[]): number {
  if (lines[0]?.trim() !== '---') return 0;
  const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l));
  return end < 0 ? 0 : end + 1;
}

/** The kind of picture a file's bytes hold, by its extension and type; undefined for anything else. */
export function pictureType(b: Buffer): { ext: string; mime: string } | undefined {
  const ascii = (from: number, to: number) => b.toString('latin1', from, to);
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return { ext: 'png', mime: 'image/png' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (/^GIF8[79]a/.test(ascii(0, 6))) return { ext: 'gif', mime: 'image/gif' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  if (/^ftypavi[fs]/.test(ascii(4, 12))) return { ext: 'avif', mime: 'image/avif' };
  if (/^\uFEFF?\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*|<!DOCTYPE svg[^>]*>\s*)*<svg[\s>]/i.test(b.toString('utf8', 0, 4096))) return { ext: 'svg', mime: 'image/svg+xml' };
  return undefined;
}

/** A name that is safe in any folder and any upload box. */
function fileName(name: string, ext: string): string {
  const stem = name
    .replace(/\.[^.]*$/, '')
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${stem || 'image'}.${ext}`;
}

/** Puts new addresses into the article's text, where each one stood. */
class Rewriter {
  private readonly starts: number[] = [];
  private readonly cursor = new Map<number, number>();
  private readonly edits: { from: number; to: number; text: string }[] = [];
  private readonly text: string;

  constructor(private readonly lines: string[]) {
    this.text = lines.join('\n');
    let at = 0;
    for (const l of lines) {
      this.starts.push(at);
      at += l.length + 1;
    }
  }

  /** Finds a paragraph's text in the lines it came from. Gives each place in it as a place in the article. */
  locate(content: string, first: number): (offset: number) => number | undefined {
    const parts = content.split('\n');
    const found = parts.map((part, k) => {
      const line = this.lines[first + k];
      const at = line === undefined || !part.trim() ? -1 : line.indexOf(part, this.cursor.get(first + k) ?? 0);
      if (at >= 0) this.cursor.set(first + k, at + part.length);
      return at < 0 ? undefined : this.starts[first + k]! + at;
    });
    return (offset) => {
      let start = 0;
      for (let k = 0; k < parts.length; k++) {
        if (offset <= start + parts[k]!.length) return found[k] === undefined ? undefined : found[k]! + offset - start;
        start += parts[k]!.length + 1;
      }
      return undefined;
    };
  }

  lineAt(offset: number): number {
    return this.starts.findLastIndex((s) => s <= offset) + 1;
  }

  /** Whether the address could be put in. */
  replace(place: (offset: number) => number | undefined, tail: Tail | undefined, content: string, url: string, title: string | null): boolean {
    const [from, to] = tail ? [place(tail.from), place(tail.to)] : [];
    if (from === undefined || to === undefined || this.text.slice(from, to) !== content.slice(tail!.from, tail!.to)) return false;
    const address = /[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, encodeURIComponent)}>` : url;
    this.edits.push({ from, to, text: `(${address}${title ? ` "${title.replace(/["\\]/g, '\\$&')}"` : ''})` });
    return true;
  }

  result(): string[] {
    let out = this.text;
    for (const e of [...this.edits].sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.text + out.slice(e.to);
    return out.split('\n');
  }
}

// ---------------------------------------------------------------------------
// The export

const PAGE_STYLE =
  'body{font:18px/1.6 Georgia,serif;max-width:42rem;margin:2rem auto;padding:0 1rem;color:#1a1a1a;background:#fff}img{max-width:100%;height:auto}' +
  'table{border-collapse:collapse}td,th{border:1px solid #999;padding:.3rem .6rem}pre{overflow:auto}blockquote{border-left:3px solid #999;margin-left:0;padding-left:1rem}' +
  '.draftsman-gap{background:#b00020;color:#fff;padding:.2rem .5rem}' +
  '.draftsman-warnings{font:15px/1.5 system-ui,sans-serif;border:3px solid #b00020;padding:.5rem 1rem;margin-bottom:2rem;-webkit-user-select:none;user-select:none}';

export class Exporter {
  private readonly articles: Articles;

  constructor(private readonly o: ExportOptions) {
    this.articles = o.articles ?? new Articles(o.cwd);
  }

  async export(args: { path: string }): Promise<ExportResult> {
    const full = this.articles.path(args.path);
    if (!/\.(md|markdown|docx)$/i.test(full)) throw new ImageError('export_article works on markdown and Word files only, so far. Nothing was written.');
    const article = await this.articles.open(full);
    if (existsSync(path.join(article.dir, EXPORT_RECORD))) throw new ImageError(`${path.basename(full)} is itself an exported copy. Export the article it was made from.`);
    if (!(await this.inside(article.dir))) {
      throw new ImageError(`The article is outside the working folder (${this.o.cwd}), so nothing was written. Start Draftsman in the article's folder, or a folder above it, to export it.`);
    }

    const stem = path.basename(full).replace(/\.[^.]+$/, '');
    const folder = path.join(article.dir, `${stem}-export`);
    const made = await this.build(article, stem);
    const replaced = await put(folder, path.basename(full), made.files);
    return {
      path: full,
      folder,
      page: path.join(folder, `${stem}.html`),
      markdown: path.join(folder, `${stem}.md`),
      imageList: path.join(folder, LIST),
      ...made.result,
      replaced,
    };
  }

  private async inside(dir: string): Promise<boolean> {
    const [root, real] = await Promise.all([realpath(this.o.cwd), realpath(dir)]);
    const rel = path.relative(root, real);
    return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  }

  /** Everything the export holds, before any of it is written. */
  private async build(article: Article, stem: string) {
    const files = new Map<string, Buffer>();
    const warnings: string[] = [];
    const notes = ['Links to web pages were not checked. review_article checks them.'];
    const images: ExportedImage[] = [];
    const dataFiles = new Map<string, string>();
    const imagesDir = path.join(article.dir, this.o.imagesFolder);
    const records = await this.records(article, imagesDir);
    const word = article.kind === 'docx' ? { copy: await docxCopy(article.view), files: await wordMediaFiles(imagesDir) } : undefined;

    const doc = parseDoc(article.text);
    if (word) {
      doc.lines = word.copy.lines;
      for (const { what, lines: at } of word.copy.differs) warnings.push(`${what}${at.length ? `: ${at.map((l) => `line ${l}, ${spot(article.text, l)}`).join('; ')}` : ''}.`);
      notes.push('Fonts, colors, highlighting, underlining, small caps, alignment, page breaks, headers and footers stay in the Word file. Check the numbers of its numbered lists: letters become numbers, and a new list always starts at 1.');
    }
    const top = word ? 0 : frontMatter(doc.lines);
    // Front matter isn't part of the page; blank lines in its place keep the line numbers.
    const lines = doc.lines.map((l, i) => (i < top ? '' : l));
    doc.lines.slice(0, top).forEach((l, i) => {
      if (/\.(png|jpe?g|gif|webp|avif|svg)["']?\s*$/i.test(l)) warnings.push(`Line ${i + 1}, in the settings at the top of the article, names a picture (${oneLine(l)}). It isn't in this copy; upload it yourself if the post needs it.`);
    });

    const md = parser();
    const env = {};
    const tokens = md.parse(lines.join('\n'), env);
    const rewriter = new Rewriter(lines);
    const blocks = findBlocks(lines);
    /** What each address in the markdown copy should be, in order, to check it by. */
    const expected: string[] = [];
    const htmlLines = new Map<number, boolean>();
    /** The files on this computer whose pictures are in the article. */
    const used = new Set<string>();
    let first = 0;
    let textSeen = false;

    for (const token of tokens) {
      if (token.map) first = token.map[0];
      if (token.type === 'html_block') {
        const shown = withoutComments(token.content);
        if (shown) htmlLines.set(first + 1, /<img\b|<picture\b|!\[/i.test(shown));
        token.content = shown;
      }
      if (['heading_open', 'bullet_list_open', 'ordered_list_open', 'table_open', 'fence', 'code_block', 'blockquote_open'].includes(token.type) && token.tag !== 'h1') textSeen = true;
      if (token.type !== 'inline') continue;

      const children = token.children ?? [];
      const place = rewriter.locate(token.content, first);
      const alone = children.every((c) => ['image', 'link_open', 'link_close', 'softbreak', 'hardbreak'].includes(c.type) || !c.content.trim());
      if (!alone && tokens[tokens.indexOf(token) - 1]?.tag !== 'h1' && !children.some((c) => c.type === 'image')) textSeen = true;

      let link: Token | undefined;
      let row: Token[] = [];
      for (const [at, child] of children.entries()) {
        const tail = (child.meta as { tail?: Tail } | null)?.tail;
        const offset = tail ? place(tail.from) : undefined;
        const line = offset === undefined ? first + 1 : rewriter.lineAt(offset);
        if (child.type === 'softbreak' || child.type === 'hardbreak') row = [];
        else row.push(child);
        if (child.type === 'html_inline') {
          const shown = /^<br\s*\/?>$/i.test(child.content) ? child.content : withoutComments(child.content);
          if (shown && shown === child.content && !/^<br/i.test(shown)) htmlLines.set(first + 1, (htmlLines.get(first + 1) ?? false) || /<img\b/i.test(shown));
          child.content = shown;
        } else if (child.type === 'link_open') {
          link = child;
          const href = child.attrGet('href') ?? '';
          const words = md.renderer.renderInlineAsText(children.slice(at + 1, children.findIndex((c, i) => i > at && c.type === 'link_close')), md.options, env);
          const moved = await this.moveLink(article, href, line, oneLine(words), dataFiles, files, warnings);
          child.attrSet('href', moved);
          expected.push(moved);
          if (moved !== href && !rewriter.replace(place, tail, token.content, moved, child.attrGet('title'))) warnings.push(unmoved('link', line));
        } else if (child.type === 'link_close') link = undefined;
        else if (child.type === 'image') {
          const src = child.attrGet('src') ?? '';
          const alt = oneLine(md.renderer.renderInlineAsText(child.children ?? [], md.options, env));
          const number = images.length + 1;
          const got = await this.picture(article, imagesDir, records, src, word);
          const prov = got.prov;
          got.from?.forEach((f) => used.add(f));

          // A caption or credit belongs to an image that has its line to itself.
          const rest = children.slice(at + 1);
          const lineEnd = rest.findIndex((c) => c.type === 'softbreak' || c.type === 'hardbreak');
          const lineOnly = [...row, ...(lineEnd < 0 ? rest : rest.slice(0, lineEnd))].every((c) => ['image', 'link_open', 'link_close'].includes(c.type) || !c.content.trim());
          const found = underPicture(lines, blocks, line, prov?.credit);
          const under = lineOnly ? found : { caption: null, credit: null };

          let file: string | null = null;
          if (got.bytes) {
            file = `${PICTURES}/${String(number).padStart(2, '0')}-${fileName(got.name, got.type.ext)}`;
            files.set(file, got.bytes);
          }
          const fromArticle = !prov && isOurWordMedia(src) && madeFromArticle(alt, found.caption, lines);
          const { license, unknown } = fromArticle ? { license: MADE, unknown: undefined } : licenseOf(got, src, found);
          const image: ExportedImage = {
            number,
            line,
            place: placeOf(lines, blocks, line),
            header: !textSeen || prov?.kind === 'cover',
            status: got.status,
            file,
            source: src.startsWith('data:') ? 'written into the article' : isWordMedia(src) ? `inside the Word file, ${src.slice('docx:'.length)}` : src,
            alt,
            caption: under.caption ?? (child.attrGet('title') || null),
            credit: under.credit,
            link: link?.attrGet('href') || null,
            license,
          };
          images.push(image);

          const name = `Image ${number}${alt ? ` ("${short(alt)}")` : ''}, line ${line},`;
          if (got.status === 'missing') warnings.push(`MISSING IMAGE: ${name} isn't in this copy: ${got.why}.`);
          else if (got.status === 'not chosen yet') warnings.push(`MISSING IMAGE: ${name} hasn't been chosen yet; the article has only a placeholder.`);
          else {
            if (got.status === 'on the web') warnings.push(`${name} is on the web, at ${src}, and wasn't downloaded. Add it to the post by that address.`);
            if (unknown) warnings.push(`LICENSE UNKNOWN: ${name} ${unknown} Don't publish it until you know you may.`);
          }
          if (prov?.credit && !article.text.includes(prov.credit)) warnings.push(`MISSING CREDIT: ${name} must be credited, and the article no longer has the credit: ${plain(md, prov.credit).text}`);

          child.meta = { html: pictureHtml(image, got, child.attrGet('title')) };
          const to = file ?? src;
          expected.push(to);
          if (to !== src && !rewriter.replace(place, tail, token.content, to, child.attrGet('title'))) warnings.push(unmoved('image', line));
        }
      }
    }

    for (const [line, picture] of [...htmlLines].sort((a, b) => a[0] - b[0])) {
      warnings.push(
        picture
          ? `MISSING IMAGE: line ${line} has a picture inside HTML. It isn't copied or listed, and the page shows the HTML as text. Write it as a markdown image to include it.`
          : `Line ${line} has HTML. The page shows it as text; the markdown copy has it as you wrote it.`,
      );
    }
    // An image the review sees and the parser doesn't, such as one with a file:// address.
    const seen = (line: number) => images.filter((i) => i.line === line).length;
    const refs = new Map<number, number>();
    for (const { line } of findRefs(lines.join('\n')).images) refs.set(line, (refs.get(line) ?? 0) + 1);
    for (const [line, count] of refs) {
      if (count > seen(line) && !htmlLines.has(line) && !insideHtml(tokens, line)) warnings.push(`MISSING IMAGE: an image on line ${line} can't be read, so it isn't in this copy. Check its address.`);
    }
    if (lines.some((l) => /^ {0,3}\[\^[^\]]+\]:/.test(l))) warnings.push('The article has footnotes. The page shows them as they are typed, like [^1].');

    // The markdown copy, read back to be sure that every address in it is the one meant.
    doc.lines = [...doc.lines.slice(0, top), ...rewriter.result().slice(top)];
    const back = addresses(parser().parse(doc.lines.map((l, i) => (i < top ? '' : l)).join('\n'), {}));
    if (back.join('\n') !== addressesOf(md, expected).join('\n') && !warnings.some((w) => w.includes('in the markdown copy'))) {
      warnings.push('Some addresses in the markdown copy may be wrong. Check its images and links, or use the page instead.');
    }

    for (const c of records.covers) {
      if (!used.has(c)) {
        notes.push(`The cover ${path.relative(article.dir, c).split(path.sep).join('/')} was made for this article but isn't in it, so it isn't in this copy.`);
      }
    }

    const { findings } = await this.o.review(article.path);
    md.renderer.rules.image = (ts, i) => (ts[i]!.meta as { html: string }).html;
    md.renderer.rules.html_block = (ts, i) => (ts[i]!.content ? `<pre>${escapeHtml(ts[i]!.content.trim())}</pre>\n` : '');
    md.renderer.rules.html_inline = (ts, i) => (/^<br\s*\/?>$/i.test(ts[i]!.content) ? '<br>' : escapeHtml(ts[i]!.content));
    const body = md.renderer.render(tokens, md.options, env);
    const title = titleLine(lines.join('\n'))?.title ?? stem;
    files.set(`${stem}.html`, Buffer.from(page(title, body, warnings, findings)));
    files.set(`${stem}.md`, Buffer.from(formatDoc(doc)));
    files.set(LIST, Buffer.from(listText(md, path.basename(article.path), images, warnings, findings, notes)));
    return {
      files,
      result: { images, dataFiles: [...dataFiles.values()], ready: !warnings.length && !findings.length, warnings, findings, notes },
    };
  }

  /** A link's address as seen from the export folder. A table's data file comes along; any other file stays where it is. */
  private async moveLink(article: Article, href: string, line: number, words: string, copied: Map<string, string>, files: Map<string, Buffer>, warnings: string[]): Promise<string> {
    if (!href || hasScheme(href) || /^[#/?]/.test(href) || !localPath(href)) return href;
    const from = path.resolve(article.dir, localPath(href));
    const what = `The link${words ? ` "${short(words)}"` : ''} on line ${line}`;
    if (DATA_FILE.test(from) && !(await locate(from, [this.o.cwd])).problem) {
      let to = copied.get(from);
      if (!to) {
        const bytes = await readArticleFile(from, [this.o.cwd]);
        if (typeof bytes !== 'string') {
          const name = fileName(path.basename(from), path.extname(from).slice(1).toLowerCase());
          to = `${DATA}/${name}`;
          for (let n = 2; files.has(to); n++) to = `${DATA}/${name.replace(/(\.[^.]+)$/, `-${n}$1`)}`;
          files.set(to, bytes);
          copied.set(from, to);
        }
      }
      if (to) {
        warnings.push(`${what} goes to a file, ${to}, that readers can't open yet. Put the file online, then change the link in the post to its address.`);
        return to;
      }
    }
    warnings.push(`${what} goes to ${localPath(href)} on your computer, which readers can't open. Change it to a web address, or take it out.`);
    return `../${href}`;
  }

  /** The provenance of images used from the web, by address, and the covers made for this article. */
  private async records(article: Article, imagesDir: string): Promise<{ web: Map<string, Provenance>; covers: string[] }> {
    const web = new Map<string, Provenance>();
    const covers: string[] = [];
    for (const f of (await readdir(imagesDir).catch(() => [] as string[])).filter((n) => n.endsWith('.provenance.json')).sort()) {
      const p = await provenance(path.join(imagesDir, f));
      if (p?.image?.hotlink) web.set(p.image.hotlink, p);
      if (p?.kind === 'cover' && p.image?.file && p.article?.file === articleRef(article, imagesDir)) {
        const file = path.join(imagesDir, path.basename(p.image.file));
        if (existsSync(file)) covers.push(file);
      }
    }
    return { web, covers };
  }

  private async picture(article: Article, imagesDir: string, records: { web: Map<string, Provenance> }, src: string, word?: { copy: DocxCopy; files: Map<string, string[]> }): Promise<Got> {
    const missing = (why: string): Got => ({ status: 'missing', why });
    if (src === PENDING) return { status: 'not chosen yet' };
    if (isHttp(src)) {
      const prov = records.web.get(src) ?? [...records.web].find(([url]) => parser().normalizeLink(url) === src)?.[1];
      return { status: 'on the web', ...(prov ? { prov } : {}) };
    }
    if (word && isWordMedia(src)) {
      const part = src.slice('docx:'.length);
      // One Draftsman put in is named for its bytes, so it leads back to its file and that file's record.
      const from = sourcesOf(src, word.files);
      let prov: Provenance | undefined;
      for (const f of from) prov ??= await provenance(f.replace(/\.[^./\\]+$/, '') + '.provenance.json');
      const kept = { ...(prov ? { prov } : {}), from };
      const bytes = await word.copy.picture(src).catch(() => undefined);
      if (!bytes) return { ...missing(`the Word file refers to ${part}, which isn't in it or can't be read`), ...kept };
      const type = pictureType(bytes);
      if (!type) return { ...missing(`${part} in the Word file isn't a PNG, JPEG, GIF, WebP, AVIF or SVG picture`), ...kept };
      return { status: 'copied', bytes, type, name: path.basename(from[0] ?? part), ours: from.length > 0, ...kept };
    }
    const data = /^data:image\/[a-z+.-]+;base64,(.*)$/is.exec(src);
    if (data) {
      const bytes = Buffer.from(decodeURIComponent(data[1]!), 'base64');
      const type = pictureType(bytes);
      return type ? { status: 'copied', bytes, type, name: 'image', ours: false } : missing('the picture written into the article can\'t be read');
    }
    if (!src || hasScheme(src)) return missing(src ? `its address, ${short(src)}, isn't one a copy can be made from` : 'it has no address');
    const file = path.resolve(article.dir, localPath(src));
    const shown = path.relative(article.dir, file).split(path.sep).join('/');
    const bytes = await readArticleFile(file, [article.dir, this.o.cwd]);
    if (bytes === 'outside') return missing(`${shown} ${PROBLEM.outside}`);
    const prov = await provenance(file.replace(/\.[^./\\]+$/, '') + '.provenance.json');
    const kept = { ...(prov ? { prov } : {}), from: [file] };
    if (bytes === 'missing') return { ...missing(`there is no file ${shown}`), ...kept };
    if (bytes === 'large') return { ...missing(`${shown} ${PROBLEM.large}`), ...kept };
    const type = pictureType(bytes);
    if (!type) return { ...missing(`${shown} isn't a PNG, JPEG, GIF, WebP, AVIF or SVG picture`), ...kept };
    return { status: 'copied', bytes, type, name: path.basename(file), ours: file.startsWith(imagesDir + path.sep), own: await saidOwn(file), ...kept };
  }
}

/** own: its sidecar says it is the user's own work. from: the files on this computer it is. */
type Got = { prov?: Provenance; why?: string; own?: boolean; from?: string[] } & (
  | { status: 'copied'; bytes: Buffer; type: { ext: string; mime: string }; name: string; ours: boolean }
  | { status: 'on the web' | 'missing' | 'not chosen yet'; bytes?: undefined }
);

const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const unmoved = (what: string, line: number) => `The address of the ${what} on line ${line} couldn't be changed in the markdown copy, so it's wrong there. The page has it right.`;
const withoutComments = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').trim();

const insideHtml = (tokens: Token[], line: number) => tokens.some((t) => t.type === 'html_block' && t.map && t.map[0] < line && line <= t.map[1]);

async function provenance(file: string): Promise<Provenance | undefined> {
  try {
    const p: unknown = JSON.parse(await readFile(file, 'utf8'));
    return p && typeof p === 'object' ? p : undefined;
  } catch {
    return undefined;
  }
}

/** Every link's and image's address, in order. */
function addresses(tokens: Token[]): string[] {
  return tokens.flatMap((t) => (t.children ?? []).flatMap((c) => (c.type === 'image' ? [c.attrGet('src') ?? ''] : c.type === 'link_open' ? [c.attrGet('href') ?? ''] : [])));
}
const addressesOf = (md: Parser, urls: string[]) => urls.map((u) => md.normalizeLink(u));

const MADE = 'made by Draftsman from the article';

/** What is known of an image's license, and why it counts as unknown when it does. */
function licenseOf(got: Got, src: string, under: UnderPicture): { license: string; unknown?: string } {
  const p = got.prov;
  if (got.status === 'missing' || got.status === 'not chosen yet') return { license: 'no picture' };
  const problem = sourceProblem({ record: p, under, own: got.own ?? false, bytes: got.bytes });
  if (!p && !problem) return { license: got.own || under.own ? LICENSES['own']!.name : 'not recorded; see its credit' };
  if (!p) return { license: 'UNKNOWN: no record', unknown: `has no record of where it came from${isHttp(src) || src.startsWith('data:') || isWordMedia(src) ? '' : ' beside its file'}, so its license isn't known.` };
  if (problem === 'other-file') {
    return { license: 'UNKNOWN: the file changed since its record was made', unknown: 'isn\'t the file its record describes, so its license isn\'t known.' };
  }
  if (p.kind === 'cover' && p.photo) return { license: `made by Draftsman, with a photo under ${p.photo.license?.name ?? 'a license that passed the check'}` };
  if (p.kind && p.kind !== 'image') return { license: MADE };
  const name = [p.license?.name, p.license?.version].filter(Boolean).join(' ');
  if (p.license?.pass !== true || p.license.id === 'unknown' || !name) return { license: 'UNKNOWN', unknown: 'was placed with its license unknown.' };
  return { license: name };
}

/** Where a line is, in the words a reader sees: without markdown's backslashes. */
const spot = (text: string, line: number) => where(text, line).replace(/\\(?=[^\w\s])/g, '');

/** An image's place, by the heading above it and the words just before it. */
function placeOf(lines: string[], blocks: [number, number][], line: number): string {
  const at = blocks.findIndex(([s, e]) => s <= line - 1 && line - 1 <= e);
  const before = blocks.slice(0, Math.max(at, 0)).findLast(([s]) => !/^\s*(?:\[?!\[|<!--)/.test(lines[s]!));
  if (!before) return 'at the very top';
  const said = spot(lines.join('\n'), before[1] + 1);
  return said.startsWith('the heading') ? `after ${said}` : said.replace(', at "', ', after "');
}

function pictureHtml(image: ExportedImage, got: Got, title: string | null): string {
  const alt = escapeHtml(image.alt);
  if (got.bytes) return `<img src="data:${got.type.mime};base64,${got.bytes.toString('base64')}" alt="${alt}"${title ? ` title="${escapeHtml(title)}"` : ''}>`;
  const gap = image.status === 'on the web' ? `IMAGE ${image.number} GOES HERE, FROM ${escapeHtml(image.source)}` : `MISSING IMAGE ${image.number}`;
  return `<strong class="draftsman-gap">[${gap}${alt ? `: ${alt}` : ''}]</strong>`;
}

const findingText = (f: Finding) => `Line ${f.line}: ${f.message}`;

function page(title: string, body: string, warnings: string[], findings: Finding[]): string {
  const items = [...warnings, ...findings.map(findingText)];
  const box = items.length
    ? `<aside class="draftsman-warnings"><p><strong>Not ready to publish. This box isn't part of the article.</strong></p><ul>${items.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul></aside>\n`
    : '';
  return (
    '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n' +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">\n` +
    `<title>${escapeHtml(title)}</title>\n<style>${PAGE_STYLE}</style>\n</head>\n<body>\n${box}<article>\n${body}</article>\n</body>\n</html>\n`
  );
}

function listText(md: Parser, name: string, images: ExportedImage[], warnings: string[], findings: Finding[], notes: string[]): string {
  const out = [`Images in ${name}, in the order they appear.`, ''];
  if (!images.length) out.push('The article has no images.', '');
  for (const i of images) {
    const file = i.file ?? { 'on the web': `on the web: ${i.source}`, missing: `MISSING: ${i.source || 'no address'}`, 'not chosen yet': 'MISSING: not chosen yet', copied: '' }[i.status];
    out.push(`${i.number}. ${file}`, `   Goes: ${i.header ? 'header image, ' : ''}${i.place}`, `   Alt text: ${i.alt || 'NONE'}`);
    if (i.caption) out.push(`   Caption: ${plain(md, i.caption).text}`);
    if (i.credit) {
      const { text, links } = plain(md, i.credit);
      out.push(`   Credit: ${text}`, ...links.map((l) => `     ${l.text} links to ${l.url}`));
    }
    if (i.link) out.push(`   The image links to: ${i.link}`);
    out.push(`   License: ${i.license}`, '');
  }
  const items = [...warnings, ...findings.map(findingText)];
  if (items.length) out.push('BEFORE YOU PUBLISH', '', ...items.map((w) => `- ${oneLine(w)}`), '');
  out.push(...notes.map((n) => `Note: ${n}`), '');
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// Writing the folder

const HEX = /^[0-9a-f]{64}$/;
/** A file the export could have written: in its folder or one of its two subfolders. */
const OWN = /^(?:(?:images|files)\/)?[^/\\]+$/;

/**
 * Writes the export's files, replacing those an earlier export of the same
 * article wrote. A file it didn't write, or one changed since, is never
 * touched: then nothing is written at all. Returns whether one was replaced.
 */
async function put(folder: string, article: string, files: Map<string, Buffer>): Promise<boolean> {
  const name = path.basename(folder);
  const recordFile = path.join(folder, EXPORT_RECORD);
  for (const dir of [folder, path.join(folder, PICTURES), path.join(folder, DATA)]) {
    const s = await lstat(dir).catch(() => undefined);
    if (s && !s.isDirectory()) throw new ImageError(`${path.relative(path.dirname(folder), dir)} is there already and isn't an ordinary folder, so nothing was written.`);
  }

  const old = new Map<string, string>();
  const recorded = await lstat(recordFile).catch(() => undefined);
  if (recorded) {
    const text = recorded.isFile() ? await readFile(recordFile, 'utf8') : '';
    let record: { article?: unknown; files?: unknown } | null;
    try {
      record = JSON.parse(text) as { article?: unknown; files?: unknown } | null;
    } catch {
      record = null; // refused just below
    }
    const listed = record?.files && typeof record.files === 'object' ? Object.entries(record.files) : undefined;
    if (!listed?.every(([f, h]) => OWN.test(f) && !/(^|\/)\.\.?$/.test(f) && typeof h === 'string' && HEX.test(h))) {
      throw new ImageError(`${name}/${EXPORT_RECORD} can't be read, so it isn't known which files there are the export's. Move or delete the folder ${name}, then export again.`);
    }
    if (record!.article !== article) throw new ImageError(`The folder ${name} holds the export of ${String(record!.article)}, so nothing was written. Move or rename it, then export again.`);
    for (const [f, h] of listed) old.set(f, h as string);
  }

  const inTheWay: string[] = [];
  const there: string[] = [];
  for (const f of new Set([...old.keys(), ...files.keys()])) {
    const s = await lstat(path.join(folder, f)).catch(() => undefined);
    if (!s) continue;
    if (s.isFile() && old.get(f) === sha(await readFile(path.join(folder, f)))) there.push(f);
    else inTheWay.push(f);
  }
  if (inTheWay.length) {
    throw new ImageError(
      `Nothing was written: ${inTheWay.map((f) => `${name}/${f}`).join(', ')} ${inTheWay.length === 1 ? 'wasn\'t made by the export, or was changed since. Move or delete it' : 'weren\'t made by the export, or were changed since. Move or delete them'}, then export again.`,
    );
  }

  await makeFolder(folder);
  const written: string[] = [recordFile];
  try {
    for (const f of there) await rm(path.join(folder, f));
    // The record goes first and each file goes in whole, so if this is stopped the next export knows what it may replace.
    const record = { about: 'Written by Draftsman’s export_article. It says which files here a new export may replace.', article, files: Object.fromEntries([...files].map(([f, b]) => [f, sha(b)])) };
    await replaceFile(recordFile, JSON.stringify(record, null, 2) + '\n');
    for (const [f, bytes] of files) {
      const file = path.join(folder, f);
      await makeFolder(path.dirname(file));
      await replaceFile(file, bytes);
      written.push(file);
    }
  } catch (e) {
    // Half an export would pass for a whole one, and with no record the next run would refuse to replace it.
    await Promise.all(written.map((f) => rm(f, { force: true })));
    throw e;
  } finally {
    // A subfolder the new export has no use for; one with other files in it stays.
    for (const dir of [PICTURES, DATA]) await rmdir(path.join(folder, dir)).catch(() => undefined);
  }
  return old.size > 0;
}

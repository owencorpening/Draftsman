// review_article: the pre-publish review. It lists what's left before an
// article is ready, each with the tool that fixes it, and changes nothing.
//
// It reuses the other jobs' own logic: findSlots for placeholders, findTables
// for tables, renumberFigures for figure numbers, and quoteMismatch (the
// render_pullquote matching rules) for pull quotes. Bullet lists aren't judged
// here, since that needs the AI; the review skill does it.

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { locate, PROBLEM, readArticleFile } from './article-files.js';
import { articleRef, Articles } from './articles.js';
import { CAPTION, captionsOf, renumberFigures } from './figures.js';
import { NetworkError, type Http } from './http.js';
import { findBlocks, findFences, maskInlineCode, parseDoc } from './markdown.js';
import { saidOwn, sidecarOf, sourceProblem, underPicture } from './picture-source.js';
import { quoteMismatch } from './quotes.js';
import { findSlots } from './slots.js';
import { findTables } from './tables.js';
import { OBJECT_PREFIX } from './formats/index.js';
import { pictureIndex, type PictureRecord } from './gdoc-pictures.js';
import { isOurWordMedia, isWordMedia, sourcesOf, wordMediaFiles } from './word-media.js';

export const FINDING_KINDS = [
  'placeholder',
  'image-missing',
  'provenance-missing',
  'alt-missing',
  'credit-missing',
  'credit-orphaned',
  'license-unknown',
  'source-unknown',
  'table-not-figure',
  'figure-order',
  'figure-duplicate',
  'figure-unnumbered',
  'figure-reference',
  'figure-caption-missing',
  'pullquote-changed',
  'link-missing-file',
  'link-dead',
  'link-unchecked',
] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

/** The tool that fixes a finding; null when it's the user's call (a link that couldn't be checked). */
export type FixTool = 'place_image' | 'render_table' | 'render_pullquote' | 'render_cover' | 'renumber_figures' | 'apply_change' | null;

export interface Finding {
  line: number;
  kind: FindingKind;
  message: string;
  fix: FixTool;
}

/** Something worth offering that doesn't keep an article from being ready. */
export interface Suggestion {
  line: number;
  message: string;
  fix: 'set_table_source';
}

export interface ReviewResult {
  path: string;
  checkLinks: boolean;
  findings: Finding[];
  /** Not in findings or counts: an article with only suggestions is ready. */
  suggestions: Suggestion[];
  /** How many of each kind, for a quick read. */
  counts: Partial<Record<FindingKind, number>>;
  /** http(s) addresses checked this run. */
  linksChecked: number;
  /**
   * Credit links not checked: the links in a placed image's credit, which
   * Draftsman wrote from the image source's own answer (its provenance). Image
   * sites often refuse automated requests (Pixabay answers 403), and the
   * addresses came from the source itself, so checking them adds nothing.
   */
  creditLinksSkipped: number;
  /** Links not checked because time ran out; absent when there are none. Reviewing the article again checks them. */
  linksLeft?: number;
}

/** Link checks: at most this many at once, this many of them at one site, each given this long. */
export const LINK_CONCURRENCY = 16;
export const LINKS_PER_SITE = 3;
export const LINK_TIMEOUT_MS = 5_000;
/** No new check starts after this long, so the answer comes before an AI app stops waiting (a minute, for many). The next call checks the rest. */
export const LINK_TIME_MS = 30_000;
/** A site that fails to answer this many times, and never answers, isn't asked again. */
const SITE_TRIES = 3;
/** How long what the links answered is kept, for the call that goes on from a review that didn't give everything. */
const KEEP_LINKS_MS = 10 * 60_000;

export interface ReviewOptions {
  cwd: string;
  /** Opens articles; the server shares one between its jobs. */
  articles?: Articles;
  imagesFolder: string;
  http: Http;
  /** When link checks stop; LINK_TIME_MS by default. */
  linkTimeMs?: number;
}

interface Provenance {
  kind?: 'table' | 'pullquote' | 'blockquote' | 'cover';
  image?: { file?: string; hotlink?: string; alt?: string; sha256?: string };
  credit?: string;
  /** The article the image was placed in: a path relative to the images folder, or a Doc's link. */
  article?: { file?: string };
  quote?: string;
  source?: { name?: string };
  /** Whose data a table figure shows, or that the user wants no source line. */
  dataSource?: { none?: boolean } | null;
  license?: { id?: string | null; unknown?: { placedAt?: string } };
}

/** A markdown image or link in the article, outside code. */
interface Ref {
  line: number;
  text: string;
  url: string;
}

/** An image, with the columns of its line it stands in. */
export interface ImageRef extends Ref {
  start: number;
  end: number;
}

const LINK_TARGET = String.raw`\(\s*(<[^>\n]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)`;
const IMAGE = new RegExp(String.raw`!\[((?:\\.|[^\]\\])*)\]` + LINK_TARGET, 'g');
const LINK = new RegExp(String.raw`(?<!!)\[((?:\\.|[^\]\\])*)\]` + LINK_TARGET, 'g');
const AUTOLINK = /<(https?:\/\/[^>\s]+)>/g;
const DEFINITION = /^ {0,3}\[([^\]]+)\]:\s*(<[^>\n]*>|\S+)/;

const unwrap = (url: string) => (url.startsWith('<') && url.endsWith('>') ? url.slice(1, -1) : url);
const unescapeText = (s: string) => s.replace(/\\(.)/g, '$1');
const isHttp = (url: string) => /^https?:\/\//i.test(url);
const hasScheme = (url: string) => /^[a-z][a-z0-9+.-]*:/i.test(url);

/** The file a relative link points at: query and fragment dropped, %-escapes decoded. */
export function localPath(url: string): string {
  const bare = url.replace(/[?#].*$/, '');
  try {
    return decodeURIComponent(bare);
  } catch {
    return bare;
  }
}

/** Images and links, outside fenced and inline code. Images are masked before links are read, so a linked image yields both. */
export function findRefs(text: string): { images: ImageRef[]; links: Ref[] } {
  const { lines } = parseDoc(text);
  const { fenceOf } = findFences(lines);
  const images: ImageRef[] = [];
  const links: Ref[] = [];
  lines.forEach((raw, i) => {
    if (fenceOf[i]) return;
    let line = maskInlineCode(raw);
    for (const m of line.matchAll(IMAGE)) images.push({ line: i + 1, text: unescapeText(m[1]!), url: unwrap(m[2]!), start: m.index, end: m.index + m[0].length });
    line = line.replace(IMAGE, (m) => ' '.repeat(m.length));
    for (const m of line.matchAll(LINK)) links.push({ line: i + 1, text: unescapeText(m[1]!).trim(), url: unwrap(m[2]!) });
    for (const m of line.matchAll(AUTOLINK)) links.push({ line: i + 1, text: m[1]!, url: m[1]! });
    const def = DEFINITION.exec(line);
    if (def && !def[1]!.startsWith('^')) links.push({ line: i + 1, text: def[1]!, url: unwrap(def[2]!) });
  });
  return { images, links };
}

/** What a link check found: alive, dead, or no clear answer. answered: whether the site itself said so. */
export type LinkState = { state: 'ok'; answered: true } | { state: 'dead' | 'unchecked'; why: string; answered: boolean };

/** HEAD, then GET when HEAD answers 405. 404, 410 and a host that doesn't resolve are dead; anything unclear is "couldn't check". */
export async function checkLink(http: Http, url: string, timeoutMs = LINK_TIMEOUT_MS): Promise<LinkState> {
  try {
    let res = await http(url, { method: 'HEAD', headers: {}, timeoutMs });
    if (res.status === 405) res = await http(url, { method: 'GET', headers: {}, timeoutMs });
    if (res.status >= 200 && res.status < 400) return { state: 'ok', answered: true };
    if (res.status === 404 || res.status === 410) return { state: 'dead', why: `answers ${res.status}`, answered: true };
    return { state: 'unchecked', why: `answers ${res.status}`, answered: true };
  } catch (e) {
    if (e instanceof NetworkError && e.kind === 'dns') return { state: 'dead', why: e.message, answered: false };
    return { state: 'unchecked', why: (e as Error).message, answered: false };
  }
}

const siteOf = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/**
 * Checks each address, many sites at once but only a few links at any one. A
 * site that doesn't answer, or asks for fewer requests, isn't asked about the
 * rest of its links. Stops after `timeMs`: an address with no state wasn't checked.
 */
export async function askLinks(http: Http, urls: string[], timeMs = LINK_TIME_MS): Promise<Map<string, LinkState>> {
  interface Site {
    waiting: string[];
    asking: number;
    answered: boolean;
    failed: number;
    /** What to say of the rest of its links, once it isn't asked any more. */
    rest?: LinkState;
  }
  const sites = new Map<string, Site>();
  for (const url of urls) {
    const site = sites.get(siteOf(url)) ?? { waiting: [], asking: 0, answered: false, failed: 0 };
    site.waiting.push(url);
    sites.set(siteOf(url), site);
  }
  const states = new Map<string, LinkState>();
  const end = performance.now() + timeMs;

  const ask = async (site: Site, url: string) => {
    const s = await checkLink(http, url);
    states.set(url, s);
    if (s.answered) site.answered = true;
    else site.failed++;
    if (s.state === 'unchecked' && s.answered && s.why === 'answers 429') site.rest = { state: 'unchecked', why: 'its site asked for fewer requests (429)', answered: true };
    else if (!site.answered && site.failed >= SITE_TRIES) site.rest = s.state === 'dead' ? s : { state: 'unchecked', why: 'its site didn’t answer for other links', answered: false };
  };

  await new Promise<void>((done) => {
    let asking = 0;
    const next = () => {
      // One link of each site in turn, so a site with hundreds doesn't hold up the others.
      for (let found = true; found; ) {
        found = false;
        for (const site of sites.values()) {
          if (site.rest) {
            for (const url of site.waiting.splice(0)) states.set(url, site.rest);
            continue;
          }
          if (!site.waiting.length || site.asking >= LINKS_PER_SITE || asking >= LINK_CONCURRENCY || performance.now() >= end) continue;
          found = true;
          asking++;
          site.asking++;
          void ask(site, site.waiting.shift()!).then(() => {
            asking--;
            site.asking--;
            next();
          });
        }
      }
      if (!asking) done();
    };
    next();
  });
  return states;
}

/** A line under a figure that says whose data it is, in the writer's own words too. */
const NAMES_SOURCE = /^\s*[*_]*\s*(?:sources?|data|credit|courtesy)\b/i;

const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Which tool remakes an image, from its provenance, else from the name Draftsman gave the file. */
function remakeTool(file: string, prov: Provenance | undefined): FixTool {
  if (prov?.kind === 'table' || (!prov && /-table(-\d+)?\.png$/i.test(file))) return 'render_table';
  if (prov?.kind === 'pullquote' || prov?.kind === 'blockquote' || (!prov && /-pullquote(-\d+)?\.png$/i.test(file))) return 'render_pullquote';
  if (prov?.kind === 'cover' || (!prov && /-cover(-\d+)?\.png$/i.test(file))) return 'render_cover';
  return 'place_image';
}

/**
 * Whether a picture Draftsman put in a Word file, whose record is gone, is a table figure, a pull quote
 * or a cover: it has a figure caption, or its alt text begins with the title, is words of the article, or is
 * a quote with who said it (a styled blockquote, whose words are no longer in the text).
 */
export function madeFromArticle(alt: string, caption: string | null, lines: string[]): boolean {
  if (caption !== null && CAPTION.test(caption)) return true;
  const title = lines.map((l) => /^#\s+(.+?)\s*#*$/.exec(l)?.[1]).find(Boolean);
  if (title && alt.startsWith(title)) return true;
  const quote = alt.replace(/ \u2014 [^\u2014]*$/, '');
  if (quote.split(/\s+/).length < 5) return false;
  const text = lines.filter((l) => !l.includes('![')).join('\n');
  return quote !== alt || quoteMismatch(text, quote) === undefined;
}

/** Whether a picture is one an article would number: on a line of its own, and not a cover, a pull quote or a table (which has its own finding). */
function canBeFigure(img: ImageRef, prov: Provenance | undefined, lines: string[]): boolean {
  if (prov?.kind && ['table', 'pullquote', 'blockquote', 'cover'].includes(prov.kind)) return false;
  if (!prov && !isHttp(img.url) && ['render_cover', 'render_pullquote', 'render_table'].includes(remakeTool(localPath(img.url), undefined)!)) return false;
  return !isText(lines[img.line - 1]!);
}

/** Whether a line has words of the article's text on it: not blank, a heading, or pictures alone. */
function isText(line: string): boolean {
  if (/^ {0,3}#{1,6}(\s|$)/.test(line)) return false;
  return /[\p{L}\p{N}]/u.test(line.replace(IMAGE, '').replace(LINK, (m, words: string) => (words.trim() ? m : '')));
}

export class Review {
  /** What each article's links answered last, by its path. */
  private readonly linkStates = new Map<string, { at: number; left: number; states: Map<string, LinkState> }>();

  constructor(private readonly o: ReviewOptions) {}

  /**
   * `goOn`: this asks for a later part of a review already given, so links
   * checked for it aren't checked again. Nor are they after a review whose
   * time ran out, which checks the rest instead.
   */
  async review(args: { path: string; checkLinks?: boolean; goOn?: boolean }): Promise<ReviewResult> {
    const article = await (this.o.articles ?? new Articles(this.o.cwd)).open(args.path);
    const full = article.path;
    const { text } = article;
    const checkLinks = args.checkLinks ?? true;
    const dir = article.dir;
    const imagesDir = path.join(dir, this.o.imagesFolder);
    const { lines } = parseDoc(text);
    const findings: Finding[] = [];
    const suggestions: Suggestion[] = [];
    const add = (line: number, kind: FindingKind, message: string, fix: FixTool) => findings.push({ line, kind, message, fix });

    // Image placeholders.
    for (const s of findSlots(text)) add(s.line, 'placeholder', `Image spot "${short(s.description)}" is still a placeholder.`, 'place_image');

    // Provenance files in the images folder, for hotlinked images (which have no file to sit beside).
    const byHotlink = new Map<string, Provenance>();
    // And the credits Draftsman wrote into this article, to find one left behind by its picture.
    const ourCredits = new Set<string>();
    const ref = articleRef(article, imagesDir);
    const provFiles = existsSync(imagesDir) ? (await readdir(imagesDir)).filter((f) => f.endsWith('.provenance.json')) : [];
    for (const f of provFiles) {
      const prov = await readProvenance(path.join(imagesDir, f));
      if (prov?.image?.hotlink) byHotlink.set(prov.image.hotlink, prov);
      if (prov?.credit && (!prov.article?.file || prov.article.file === ref)) ourCredits.add(prov.credit);
    }

    // Placed images, table figures and pull-quote images.
    const { images, links } = findRefs(text);
    const blocks = findBlocks(lines);
    let media: Map<string, string[]> | undefined;
    // Pictures that would have a figure number if the article numbers its pictures.
    const figures: number[] = [];
    let traced: Map<string, PictureRecord> | undefined;
    // Links in the credits of images Draftsman placed, whose credit is still in the article.
    const creditLinks = new Set<string>();
    // The line of each picture still in the article, by the credit its provenance records.
    const creditedAt = new Map<string, number[]>();
    for (const img of images) {
      if (img.url.startsWith('draftsman:')) continue; // a placeholder, reported above
      // A picture in a Google Doc takes alt text only by hand: an edit to its markdown would put it in again, still without.
      const inDoc = article.kind === 'gdoc' && img.url.startsWith(OBJECT_PREFIX);
      if (!img.text.trim() && !inDoc) add(img.line, 'alt-missing', `An image (${short(img.url, 50)}) has no alt text.`, 'apply_change');

      let prov: Provenance | undefined;
      /** Its file, when it is one on this computer that the article links to. */
      let local: string | undefined;
      /** Its source isn't asked about: the finding for its lost record is made below, or it has no source to find. */
      let reported = false;
      const under = underPicture(lines, blocks, img.line);
      /** In a Word file, the records of the other image files with the same bytes: the picture may be any of them. */
      let twins: Provenance[] = [];
      if (isHttp(img.url)) {
        prov = byHotlink.get(img.url);
      } else if (isWordMedia(img.url)) {
        // A picture inside a Word file: the file can't be missing, but one Draftsman put in still has its provenance.
        media ??= await wordMediaFiles(imagesDir);
        const provs: Provenance[] = [];
        for (const file of sourcesOf(img.url, media)) {
          const provFile = file.replace(/\.[^./\\]+$/, '') + '.provenance.json';
          const p = existsSync(provFile) ? await readProvenance(provFile) : undefined;
          if (p) provs.push(p);
        }
        prov = provs[0];
        if (prov && provs.some((p) => p.dataSource?.none)) prov = { ...prov, dataSource: { none: true } };
        twins = provs.slice(1);
        // Files with the same bytes share one picture name: the picture may be any of them, so it accounts for each one's credit.
        for (const p of twins) if (p.credit) creditedAt.set(p.credit, [...(creditedAt.get(p.credit) ?? []), img.line]);
      } else if (article.kind === 'gdoc' && img.url.startsWith(OBJECT_PREFIX)) {
        // A picture in a Google Doc: one Draftsman put in is traced by the ID Google gave it.
        traced ??= await pictureIndex(dir);
        const record = traced.get(img.url.slice(OBJECT_PREFIX.length));
        prov = record ? await readProvenance(record.provenance) : undefined;
        if (!img.text.trim()) {
          const alt = prov?.image?.alt?.trim();
          add(
            img.line,
            'alt-missing',
            // Its ID means nothing to the user; where says which picture it is.
            `A picture in the Doc has no alt text. Google Docs doesn't take alt text from Draftsman, so add it by hand ` +
              `in Docs: right-click the picture and choose Alt text${alt ? `, then paste: "${alt}"` : ''}.`,
            null,
          );
        }
      } else if (!hasScheme(img.url)) {
        const file = path.resolve(dir, localPath(img.url));
        const ours = file.startsWith(imagesDir + path.sep);
        const provFile = file.replace(/\.[^./\\]+$/, '') + '.provenance.json';
        const { problem: why } = await locate(file, [dir, this.o.cwd]);
        prov = why !== 'outside' && existsSync(provFile) ? await readProvenance(provFile) : undefined;
        if (why === 'outside' || why === 'large') {
          add(img.line, 'image-missing', `The image file ${short(path.relative(dir, file), 50)} ${PROBLEM[why]}.`, null);
          reported = true;
        } else if (why) {
          add(img.line, 'image-missing', `The image file ${short(path.relative(dir, file), 50)} is missing.`, ours ? remakeTool(file, prov) : 'apply_change');
        }
        if (why !== 'outside' && why !== 'large') local = file;
        // One Draftsman made, or one with a credit that isn't the user's own: its record is lost.
        if (!reported && ours && !prov && (remakeTool(file, undefined) !== 'place_image' || (under.credited && !under.own)) && !(await saidOwn(file))) {
          reported = true;
          add(img.line, 'provenance-missing', `${short(path.relative(dir, file), 50)} has no provenance file beside it.`, remakeTool(file, undefined));
        }
      } else if (!/^data:/i.test(img.url)) reported = true; // an address no copy can be made from

      const fromArticle = !prov && isOurWordMedia(img.url) && madeFromArticle(img.text, under.caption, lines);
      const there = local === undefined || existsSync(local);
      if (!reported && there) {
        const bytes = local ? await readArticleFile(local, [dir, this.o.cwd]) : undefined;
        const problem = sourceProblem({ record: prov, under, own: local ? await saidOwn(local) : false, bytes: typeof bytes === 'string' ? undefined : bytes });
        if (problem && !fromArticle) {
          const name = img.text.trim() ? `"${short(img.text.trim(), 60)}"` : local ? short(path.relative(dir, local), 50) : isHttp(img.url) ? short(img.url, 50) : 'with no alt text';
          add(
            img.line,
            'source-unknown',
            problem === 'other-file'
              ? `The picture ${name} isn't the file its record describes, so where it came from isn't known. Place it again, or put the recorded file back.`
              : `The picture ${name} has no credit${isOurWordMedia(img.url) ? ', and its record is gone from the images folder' : ', and there is no record of where it came from'}. ` +
                  'If it\'s yours, say so in a line below it, such as "Photo by the author"' +
                  (local ? `, or, to show no credit, save {"license": "own"} as ${path.basename(sidecarOf(local))} beside it` : '') +
                  '. If it isn\'t, find out who made it and whether you may use it, then credit them, or replace it.',
            problem === 'other-file' ? remakeTool(local!, prov) : 'apply_change',
          );
        }
      }
      // A cover or a pull quote whose record is gone isn't one the article would number.
      const unnumbered = fromArticle && !(under.caption !== null && CAPTION.test(under.caption));
      if (!unnumbered && [prov, ...twins].every((p) => canBeFigure(img, p, lines))) figures.push(img.line);
      if (!prov) continue;

      // Placed on the user's say-so with its license unknown: listed every time, until it is placed again with a real license.
      if (prov.license?.id === 'unknown') {
        const when = prov.license.unknown?.placedAt?.slice(0, 10);
        add(
          img.line,
          'license-unknown',
          `${short(prov.image?.file ?? img.url, 50)} was placed with its license unknown${when ? ` on ${when}` : ''}, on your say-so. ` +
            'Find its real license, put it in the image’s sidecar and place it again, or replace the image.',
          null,
        );
      }

      if (prov.credit && !text.includes(prov.credit)) {
        add(img.line, 'credit-missing', `The credit ${prov.source?.name ? `${prov.source.name} requires` : 'recorded for this image'} is missing: "${short(prov.credit, 70)}".`, 'apply_change');
      } else if (prov.credit) {
        for (const l of findRefs(prov.credit).links) if (isHttp(l.url)) creditLinks.add(l.url);
      }
      if (prov.credit) creditedAt.set(prov.credit, [...(creditedAt.get(prov.credit) ?? []), img.line]);
      if (prov.kind === 'table') {
        // The caption is the next block after the image's block.
        const at = blocks.findIndex(([s, e]) => s <= img.line - 1 && img.line - 1 <= e);
        const next = blocks[at + 1];
        if (!next || !CAPTION.test(lines[next[0]]!)) add(img.line, 'figure-caption-missing', 'This table figure has no "Figure N." caption below it.', 'apply_change');
        const captioned = !!next && CAPTION.test(lines[next[0]]!);
        const under = [...(captioned ? lines.slice(next[0] + 1, next[1] + 1) : []), lines[blocks[at + (captioned ? 2 : 1)]?.[0] ?? -1] ?? ''];
        if (!prov.dataSource?.none && !under.some((l) => NAMES_SOURCE.test(l))) {
          suggestions.push({ line: img.line, message: 'This table figure doesn’t say where its numbers come from. You can add a source under its caption, or say that it needs none.', fix: 'set_table_source' });
        }
      }
      if (prov.kind === 'pullquote' && prov.quote) {
        const why = quoteMismatch(text, prov.quote);
        if (why) add(img.line, 'pullquote-changed', `This pull quote is no longer word for word in the article. ${why}`, 'render_pullquote');
      }
    }

    // Some pictures numbered and others not. An article that numbers none is left alone.
    const captioned = captionsOf(lines, images.map((i) => i.line));
    if (captioned.size) {
      const top = lines[0]?.trim() === '---' ? lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l)) : -1;
      const textStart = lines.findIndex((l, i) => i > top && isText(l));
      for (const line of new Set(figures)) {
        // One above the article's first paragraph is its cover or header picture.
        if (captioned.has(line) || line - 1 < textStart || findings.some((f) => f.line === line && f.kind === 'figure-caption-missing')) continue;
        add(line, 'figure-caption-missing', 'This picture has no "Figure N." caption, and other pictures in the article have one.', 'apply_change');
      }
    }

    // Credits left behind: a credit line Draftsman wrote here for more pictures than are still here. Each
    // picture claims the first copy of its credit below it; a copy no picture claims is left over.
    for (const credit of ourCredits) {
      const copies = lines.flatMap((l, i) => (l.includes(credit) ? [i + 1] : []));
      const pictures = creditedAt.get(credit) ?? [];
      if (copies.length <= pictures.length) continue;
      const claimed = new Set<number>();
      for (const at of pictures) {
        const copy = copies.find((c) => c >= at && !claimed.has(c)) ?? copies.find((c) => !claimed.has(c));
        if (copy !== undefined) claimed.add(copy);
      }
      for (const line of copies.filter((c) => !claimed.has(c))) {
        add(line, 'credit-orphaned', `This credit has no picture any more: "${short(credit, 70)}". Its picture was taken out; delete the credit, or put the picture back.`, 'apply_change');
      }
      // Draftsman wrote it, so its links aren't checked either (image sites refuse bots).
      for (const l of findRefs(credit).links) if (isHttp(l.url)) creditLinks.add(l.url);
    }

    // Tables not yet figures.
    for (const t of findTables(text)) add(t.startLine, 'table-not-figure', `A table (${t.header.length} columns, ${t.rows.length} rows) isn't a figure yet.`, 'render_table');

    // Figure numbers, from renumber_figures' own reading.
    const numbered = renumberFigures(text);
    const count = new Map<string, number>();
    for (const f of numbered.figures) count.set(f.from, (count.get(f.from) ?? 0) + 1);
    for (const f of numbered.figures) {
      if (f.from === '?') add(f.line, 'figure-unnumbered', `This caption is still "Figure ?"; it should be Figure ${f.to}.`, 'renumber_figures');
      else if ((count.get(f.from) ?? 0) > 1) add(f.line, 'figure-duplicate', `Two or more captions are numbered ${f.from}.`, 'renumber_figures');
      else if (Number(f.from) !== f.to) add(f.line, 'figure-order', `Figure ${f.from} is figure ${f.to} in order.`, 'renumber_figures');
    }
    for (const p of numbered.problems) {
      if (p.kind === 'no-such-figure') add(p.line, 'figure-reference', `"${p.reference}" points at a figure that doesn't exist: ${p.why}.`, 'apply_change');
    }

    // Links: relative ones to files that don't exist, and (with checkLinks) dead http(s) ones.
    const http: Ref[] = [];
    for (const l of links) {
      if (isHttp(l.url)) http.push(l);
      else if (!hasScheme(l.url) && !l.url.startsWith('#') && !l.url.startsWith('/') && localPath(l.url)) {
        const file = path.resolve(dir, localPath(l.url));
        if (!existsSync(file)) add(l.line, 'link-missing-file', `The link "${short(l.text, 40)}" points at ${short(localPath(l.url), 50)}, which doesn't exist.`, 'apply_change');
      }
    }
    let linksChecked = 0;
    let creditLinksSkipped = 0;
    let linksLeft = 0;
    if (checkLinks && http.length) {
      // Each address once per run, a few at a time. Credit links Draftsman wrote are skipped (see creditLinksSkipped).
      const all = [...new Set(http.map((l) => l.url))];
      const unique = all.filter((u) => !creditLinks.has(u));
      creditLinksSkipped = all.length - unique.length;
      const last = this.linkStates.get(full);
      const kept = last && (args.goOn || last.left) && performance.now() - last.at < KEEP_LINKS_MS ? last.states : new Map<string, LinkState>();
      const fresh = await askLinks(this.o.http, unique.filter((u) => !kept.has(u)), this.o.linkTimeMs);
      const stateOf = new Map(unique.flatMap((u) => {
        const s = kept.get(u) ?? fresh.get(u);
        return s ? [[u, s] as const] : [];
      }));
      linksChecked = stateOf.size;
      linksLeft = unique.length - stateOf.size;
      this.linkStates.set(full, { at: performance.now(), left: linksLeft, states: new Map(stateOf) });
      // With no connection, no host resolves: that says nothing about the links, so none is called dead.
      if (![...stateOf.values()].some((s) => s.answered)) {
        for (const [u, s] of stateOf) {
          if (s.state === 'dead') stateOf.set(u, { ...s, state: 'unchecked', why: `${s.why}, and no other link answered, so there may be no internet connection` });
        }
      }
      for (const l of http) {
        const s = stateOf.get(l.url);
        if (!s) continue; // a credit link, or one there was no time for
        if (s.state === 'dead') add(l.line, 'link-dead', `The link ${short(l.url, 70)} is dead: ${s.why}.`, 'apply_change');
        else if (s.state === 'unchecked') add(l.line, 'link-unchecked', `Couldn't check ${short(l.url, 70)}: ${s.why}. Check it by hand.`, null);
      }
    }

    findings.sort((a, b) => a.line - b.line || FINDING_KINDS.indexOf(a.kind) - FINDING_KINDS.indexOf(b.kind));
    const counts: ReviewResult['counts'] = {};
    for (const f of findings) counts[f.kind] = (counts[f.kind] ?? 0) + 1;
    return { path: full, checkLinks, findings, suggestions, counts, linksChecked, creditLinksSkipped, ...(linksLeft ? { linksLeft } : {}) };
  }
}

async function readProvenance(file: string): Promise<Provenance | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as Provenance;
  } catch {
    return undefined;
  }
}


// Image search, the license check and placing an image: the work behind the
// search_images, check_license and place_image tools.
//
// Candidates live in this object for the session. place_image takes only a
// candidate's ref, never license facts from the caller, and refuses any
// candidate that hasn't passed check_license here.

import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Articles, articleRef } from './articles.js';
import { SearchCache } from './cache.js';
import { shortRenumbering } from './parts.js';
import { captionWords, newCaption, renumberFigures, type Renumbered } from './figures.js';
import { NetworkError, type Http, type HttpResponse } from './http.js';
import { howToAddKey, scrubKeys, type KeyLookup } from './keys.js';
import {
  checkLicense,
  creditFor,
  errorOf,
  filterBySize,
  lookupUrls,
  markdownUrl,
  provenanceRecord,
  rankByTitle,
  resultsOf,
  searchFolder,
  searchQueries,
  searchUrl,
  toCandidate,
  withKey,
  type ApiSourceDefinition,
  type Candidate,
  type LeftOut,
  type LicenseVerdict,
  type SearchFilter,
  typeSearch,
} from './imagelib/index.js';
import { findBlocks, formatDoc, isBlank, parseDoc } from './markdown.js';
import { findRegistration, limitReached, Registrations, takesRegistration } from './registration.js';
import { convertWebp, imageType, type ConvertedPicture } from './render/index.js';
import { findSlots } from './slots.js';
import { howToSetFolder, type Config, type LoadedSource } from './config.js';
import { VERSION } from './version.js';

export class ImageError extends Error {}

/** The source is up but too busy to search just now. */
class BusyError extends ImageError {}

/** The source answered with a status other than 200. */
class StatusError extends ImageError {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** How many records to look up at once, for a source whose search answers with ids only. */
const LOOKUPS_AT_ONCE = 5;

/**
 * How long to wait before each new try when a source says it's busy, in
 * seconds. Wikimedia asks for at least five. Half a minute in all, for one
 * source in one search: some AI apps give a tool only a minute.
 */
const BUSY_WAITS = [5, 10, 15];

export interface ImageServiceOptions {
  sources: LoadedSource[];
  config: Config;
  http: Http;
  keys: KeyLookup;
  cacheDir: string;
  cwd: string;
  /** Opens and saves articles; the server shares one between its jobs. */
  articles?: Articles;
  /** Makes a WebP a PNG or JPEG for a Word file or a Google Doc, or null for one that can't be read; Chrome or Edge does it by default. */
  convert?: (webp: Buffer) => Promise<ConvertedPicture | null>;
  /** Where warnings go; every message passes through key scrubbing first. */
  log?: (message: string) => void;
  now?: () => Date;
  /** Waits before trying a busy source again; tests skip the wait. */
  sleep?: (ms: number) => Promise<void>;
}

export interface SearchResult {
  query: string;
  /**
   * What each source was searched for, in order: the subject first, then
   * shorter phrases until enough results matched. matched counts the results
   * whose title has every word of the query used; 0 means none really fit.
   */
  searched: { source: string; queries: string[]; used: string; matched: number }[];
  results: CandidateSummary[];
  /** Sources that were searched but failed. One that failed partway may still have results. */
  errors: { source: string; message: string }[];
  /** Enabled sources that couldn't be searched, such as a missing key. */
  skipped: { source: string; reason: string }[];
  /** Only when a shape or size was asked for: how many results of the search used were left out for it, and why. */
  leftOut?: ({ source: string } & LeftOut)[];
  /** Only when a type was asked for: the sources that couldn't search by it, whose results may be of any type. */
  typeNotFiltered?: { source: string; reason: string }[];
}

/** What one query of one source brought back, after any filter. */
interface Found {
  results: Candidate[];
  leftOut: LeftOut[];
}

/** What the AI sees of a candidate. Every result names its source, as Pixabay's terms ask. */
export type CandidateSummary = Omit<Candidate, 'license' | 'onPickUrl'> & {
  license: string;
  /** Set when a type was asked for and this one's source couldn't search by it. */
  typeUnknown?: true;
};

export interface PlaceResult {
  path: string;
  line: number;
  markdown: string;
  credit: string;
  /** With a caption: its number and words, and the other mentions of figures in the text that moved, or couldn't be followed. */
  figure?: number;
  caption?: string;
  renumbered?: Pick<Renumbered, 'updated' | 'problems'> & { more?: string };
  /** With convertedFrom, the WebP the file was made from for a Word file or a Google Doc; note says what the copy lost, if anything. */
  image: { file?: string; hotlink?: string; convertedFrom?: string; note?: string };
  provenance: string;
}

const MIME_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

const hasSize = (f?: SearchFilter): boolean => !!(f?.shape || f?.minWidth || f?.minHeight);

/** What to do when a source that takes a key answers as it does to a wrong one. */
const refusedKey = (def: ApiSourceDefinition, status: number): string =>
  (def.auth.type === 'query' || def.auth.type === 'header') && [400, 401, 403].includes(status)
    ? `. If it refused your key, copy the key again from ${def.auth.getKeyUrl} into ${def.auth.env} or the keychain, then restart your AI app.`
    : '';

export class ImageService {
  private readonly candidates = new Map<string, Candidate>();
  private readonly verdicts = new Map<string, LicenseVerdict & { checkedAt: string }>();
  private readonly queries = new Map<string, string>();
  /** Every key used this session, so anything written or logged can be scrubbed of them. */
  private readonly usedKeys = new Set<string>();
  private readonly cache: SearchCache;
  private readonly registrations: Registrations;
  private readonly now: () => Date;
  private readonly articles: Articles;

  constructor(private readonly o: ImageServiceOptions) {
    this.now = o.now ?? (() => new Date());
    this.articles = o.articles ?? new Articles(o.cwd);
    this.cache = new SearchCache(o.cacheDir, () => this.now().getTime());
    this.registrations = new Registrations({ http: o.http, keys: o.keys, now: () => this.now().getTime(), secret: (s) => this.usedKeys.add(s) });
  }

  private log(message: string): void {
    this.o.log?.(this.scrub(message));
  }

  /** Removes any key used this session from text. */
  scrub(text: string): string {
    return scrubKeys(text, this.usedKeys);
  }

  enabledSources(): LoadedSource[] {
    return this.o.sources.filter((s) => s.enabled);
  }

  async search(query: string, count = 10, only?: string[], filter?: SearchFilter): Promise<SearchResult> {
    const type = filter?.type;
    const sized = hasSize(filter);
    if (!sized && !type) filter = undefined;
    const q = query.trim();
    if (!q) throw new ImageError('The search is empty.');
    const enabled = this.enabledSources().filter((s) => !only?.length || only.includes(s.def.id));
    if (only?.length) {
      const unknown = only.filter((id) => !this.enabledSources().some((s) => s.def.id === id));
      if (unknown.length) throw new ImageError(`Not enabled or unknown source(s): ${unknown.join(', ')}. Enabled: ${this.enabledSources().map((s) => s.def.id).join(', ') || 'none'}. To turn one on, add "sources": { "<id>": true } to .draftsman/config.json and restart your AI app.`);
    }
    const result: SearchResult = { query: q, searched: [], results: [], errors: [], skipped: [], ...(sized ? { leftOut: [] } : {}), ...(type ? { typeNotFiltered: [] } : {}) };
    const plan = searchQueries(q);
    if (!plan.length) plan.push(q);

    await Promise.all(
      enabled.map(async (s) => {
        const byType = type && typeSearch(s.def, type);
        if (byType === 'none') {
          result.skipped.push({ source: s.def.id, reason: `${s.def.name} has no type ${type} to search for, so it wasn’t searched.` });
          return;
        }
        try {
          const found = await this.searchPlan(s, plan, count, result, filter);
          for (const { c, query } of found) {
            this.candidates.set(c.ref, c);
            this.queries.set(c.ref, query);
            const { license, onPickUrl: _onPick, ...rest } = c;
            result.results.push({ ...rest, license: license.raw || 'none given', ...(byType === 'unknown' ? { typeUnknown: true } : {}) });
          }
          if (byType === 'unknown' && result.searched.some((x) => x.source === s.def.id)) {
            result.typeNotFiltered!.push({ source: s.def.id, reason: `${s.def.name} can’t search by type ${type}, so its results may be of any type.` });
          }
        } catch (e) {
          this.failed(s, e, result);
        }
      }),
    );
    // A folder source nobody has set up yet (off, and not in the config at all): ask the user about it once.
    for (const s of this.o.sources) {
      if (s.def.kind !== 'folder' || s.enabled || this.o.config.sources[s.def.id] !== undefined) continue;
      if (only?.length && !only.includes(s.def.id)) continue;
      result.skipped.push({ source: s.def.id, reason: howToSetFolder(s.def.id) });
    }
    // Keep each source's results together, in the order the sources are listed.
    const order = enabled.map((s) => s.def.id);
    result.results.sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source));
    result.searched.sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source));
    result.leftOut?.sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source));
    result.typeNotFiltered?.sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source));
    return result;
  }

  private failed(s: LoadedSource, e: unknown, result: SearchResult): void {
    const said = this.scrub((e as Error).message);
    // A bare "the host doesn't resolve" means nothing to a writer whose Wi-Fi is off.
    const message = e instanceof NetworkError ? `${s.def.name} couldn't be reached: ${said}. Check your internet connection, then search again.` : said;
    this.log(`search ${s.def.id}: ${message}`);
    result.errors.push({ source: s.def.id, message });
  }

  /**
   * Searches one source query by query until one brings back enough results
   * whose title has every word searched for; those come first. If none does,
   * the query with the most such results wins. If a later query fails (a daily
   * limit reached partway), what the earlier ones found is kept.
   */
  private async searchPlan(s: LoadedSource, plan: string[], count: number, result: SearchResult, filter?: SearchFilter): Promise<{ c: Candidate; query: string }[]> {
    const enough = Math.min(3, count);
    const tried: string[] = [];
    const waits = [...BUSY_WAITS];
    let best: { ranked: Candidate[]; matching: number; query: string; leftOut: LeftOut[] } | undefined;
    for (const query of plan) {
      let found: Found;
      try {
        found = await this.searchOne(s, query, count, result, best?.ranked.length ? [] : waits, filter);
      } catch (e) {
        if (!best?.ranked.length) throw e;
        this.failed(s, e, result);
        break;
      }
      if (result.skipped.some((x) => x.source === s.def.id)) return [];
      tried.push(query);
      const { ranked, matching } = rankByTitle(found.results, query);
      if (!best || matching > best.matching) best = { ranked, matching, query, leftOut: found.leftOut };
      if (matching >= enough) break;
    }
    result.leftOut?.push(...(best?.leftOut ?? []).map((x) => ({ source: s.def.id, ...x })));
    if (best) result.searched.push({ source: s.def.id, queries: tried, used: best.query, matched: best.matching });
    return (best?.ranked ?? []).slice(0, count).map((c) => ({ c, query: best!.query }));
  }

  private async searchOne(s: LoadedSource, query: string, count: number, result: SearchResult, waits: number[], filter?: SearchFilter): Promise<Found> {
    const sized = hasSize(filter);
    // With a filter, the count applies to what's kept, so nothing is cut before it.
    const keep = (all: Candidate[]): Found => {
      const { kept, leftOut } = sized ? filterBySize(all, filter!) : { kept: all, leftOut: [] };
      return { results: kept.slice(0, count), leftOut };
    };
    const def = s.def;
    if (def.kind === 'folder') {
      if (!s.folder) {
        result.skipped.push({ source: def.id, reason: howToSetFolder(def.id) });
        return { results: [], leftOut: [] };
      }
      return keep(await searchFolder(def, s.folder, query, sized ? Infinity : count, { sizes: sized }));
    }

    if (def.auth.type === 'query' || def.auth.type === 'header') {
      if (!(await this.credential(def))) {
        result.skipped.push({ source: def.id, reason: howToAddKey({ id: def.id, name: def.name, env: def.auth.env, getKeyUrl: def.auth.getKeyUrl }) });
        return { results: [], leftOut: [] };
      }
    }

    const url = searchUrl(def, query, count, filter);
    const cached = await this.cache.get(`${def.id} ${url}`);
    const body = cached ?? (await this.fetchPatiently(def, url, waits));
    if (cached === undefined) await this.cache.set(`${def.id} ${url}`, body, def.use.cacheSeconds);
    // Sizes to filter by are only worth more lookups if the source gives them.
    if (def.search.lookup) return keep(await this.lookUp(s, lookupUrls(def, body), sized && def.fields.width ? Infinity : count, result));
    return keep(
      resultsOf(def, body)
        .map((item) => toCandidate(def, item))
        .filter((c): c is Candidate => !!c),
    );
  }

  /**
   * Looks up records a few at a time, in order, until enough of them have a
   * picture to offer. A record that's gone (404) is passed over. If the source
   * fails partway, what was found is kept and the failure reported with it.
   */
  private async lookUp(s: LoadedSource, urls: string[], enough: number, result: SearchResult): Promise<Candidate[]> {
    const def = s.def as ApiSourceDefinition;
    const record = async (url: string): Promise<unknown> => {
      const cached = await this.cache.get(`${def.id} ${url}`);
      if (cached !== undefined) return cached;
      const body = await this.fetchJson(def, url).catch((e: unknown) => {
        if (e instanceof StatusError && e.status === 404) return undefined;
        throw e;
      });
      if (body !== undefined) await this.cache.set(`${def.id} ${url}`, body, def.use.cacheSeconds);
      return body;
    };
    const found: Candidate[] = [];
    for (let i = 0; i < urls.length && found.length < enough; i += LOOKUPS_AT_ONCE) {
      const answers = await Promise.allSettled(urls.slice(i, i + LOOKUPS_AT_ONCE).map(record));
      for (const a of answers) {
        const c = a.status === 'fulfilled' ? toCandidate(def, a.value) : undefined;
        if (c) found.push(c);
      }
      const failure = answers.find((a) => a.status === 'rejected');
      if (failure) {
        if (!found.length) throw failure.reason;
        this.failed(s, failure.reason, result);
        break;
      }
    }
    return found;
  }

  /** What to send a source as its key: the user's key, or a token from their registration. Undefined when there is none. */
  private async credential(def: ApiSourceDefinition): Promise<string | undefined> {
    if (takesRegistration(def)) return this.registrations.token(def);
    if (def.auth.type !== 'query' && def.auth.type !== 'header') return undefined;
    const key = (await this.o.keys({ id: def.id, env: def.auth.env }))?.key;
    if (key) this.usedKeys.add(key);
    return key;
  }

  /** Fetches, waiting and trying again while the source says it's busy, until the waits run out. */
  private async fetchPatiently(def: ApiSourceDefinition, url: string, waits: number[]): Promise<unknown> {
    for (;;) {
      try {
        return await this.fetchJson(def, url);
      } catch (e) {
        const seconds = e instanceof BusyError ? waits.shift() : undefined;
        if (seconds === undefined) throw e;
        await (this.o.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms))))(seconds * 1000);
      }
    }
  }

  private async fetchJson(def: ApiSourceDefinition, url: string): Promise<unknown> {
    const send = async () => {
      const key = await this.credential(def);
      const req = withKey(def, url, key);
      return { key, res: await this.o.http(req.url, { method: 'GET', headers: req.headers }) };
    };
    const first = await send();
    let res = first.res;
    if (takesRegistration(def)) {
      // A token can end before its time; ask for a new one, once.
      if (res.status === 401 && first.key) {
        this.registrations.forget(def, first.key);
        res = (await send()).res;
      }
      if (res.status === 429) throw new ImageError(limitReached(def, res, await findRegistration(def, this.o.keys)));
    }
    const text = res.body.toString('utf8');
    // Scrubbed before it's cut short, so no key is cut in half and missed.
    if (res.status !== 200) throw new StatusError(`${def.name} answered ${res.status}: ${this.scrub(text).slice(0, 200)}${refusedKey(def, res.status)}`, res.status);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new ImageError(`${def.name} sent a response that isn't JSON. Try again in a few minutes. On a network with a sign-in page, such as a hotel's, sign in there first.`);
    }
    const error = errorOf(def, body);
    if (error) throw new (error.busy ? BusyError : ImageError)(`${def.name} answered with an error: ${this.scrub(error.message).slice(0, 200)}`);
    return body;
  }

  /** A search result from this session, by its ref. */
  candidate(ref: string): Candidate | undefined {
    return this.candidates.get(ref);
  }

  /** A candidate that passed check_license this session and still does, or why it can't be offered. */
  passed(ref: string): { candidate: Candidate; verdict: LicenseVerdict } | { reason: string } {
    const candidate = this.candidates.get(ref);
    if (!candidate) return { reason: 'Not from a search in this session.' };
    if (!this.verdicts.has(ref)) return { reason: 'It hasn’t been through check_license.' };
    const verdict = checkLicense(candidate.license);
    return verdict.pass ? { candidate, verdict } : { reason: `It failed check_license: ${verdict.reasons.join('; ')}.` };
  }

  /** Whether a source is the user's own folder. */
  isFolderSource(id: string): boolean {
    return this.o.sources.some((s) => s.def.id === id && s.def.kind === 'folder');
  }

  /** The license check. A pass is remembered for this session; place_image requires it. */
  check(ref: string): LicenseVerdict & { ref: string; checkedAt: string } {
    const c = this.candidates.get(ref);
    if (!c) throw new ImageError(`No image "${ref}" from a search in this session. Search first, then use a ref from the results.`);
    const verdict = { ...checkLicense(c.license), checkedAt: this.now().toISOString() };
    this.verdicts.set(ref, verdict);
    return { ref, ...verdict };
  }

  /**
   * Places a candidate that passed check_license. One whose license is unknown
   * (and nothing else wrong) is placed only with allowUnknownLicense, which the
   * AI sets for one image after the user said yes to it; auto-accept never does.
   */
  async place(args: { path: string; line: number; ref: string; alt?: string; caption?: string; allowUnknownLicense?: boolean }): Promise<PlaceResult> {
    const c = this.candidates.get(args.ref);
    if (!c) throw new ImageError(`No image "${args.ref}" from a search in this session. Search first, then check its license.`);
    const verdict = this.verdicts.get(args.ref);
    if (!verdict) throw new ImageError(`"${args.ref}" hasn't been through check_license. Check it first; only images that pass can be placed.`);
    const sayso = !verdict.pass && verdict.unknown === true && args.allowUnknownLicense === true;
    if (!verdict.pass && !sayso) {
      if (verdict.unknown) {
        throw new ImageError(
          `"${args.ref}" has an unknown license, so it failed check_license. Ask the user whether to use this image anyway. ` +
            'Only if they say yes for this image, call place_image again with allowUnknownLicense: true.',
        );
      }
      throw new ImageError(`"${args.ref}" failed check_license: ${verdict.reasons.join('; ')}. It can't be placed.`);
    }
    // Re-check with the same rules, so nothing that changed since can slip through.
    const recheck = checkLicense(c.license);
    if (!recheck.pass && !(sayso && recheck.unknown)) throw new ImageError(`"${args.ref}" no longer passes the license check.`);

    const loaded = this.o.sources.find((s) => s.def.id === c.source);
    if (!loaded) throw new ImageError(`Source ${c.source} is not loaded.`);
    const def = loaded.def;

    const opened = await this.articles.open(args.path);
    const article = opened.path;
    const { text } = opened;
    if (opened.kind === 'docx' && def.use.mode !== 'download') {
      throw new ImageError(`${def.name} images are linked where they are, not downloaded, and a Word file can only hold pictures saved on this computer. Use an image from a source that downloads.`);
    }
    const slot = findSlots(text).find((s) => s.line === args.line);
    if (!slot) throw new ImageError(`There's no image placeholder on line ${args.line} of ${args.path}. Use find_slots to list them.`);

    const alt = (args.alt ?? slot.description).trim() || c.title || 'image';
    if (/[\r\n]/.test(alt)) throw new ImageError('The alt text must be one line.');
    const caption = args.caption === undefined ? undefined : captionWords(args.caption);
    if (caption !== undefined && (!caption || /[\r\n]/.test(caption))) throw new ImageError('The caption must be one line of text.');

    const dir = opened.dir;
    const imagesDir = path.join(dir, this.o.config.imagesFolder);
    const base = `${slug(alt)}-${def.id}-${slug(c.id).slice(0, 40)}`;
    const written: string[] = [];
    // Once the article is being written, a failure may have changed it (a Doc's edit can go in unanswered).
    let writing = false;

    try {
      // 1. The image: downloaded beside the article, or linked where it is.
      let link: string;
      let file: string | undefined;
      let fileInfo: FileFacts | undefined;
      let convertedFrom: ({ file: string; note?: string } & FileFacts) | undefined;
      if (def.use.mode === 'download') {
        const fetched = await this.fetchImage(c.imageUrl);
        // Neither a Word file nor a Google Doc takes a WebP, so it gets a copy. Judged by the bytes: a site can send one under another name.
        const converted = opened.kind !== 'markdown' && imageType(fetched.body) === 'image/webp' ? await this.withoutWebp(fetched.body, c, opened.kind) : undefined;
        const body = converted?.bytes ?? fetched.body;
        const contentType = converted?.type ?? fetched.contentType;
        const ext = MIME_EXT[contentType] ?? extFromUrl(c.imageUrl);
        if (!ext) throw new ImageError(`${def.name} sent "${contentType || 'no type'}", not a JPEG, PNG, WebP or GIF image.`);
        await mkdir(imagesDir, { recursive: true });
        file = path.join(imagesDir, `${base}.${ext}`);
        written.push(file);
        await writeFile(file, body);
        fileInfo = factsOf(body, contentType || `image/${ext}`);
        if (converted) {
          const original = path.join(imagesDir, `${base}.webp`);
          written.push(original);
          await writeFile(original, fetched.body);
          convertedFrom = {
            file: path.basename(original),
            ...factsOf(fetched.body, 'image/webp'),
            ...(converted.still ? { note: 'The original moves; the copy is its first frame.' } : {}),
          };
        }
        link = path.relative(dir, file).split(path.sep).join('/');
      } else {
        link = c.imageUrl;
      }

      // 2. The credit, in the source's format.
      const credit = creditFor(def, c, verdict);

      // 3. The on-pick call, where the source has one.
      let onPick: { url: string; method: string; status: number | string } | undefined;
      if (def.use.onPick) {
        const url = c.onPickUrl;
        if (!url) throw new ImageError(`${def.name} asks for a call when an image is used, but this result has no address for it.`);
        try {
          const key = def.kind === 'api' ? await this.credential(def) : undefined;
          const req = def.kind === 'api' ? withKey(def, url, key) : { url, headers: {} };
          const res = await this.o.http(req.url, { method: def.use.onPick.method, headers: req.headers });
          onPick = { url: this.scrub(url), method: def.use.onPick.method, status: res.status };
        } catch (e) {
          onPick = { url: this.scrub(url), method: def.use.onPick.method, status: `failed: ${this.scrub((e as Error).message)}` };
          this.log(`on-pick call for ${c.ref} failed: ${(e as Error).message}`);
        }
      }

      // 4. The article's new text: the placeholder becomes the image, and its caption and credit follow as their own paragraphs.
      const image = `![${escapeAlt(alt)}](${markdownUrl(link)})`;
      const under = [...(caption ? [newCaption(caption)] : []), `*${credit}*`];
      const placed = placeInArticle(text, slot.line, slot.column, slot.markdown, image, under);
      const renumbered = caption ? renumberFigures(placed.text) : undefined;
      const figure = renumbered?.figures.find((f) => f.line === placed.line)?.to;

      // 5. Provenance, beside the image.
      const provenanceFile = path.join(imagesDir, `${base}.provenance.json`);
      const provenance = {
        draftsman: VERSION,
        placedAt: this.now().toISOString(),
        article: { file: articleRef(opened, imagesDir), line: args.line },
        ...provenanceRecord({
          def,
          candidate: c,
          verdict,
          image: file ? { file: path.basename(file), ...fileInfo!, ...(convertedFrom ? { convertedFrom } : {}) } : { hotlink: link },
          alt,
          credit,
          query: this.queries.get(c.ref),
          onPick,
          unknownPlacedAt: sayso ? this.now().toISOString() : undefined,
        }),
        ...(caption ? { figure: { number: figure, caption } } : {}),
      };
      await mkdir(imagesDir, { recursive: true });
      await writeFile(provenanceFile, this.scrub(JSON.stringify(provenance, null, 2)) + '\n');
      written.push(provenanceFile);

      // 6. The article, last.
      writing = true;
      await this.articles.write(opened, renumbered?.text ?? placed.text);

      return {
        path: article,
        line: slot.line,
        markdown: image,
        credit,
        ...(renumbered ? { figure: figure!, caption: caption!, renumbered: shortRenumbering({ updated: renumbered.updated, problems: renumbered.problems }) } : {}),
        image: file
          ? { file, ...(convertedFrom ? { convertedFrom: path.join(imagesDir, convertedFrom.file), ...(convertedFrom.note ? { note: convertedFrom.note } : {}) } : {}) }
          : { hotlink: link },
        provenance: provenanceFile,
      };
    } catch (e) {
      // Leave nothing half done: the article hasn't been touched, so remove what was written.
      await Promise.all(written.map((f) => rm(f, { force: true })));
      if (e instanceof ImageError) throw e;
      const message = this.scrub((e as Error).message);
      throw new ImageError(writing ? message : `${message} Nothing was changed, so it's safe to try again.`);
    }
  }

  /** A WebP as a picture a Word file or a Google Doc can hold, or an error that says what the user can do. */
  private async withoutWebp(webp: Buffer, c: Candidate, kind: 'docx' | 'gdoc'): Promise<ConvertedPicture> {
    const formats = `This picture is a WebP, and ${kind === 'docx' ? 'a Word file' : 'a Google Doc'} takes only PNG, JPEG or GIF.`;
    const instead = `${c.imageUrl.startsWith('file:') ? 'save the picture as a PNG or JPEG in your folder and search again' : 'choose a picture that is a PNG or JPEG'}. Nothing was changed.`;
    let made: ConvertedPicture | null;
    try {
      made = await (this.o.convert ?? convertWebp)(webp);
    } catch (e) {
      throw new ImageError(`${formats} Draftsman converts it with Chrome or Edge, and that failed: ${this.scrub((e as Error).message).trim()}\nOr ${instead}`, { cause: e });
    }
    if (!made) throw new ImageError(`${formats} It couldn't be converted, because its file is damaged. Instead, ${instead}`);
    return made;
  }

  private async fetchImage(url: string): Promise<{ body: Buffer; contentType: string }> {
    if (url.startsWith('file:')) {
      const file = fileURLToPath(url);
      const ext = path.extname(file).slice(1).toLowerCase();
      return { body: await readFile(file), contentType: ext === 'jpg' ? 'image/jpeg' : `image/${ext}` };
    }
    let res: HttpResponse;
    try {
      res = await this.o.http(url, { method: 'GET', headers: {} });
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
      throw new Error(`Downloading the image from ${new URL(url).host} failed: ${e.message}.`, { cause: e });
    }
    if (res.status !== 200) throw new ImageError(`Downloading the image failed: HTTP ${res.status}. Try again, or choose another image.`);
    return { body: res.body, contentType: res.contentType.split(';')[0]!.trim().toLowerCase() };
  }


}

/**
 * Replaces the placeholder with the image, then adds each line of `under` (the
 * caption, the credit) as its own paragraph after the block. Gives the new
 * text and the line the first of them is on.
 */
export function placeInArticle(text: string, line: number, column: number, placeholder: string, image: string, under: string[]): { text: string; line: number } {
  const doc = parseDoc(text);
  const i = line - 1;
  const current = doc.lines[i]!;
  const at = column - 1;
  if (current.slice(at, at + placeholder.length) !== placeholder) throw new ImageError(`The placeholder on line ${line} changed; run find_slots again.`);
  doc.lines[i] = current.slice(0, at) + image + current.slice(at + placeholder.length);

  const block = findBlocks(doc.lines).find(([s, e]) => s <= i && i <= e)!;
  const after = block[1] + 1;
  const insert = under.flatMap((u) => ['', u]);
  if (after < doc.lines.length && !isBlank(doc.lines[after]!)) insert.push('');
  doc.lines.splice(after, 0, ...insert);
  return { text: formatDoc(doc), line: after + 2 };
}

/** What the record says of a file, so it can be recognized later. */
interface FileFacts {
  sha256: string;
  bytes: number;
  contentType: string;
}

const factsOf = (body: Buffer, contentType: string): FileFacts => ({ sha256: createHash('sha256').update(body).digest('hex'), bytes: body.length, contentType });

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50)
      .replace(/-+$/, '') || 'image'
  );
}

function escapeAlt(alt: string): string {
  return alt.replace(/[\\[\]]/g, '\\$&');
}

function extFromUrl(url: string): string | undefined {
  const m = /\.(jpe?g|png|webp|gif)(?:$|[?#])/i.exec(url);
  return m ? m[1]!.toLowerCase().replace('jpeg', 'jpg') : undefined;
}

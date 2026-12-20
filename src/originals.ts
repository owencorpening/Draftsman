// find_original: for a local folder image whose license is unknown, look for the
// same picture at a source that states a license, and on the author's yes write
// what was found into the image's sidecar.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Http } from './http.js';
import { ImageError, type ImageService } from './images.js';
import { mapLicense } from './licenses.js';
import type { LoadedSource } from './sources/load.js';
import type { Candidate } from './sources/search.js';

/** Bits of 64 two pictures' fingerprints may differ by and still count as the same picture. */
export const SAME_PICTURE = 10;
const PAGE_BYTES = 3 * 1024 * 1024;
const THUMB_BYTES = 8 * 1024 * 1024;
const RESULTS_PER_SOURCE = 15;
/** What a browser asks for when it loads an image: some sources (Openverse) answer a bare image/* with 406. */
const IMAGE_ACCEPT = 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8';

/** Hosts whose pages state an image's license, so a link to one from the saved page is worth following up. */
const LEAD_PATTERNS: { kind: string; match: RegExp }[] = [
  { kind: 'Wikimedia Commons', match: /^https?:\/\/(commons\.wikimedia\.org\/wiki\/File:|upload\.wikimedia\.org\/)/i },
  { kind: 'Flickr', match: /^https?:\/\/(www\.)?flickr\.com\/photos\/[^/]+\/\d+/i },
  { kind: 'Unsplash', match: /^https?:\/\/(www\.)?unsplash\.com\/photos\//i },
  { kind: 'Pexels', match: /^https?:\/\/(www\.)?pexels\.com\/photo\//i },
  { kind: 'Pixabay', match: /^https?:\/\/(www\.)?pixabay\.com\/(photos|illustrations|vectors)\//i },
  { kind: 'Creative Commons license', match: /^https?:\/\/creativecommons\.org\/(licenses|publicdomain)\//i },
];

export interface OriginalMatch {
  ref: string;
  source: string;
  title?: string;
  creator?: string;
  pageUrl: string;
  license: string;
  /** How many of the 64 fingerprint bits differ: 0 is the same picture exactly. */
  difference: number;
}

export interface FindOriginalResult {
  image: string;
  /** The page the image was saved from, if its record gives one. */
  savedFrom?: string;
  /** What the sources were searched for, and how many results came back. */
  searched?: { query: string; results: number };
  /** Links on the saved page to pages that usually state a license: for the author to follow. */
  leads: { kind: string; url: string }[];
  /** The same picture, with a license that passes. Offer these to the author; nothing is written yet. */
  found: OriginalMatch[];
  /** The same picture, but its license fails: not usable, though it tells the author where the picture lives. */
  sameButNotUsable: (OriginalMatch & { why: string[] })[];
  /** Pages or pictures that couldn't be fetched or read. */
  problems: string[];
  next: string;
}

export interface OriginalsOptions {
  images: ImageService;
  sources: LoadedSource[];
  http: Http;
  /** Fingerprints image bytes; fingerprintImages from render in use, a fake in tests. */
  fingerprint: (images: Buffer[]) => Promise<(string | null)[]>;
  now?: () => Date;
}

/** Bits that differ between two 16-hex-digit fingerprints. */
export function difference(a: string, b: string): number {
  let bits = 0;
  for (let i = 0; i < 16; i += 4) {
    let x = parseInt(a.slice(i, i + 4), 16) ^ parseInt(b.slice(i, i + 4), 16);
    while (x) {
      bits += x & 1;
      x >>>= 1;
    }
  }
  return bits;
}

const decode = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');

/** The saved page's title, as its og:title or <title> gives it, without a trailing " | Site name". */
export function pageTitle(html: string): string | undefined {
  const og = /<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']+)["']/i.exec(html) ?? /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:title["']/i.exec(html);
  const title = og?.[1] ?? /<title[^>]*>([^<]+)<\/title>/i.exec(html)?.[1];
  if (!title) return undefined;
  return decode(title).split(/\s+[|–—·-]\s+/)[0]!.trim() || undefined;
}

/** Links on the page to the kinds of pages in LEAD_PATTERNS, each once, at most ten. */
export function pageLeads(html: string, base: string): { kind: string; url: string }[] {
  const seen = new Set<string>();
  const out: { kind: string; url: string }[] = [];
  for (const m of html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["']/gi)) {
    let url: string;
    try {
      url = new URL(decode(m[1]!), base).toString();
    } catch {
      continue;
    }
    const lead = LEAD_PATTERNS.find((p) => p.match.test(url));
    if (!lead || seen.has(url)) continue;
    seen.add(url);
    out.push({ kind: lead.kind, url });
    if (out.length >= 10) break;
  }
  return out;
}

/** Search words from a title or a file name: camelCase and dashes split, numbers and short words dropped. */
export function searchWords(text: string): string {
  return text
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !/^\d+$/.test(w))
    .slice(0, 6)
    .join(' ')
    .toLowerCase();
}

export class Originals {
  /** Matches found this session, by the local image's ref, so accept only takes one Draftsman found. */
  private readonly found = new Map<string, Map<string, Candidate & { difference: number }>>();
  private readonly now: () => Date;

  constructor(private readonly o: OriginalsOptions) {
    this.now = o.now ?? (() => new Date());
  }

  private folderImage(ref: string): { c: Candidate; file: string } {
    const c = this.o.images.candidate(ref);
    if (!c) throw new ImageError(`No image "${ref}" from a search in this session. Search first, then use a ref from the results.`);
    const def = this.o.sources.find((s) => s.def.id === c.source)?.def;
    if (def?.kind !== 'folder') throw new ImageError(`find_original is for an image from your own image folder; "${ref}" is from ${c.sourceName}.`);
    return { c, file: fileURLToPath(c.imageUrl) };
  }

  private async get(url: string, maxBytes: number, accept: string): Promise<{ body: Buffer; contentType: string } | string> {
    try {
      const res = await this.o.http(url, { method: 'GET', headers: { Accept: accept }, timeoutMs: 20_000 });
      if (res.status !== 200) return `${url} answered ${res.status}`;
      if (res.body.length > maxBytes) return `${url} is too large to read`;
      return { body: res.body, contentType: res.contentType.toLowerCase() };
    } catch (e) {
      return `${url} couldn't be fetched (${(e as Error).message})`;
    }
  }

  async find(ref: string): Promise<FindOriginalResult> {
    const { c, file } = this.folderImage(ref);
    const verdict = this.o.images.check(ref);
    if (!verdict.unknown) {
      throw new ImageError(
        verdict.pass
          ? `"${ref}" already has a license that passes (${verdict.license?.name ?? c.license.raw}); there's nothing to find.`
          : `"${ref}" fails for a reason other than an unknown license (${verdict.reasons.join('; ')}); find_original only looks for images whose license is unknown.`,
      );
    }
    const result: FindOriginalResult = { image: ref, leads: [], found: [], sameButNotUsable: [], problems: [], next: '' };

    // 1. The page it was saved from: its title for search words, its links for leads.
    let title: string | undefined;
    if (c.sourceUrl && /^https?:/i.test(c.sourceUrl)) {
      result.savedFrom = c.sourceUrl;
      const page = await this.get(c.sourceUrl, PAGE_BYTES, 'text/html');
      if (typeof page === 'string') result.problems.push(page);
      else if (!page.contentType.includes('html')) result.problems.push(`${c.sourceUrl} isn't a web page (${page.contentType || 'no type'})`);
      else {
        const html = page.body.toString('utf8');
        title = pageTitle(html);
        result.leads = pageLeads(html, c.sourceUrl);
      }
    }

    // 2. Search the sources with an API, by the page's title or else the file's name.
    const words = searchWords(title ?? c.title ?? path.basename(file));
    const apiSources = this.o.images
      .enabledSources()
      .filter((s) => s.def.kind !== 'folder')
      .map((s) => s.def.id);
    let results: Candidate[] = [];
    if (words && apiSources.length) {
      const search = await this.o.images.search(words, RESULTS_PER_SOURCE, apiSources);
      for (const e of search.errors) result.problems.push(`${e.source}: ${e.message}`);
      results = search.results.map((r) => this.o.images.candidate(r.ref)).filter((x): x is Candidate => !!x);
      result.searched = { query: words, results: results.length };
    } else if (!apiSources.length) result.problems.push('no image source with a search is turned on');

    // 3. Compare pictures: the local file against each result's thumbnail.
    const withThumb = results.filter((r) => r.thumbnailUrl ?? r.imageUrl);
    const thumbs = await Promise.all(
      withThumb.map(async (r) => {
        const got = await this.get((r.thumbnailUrl ?? r.imageUrl)!, THUMB_BYTES, IMAGE_ACCEPT);
        if (typeof got === 'string') {
          result.problems.push(got);
          return undefined;
        }
        return got.body;
      }),
    );
    const local = await readFile(file);
    const usable = withThumb.map((r, i) => ({ r, bytes: thumbs[i] })).filter((x): x is { r: Candidate; bytes: Buffer } => !!x.bytes);
    const prints = await this.o.fingerprint([local, ...usable.map((u) => u.bytes)]);
    const mine = prints[0];
    if (!mine) throw new ImageError(`${path.basename(file)} couldn't be read as a picture, so there's nothing to compare it with.`);

    const matches = new Map<string, Candidate & { difference: number }>();
    usable.forEach(({ r }, i) => {
      const theirs = prints[i + 1];
      if (!theirs) return;
      const d = difference(mine, theirs);
      if (d > SAME_PICTURE) return;
      const v = this.o.images.check(r.ref);
      const m: OriginalMatch = {
        ref: r.ref,
        source: r.sourceName,
        ...(r.title ? { title: r.title } : {}),
        ...(r.creator ? { creator: r.creator } : {}),
        pageUrl: r.pageUrl,
        license: v.license ? [v.license.name, v.license.version].filter(Boolean).join(' ') : r.license.raw || 'none given',
        difference: d,
      };
      if (v.pass) {
        result.found.push(m);
        matches.set(r.ref, { ...r, difference: d });
      } else result.sameButNotUsable.push({ ...m, why: v.reasons });
    });
    result.found.sort((a, b) => a.difference - b.difference);
    this.found.set(ref, matches);

    result.next = result.found.length
      ? 'Show the author each found original: its source, creator, license and page, which they can open to confirm it is the same picture. ' +
        'Only if they say it is, call find_original again with this image and accept set to that original’s ref; that writes its license into the image’s sidecar. Never accept one on your own.'
      : 'Nothing found with a license that passes. Tell the author, and give them the leads, the pages to follow by hand; the image stays license unknown.';
    return result;
  }

  /** Writes a found original's record into the local image's sidecar, <image>.json. */
  async accept(ref: string, originalRef: string): Promise<{ image: string; sidecar: string; license: string; next: string }> {
    const { c, file } = this.folderImage(ref);
    const m = this.found.get(ref)?.get(originalRef);
    if (!m) throw new ImageError(`"${originalRef}" isn't an original find_original found for "${ref}" this session. Run find_original on the image first.`);
    const v = this.o.images.check(originalRef);
    const id = v.license?.id;
    const def = this.o.sources.find((s) => s.def.id === c.source)!.def;
    if (!v.pass || !id || !('map' in def.license) || mapLicense(id, def.license.map) !== id) {
      throw new ImageError(`"${originalRef}"'s license (${m.license.raw || 'none'}) can't be written into a sidecar here.`);
    }

    const sidecar = file.replace(/\.[^.\\/]+$/, '.json');
    const previous: unknown = await readFile(sidecar, 'utf8')
      .then((t) => JSON.parse(t) as unknown)
      .catch(() => undefined);
    const record = {
      license: id,
      ...(m.license.version ? { licenseVersion: m.license.version } : {}),
      ...(m.license.url ? { licenseUrl: m.license.url } : {}),
      ...(m.title ? { title: m.title } : {}),
      ...(m.creator ? { creator: m.creator } : {}),
      ...(m.creatorUrl ? { creatorUrl: m.creatorUrl } : {}),
      pageUrl: m.pageUrl,
      foundBy: {
        tool: 'find_original',
        original: originalRef,
        savedFrom: c.sourceUrl ?? null,
        difference: m.difference,
        acceptedAt: this.now().toISOString(),
      },
      ...(previous !== undefined ? { previous } : {}),
    };
    await writeFile(sidecar, JSON.stringify(record, null, 2) + '\n');
    this.found.delete(ref);
    return {
      image: ref,
      sidecar,
      license: [v.license!.name, v.license!.version].filter(Boolean).join(' '),
      next:
        'The sidecar now gives the real license. Search for the image again (search_images, source local) so the new license is read, ' +
        'then check and place it again where it was placed with its license unknown; review_article stops listing it once it is.',
    };
  }
}

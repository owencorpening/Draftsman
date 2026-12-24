// The image grid: which candidates it shows, and their thumbnails.
//
// The page may load nothing from the network, so the server fetches the
// thumbnails and sends them as data. They travel in the result's _meta, which
// the MCP Apps spec keeps out of the model's context.

import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Http } from '../http.js';
import type { Candidate, LicenseVerdict } from '../imagelib/index.js';
import type { ImageService } from '../images.js';
import { imageType } from '../render/index.js';

/** MCP Apps' names (specification 2026-01-26, stable). */
export const UI_EXTENSION = 'io.modelcontextprotocol/ui';
export const UI_MIME = 'text/html;profile=mcp-app';
export const IMAGE_GRID_URI = 'ui://draftsman/image-grid.html';
export const THUMBNAILS_META = 'draftsman/thumbnails';

/** The most images in one grid. */
export const GRID_MAX = 12;
/** A thumbnail bigger than this is made smaller; without a browser to do it, it's sent only while the total stays under TOTAL_BYTES. */
const SMALL_BYTES = 60 * 1024;
const TOTAL_BYTES = 700 * 1024;
/** Fetching thumbnails stops here: some AI apps give a tool only a minute. */
const DEADLINE_MS = 20_000;

export interface GridImage {
  ref: string;
  title: string;
  alt: string;
  creator?: string;
  source: string;
  sourceName: string;
  license: string;
  /** What the license still asks for. */
  obligations: string[];
  width?: number;
  height?: number;
  page?: string;
}

export interface Grid {
  spot?: string;
  shown: GridImage[];
  notShown: { ref: string; reason: string }[];
  next: string;
}

export interface GridOptions {
  images: ImageService;
  http: Http;
  /** Makes pictures small, or null for one it can't; Chrome's by default. */
  shrink: (images: Buffer[]) => Promise<(Buffer | null)[]>;
  log?: (message: string) => void;
}

/** Whether a client's capabilities say it shows MCP Apps pages. */
export function showsApps(capabilities: unknown): boolean {
  const ui = (capabilities as { extensions?: Record<string, { mimeTypes?: unknown }> } | undefined)?.extensions?.[UI_EXTENSION];
  return Array.isArray(ui?.mimeTypes) && ui.mimeTypes.includes(UI_MIME);
}

export class ImageGrid {
  /** Thumbnails already fetched this session, as data: URLs by ref. */
  private readonly fetched = new Map<string, string>();

  constructor(private readonly o: GridOptions) {}

  /** The candidates that passed check_license, ready to show, and why the others aren't. */
  grid(refs: string[], spot?: string): Grid {
    const shown: GridImage[] = [];
    const notShown: Grid['notShown'] = [];
    for (const ref of new Set(refs)) {
      const passed = this.o.images.passed(ref);
      if ('reason' in passed) notShown.push({ ref, reason: passed.reason });
      else shown.push(gridImage(passed.candidate, passed.verdict));
    }
    return {
      ...(spot ? { spot } : {}),
      shown,
      notShown,
      next: shown.length
        ? 'The user sees these as a grid and picks one there; the pick arrives as their next message, naming a ref. Wait for it. Never pick for them.'
        : 'Nothing passed check_license, so the grid is empty. Say so, and search again with other words.',
    };
  }

  /** Thumbnails as data: URLs by ref. One that can't be had is left out, and the page says "No preview". */
  async thumbnails(refs: string[]): Promise<Record<string, string>> {
    const until = Date.now() + DEADLINE_MS;
    const candidates = refs.map((r) => this.o.images.candidate(r)).filter((c): c is Candidate => !!c);
    const bytes = new Map<string, Buffer>();
    // One at a time from each source, as Wikimedia's etiquette asks.
    await Promise.all(
      [...new Set(candidates.map((c) => c.source))].map(async (source) => {
        for (const c of candidates.filter((x) => x.source === source && !this.fetched.has(x.ref))) {
          const left = until - Date.now();
          if (left <= 0) return;
          const b = await this.fetch(c, Math.min(left, 8000)).catch((e: Error) => void this.o.log?.(`no preview of ${c.ref}: ${e.message}`));
          if (b && imageType(b)) bytes.set(c.ref, b);
        }
      }),
    );

    const big = [...bytes].filter(([, b]) => b.length > SMALL_BYTES);
    if (big.length) {
      const small = await this.o.shrink(big.map(([, b]) => b)).catch((e: Error) => void this.o.log?.(`previews not made smaller: ${e.message}`));
      if (small) big.forEach(([ref], i) => (small[i] ? bytes.set(ref, small[i]) : bytes.delete(ref)));
    }

    for (const [ref, b] of bytes) if (b.length <= TOTAL_BYTES) this.fetched.set(ref, `data:${imageType(b)};base64,${b.toString('base64')}`);
    const out: Record<string, string> = {};
    let total = 0;
    for (const { ref } of candidates) {
      const url = this.fetched.get(ref);
      if (!url || total + url.length > (TOTAL_BYTES * 4) / 3) continue;
      total += url.length;
      out[ref] = url;
    }
    return out;
  }

  private async fetch(c: Candidate, timeoutMs: number): Promise<Buffer | undefined> {
    if (!c.thumbnailUrl) return undefined;
    const url = new URL(c.thumbnailUrl);
    if (url.protocol === 'file:') {
      // Only a folder source gives file: addresses, always of a file inside the user's own folder.
      if (!this.o.images.isFolderSource(c.source)) return undefined;
      const file = fileURLToPath(url);
      return (await stat(file)).size > 25 * 1024 * 1024 ? undefined : readFile(file);
    }
    if (url.protocol !== 'https:') return undefined;
    const res = await this.o.http(smaller(url).toString(), { method: 'GET', headers: {}, timeoutMs });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    return res.body;
  }
}

/**
 * Wikimedia gives a thumbnail 1920 pixels wide. 330 is another of its standard
 * widths, the only ones it serves (mediawiki.org/wiki/Common_thumbnail_sizes).
 */
function smaller(url: URL): URL {
  if (!/^(thumb|upload)\.wikimedia\.org$/.test(url.hostname) || !url.pathname.includes('/thumb/')) return url;
  const out = new URL(url);
  out.pathname = url.pathname.replace(/\/(\d+)px-([^/]+)$/, (all, w: string, name: string) => (Number(w) > 330 ? `/330px-${name}` : all));
  return out;
}

function gridImage(c: Candidate, verdict: LicenseVerdict): GridImage {
  const title = c.title?.trim() || `Untitled image from ${c.sourceName}`;
  const license = verdict.license;
  const asks = [license?.attribution ? 'credit required' : '', license?.shareAlike ? 'share alike' : ''].filter(Boolean).join(', ');
  const name = [license?.name ?? verdict.raw, license?.version].filter(Boolean).join(' ');
  const page = c.sourceUrl ?? c.pageUrl;
  return {
    ref: c.ref,
    title,
    alt: c.creator ? `${title}, by ${c.creator}` : title,
    ...(c.creator ? { creator: c.creator } : {}),
    source: c.source,
    sourceName: c.sourceName,
    license: asks ? `${name} (${asks})` : name,
    obligations: verdict.obligations,
    ...(c.width && c.height ? { width: c.width, height: c.height } : {}),
    ...(/^https?:/i.test(page) ? { page } : {}),
  };
}

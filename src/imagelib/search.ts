// Searching one source and turning its results into candidates.

import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { mapLicense, type LicenseInput } from './licenses.js';
import { sourceFilters, withFilter, type SearchFilter } from './filter.js';
import { asText, fillFromResult, fillUrl, getPath, readField } from './fields.js';
import { filePixels } from './pixels.js';
import type { ApiSourceDefinition, FolderSourceDefinition, SourceDefinition } from './schema.js';

export interface Candidate {
  /** "source:id": how the AI refers to this candidate in later calls. */
  ref: string;
  source: string;
  sourceName: string;
  id: string;
  title?: string;
  pageUrl: string;
  imageUrl: string;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
  creator?: string;
  creatorUrl?: string;
  /** For a local folder image: the page it came from, as its sidecar gives it. */
  sourceUrl?: string;
  license: LicenseInput;
  /** The address to call if this image is placed, where the source asks for one. Not shown to the AI. */
  onPickUrl?: string;
}

/** How many times as many results to ask for when some will be left out by a filter the source can't apply. */
const FILTER_EXTRA = 5;

/**
 * The search URL for a query, without any key. A filter the source can apply
 * goes into it; for one it can't, more results are asked for, since the caller
 * will leave some out (filterBySize). A type the source can't search by changes
 * nothing in it: ask typeSearch first.
 */
export function searchUrl(def: ApiSourceDefinition, query: string, count: number, filter?: SearchFilter): string {
  const ask = filter && !sourceFilters(def, filter) ? count * FILTER_EXTRA : count;
  const url = fillUrl(def.search.url, { query, count: Math.max(1, Math.min(ask, def.search.maxCount)) });
  return filter ? withFilter(def, url, filter) : url;
}

/** Adds the key where the source wants it: a query parameter or a header. For client-credentials, the key is the access token. */
export function withKey(def: ApiSourceDefinition, url: string, key: string | undefined): { url: string; headers: Record<string, string> } {
  const headers = { ...def.search.headers };
  if (def.auth.type === 'none' || !key) return { url, headers };
  if (def.auth.type === 'client-credentials') return { url, headers: { ...headers, Authorization: `Bearer ${key}` } };
  if (def.auth.type === 'header') return { url, headers: { ...headers, [def.auth.name]: (def.auth.prefix ?? '') + key } };
  const u = new URL(url);
  u.searchParams.set(def.auth.name, key);
  return { url: u.toString(), headers };
}

/** The license facts of one result, by the source's license rules and reject rules. */
export function licenseOf(def: SourceDefinition, item: unknown, pageUrl: string | undefined): LicenseInput {
  const rejected = def.reject.filter((r) => {
    const v = getPath(item, r.field);
    const text = asText(v) ?? (Array.isArray(v) && v.length ? v.join(',') : undefined);
    return r.when === 'present' ? text !== undefined : text !== undefined && r.when.includes(text);
  });
  const base = { rejected: rejected.map((r) => r.reason), prohibited: def.use.prohibited };

  if ('fixed' in def.license) {
    const fromSource = !!pageUrl && new RegExp(def.license.pageUrlPattern, 'i').test(pageUrl);
    return fromSource
      ? { ...base, licenseId: def.license.fixed, raw: def.license.fixed, url: def.license.url }
      : { ...base, raw: '', rejected: [...base.rejected, `the result's page isn't on ${def.name}, so its license can't be confirmed`] };
  }
  // A field that is true states a license by its name ("isPublicDomain"); one that is false states none.
  const stated = getPath(item, def.license.field);
  const raw = (stated === true ? def.license.field.split('.').at(-1) : asText(stated)) ?? '';
  const version = def.license.versionField ? asText(getPath(item, def.license.versionField)) : undefined;
  const url = def.license.urlField ? asText(getPath(item, def.license.urlField)) : undefined;
  const licenseId = mapLicense(raw, def.license.map);
  return { ...base, raw, ...(licenseId ? { licenseId } : {}), ...(version ? { version } : {}), ...(url ? { url } : {}) };
}

const num = (v: string | undefined): number | undefined => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : undefined);

/** One API result as a candidate, or undefined if it lacks an id, page or image. */
export function toCandidate(def: ApiSourceDefinition, item: unknown): Candidate | undefined {
  const f = def.fields;
  const id = readField(item, f.id);
  const pageUrl = readField(item, f.pageUrl);
  const imageUrl = readField(item, f.imageUrl);
  if (!id || !imageUrl) return undefined;
  const c: Candidate = {
    ref: `${def.id}:${id}`,
    source: def.id,
    sourceName: def.name,
    id,
    pageUrl: pageUrl ?? '',
    imageUrl,
    license: licenseOf(def, item, pageUrl),
  };
  const optional = {
    title: readField(item, f.title),
    thumbnailUrl: readField(item, f.thumbnailUrl),
    width: num(readField(item, f.width)),
    height: num(readField(item, f.height)),
    creator: readField(item, f.creator),
    creatorUrl: readField(item, f.creatorUrl),
    onPickUrl: def.use.onPick ? fillFromResult(def.use.onPick.url, item) : undefined,
  };
  for (const [k, v] of Object.entries(optional)) if (v !== undefined) (c as unknown as Record<string, unknown>)[k] = v;
  return c;
}

/** The error a source reports in a 200 response, where its definition says one can be; busy when it's worth trying again shortly. */
export function errorOf(def: ApiSourceDefinition, body: unknown): { message: string; busy: boolean } | undefined {
  const rule = def.search.error;
  const message = rule && asText(getPath(body, rule.path));
  return message ? { message, busy: !!rule.busy && new RegExp(rule.busy, 'i').test(message) } : undefined;
}

/** The list of results in a response; an object of results (like MediaWiki's) counts as a list. */
export function resultsOf(def: ApiSourceDefinition, body: unknown): unknown[] {
  const list = getPath(body, def.search.results);
  if (Array.isArray(list)) return list;
  if (list && typeof list === 'object') return Object.values(list);
  return [];
}

/** For a source whose search answers with ids only (search.lookup): where to look up the record of each, in order. */
export function lookupUrls(def: ApiSourceDefinition, body: unknown): string[] {
  const { lookup } = def.search;
  if (!lookup) return [];
  const ids = resultsOf(def, body).map(asText).filter((id) => id !== undefined);
  return ids.slice(0, lookup.max).map((id) => fillUrl(lookup.url, { id }));
}

const IMAGE_FILE = /\.(jpe?g|png|webp|gif)$/i;

/**
 * Searches a folder of images: every word of the query must appear in the file name or the sidecar's title.
 * With `sizes`, each image's width and height are read from the file, for filterBySize; one that can't be read has none.
 */
export async function searchFolder(def: FolderSourceDefinition, folder: string, query: string, count: number, options: { sizes?: boolean } = {}): Promise<Candidate[]> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const files: string[] = [];
  const walk = async (dir: string, depth: number) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 2 && !entry.name.startsWith('.')) await walk(full, depth + 1);
      else if (entry.isFile() && IMAGE_FILE.test(entry.name)) files.push(full);
    }
  };
  await walk(folder, 0);

  const out: Candidate[] = [];
  for (const file of files.sort()) {
    // The image's own sidecar, <image>.json; failing that, the <image>.meta.json CreditLine saves.
    const ownFile = file.replace(IMAGE_FILE, '.json');
    const metaFile = file.replace(IMAGE_FILE, '.meta.json');
    const fromCreditLine = !(await exists(ownFile)) && (await exists(metaFile));
    const sidecarFile = fromCreditLine ? metaFile : ownFile;
    // No sidecar, or one that isn't JSON, means no license: the check fails it.
    const read: unknown = await readFile(sidecarFile, 'utf8')
      .then((t) => JSON.parse(t) as unknown)
      .catch(() => ({}));
    const s = def.sidecar;
    const sidecar = fromCreditLine ? creditLineSidecar(read, s, def.license) : read;
    const title = asText(getPath(sidecar, s.title));
    const haystack = `${path.basename(file)} ${title ?? ''}`.toLowerCase();
    if (!words.every((w) => haystack.includes(w))) continue;
    const id = path.relative(folder, file).split(path.sep).join('/');
    const sourceUrl = asText(getPath(sidecar, s.pageUrl)) ?? (s.sourceUrl ? asText(getPath(sidecar, s.sourceUrl)) : undefined);
    const pageUrl = sourceUrl ?? pathToFileURL(file).toString();
    const c: Candidate = {
      ref: `${def.id}:${id}`,
      source: def.id,
      sourceName: def.name,
      id,
      pageUrl,
      imageUrl: pathToFileURL(file).toString(),
      thumbnailUrl: pathToFileURL(file).toString(),
      license: licenseOf(def, sidecar, pageUrl),
    };
    const creator = asText(getPath(sidecar, s.creator));
    const creatorUrl = asText(getPath(sidecar, s.creatorUrl));
    if (title) c.title = title;
    if (options.sizes) Object.assign(c, await filePixels(file));
    if (creator) c.creator = creator;
    if (creatorUrl) c.creatorUrl = creatorUrl;
    if (sourceUrl) c.sourceUrl = sourceUrl;
    if (!(await exists(sidecarFile))) c.license.rejected.push(`no sidecar file ${path.basename(sidecarFile)} giving its license`);
    // A sidecar that gives no license says the license is unknown.
    else if (!c.license.raw.trim() && !c.license.licenseId) c.license = { ...c.license, licenseId: 'unknown', raw: 'unknown' };
    out.push(c);
    if (out.length >= count) break;
  }
  return out;
}

const exists = async (file: string) => Boolean(await stat(file).catch(() => undefined));

/**
 * A CreditLine capture (<image>.meta.json: name, url, photographer, license, imageSrc)
 * as a sidecar, put at the folder source's own sidecar paths. CreditLine writes
 * "UNKNOWN" for a photographer it couldn't find, which is no creator at all; its
 * "MANUAL CHECK REQUIRED" license is mapped to unknown by the source's license map.
 * Its name is the file's own name, so it isn't used as the title. A license it read
 * from the page comes as a name with its version ("CC BY-SA 2.0", "CC0 1.0") and a
 * licenseUrl; the version and link go where the source's license rule reads them.
 */
function creditLineSidecar(meta: unknown, paths: FolderSourceDefinition['sidecar'], rule: FolderSourceDefinition['license']): unknown {
  const out: Record<string, unknown> = {};
  const put = (at: string | undefined, value: string | undefined) => {
    if (!at || value === undefined) return;
    const keys = at.split('.');
    let node = out;
    for (const k of keys.slice(0, -1)) node = (node[k] ??= {}) as Record<string, unknown>;
    node[keys[keys.length - 1]!] = value;
  };
  const photographer = asText(getPath(meta, 'photographer'));
  const { license, version } = splitLicense(asText(getPath(meta, 'license')));
  put(paths.license, license);
  put(paths.creator, photographer && photographer.toUpperCase() !== 'UNKNOWN' ? photographer : undefined);
  put(paths.pageUrl, asText(getPath(meta, 'url')));
  if ('field' in rule) {
    put(rule.versionField, version);
    put(rule.urlField, asText(getPath(meta, 'licenseUrl')));
  }
  return out;
}

/** "CC BY-SA 2.0" → cc-by-sa and 2.0; "CC0 1.0" → cc0; "Public Domain Mark 1.0" → pdm. Anything else as it is. */
function splitLicense(name: string | undefined): { license?: string; version?: string } {
  if (!name) return {};
  const cc = /^CC (BY(?:-NC)?(?:-SA|-ND)?) (\d+(?:\.\d+)?)$/i.exec(name.trim());
  if (cc) return { license: `cc-${cc[1]!.toLowerCase()}`, version: cc[2]! };
  if (/^CC0( 1\.0)?$/i.test(name.trim())) return { license: 'cc0' };
  if (/^Public Domain Mark( 1\.0)?$/i.test(name.trim())) return { license: 'pdm' };
  return { license: name };
}

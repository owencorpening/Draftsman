// Asks a web address for the Word panel's files and says whether all is well.
// It only reads.
//
//   npm run word-panel:check
//   npm run word-panel:check -- <address of manifest.xml> --same-as <folder> --for <address>
//
// The address is the build's default one unless given. --same-as compares each
// file with the build in a folder, which is the only way to notice an old
// build. --for is for a copy on this computer: the folder address its manifest
// was built for, when that isn't where the manifest is.

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DOMParser, type Element } from '@xmldom/xmldom';

import { DEFAULT_BASE, PANEL_FILES } from './build-word-panel.js';

const TYPES: Record<string, string[]> = {
  '.xml': ['application/xml', 'text/xml'],
  '.html': ['text/html'],
  '.css': ['text/css'],
  '.js': ['text/javascript', 'application/javascript'],
  '.png': ['image/png'],
  '.txt': ['text/plain'],
};

/** The version, the files Word loads, and the links to pages a person may open. */
export function readManifest(xml: string): { version: string; files: string[]; links: string[] } {
  let root: Element | null = null;
  try {
    root = new DOMParser({ onError: () => undefined }).parseFromString(xml, 'text/xml').documentElement;
  } catch {
    // Not XML: said below.
  }
  if (root?.localName !== 'OfficeApp') throw new Error('That isn’t an Office add-in’s manifest.');
  const all = [...root.getElementsByTagName('*')] as Element[];
  const learnMore = new Set(all.filter((e) => e.localName === 'LearnMoreUrl').map((e) => e.getAttribute('resid')));
  const files = new Set<string>();
  const links = new Set<string>();
  for (const e of all) {
    const value = e.getAttribute('DefaultValue');
    if (!value || !/^https?:/.test(value)) continue;
    (e.localName === 'SupportUrl' || learnMore.has(e.getAttribute('id')) ? links : files).add(value);
  }
  return { version: all.find((e) => e.localName === 'Version')?.textContent ?? '', files: [...files], links: [...links] };
}

export interface FileResult {
  file: string;
  /** The HTTP status, or 0 with no answer. */
  status: number;
  type: string;
  /** What is wrong with it, or empty. */
  problem: string;
}

export async function checkWordPanel(address: string = `${DEFAULT_BASE}manifest.xml`, o: { sameAs?: string; builtFor?: string } = {}): Promise<{ ok: boolean; results: FileResult[]; version: string; links: string[] }> {
  if (!URL.canParse(address) || !/^https?:$/.test(new URL(address).protocol)) throw new Error(`${address} isn’t a web address.`);
  const url = new URL(address);
  if (!url.pathname.endsWith('.xml')) throw new Error(`Give the address of the manifest itself, ending in manifest.xml (got ${address}).`);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error(`Word loads panels only over https (got ${address}).`);
  const here = new URL('.', url).href;
  const builtFor = o.builtFor ?? here;

  const own = o.sameAs ? (await readdir(o.sameAs, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.relative(o.sameAs!, path.join(e.parentPath, e.name)).split(path.sep).join('/')) : [];
  if (o.sameAs && !own.includes('manifest.xml')) throw new Error(`${o.sameAs} has no build of the panel to compare with.`);

  const ask = async (file: string): Promise<FileResult & { body: Buffer }> => {
    const result = { file, status: 0, type: '', problem: '', body: Buffer.alloc(0) };
    try {
      const r = await fetch(new URL(file, here), { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
      result.status = r.status;
      result.type = (r.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
      result.body = Buffer.from(await r.arrayBuffer());
    } catch (e) {
      const cause = (e as Error).cause;
      result.problem = `no answer: ${cause instanceof Error && cause.message ? cause.message : (e as Error).message}`;
      return result;
    }
    const types = TYPES[path.posix.extname(file)];
    if (result.status !== 200) result.problem = `answers ${result.status}, not 200`;
    else if (types && !types.includes(result.type)) result.problem = `should be ${types.join(' or ')}`;
    else if (!result.body.length) result.problem = 'is empty';
    else if (o.sameAs && !own.includes(file)) result.problem = 'isn’t in the build it is compared with';
    else if (o.sameAs && !result.body.equals(await readFile(path.join(o.sameAs, file)))) result.problem = 'differs from the build: an old one, or still in a cache';
    return result;
  };

  const name = path.posix.basename(url.pathname);
  const first = await ask(name);
  let manifest = { version: '', files: [] as string[], links: [] as string[] };
  if (first.status === 200) {
    try {
      manifest = readManifest(first.body.toString('utf8'));
    } catch (e) {
      first.problem ||= (e as Error).message;
    }
  }
  const named = manifest.files.filter((f) => f.startsWith(builtFor)).map((f) => f.slice(builtFor.length));
  const elsewhere = manifest.files.filter((f) => !f.startsWith(builtFor)).map((file) => ({ file, status: 0, type: '', problem: `the manifest sends Word here, and not to ${builtFor}` }));
  const rest = await Promise.all([...new Set([...named, ...PANEL_FILES, ...own])].filter((f) => f !== name).sort().map(ask));
  const results = [first, ...rest].map(({ file, status, type, problem }) => ({ file, status, type, problem })).concat(elsewhere);
  return { ok: results.every((r) => !r.problem), results, version: manifest.version, links: manifest.links };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    if (i < 0) return undefined;
    const [, value] = args.splice(i, 2);
    if (!value) throw new Error(`${flag} needs a value.`);
    return value;
  };
  try {
    const sameAs = option('--same-as');
    const builtFor = option('--for');
    if (args.length > 1 || args[0]?.startsWith('-')) throw new Error('Usage: npm run word-panel:check -- [address of manifest.xml] [--same-as <folder>] [--for <address>]');
    const r = await checkWordPanel(args[0], { ...(sameAs && { sameAs }), ...(builtFor && { builtFor }) });
    const wide = Math.max(...r.results.map((f) => f.file.length));
    for (const f of r.results) console.log(`${f.problem ? 'FAIL' : 'ok  '}  ${String(f.status || '-').padEnd(3)}  ${f.file.padEnd(wide)}  ${f.type}${f.problem ? `  (${f.problem})` : ''}`);
    if (r.links.length) console.log(`Links for people, not asked for: ${r.links.join(', ')}`);
    const bad = r.results.filter((f) => f.problem).length;
    console.log(r.ok ? `PASS: all ${r.results.length} files are there, panel version ${r.version}.${sameAs ? ' Each is the same as in the build.' : ' Not compared with a build: add --same-as <folder> to notice an old one.'}` : `FAIL: ${bad} of ${r.results.length} files. Within ten minutes of publishing it can be GitHub’s cache: try again then.`);
    if (!r.ok) process.exitCode = 1;
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}

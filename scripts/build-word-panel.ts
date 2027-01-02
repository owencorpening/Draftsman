// Builds Draftsman's Word side panel into panels/word/out (or --out): the
// manifest with every address filled in, the task pane page, its script
// bundled for the browser, the icons, and the licences of all that is in it.
//
//   npm run word-panel -- --base https://example.org/draftsman/word-panel/
//
// --base is where the files will be served from; it must be https and end in
// a slash. DRAFTSMAN_PANEL_BASE sets it too. Word loads the panel from there.

import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build, type Plugin } from 'esbuild';

import { licenceNotice, LICENCES, withDependencies } from './license-notice.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PANEL_DIR = path.join(ROOT, 'panels', 'word');
export const DEFAULT_BASE = 'https://owensappliedthinking.com/draftsman/word-panel/';

/** Every file of a build, in order. A test fails when the build makes others. */
export const PANEL_FILES = ['LICENSE.txt', LICENCES, ...['128', '16', '32', '64', '80'].map((size) => `assets/icon-${size}.png`), 'assets/license.txt', 'commands.html', 'manifest.xml', 'taskpane.css', 'taskpane.html', 'taskpane.js'];

/**
 * Word wants four numbers: 1.2.3 becomes 1.2.3.0. Microsoft's validator
 * refuses anything under 1.0, so before Draftsman's 1.0 the panel is 1.0.0.0.
 */
export function manifestVersion(version: string): string {
  const parts = version.split(/[.+-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  return parts[0]! < 1 ? '1.0.0.0' : `${parts.join('.')}.0`;
}

export function checkBase(base: string): string {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw new Error(`--base ${base} isn't an address.`);
  }
  if (url.protocol !== 'https:') throw new Error(`--base must be https: Word loads panels only over https (got ${base}).`);
  if (!base.endsWith('/')) throw new Error(`--base must end in a slash (got ${base}).`);
  return base;
}

/** The panel with another public key in place of PACK_PUBLIC_KEY. */
function withPublicKey(key: JsonWebKey): Plugin {
  return {
    name: 'sample-pack-key',
    setup(b) {
      b.onLoad({ filter: /[\\/]src[\\/]pack-license\.ts$/ }, async ({ path: file }) => {
        const source = await readFile(file, 'utf8');
        const line = /export const PACK_PUBLIC_KEY: JsonWebKey \| null = [^;]+;/;
        if (!line.test(source)) throw new Error('PACK_PUBLIC_KEY isn’t where scripts/build-word-panel.ts looks for it.');
        return { contents: source.replace(line, () => `export const PACK_PUBLIC_KEY: JsonWebKey | null = ${JSON.stringify(key)};`), loader: 'ts' };
      });
    },
  };
}

/** `samplePackKey` is for scripts/word-panel-pictures.ts and the tests only, and the command line can't set it: a panel built with it takes that key's packs, not the ones sold. */
export async function buildWordPanel(o: { base?: string; out?: string; samplePackKey?: JsonWebKey } = {}): Promise<{ out: string; files: string[] }> {
  const base = checkBase(o.base ?? process.env['DRAFTSMAN_PANEL_BASE'] ?? DEFAULT_BASE);
  const out = o.out ?? path.join(PANEL_DIR, 'out');
  await rm(out, { recursive: true, force: true });
  await mkdir(path.join(out, 'assets'), { recursive: true });

  const { version } = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8')) as { version: string };
  const manifest = (await readFile(path.join(PANEL_DIR, 'manifest.xml'), 'utf8')).replaceAll('{BASE}', base).replaceAll('{VERSION}', manifestVersion(version));
  await writeFile(path.join(out, 'manifest.xml'), manifest);
  for (const f of ['taskpane.html', 'taskpane.css', 'commands.html']) await copyFile(path.join(PANEL_DIR, f), path.join(out, f));
  for (const f of await readdir(path.join(PANEL_DIR, 'assets'))) await copyFile(path.join(PANEL_DIR, 'assets', f), path.join(out, 'assets', f));

  const stub = path.join(PANEL_DIR, 'node-stub.ts');
  const license = await readFile(path.join(ROOT, 'LICENSE'), 'utf8');
  await writeFile(path.join(out, 'LICENSE.txt'), license);
  const { metafile } = await build({
    entryPoints: [path.join(ROOT, 'src', 'panels', 'word', 'taskpane.ts')],
    outfile: path.join(out, 'taskpane.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    plugins: o.samplePackKey ? [withPublicKey(o.samplePackKey)] : [],
    // The bundle drops each project's own notice; the two files named here carry them all.
    legalComments: 'none',
    banner: { js: `/*! Draftsman's side panel in Word. ${license.split(/\r?\n/)[0]} See LICENSE.txt, and ${LICENCES} for the projects in it. */` },
    metafile: true,
    absWorkingDir: ROOT,
    logLevel: 'silent',
    alias: { 'node:crypto': stub, 'node:fs/promises': stub, 'node:path': stub },
  });
  const bundled = Object.keys(metafile.inputs).map((f) => /^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/.exec(f)?.[0]).filter((d): d is string => !!d);
  await writeFile(path.join(out, LICENCES), licenceNotice(withDependencies([...new Set(bundled)]), "Draftsman's side panel in Word"));

  // With forward slashes on every system: they are the panel's addresses too.
  const files = (await readdir(out, { recursive: true })).map((f) => String(f).split(path.sep).join('/')).filter((f) => f !== 'assets').sort();
  return { out, files };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--base');
  const j = process.argv.indexOf('--out');
  const { out, files } = await buildWordPanel({ ...(i > 0 ? { base: process.argv[i + 1]! } : {}), ...(j > 0 ? { out: path.resolve(process.argv[j + 1]!) } : {}) });
  console.log(`wrote ${path.relative(process.cwd(), out) || '.'}: ${files.join(', ')}`);
}

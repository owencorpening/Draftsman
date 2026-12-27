// Builds Draftsman's Google Docs side panel into panels/gdocs/out (or --out),
// ready for `clasp push`: the Apps Script manifest, Code.js, the sidebar, and
// Panel.js, the checks bundled from Draftsman's own source.
//
//   npm run gdocs-panel

import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const GDOCS_DIR = path.join(ROOT, 'panels', 'gdocs');
export const GDOCS_FILES = ['appsscript.json', 'Code.js', 'Sidebar.html'];

export async function buildGdocsPanel(o: { out?: string } = {}): Promise<{ out: string; files: string[] }> {
  const out = o.out ?? path.join(GDOCS_DIR, 'out');
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const f of GDOCS_FILES) await copyFile(path.join(GDOCS_DIR, f), path.join(out, f));
  const bundle = await build({
    entryPoints: [path.join(ROOT, 'src', 'panels', 'gdocs', 'server.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'DraftsmanPanel',
    platform: 'neutral',
    target: 'es2020',
    legalComments: 'none',
    logLevel: 'silent',
  });
  await writeFile(path.join(out, 'Panel.js'), `// Bundled by scripts/build-gdocs-panel.ts from Draftsman's source. Don't edit.\n${bundle.outputFiles[0]!.text}`);
  return { out, files: [...GDOCS_FILES, 'Panel.js'].sort() };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const j = process.argv.indexOf('--out');
  const { out, files } = await buildGdocsPanel(j > 0 ? { out: path.resolve(process.argv[j + 1]!) } : {});
  console.log(`wrote ${path.relative(process.cwd(), out) || '.'}: ${files.join(', ')}`);
}

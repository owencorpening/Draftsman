// docs/removing-draftsman.md says how to take out everything Draftsman writes.
// This reads the code for every place it writes, so a new one fails here until
// the page names it: then add it to the page, and to WRITES or the lists below.

import { readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BRAND_PATH } from '../src/brand.js';
import { defaultCacheDir } from '../src/cache.js';
import { EXPORT_RECORD } from '../src/export.js';
import { IMAGES_FOLDER } from '../src/google.js';
import { PACK_STORAGE } from '../src/panels/word/pack.js';
import { windowsKeys } from '../src/windows-keys.js';

const page = readFileSync('docs/removing-draftsman.md', 'utf8');
const IMAGES = '`images/`, or the folder you set';

/** Every file in src/ that writes to disk: how many calls it has that do, and the words on the page for where they go. */
const WRITES: Record<string, { calls: number; on: string[] }> = {
  'src/batch.ts': { calls: 2, on: ['the plans of batches (`batches`)'] },
  'src/brand-store.ts': { calls: 2, on: ['`brand.json`'] },
  'src/cache.ts': { calls: 2, on: ['saved search results (`search`)'] },
  'src/carousel.ts': { calls: 2, on: ['`<article>-carousel.md` and `.pdf`'] },
  'src/changes.ts': { calls: 2, on: ['the undo history (`changes`)'] },
  'src/config.ts': { calls: 2, on: ['`config.json`'] },
  'src/cover.ts': { calls: 2, on: [IMAGES] },
  'src/export.ts': { calls: 4, on: ['`<article>-export/`'] },
  // The article itself.
  'src/formats/docx-write.ts': { calls: 1, on: ['Your articles stay as they are', '`.draftsman-`'] },
  'src/formats/markdown.ts': { calls: 1, on: ['Your articles stay as they are'] },
  'src/gdoc-pictures.ts': { calls: 1, on: ['**their `.provenance.json` files**'] },
  // Switched off: nothing the server loads uses these two. Name their places on the page when one opens.
  'src/git-destination.ts': { calls: 2, on: [] },
  'src/image-generator.ts': { calls: 2, on: [] },
  'src/images.ts': { calls: 3, on: [IMAGES] },
  'src/originals.ts': { calls: 1, on: ['`<picture>.json`'] },
  'src/panel-mailbox.ts': { calls: 1, on: ['**Inside Word files.**', '`.draftsman-`'] },
  'src/pullquotes.ts': { calls: 2, on: [IMAGES] },
  // Beside the file it writes, or the article it locks.
  'src/safe-write.ts': { calls: 4, on: ['`.draftsman-`', '`.draftsman.lock`'] },
  'src/table-figures.ts': { calls: 2, on: [IMAGES] },
  'src/table-files.ts': { calls: 3, on: ['`.csv` and `.xlsx` files'] },
  'src/table-source.ts': { calls: 1, on: [IMAGES] },
  'src/windows-keys.ts': { calls: 3, on: ['`%LOCALAPPDATA%\\draftsman-keys`'] },
};
const OFF = ['src/git-destination.ts', 'src/image-generator.ts'];

const sources = readdirSync('src', { recursive: true })
  .map((f) => `src/${String(f).split(path.sep).join('/')}`)
  .filter((f) => f.endsWith('.ts'))
  .map((file) => ({ file, code: readFileSync(file, 'utf8').replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '') }));
const filesWith = (re: RegExp) => sources.filter((s) => re.test(s.code)).map((s) => s.file).sort();
const SAFE = ['replaceFile', 'makeFolder'];
const count = (code: string, re: RegExp) => [...code.matchAll(re)].length;

describe('docs/removing-draftsman.md', () => {
  it('covers every place the code writes a file', () => {
    const WRITERS = /^(?:writeFile|appendFile|mkdir|mkdtemp|copyFile|cp|rename|symlink|link|createWriteStream)(?:Sync)?$/;
    const found: Record<string, number> = {};
    for (const { file, code } of sources) {
      const names = [...code.matchAll(/import \{([^}]*)\} from 'node:fs(?:\/promises)?'/g)].flatMap((m) => m[1]!.split(',').map((n) => n.trim())).filter((n) => WRITERS.test(n));
      // And by src/safe-write.ts, which writes only where these say.
      if (/from '[^']*\/safe-write\.js'/.test(code)) names.push(...SAFE);
      const calls = names.reduce((n, name) => n + count(code, new RegExp(String.raw`(?<![\w.])${name}\(`, 'g')), count(code, /\bwritten\.write\(/g));
      if (calls) found[file] = calls;
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(WRITES).map(([f, w]) => [f, w.calls])));
    for (const [file, { on }] of Object.entries(WRITES)) for (const words of on) expect(page, file).toContain(words);
    // The calls above are found by name, so the file functions have to come in by name.
    expect(filesWith(/import\s+(?:\*\s+as\s+)?\w+\s+from\s+'node:fs(?:\/promises)?'|\b(?:writeFile|rename|mkdir|appendFile|copyFile)\s+as\s/)).toEqual([]);
    // open() can write too: in safe-write.ts it does; the other use reads a picture's first bytes.
    expect(filesWith(/import \{[^}]*\bopen\b[^}]*\} from 'node:fs\/promises'/)).toEqual(['src/imagelib/pixels.ts', 'src/safe-write.ts']);
  });

  it('may leave out the two that are switched off only while they are', () => {
    for (const file of OFF) {
      const name = path.basename(file, '.ts');
      expect(filesWith(new RegExp(`from '[^']*/${name}\\.js'`)), file).toEqual([]);
    }
  });

  it('names each folder as the code works it out', () => {
    const home = os.homedir();
    if (process.platform === 'win32') expect(defaultCacheDir({ LOCALAPPDATA: 'L' })).toBe(path.join('L', 'draftsman'));
    else expect(defaultCacheDir({}).replace(home, '~')).toBe('~/.cache/draftsman');
    expect(defaultCacheDir({ XDG_CACHE_HOME: 'X' })).toBe(path.join('X', 'draftsman'));
    for (const place of ['`~/.cache/draftsman`', '`$XDG_CACHE_HOME`', '`%LOCALAPPDATA%\\draftsman`', '`DRAFTSMAN_CACHE_DIR`']) expect(page).toContain(place);
    // What is in the cache: every folder name joined to it.
    const inside = new Set(sources.flatMap((s) => [...s.code.matchAll(/path\.join\(this\.(?:o\.cacheDir|dir), '(\w+)'/g)].map((m) => m[1]!)));
    expect([...inside].sort()).toEqual(['batches', 'changes', 'search']);
    // And in .draftsman.
    const own = new Set(sources.flatMap((s) => [...s.code.matchAll(/'\.draftsman', '([\w.]+)'/g)].map((m) => m[1]!)));
    own.add(path.posix.basename(BRAND_PATH));
    expect([...own].sort()).toEqual(['brand.json', 'config.json', 'criteria', 'gdocs']);
    for (const f of ['`config.json`', '`brand.json`', '`criteria/`', '`gdocs/<document ID>/`']) expect(page).toContain(f);
    expect(EXPORT_RECORD).toBe('.draftsman-export.json'); // in the export folder, and goes with it
  });

  it('names every key, and every store they are in', async () => {
    const accounts = new Set<string>(['google', 'google-client-secret']);
    for (const f of readdirSync('sources').filter((n) => n.endsWith('.json') && !n.includes('schema'))) {
      const def = JSON.parse(readFileSync(path.join('sources', f), 'utf8')) as { id: string; auth?: { env?: string; idEnv?: string } };
      if (def.auth?.env) accounts.add(def.id);
      if (def.auth?.idEnv) [`${def.id}-client-id`, `${def.id}-client-secret`].forEach((a) => accounts.add(a));
    }
    const table = /\| Account \|[\s\S]*?\n\n/.exec(page)![0];
    const named = table.split('\n').slice(2).flatMap((row) => [...row.split('|')[1]?.matchAll(/`([^`]+)`/g) ?? []].map((m) => m[1]!));
    expect(named.sort()).toEqual([...accounts].sort());
    // Keys go into a keychain from one place, the Google sign-in. People add the others themselves.
    expect(filesWith(/\['store', |'add-generic-password'/)).toEqual(['src/google.ts']);
    expect(page).toContain('secret-tool clear service draftsman\n');
    expect(page).toContain('security delete-generic-password -s draftsman -a google');
    // A name that can't be: this only asks where the folder is.
    const said = await windowsKeys({ LOCALAPPDATA: path.join(os.tmpdir(), 'draftsman-no-such') }, async () => undefined).remove('nothing');
    expect(said).toBe(false);
  });

  it('names what is kept in Google Drive, in the panel and in Word files', () => {
    expect(page).toContain(`"${IMAGES_FOLDER}"`);
    expect(page).toContain(`\`${PACK_STORAGE}\``);
    expect(filesWith(/\.setItem\(|document\.cookie\s*=|indexedDB|sessionStorage/)).toEqual(['src/panels/word/pack.ts']);
    expect(filesWith(/\bputPart\(|\bputMailbox\(/)).toEqual(['src/formats/docx-mailbox.ts', 'src/panel-mailbox.ts']);
  });

  it('has a way out of every app works-with.md has a way into', () => {
    const apps = [...readFileSync('docs/works-with.md', 'utf8').split('\n## Setup')[1]!.split('\n## ')[0]!.matchAll(/^### (.+)$/gm)].map((m) => m[1]!);
    expect(apps.length).toBeGreaterThan(7);
    const table = /\| App \| How \|[\s\S]*?\n\n/.exec(page)![0];
    const words: Record<string, string> = { 'GitHub Copilot in VS Code': 'VS Code with Copilot', 'Any other app': 'Any other app' };
    for (const app of apps) expect(table, app).toContain(`| ${words[app] ?? app}`);
  });

  it('is linked from both front pages', () => {
    expect(readFileSync('README.md', 'utf8')).toContain('(docs/removing-draftsman.md)');
    expect(readFileSync('docs/README.md', 'utf8')).toContain('(removing-draftsman.md)');
  });
});

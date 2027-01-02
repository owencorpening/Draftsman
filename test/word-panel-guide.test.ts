// The guide to the Word side panel (docs/getting-started/word-panel.md) uses
// the panel's own words, names the address in one place, and its pictures are
// drawn from the built panel.

import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { beforeAll, describe, expect, it } from 'vitest';

import { DEFAULT_BASE } from '../scripts/build-word-panel.js';
import { drawPanelPictures, type PanelPicture } from '../scripts/word-panel-pictures.js';
import { MAX_RUN_WORDS } from '../src/document-checks.js';
import { PACK_WHY } from '../src/panels/word/pack.js';
import { TEST_CHROME, testBrowserPath } from './test-browser.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (f: string) => readFile(path.join(ROOT, f), 'utf8');
/** Words as the guide and the panel may both write them: quotes alike, spaces squashed. */
const plain = (s: string) => s.replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

/** Bold in the guide that isn't on the panel: Word's and Windows' own words, what to ask the AI, and lead-ins. */
const NOT_THE_PANEL = [
  'Status: in 1.0 (Jan 12).', 'Home', 'Add-ins', 'More Settings', 'Office Add-ins', 'Upload My Add-in', 'Upload',
  'Properties', 'Sharing', 'Share', 'File', 'Options', 'Trust Center', 'Trust Center Settings', 'Trusted Add-in Catalogs', 'Catalog Url', 'Add catalog', 'Show in Menu', 'OK', 'Advanced', 'SHARED FOLDER', 'Add',
  'Cmd+Shift+G', 'Tab', 'Enter', 'View Alt Text', 'Mark as decorative', 'save it',
  'Set up my brand with Draftsman.', 'Get article.docx ready for the side panel',
  'The panel:', 'The key:', 'The list and your decisions', 'Your brand',
  'Whether looks that come from a style are on your brand.', 'Every color for certain.', 'Color, fonts, spacing and long blocks outside the main text.', 'Pictures that float beside the text.', 'Groups, drawn shapes, ink and pictures in an old Word format.', 'Whether alt text is any good.', 'Everything else that makes a document accessible,',
];

let guide: string;
let panel: string;
beforeAll(async () => {
  guide = await read('docs/getting-started/word-panel.md');
  const code = await Promise.all(['panels/word/taskpane.html', 'panels/word/taskpane.css', 'panels/word/manifest.xml', 'src/panels/word/taskpane.ts', 'src/panels/word/strip.ts', 'src/panels/word/pack.ts'].map(read));
  panel = plain(code.join('\n'));
});

describe('the Word panel guide', () => {
  it('names only buttons and headings the panel has', () => {
    const bold = [...new Set([...guide.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => plain(m[1]!)))];
    for (const b of bold.filter((x) => !NOT_THE_PANEL.includes(x))) {
      // As a whole label: between tags, in quotes, or an attribute's value.
      const labels = [`>${b}<`, `'${b}'`, `"${b}"`];
      expect(labels.some((l) => panel.includes(l)), `"${b}" is bold in the guide, but the panel has no such label`).toBe(true);
    }
    // The release prep takes the status line out, and this test runs after it too.
    for (const n of NOT_THE_PANEL.filter((x) => !x.startsWith('Status:'))) expect(bold, `"${n}" is no longer bold in the guide; take it off this test's list`).toContain(n);
  });

  it('quotes the panel word for word', () => {
    const quoted = [...guide.matchAll(/"([^"\n]+)"/g)].map((m) => plain(m[1]!)).filter((q) => q !== '1 of 2' && q !== '1 unknown');
    expect(panel).toContain('} unknown`');
    expect(quoted.length).toBeGreaterThan(8);
    for (const q of quoted) expect(panel, `the guide quotes "${q}"`).toContain(q);
    for (const why of Object.values(PACK_WHY)) expect(plain(guide)).toContain(`"${plain(why)}"`);
    expect(guide).toContain(`over ${MAX_RUN_WORDS} words`);
  });

  it('has the panel’s address once, the one the build uses', () => {
    expect(guide.split(DEFAULT_BASE).length - 1).toBe(1);
    expect(guide).toContain(`\n[manifest]: ${DEFAULT_BASE}manifest.xml\n`);
    expect(guide).toContain('][manifest]');
  });

  it('shows pictures that are there, and says they are sample data', () => {
    const pictures = [...guide.matchAll(/!\[[^\]]+\]\(([^)]+)\)\n\n\*([^*]+)\*/g)];
    expect(pictures.map((m) => m[1])).toEqual(['word-panel/free.png', 'word-panel/with-pack.png']);
    for (const [, file, caption] of pictures) {
      expect(existsSync(path.join(ROOT, 'docs/getting-started', file!))).toBe(true);
      expect(caption).toContain('Sample data');
    }
  });

  it('is linked from the docs index and the Word guide', async () => {
    expect(await read('docs/README.md')).toContain('(getting-started/word-panel.md)');
    expect(await read('docs/getting-started/word.md')).toContain('(word-panel.md)');
  });
});

describe('the guide’s pictures (npm run word-panel-pictures)', () => {
  it('draw the built panel, and every button on it is in the guide', async () => {
    if (!existsSync(testBrowserPath())) throw new Error(`This test needs Chrome for Testing ${TEST_CHROME}. Run: npm run test-browser`);
    const out = await mkdtemp(path.join(tmpdir(), 'draftsman-guide-'));
    let drawn: PanelPicture[];
    try {
      drawn = await drawPanelPictures({ out, executablePath: testBrowserPath(), noSandbox: true });
      for (const p of drawn) expect((await readFile(p.file)).subarray(1, 4).toString()).toBe('PNG');
    } finally {
      await rm(out, { recursive: true, force: true });
    }
    const [free, pack] = drawn;
    for (const p of drawn) {
      expect(p.text).toContain('Sample data');
      for (const b of new Set(p.buttons)) expect(plain(guide), `the panel's ${b} button isn't in the guide`).toContain(`**${plain(b)}**`);
    }
    expect([...new Set(free!.buttons)]).toEqual(['Check again', 'Jump', 'Skip', 'Unlock']);
    expect([...new Set(pack!.buttons)]).toEqual(['Check again', 'Jump', 'Skip', 'Apply', 'Save', 'Don’t save', 'Approve', 'Reject', 'Decorative']);
    // Unlocking takes away the line that says alt text needs the pack.
    expect(free!.text).toContain('come with the Accessibility and Brand Pack');
    expect(pack!.text).not.toContain('come with the Accessibility and Brand Pack');
  });
});

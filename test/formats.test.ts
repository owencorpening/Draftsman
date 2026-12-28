import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { findSummary } from '../src/carousel.js';
import { renumberFigures } from '../src/figures.js';
import {
  adapterFor,
  analyze,
  applySplices,
  escapeViewLine,
  escapeViewText,
  FormatError,
  lineSplices,
  looksLikeGoogleDoc,
  markdownAdapter,
  StaleViewError,
} from '../src/formats/index.js';
import { MAX_DIFF_CELLS } from '../src/formats/diff.js';
import { placeInArticle } from '../src/images.js';
import { findLists } from '../src/lists.js';
import { findBlockquotes, locateQuote } from '../src/quotes.js';
import { findSlots, markSlot } from '../src/slots.js';
import { findTables } from '../src/tables.js';
import { workspace } from './helpers.js';

const DEMO = path.resolve(import.meta.dirname, '../demo/article.md');

/** A small seeded random number generator, so the round-trip test is the same on every run. */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const roundTrips = (before: string, after: string) => expect(applySplices(before, lineSplices(before, after))).toBe(after);

describe('line splices', () => {
  it('finds nothing to do when the text is the same', () => {
    expect(lineSplices('a\nb\n', 'a\nb\n')).toEqual([]);
    expect(lineSplices('', '')).toEqual([]);
  });

  it('matches an unchanged line of text before any blank line', () => {
    expect(lineSplices('Goes.\n\nStays.\n\nEnd.\n', 'Stays.\n\nNew.\n\nEnd.\n')).toEqual([
      { start: 1, remove: ['Goes.', ''], insert: [] },
      { start: 4, remove: [], insert: ['', 'New.'] },
    ]);
  });

  it('gives one splice per changed place, numbered by the old lines', () => {
    const before = ['1', '2', 'Figure 2. B', '4', '5', 'Figure 1. A', '7', ''].join('\n');
    const after = ['1', '2', 'Figure 1. B', '4', '5', 'Figure 2. A', '7', ''].join('\n');
    expect(lineSplices(before, after)).toEqual([
      { start: 3, remove: ['Figure 2. B'], insert: ['Figure 1. B'] },
      { start: 6, remove: ['Figure 1. A'], insert: ['Figure 2. A'] },
    ]);
    roundTrips(before, after);
  });

  it('handles a pure insert, a pure delete, and changes at either end', () => {
    expect(lineSplices('a\nc\n', 'a\nb\nc\n')).toEqual([{ start: 2, remove: [], insert: ['b'] }]);
    expect(lineSplices('a\nb\nc\n', 'a\nc\n')).toEqual([{ start: 2, remove: ['b'], insert: [] }]);
    expect(lineSplices('a\nb\n', 'a\nb\nc\n')).toEqual([{ start: 3, remove: [], insert: ['c'] }]);
    expect(lineSplices('a\nb\n', 'z\nb\n')).toEqual([{ start: 1, remove: ['a'], insert: ['z'] }]);
    for (const [b, a] of [
      ['a\nc\n', 'a\nb\nc\n'],
      ['a\nb\nc\n', 'a\nc\n'],
      ['a\nb\n', 'a\nb\nc\n'],
      ['a\nb\n', 'z\nb\n'],
      ['', 'x\n'],
      ['x\n', ''],
    ] as const) {
      roundTrips(b, a);
    }
  });

  it('keeps the old line endings and final newline when applied', () => {
    expect(applySplices('a\r\nb\r\n', [{ start: 2, remove: ['b'], insert: ['c', 'd'] }])).toBe('a\r\nc\r\nd\r\n');
    expect(applySplices('a\nb', [{ start: 1, remove: ['a'], insert: [] }])).toBe('b');
  });

  it("refuses a splice that doesn't match the text it removes", () => {
    expect(() => applySplices('a\nb\n', [{ start: 2, remove: ['x'], insert: [] }])).toThrow(/doesn't match/);
    expect(() => applySplices('a\nb\n', [{ start: 9, remove: ['b'], insert: [] }])).toThrow(/doesn't match/);
  });

  it('round-trips random edits', () => {
    const next = random(7);
    const words = ['alpha', 'beta', 'gamma', '', 'delta', '| a | b |', '- item'];
    for (let run = 0; run < 300; run++) {
      const before = Array.from({ length: Math.floor(next() * 40) }, () => words[Math.floor(next() * words.length)]!);
      const after = [...before];
      const edits = Math.floor(next() * 6);
      for (let e = 0; e < edits; e++) {
        const at = Math.floor(next() * (after.length + 1));
        const kind = next();
        if (kind < 0.4) after.splice(at, 0, words[Math.floor(next() * words.length)]!);
        else if (kind < 0.7) after.splice(at, 1);
        else if (at < after.length) after[at] = `changed ${run} ${e}`;
      }
      const b = before.join('\n') + '\n';
      const a = after.join('\n') + '\n';
      const splices = lineSplices(b, a);
      expect(applySplices(b, splices)).toBe(a);
      // Splices are in order and don't overlap.
      for (let k = 1; k < splices.length; k++) {
        expect(splices[k]!.start).toBeGreaterThan(splices[k - 1]!.start + splices[k - 1]!.remove.length - 1);
      }
    }
  });

  it('falls back to one splice for the middle of a very large change', () => {
    const size = Math.ceil(Math.sqrt(MAX_DIFF_CELLS)) + 1;
    const before = Array.from({ length: size }, (_, i) => `old ${i}`).join('\n') + '\n';
    const after = Array.from({ length: size }, (_, i) => `new ${i}`).join('\n') + '\n';
    const splices = lineSplices(before, after);
    expect(splices).toHaveLength(1);
    roundTrips(before, after);
  });

  it("round-trips the jobs' own edits on the demo article", async () => {
    const demo = await readFile(DEMO, 'utf8');
    const slot = findSlots(demo)[0]!;
    const edits = [
      markSlot(demo, 1, 'a water tower').text,
      placeInArticle(demo, slot.line, slot.column, slot.markdown, '![A tower](images/tower.jpg)', ['Photo by Someone, Pixabay.']).text,
      renumberFigures(`${demo}\n![b](images/b.png)\n\n*Figure 2. B.*\n\n![a](images/a.png)\n\n*Figure 1. A.*\n\nSee Figure 1.\n`).text,
      demo.replace('## What helps', '## What helps\n\nA new paragraph.\n\n- and\n- a list'),
    ];
    for (const after of edits) {
      expect(after).not.toBe(demo);
      roundTrips(demo, after);
    }
  });
});

describe('the markdown adapter', () => {
  it('opens .md and .markdown, any case', () => {
    expect(adapterFor('post.md')).toBe(markdownAdapter);
    expect(adapterFor('notes/Post.MARKDOWN')).toBe(markdownAdapter);
  });

  it('takes Word files, refuses Google Docs as not supported yet, and anything else as not an article', () => {
    expect(adapterFor('post.docx').kind).toBe('docx');
    expect(() => adapterFor('post.txt')).toThrow(FormatError);
    expect(() => adapterFor('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit')).toThrow(/looks like a Google Doc, and Google Docs can't be opened here/);
    expect(() => adapterFor('post.txt')).toThrow(/not a markdown file \(\.md or \.markdown\) or a Word file \(\.docx\)/);
  });

  it('recognises Google Doc links and IDs', () => {
    expect(looksLikeGoogleDoc('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit')).toBe(true);
    expect(looksLikeGoogleDoc('https://docs.google.com/document/u/1/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit')).toBe(true);
    expect(looksLikeGoogleDoc('1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdef')).toBe(true);
    expect(looksLikeGoogleDoc('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit')).toBe(false);
    expect(looksLikeGoogleDoc('post.md')).toBe(false);
  });

  it("reads the file's own text, maps each line to itself and versions it by its hash", async () => {
    const ws = await workspace();
    const view = await markdownAdapter.read('post.md', ws.dir);
    const text = await readFile(ws.article, 'utf8');
    expect(view.kind).toBe('markdown');
    expect(view.target).toBe(ws.article);
    expect(view.text).toBe(text);
    expect(view.version).toMatch(/^[0-9a-f]{64}$/);
    expect(view.source(1)).toEqual({ kind: 'markdown', line: 1 });
    expect(view.source(5)).toEqual({ kind: 'markdown', line: 5 });
    expect(view.source(0)).toBeUndefined();
    expect(view.source(99)).toBeUndefined();
  });

  it("writes the job's new text byte for byte, line endings included, and reports the splices", async () => {
    const ws = await workspace({ article: '# T\r\n\r\nFigure 2. B.\r\n\r\nFigure 1. A.\r\n' });
    const view = await markdownAdapter.read(ws.article, ws.dir);
    const after = renumberFigures(view.text).text;
    const { view: written, splices } = await markdownAdapter.write(view, after);
    expect(await readFile(ws.article, 'utf8')).toBe(after);
    expect(after).toContain('\r\n');
    expect(splices).toHaveLength(2);
    expect(written.text).toBe(after);
    expect(written.version).not.toBe(view.version);
  });

  it('writes nothing when the text is the same', async () => {
    const ws = await workspace();
    const view = await markdownAdapter.read(ws.article, ws.dir);
    const result = await markdownAdapter.write(view, view.text);
    expect(result.splices).toEqual([]);
    expect(result.view.version).toBe(view.version);
  });

  it('refuses an edit against a file that changed since it was read, and changes nothing', async () => {
    const ws = await workspace();
    const view = await markdownAdapter.read(ws.article, ws.dir);
    await writeFile(ws.article, view.text + '\nEdited elsewhere.\n');
    const now = await readFile(ws.article, 'utf8');
    await expect(markdownAdapter.write(view, view.text.replace('Lights', 'Beacons'))).rejects.toThrow(StaleViewError);
    expect(await readFile(ws.article, 'utf8')).toBe(now);
  });

  it("says when the file doesn't exist", async () => {
    const ws = await workspace();
    await expect(markdownAdapter.read('missing.md', ws.dir)).rejects.toThrow(/does not exist/);
  });
});

describe('analyze', () => {
  it("gives what every finder finds, the same through the markdown view as on the file", async () => {
    const demo = await readFile(DEMO, 'utf8');
    const view = await markdownAdapter.read(DEMO, process.cwd());
    const a = analyze(view.text);
    expect(a).toEqual(analyze(demo));
    expect(a.slots).toEqual(findSlots(demo));
    expect(a.tables).toEqual(findTables(demo));
    expect(a.lists).toEqual(findLists(demo));
    expect(a.blockquotes).toEqual(findBlockquotes(demo));
    expect(a.summary).toEqual(findSummary(demo));
    expect(a.slots.length).toBe(3);
    expect(a.tables.length).toBe(2);
    expect(a.summary).not.toBeNull();
    expect(a.summaryError).toBeNull();
  });

  it('lists figure captions and whether they are out of order', () => {
    const a = analyze('*Figure 2. B.*\n\n*Figure 1. A.*\n');
    expect(a.figures).toEqual([
      { line: 1, number: '2' },
      { line: 3, number: '1' },
    ]);
    expect(a.figuresOutOfOrder).toBe(true);
    expect(analyze('Figure 1. A.\n').figuresOutOfOrder).toBe(false);
  });
});

describe('escaping text for a view', () => {
  it('escapes every block start, and drops leading spaces', () => {
    expect(escapeViewLine('# Not a heading')).toBe('\\# Not a heading');
    expect(escapeViewLine('#')).toBe('\\#');
    expect(escapeViewLine('> not a quote')).toBe('\\> not a quote');
    expect(escapeViewLine('- not a list')).toBe('\\- not a list');
    expect(escapeViewLine('* not a list')).toBe('\\* not a list');
    expect(escapeViewLine('+ not a list')).toBe('\\+ not a list');
    expect(escapeViewLine('12. not a list')).toBe('12\\. not a list');
    expect(escapeViewLine('3) not a list')).toBe('3\\) not a list');
    expect(escapeViewLine('| a | b |')).toBe('\\| a | b |');
    expect(escapeViewLine('```js')).toBe('\\```js');
    expect(escapeViewLine('~~~')).toBe('\\~~~');
    expect(escapeViewLine('===')).toBe('\\===');
    expect(escapeViewLine('___')).toBe('\\___');
    expect(escapeViewLine('        indented')).toBe('indented');
    expect(escapeViewLine('Plain text.')).toBe('Plain text.');
    expect(escapeViewLine('2026 was a dry year.')).toBe('2026 was a dry year.');
    expect(escapeViewLine('**Bold** start')).toBe('**Bold** start');
    expect(escapeViewLine('*Figure 1. A caption.*')).toBe('*Figure 1. A caption.*');
    expect(escapeViewLine('-5 degrees overnight')).toBe('-5 degrees overnight');
    expect(escapeViewLine('#hashtag')).toBe('#hashtag');
    expect(escapeViewLine('* * *')).toBe('\\* * *');
    expect(escapeViewLine('---')).toBe('\\---');
  });

  it('never escapes an image placeholder', () => {
    expect(escapeViewLine('![a water tower](draftsman:pending)')).toBe('![a water tower](draftsman:pending)');
  });

  it('splits soft line breaks into lines, each escaped, with no blank lines', () => {
    expect(escapeViewText('First\u000b- second\n\n# third')).toEqual(['First', '\\- second', '\\# third']);
  });

  it("leaves the finders seeing no structure that isn't there, but still finds a placeholder", () => {
    const paragraphs = [
      '# Not a heading',
      '- not a list',
      '1. not a list',
      '> not a quote',
      '| a | b |',
      '| --- | --- |',
      '```',
      'Summary',
      '===',
      '![a water tower](draftsman:pending)',
    ];
    const view = paragraphs.flatMap((p) => [...escapeViewText(p), '']).join('\n');
    const a = analyze(view);
    expect(a.tables).toEqual([]);
    expect(a.lists).toEqual([]);
    expect(a.blockquotes).toEqual([]);
    expect(a.summary).toBeNull();
    expect(a.slots.map((s) => s.description)).toEqual(['a water tower']);
  });

  it("doesn't change what the word-for-word quote check sees", () => {
    const view = [escapeViewLine('1. Water is local, and so is the work.'), '', escapeViewLine('# Every town needs an operator.'), ''].join('\n');
    expect(locateQuote(view, '1. Water is local, and so is the work.').startLine).toBe(1);
    expect(locateQuote(view, '# Every town needs an operator.').startLine).toBe(3);
  });
});

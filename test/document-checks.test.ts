// The six checks the side panels run (src/document-checks.ts, docs/document-checks.md).

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  checkAltText,
  checkBlockiness,
  checkColors,
  checkContrast,
  checkDocument,
  checkFonts,
  checkSpacing,
  type Block,
  type BrandProfile,
  type DocumentModel,
  type Paragraph,
  type ParagraphKind,
  type Picture,
  type Run,
} from '../src/document-checks.js';
import { checkMailbox, type MailboxFinding } from '../src/mailbox.js';
import { browserSafety } from './browser-safe.js';
import { markdownModel } from './markdown-model.js';

const run = (text: string, look: Partial<Run> = {}): Run => ({ type: 'text', text, ...look });
const p = (content: string | Paragraph['content'], more: Partial<Paragraph> = {}): Paragraph => ({
  type: 'paragraph',
  kind: 'text',
  content: typeof content === 'string' ? (content ? [run(content)] : []) : content,
  ...more,
});
const kind = (k: ParagraphKind, text = 'Some words') => p(text, { kind: k });
const picture = (id: string, more: Partial<Picture> = {}): Picture => ({ type: 'picture', id, ...more });
const doc = (...blocks: Block[]): DocumentModel => ({ blocks });
const table = (...cells: Block[]): Block => ({ type: 'table', header: true, rows: [cells.map((c) => [c])] });
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

const BRAND: BrandProfile = {
  palette: ['#1f2933', '#FFF', '#1F4E79'],
  fonts: ['Source Sans 3', 'Lora'],
  spacing: { text: { before: 0, after: 8 }, heading: { before: 18 }, table: { after: 0 } },
};

/** Every finding goes in a mailbox; the format has to take them. */
function fitsTheMailbox(findings: MailboxFinding[]) {
  const checked = checkMailbox(JSON.stringify({ version: 2, findings, altText: [], corrections: [], log: [] }));
  expect(checked).toMatchObject({ ok: true });
}

/** One document with something for every check. */
const MIXED = doc(
  p([run('A title', { color: '#1F2933', font: 'Lora' })], { kind: 'heading', spaceBefore: 12, spaceAfter: 3 }),
  p([run('The river has ', { color: '#1f2933', font: 'lora' }), run('three ', { color: '#C00' }), run('dams', { color: '#cc0000', font: 'Arial' }), run(' above it.')], {
    spaceBefore: 0,
    spaceAfter: 8.02,
  }),
  p('', { spaceAfter: 0 }),
  table(p([run('Head', { color: '#fff', highlight: '#1f4e79' })], { spaceAfter: 0 }), p([run('Pale', { color: '#ffffff' }), picture('t1')], { spaceAfter: 6 })),
  p([picture('a', { altText: 'A dam' }), picture('b', { altText: '  ' }), picture('c', { decorative: true })]),
  p([run(words(301), { font: 'Courier New', color: 'auto' })], { spaceBefore: 6, spaceAfter: 10 }),
);

describe('all six checks', () => {
  const { metrics, findings } = checkDocument(MIXED, BRAND);

  it('count what is in the document', () => {
    expect(metrics).toMatchObject({
      blockiness: { longestRun: { words: 301, paragraphs: 1 }, words: 312, breaks: 3, headings: 1 },
      colorDrift: { places: 1, colors: ['#cc0000'] },
      fontDrift: { places: 2, fonts: ['Arial', 'Courier New'] },
      spacing: { paragraphs: 4 },
      contrast: { places: 1, lowest: 1, unknown: { places: 0, first: null } },
      altText: { pictures: 4, withAltText: 1, decorative: 1, missing: 2 },
    });
  });

  it('say where, counting paragraphs as the mailbox does', () => {
    expect(findings.map((f) => [f.id, f.location.paragraph])).toEqual([
      ['blockiness-1', 6],
      ['color-drift-1', 1],
      ['font-drift-1', 1],
      ['font-drift-2', 6],
      ['spacing-1', 0],
      ['spacing-2', 2],
      ['spacing-3', 4],
      ['spacing-4', 6],
      ['contrast-1', 4],
      ['alt-missing-1', 4],
      ['alt-missing-2', 5],
    ]);
    expect(findings[1]!.location).toEqual({ type: 'text', paragraph: 1, text: 'three dams', before: 'The river has ', after: ' above it.' });
    fitsTheMailbox(findings);
  });

  it('give the same alone', () => {
    const alone = [checkBlockiness(MIXED), checkColors(MIXED, BRAND), checkFonts(MIXED, BRAND), checkSpacing(MIXED, BRAND), checkContrast(MIXED), checkAltText(MIXED)];
    expect(alone.flatMap((c) => c.findings)).toEqual(findings);
    expect(alone.map((c) => c.metric)).toEqual(Object.values(metrics));
  });

  it('give the same every time, and leave the input as it was', () => {
    const freeze = <T>(v: T): T => {
      if (typeof v === 'object' && v) Object.values(Object.freeze(v)).forEach(freeze);
      return v;
    };
    const [d, b] = [structuredClone(MIXED), structuredClone(BRAND)];
    expect(checkDocument(freeze(d), freeze(b))).toEqual({ metrics, findings });
    expect([d, b]).toEqual([MIXED, BRAND]);
  });

  it.each([
    ['empty', doc()],
    ['only empty paragraphs', doc(p(''), p('  '))],
    ['no text', doc(p([picture('a', { altText: 'A dam' })]))],
    ['no pictures', doc(p('Hello there.'))],
    ['an empty table', doc({ type: 'table', header: false, rows: [] })],
  ])('take a document with nothing much in it: %s', (_, d) => {
    const { metrics: m, findings: f } = checkDocument(d, BRAND);
    expect(f).toEqual([]);
    expect(m.contrast.lowest).toBeNull();
    const numbers = JSON.stringify(m, (_k, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? 'BAD' : v));
    expect(numbers).not.toContain('BAD');
    if (!m.blockiness.words) expect(m.blockiness.score).toBe(0);
  });

  it('use no Node, editor or network code', () => {
    // mailbox.ts is imported for its types only.
    expect(browserSafety('src/document-checks.ts')).toEqual({ errors: [], packages: ['zod'] });
    expect(readFileSync('src/document-checks.ts', 'utf8')).toContain("import type { Fix, MailboxFinding } from './mailbox.js'");
  });
});

describe('blockiness', () => {
  // From oat-tools fe42b0ae1bd5ac2e0c951d5101939f479666f2af:
  // node tools/blockiness/blockiness-report.js <file> --json
  it.each([
    ['demo/article.md', 16, 55, 2],
    ['demo/before-after/one-prompt/before.md', 63, 203, 2],
    ['demo/before-after/tables/before.md', 22, 78, 1],
    ['demo/before-after/one-prompt/after/markdown/article.md', 57, 203, 2],
  ])('%s has the score the oat-tools report gives', (file, score, longest, paragraphs) => {
    expect(checkBlockiness(markdownModel(readFileSync(file, 'utf8'))).metric).toMatchObject({ score, longestRun: { words: longest, paragraphs } });
  });

  const longest = (...between: Block[]) => checkBlockiness(doc(p(words(200)), ...between, p(words(150)))).metric.longestRun.words;
  it.each<[string, Block]>([
    ...(['heading', 'quote', 'pullquote', 'code'] as const).map((k): [string, Block] => [k, kind(k)]),
    ['rule', p('', { kind: 'rule' })],
    ['picture', p([picture('a')])],
    ['picture, then words', p([picture('a'), run(' words')])],
    ['table', table(p('a'))],
  ])('is broken up by: %s', (_, block) => {
    expect(longest(block)).toBe(200);
  });

  it.each<[string, Block[]]>([
    ['list items', [kind('list-item'), kind('list-item')]],
    ['a list typed by hand', [p('✅ one\n✅ two')]],
    ['a label and its list', [p('Good points:'), kind('list-item')]],
    ['a label and its list in one paragraph', [p('Good points:\n- one')]],
    ['a caption', [kind('caption')]],
    ['an empty paragraph', [p('')]],
    ['a shape or ink alone', [p([picture('a', { kind: 'shape' }), picture('b', { kind: 'ink' })])]],
  ])('is not broken up, or added to, by: %s', (_, blocks) => {
    expect(longest(...blocks)).toBe(350);
  });

  it('counts the words of a label with no list, and of text before a picture', () => {
    expect(longest(p('Good points:'))).toBe(352);
    expect(longest(p([run('Two words '), picture('a')]))).toBe(352);
  });

  it('counts a quote of several paragraphs as one break', () => {
    expect(checkBlockiness(doc(kind('quote'), kind('quote'), p(''), kind('quote'))).metric.breaks).toBe(2);
  });

  it('is a finding over 300 words, not at 300', () => {
    expect(checkBlockiness(doc(p(words(150)), p(words(150)))).findings).toEqual([]);
    const { findings } = checkBlockiness(doc(table(p('a'), p('b')), kind('heading'), p('One'), kind('list-item'), p(words(300)), kind('heading')));
    expect(findings).toMatchObject([{ kind: 'blockiness', location: { paragraph: 3, text: 'One', paragraphs: 3 }, message: expect.stringContaining('301 words') as string }]);
    expect(findings[0]).not.toHaveProperty('fix');
    fitsTheMailbox(findings);
  });
});

describe('color drift', () => {
  const colored = (...colors: (string | undefined)[]) => doc(...colors.map((color) => p([run('Text', color === undefined ? {} : { color })])));

  it('takes #ABC, #aabbcc and #AABBCC as one color', () => {
    expect(checkColors(colored('#ABC', '#aabbcc', '#AABBCC'), { ...BRAND, palette: ['#abc'] }).metric.places).toBe(0);
    expect(checkColors(colored('#ABC', '#aabbcc', '#AABBCC'), BRAND).metric).toEqual({ places: 3, colors: ['#aabbcc'] });
  });

  it('never guesses a color the document doesn’t give', () => {
    const d = colored(undefined, 'auto', 'inherit', '');
    expect(checkColors(d, BRAND).metric.places).toBe(0);
    expect(checkContrast(d).metric).toEqual({ places: 0, lowest: null, unknown: { places: 0, first: null } });
  });

  it('has a fix only when the brand has one color', () => {
    expect(checkColors(colored('#C00'), BRAND).findings[0]).not.toHaveProperty('fix');
    const { findings } = checkColors(colored('#C00'), { ...BRAND, palette: ['#1F2933', '#1f2933'] });
    expect(findings[0]!.fix).toEqual({ set: 'color', from: '#cc0000', to: '#1f2933' });
    fitsTheMailbox(findings);
  });

  it('leaves out text that is only space, and splits where another color comes between', () => {
    const d = doc(p([run('a', { color: '#c00' }), run(' ', { color: '#0c0' }), run('b', { color: '#c00' })]));
    expect(checkColors(d, BRAND).findings.map((f) => f.location)).toMatchObject([{ text: 'a', after: ' b' }, { text: 'b', before: 'a ' }]);
  });

  it('checks nothing against an empty palette, and names a color it can’t read', () => {
    expect(checkColors(colored('#C00'), { ...BRAND, palette: [] }).metric.places).toBe(0);
    expect(() => checkColors(colored('#C00'), { ...BRAND, palette: ['navy'] })).toThrow('"navy"');
  });
});

describe('font drift', () => {
  const inFont = (font: string) => doc(p([run('Text', { font })]));

  it('doesn’t mind capitals or spaces, or a font that isn’t given', () => {
    for (const font of ['source sans 3', ' Lora ', '']) expect(checkFonts(inFont(font), BRAND).metric.places).toBe(0);
  });

  it('has a fix only when the brand has one font', () => {
    expect(checkFonts(inFont('Arial'), BRAND).findings[0]).not.toHaveProperty('fix');
    const { findings } = checkFonts(inFont('Arial'), { ...BRAND, fonts: ['Lora'] });
    expect(findings[0]!.fix).toEqual({ set: 'font', from: 'Arial', to: 'Lora' });
    fitsTheMailbox(findings);
  });
});

describe('spacing', () => {
  it('fixes only the sides that are off, and leaves alone what isn’t given', () => {
    const { findings } = checkSpacing(doc(p('Both', { spaceBefore: 6, spaceAfter: 10 }), p('One', { spaceBefore: 0, spaceAfter: 10 }), p('None'), kind('quote')), BRAND);
    expect(findings.map((f) => f.fix)).toEqual([
      { set: 'spacing', from: { before: 6, after: 10 }, to: { before: 0, after: 8 } },
      { set: 'spacing', from: { after: 10 }, to: { after: 8 } },
    ]);
    expect(findings[1]!.message).toBe('The space after this paragraph is 10 pt, and the brand’s is 8 pt.');
    fitsTheMailbox(findings);
  });
});

describe('contrast', () => {
  const check = (color: string, highlight?: string) => checkContrast(doc(p([run('Text', { color, ...(highlight && { highlight }) })])));

  it('is under 4.5:1 for #777777 on white, and over it for #767676', () => {
    const { metric, findings } = check('#777777');
    expect(metric.places).toBe(1);
    expect(metric.lowest).toBeCloseTo(4.478, 3);
    expect(findings[0]!.message).toContain('#777777 on white has a contrast of 4.48:1');
    expect(findings[0]).not.toHaveProperty('fix');
    expect(check('#767676').metric.places).toBe(0);
  });

  it('is measured on the highlight', () => {
    expect(check('#ffffff', '#1f4e79').metric.places).toBe(0);
    expect(check('#000', '#1f2933').findings[0]!.message).toContain('#000000 on the #1f2933 behind it');
  });

  it('counts the places it can’t measure, and never as a finding', () => {
    const unknown = { places: 1, first: 'Text' };
    expect(check('#777777', 'none')).toEqual({ metric: { places: 0, lowest: null, unknown }, findings: [] });
    const shown = (look: Partial<Run>) => checkContrast(doc(p([run('Text', look)]))).metric;
    expect(shown({ shownColor: 'unknown' })).toEqual({ places: 0, lowest: null, unknown });
    // The color it shows in wins from its own, and brand colors are compared with its own only.
    expect(shown({ color: '#000000', shownColor: '#ffffff' }).places).toBe(1);
    expect(checkColors(doc(p([run('Text', { shownColor: '#cc0000' })])), BRAND).metric.places).toBe(0);
  });

  it('compares the ratio before rounding, and never shows a low one as 4.50', () => {
    const { metric, findings } = check('#9a6c5a');
    expect(metric.lowest).toBeCloseTo(4.49999985, 7);
    expect(findings[0]!.message).toContain('a contrast of 4.4999999:1');
  });
});

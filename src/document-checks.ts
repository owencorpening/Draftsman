// The six checks the Word and Google Docs side panels run on a document:
// blockiness, color drift, font drift, spacing, contrast and alt text. Each
// takes a simple model of the document (and the brand profile, when it compares
// with one) and gives a metric, plus findings in the mailbox format.
// docs/document-checks.md says what each one counts.
//
// The panels run in a browser: nothing here may use Node, an editor or the
// network. The functions are pure; the same input gives the same output.

import { contrast, MIN_CONTRAST, rgb } from './contrast.js';
import type { Fix, MailboxFinding } from './mailbox.js';

// --- the document model ---

export const PARAGRAPH_KINDS = ['text', 'heading', 'list-item', 'quote', 'pullquote', 'code', 'caption', 'rule'] as const;
export type ParagraphKind = (typeof PARAGRAPH_KINDS)[number];

/** Text in one look. What the document doesn't say itself (inherited, automatic) is left out. */
export interface Run {
  type: 'text';
  text: string;
  font?: string;
  /** In points. No check uses it yet. */
  size?: number;
  /** Like #1f2933 or #abc. */
  color?: string;
  /** For contrast only: the color the text shows in, when that isn't `color`, such as one from a style. Anything but a color, such as "unknown", means it can't be told. */
  shownColor?: string;
  /** The color right behind the text: its highlight or, in a shaded paragraph or table cell, the shading. Left out, it's the white page; anything but a color means it can't be told. */
  highlight?: string;
}

export interface Picture {
  type: 'picture';
  /** The id the document gives it, as in a mailbox location. */
  id: string;
  altText?: string;
  /** Marked as needing no alt text. */
  decorative?: boolean;
  /**
   * What it is, when it isn't an ordinary picture: pictures or shapes grouped
   * together, a drawn shape, ink, or a picture saved the way old versions of
   * Word did. The Word panel can't put alt text in these.
   */
  kind?: PictureKind;
}

export type PictureKind = 'group' | 'shape' | 'ink' | 'old';

export interface Paragraph {
  type: 'paragraph';
  kind: ParagraphKind;
  /** In order. A horizontal rule or an empty paragraph has none. */
  content: (Run | Picture)[];
  /** In points; left out when the document doesn't say. */
  spaceBefore?: number;
  spaceAfter?: number;
}

export interface Table {
  type: 'table';
  /** Whether its first row is marked as a header. No check uses it yet. */
  header: boolean;
  /** Rows of cells; what is in a cell is in order too. */
  rows: Block[][][];
}

export type Block = Paragraph | Table;

/** Text outside the main text, such as a header, a footnote or a text box. */
export interface DocumentPart {
  /** In words the writer knows, to go after "in": "the header of section 2". */
  where: string;
  blocks: Block[];
}

export interface DocumentModel {
  /** The main text, in order, with every paragraph, empty ones too, so that they count as the mailbox counts them. */
  blocks: Block[];
  /** The rest of it. Only contrast and alt text are checked there, so that a header doesn't count as the article's text. */
  parts?: DocumentPart[];
}

// --- the brand profile ---

export interface Spacing {
  /** In points. */
  before?: number;
  after?: number;
}

export interface BrandProfile {
  /** Every color text may have. Empty: colors aren't checked. */
  palette: string[];
  /** Every font text may have. Empty: fonts aren't checked. */
  fonts: string[];
  /** For each kind of paragraph, and for all those in tables. What is left out isn't checked. */
  spacing: Partial<Record<ParagraphKind | 'table', Spacing>>;
}

// --- results ---

export interface Metrics {
  blockiness: {
    /** 0 and up; higher is blockier. */
    score: number;
    /** The most words of plain text with nothing to break them up, and over how many paragraphs. */
    longestRun: { words: number; paragraphs: number };
    words: number;
    breaks: number;
    headings: number;
  };
  /** Places, and the distinct colors in them, in order. */
  colorDrift: { places: number; colors: string[] };
  fontDrift: { places: number; fonts: string[] };
  spacing: { paragraphs: number };
  /**
   * Places under 4.5:1, and the lowest contrast of all the text measured, not
   * rounded; null when there was none. `unknown` counts the places with a color
   * that can't be measured, and gives the start of the first one's text.
   */
  contrast: { places: number; lowest: number | null; unknown: { places: number; first: string | null } };
  altText: { pictures: number; withAltText: number; decorative: number; missing: number };
}

export interface Checked<K extends keyof Metrics> {
  metric: Metrics[K];
  findings: MailboxFinding[];
}

/** The blockiness line: more words than this with no break is a finding. */
export const MAX_RUN_WORDS = 300;
/** Editors store spacing in steps as small as a twentieth of a point. */
const SAME_POINTS = 0.05;
const CONTEXT = 30;

// --- walking the document ---

interface Place {
  paragraph: Paragraph;
  /** Counted as the mailbox does. */
  index: number;
  inTable: boolean;
  /** Where it is, when not in the main text. */
  part?: string;
}

/** Every paragraph with its number, tables' too. */
function places(blocks: Block[], inTable = false, from = 0): Place[] {
  const out: Place[] = [];
  for (const block of blocks) {
    if (block.type === 'paragraph') out.push({ paragraph: block, index: from + out.length, inTable });
    else for (const cell of block.rows.flat()) out.push(...places(cell, true, from + out.length));
  }
  return out;
}

/** The main text's places, then those of each other part, where each counts from 0 again. */
const everywhere = (doc: DocumentModel): Place[] => [...places(doc.blocks), ...(doc.parts ?? []).flatMap((part) => places(part.blocks).map((p) => ({ ...p, part: part.where })))];

/** " in the header", or nothing for the main text. */
const inPart = (part: string | undefined) => (part ? ` in ${part}` : '');

/** Every paragraph of the main text, tables' too, in the order the mailbox counts them. */
export function documentParagraphs(doc: DocumentModel): Paragraph[] {
  return places(doc.blocks).map((p) => p.paragraph);
}

const textOf = (p: Paragraph): string => p.content.map((c) => (c.type === 'text' ? c.text : '')).join('');

/** Numbers the findings of one kind. */
const numbered = (findings: Omit<MailboxFinding, 'id' | 'status'>[]): MailboxFinding[] =>
  findings.map((f, i) => ({ id: `${f.kind}-${i + 1}`, ...f, status: 'open' }));

interface Stretch<V> {
  value: V;
  location: Extract<MailboxFinding['location'], { type: 'text' }>;
}

/**
 * The stretches of text with one value, such as a color. Neighboring runs with
 * the same one are a single stretch, as an editor may split a word into several.
 * `read` gives null for a run that has no value; text that is only space has no
 * look of its own and is left out.
 */
function stretches<V>(where: Place[], read: (run: Run) => V | null, key: (value: V) => string): Stretch<V>[] {
  return where.flatMap(({ paragraph, index, part }) => {
    const found: { value: V; start: number; end: number }[] = [];
    let at = 0;
    for (const run of paragraph.content) {
      if (run.type === 'picture' || !run.text) continue;
      const value = read(run);
      const [start, end] = [at, at + run.text.length];
      at = end;
      if (value === null) continue;
      const last = found.at(-1);
      if (last?.end === start && key(last.value) === key(value)) last.end = end;
      else found.push({ value, start, end });
    }
    const whole = textOf(paragraph);
    return found
      .filter(({ start, end }) => whole.slice(start, end).trim())
      .map(({ value, start, end }) => {
        // By character, so that an emoji isn't cut in two.
        const before = [...whole.slice(0, start)].slice(-CONTEXT).join('');
        const after = [...whole.slice(end)].slice(0, CONTEXT).join('');
        return { value, location: { type: 'text', paragraph: index, text: whole.slice(start, end), ...(before && { before }), ...(after && { after }), ...(part && { part }) } };
      });
  });
}

// --- colors and fonts ---

/** #ABC, #aabbcc and #AABBCC are one color. Null for anything else, such as "auto", which is never guessed. */
function hex(color: string | undefined): string | null {
  const c = color?.trim().toLowerCase() ?? '';
  if (/^#[0-9a-f]{6}$/.test(c)) return c;
  return /^#[0-9a-f]{3}$/.test(c) ? `#${[...c.slice(1)].map((d) => d + d).join('')}` : null;
}

const fontKey = (font: string): string => font.trim().replace(/\s+/g, ' ').toLowerCase();

const list = (items: string[]): string => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? ''));

export function checkColors(doc: DocumentModel, profile: BrandProfile): Checked<'colorDrift'> {
  const palette = [
    ...new Set(
      profile.palette.map((c) => {
        const color = hex(c);
        if (!color) throw new Error(`The brand palette has "${c}", which isn’t a color like #1f2933.`);
        return color;
      }),
    ),
  ];
  const off = palette.length ? stretches(places(doc.blocks), (run) => hex(run.color), String).filter((s) => !palette.includes(s.value)) : [];
  const only = palette.length === 1 ? palette[0]! : null;
  return {
    metric: { places: off.length, colors: [...new Set(off.map((s) => s.value))] },
    findings: numbered(
      off.map(({ value, location }) => ({
        kind: 'color-drift',
        location,
        message: `The text color ${value} isn’t in the brand palette (${list(palette)}).`,
        ...(only && { fix: { set: 'color', from: value, to: only } satisfies Fix }),
      })),
    ),
  };
}

export function checkFonts(doc: DocumentModel, profile: BrandProfile): Checked<'fontDrift'> {
  const fonts = [...new Map(profile.fonts.map((f) => [fontKey(f), f.trim()])).entries()];
  const known = new Set(fonts.map(([key]) => key));
  const off = fonts.length ? stretches(places(doc.blocks), (run) => run.font?.trim() || null, fontKey).filter((s) => !known.has(fontKey(s.value))) : [];
  const only = fonts.length === 1 ? fonts[0]![1] : null;
  return {
    metric: { places: off.length, fonts: off.map((s) => s.value).filter((f, i, all) => all.findIndex((g) => fontKey(g) === fontKey(f)) === i) },
    findings: numbered(
      off.map(({ value, location }) => ({
        kind: 'font-drift',
        location,
        message: `The font ${value} isn’t one of the brand’s (${list(fonts.map(([, name]) => name))}).`,
        ...(only && { fix: { set: 'font', from: value, to: only } satisfies Fix }),
      })),
    ),
  };
}

// --- spacing ---

export function checkSpacing(doc: DocumentModel, profile: BrandProfile): Checked<'spacing'> {
  const findings: Omit<MailboxFinding, 'id' | 'status'>[] = [];
  for (const { paragraph, index, inTable } of places(doc.blocks)) {
    const brand = profile.spacing[inTable ? 'table' : paragraph.kind];
    if (!brand) continue;
    const from: Spacing = {};
    const to: Spacing = {};
    for (const [side, has] of [['before', paragraph.spaceBefore], ['after', paragraph.spaceAfter]] as const) {
      const wanted = brand[side];
      if (has === undefined || wanted === undefined || Math.abs(has - wanted) < SAME_POINTS) continue;
      from[side] = has;
      to[side] = wanted;
    }
    const sides = (['before', 'after'] as const).filter((side) => side in from);
    if (!sides.length) continue;
    findings.push({
      kind: 'spacing',
      location: { type: 'text', paragraph: index, text: textOf(paragraph) },
      message: `The space ${sides.map((side) => `${side} this paragraph is ${from[side]} pt, and the brand’s is ${to[side]} pt`).join('; the space ')}.`,
      // Certain: the profile has one value for each side.
      fix: { set: 'spacing', from, to },
    });
  }
  return { metric: { paragraphs: findings.length }, findings: numbered(findings) };
}

// --- contrast ---

/** Two decimals, or as many as it takes not to show a ratio under the line as 4.50. */
function shownRatio(ratio: number): string {
  let digits = 2;
  while (Number(ratio.toFixed(digits)) >= MIN_CONTRAST && digits < 12) digits++;
  return ratio.toFixed(digits);
}

export function checkContrast(doc: DocumentModel): Checked<'contrast'> {
  const colors = (run: Run) => ({ color: hex(run.shownColor ?? run.color), behind: run.highlight === undefined ? '#ffffff' : hex(run.highlight) });
  // Text with no color, or "auto", isn't in doubt: the editor picks one that can be read.
  const inDoubt = (run: Run) => run.shownColor !== undefined || hex(run.color) !== null;
  const all = everywhere(doc);
  const unknown = stretches(all, (run) => (inDoubt(run) && Object.values(colors(run)).includes(null) ? true : null), String);
  const measured = stretches(
    all,
    (run) => {
      const { color, behind } = colors(run);
      return color && behind ? { color, behind, highlighted: run.highlight !== undefined } : null;
    },
    (v) => `${v.color} ${v.behind}`,
  ).map((s) => ({ ...s, ratio: contrast(rgb(s.value.color), rgb(s.value.behind)) }));
  const low = measured.filter((s) => s.ratio < MIN_CONTRAST);
  return {
    metric: {
      places: low.length,
      lowest: measured.reduce<number | null>((min, s) => (min === null || s.ratio < min ? s.ratio : min), null),
      unknown: { places: unknown.length, first: unknown[0] ? [...unknown[0].location.text.trim()].slice(0, CONTEXT).join('') : null },
    },
    findings: numbered(
      low.map(({ value, location, ratio }) => ({
        kind: 'contrast',
        location,
        message: `This text${inPart(location.part)} is hard to read: ${value.color} on ${value.highlighted ? `the ${value.behind} behind it` : 'white'} has a contrast of ${shownRatio(ratio)}:1, and it needs at least ${MIN_CONTRAST}:1.`,
      })),
    ),
  };
}

// --- alt text ---

/** A file's name, which says nothing of what the picture shows (WCAG failure F30). Four words at most: longer, it may be a sentence. */
const FILE_NAME = /^(\S+ ){0,3}\S+\.(png|jpe?g|gif|bmp|tiff?|webp|svg|heic|emf|wmf)$/i;
export const isFileName = (altText: string): boolean => FILE_NAME.test(altText.trim());
const fileName = (p: Picture): string | null => (p.altText && isFileName(p.altText) ? p.altText.trim() : null);

/** What a finding calls each kind, what to add to that, and what the person should click. */
const KINDS: Record<PictureKind, [name: string, more: string, click: string]> = {
  group: ['group of pictures or shapes', '', 'the edge of the group'],
  shape: ['drawn shape', '', 'the shape'],
  ink: ['ink drawing', '', 'the drawing'],
  old: ['picture', ', saved in an old Word format,', 'the picture'],
};

function altMessage(p: Picture, part: string | undefined): string {
  const [name, more, click] = p.kind ? KINDS[p.kind] : ['picture', '', ''];
  const what = `${name}${inPart(part)}${more}`;
  const problem = fileName(p) ? `The alt text of this ${what} is only a file name: ${fileName(p)}.` : `This ${what} has no alt text.`;
  return p.kind ? `${problem} The panel can’t add it: in Word, right-click ${click} and choose View Alt Text.` : problem;
}

export function checkAltText(doc: DocumentModel): Checked<'altText'> {
  const pictures = everywhere(doc).flatMap(({ paragraph, index, part }) =>
    paragraph.content.flatMap((item) => (item.type === 'picture' ? [{ picture: item, index, part }] : [])),
  );
  const without = pictures.filter(({ picture }) => !picture.altText?.trim() || fileName(picture));
  const missing = without.filter(({ picture }) => !picture.decorative);
  return {
    metric: {
      pictures: pictures.length,
      withAltText: pictures.length - without.length,
      decorative: without.length - missing.length,
      missing: missing.length,
    },
    findings: numbered(
      missing.map(({ picture, index, part }) => ({
        kind: 'alt-missing',
        location: { type: 'picture', paragraph: index, picture: picture.id, ...(part && { part }) },
        message: altMessage(picture, part),
      })),
    ),
  };
}

// --- blockiness ---
//
// Ported from scoreFile in oat-tools' tools/blockiness/blockiness-report.js.
// That one reads markdown, where an empty line ends a block; here a paragraph
// does.

const isListLine = (line: string): boolean => /^(\*|-|\+|\d+\.|[✅❌])\s/u.test(line);
const isLabelLine = (line: string): boolean => /^[A-Za-z][A-Za-z0-9 /'-]*:\s*$/.test(line);

/** Leaves out the characters the report does, so that the counts agree. */
const countWords = (text: string): number => text.replace(/[#>*_`]/g, '').split(/\s+/).filter(Boolean).length;

type Part = 'text' | 'neutral' | 'break' | 'empty';

/** What a paragraph is to a run of text. `next` is the block after it. */
function partOf(p: Paragraph, next: Block | undefined): Part {
  if (p.kind === 'rule') return 'break';
  // A line drawn in the margin or a circle in ink doesn't break up the text beside it.
  const first = p.content.find((c) => (c.type === 'picture' ? c.kind !== 'shape' && c.kind !== 'ink' : c.text.trim()));
  if (!first) return 'empty';
  if (p.kind === 'list-item') return 'neutral';
  if (first.type === 'picture') return 'break';
  if (p.kind === 'caption') return 'neutral';
  if (p.kind !== 'text') return 'break';
  // Lists typed by hand, and the "Label:" line right above a list.
  const [line = '', second = ''] = textOf(p).trim().split(/[\n\v]/).map((l) => l.trim());
  if (isListLine(line)) return 'neutral';
  const below = second || (next?.type === 'paragraph' ? (next.kind === 'list-item' ? '- item' : next.kind === 'text' ? textOf(next).trim() : '') : '');
  return isLabelLine(line) && isListLine(below) ? 'neutral' : 'text';
}

export function checkBlockiness(doc: DocumentModel): Checked<'blockiness'> {
  let [words, breaks, headings, index] = [0, 0, 0, 0];
  interface TextRun {
    words: number;
    paragraphs: number;
    first: { paragraph: Paragraph; index: number } | null;
    last: number;
  }
  const none = (): TextRun => ({ words: 0, paragraphs: 0, first: null, last: 0 });
  let run = none();
  let longest = none();
  const endRun = () => {
    if (run.words > longest.words) longest = run;
    run = none();
  };

  doc.blocks.forEach((block, i) => {
    if (block.type === 'table') {
      const cells = places([block]);
      words += cells.reduce((sum, c) => sum + countWords(textOf(c.paragraph)), 0);
      breaks++;
      index += cells.length;
      return endRun();
    }
    const part = partOf(block, doc.blocks[i + 1]);
    const count = countWords(textOf(block));
    words += count;
    if (part === 'text') {
      run.first ??= { paragraph: block, index };
      run.last = index;
      run.words += count;
      run.paragraphs++;
    } else if (part === 'break') {
      // A quote or a piece of code in several paragraphs is one break.
      const before = doc.blocks[i - 1];
      const goesOn = ['quote', 'pullquote', 'code'].includes(block.kind) && before?.type === 'paragraph' && before.kind === block.kind && partOf(before, block) === 'break';
      if (!goesOn) breaks++;
      if (block.kind === 'heading') headings++;
      endRun();
    }
    index++;
  });
  endRun();

  const breaksPer1000 = words ? (breaks / words) * 1000 : 0;
  const wordsPerHeading = headings ? words / headings : words;
  // The report gives an empty file 30, for having no breaks; there is nothing blocky about it.
  const score = words
    ? Math.round((longest.words / 150) * 40 + (100 - Math.min(breaksPer1000 * 10, 100)) * 0.3 + Math.min(wordsPerHeading / 50, 30))
    : 0;
  const { first } = longest;
  return {
    metric: { score, longestRun: { words: longest.words, paragraphs: longest.paragraphs }, words, breaks, headings },
    findings: numbered(
      first && longest.words > MAX_RUN_WORDS
        ? [
            {
              kind: 'blockiness',
              location: { type: 'text', paragraph: first.index, text: textOf(first.paragraph), paragraphs: longest.last - first.index + 1 },
              message: `${longest.words} words in a row with nothing to break them up. Over ${MAX_RUN_WORDS}, add a heading, a picture, a table or a pull quote.`,
            },
          ]
        : [],
    ),
  };
}

// --- all six ---

export function checkDocument(doc: DocumentModel, profile: BrandProfile): { metrics: Metrics; findings: MailboxFinding[] } {
  const checks = {
    blockiness: checkBlockiness(doc),
    colorDrift: checkColors(doc, profile),
    fontDrift: checkFonts(doc, profile),
    spacing: checkSpacing(doc, profile),
    contrast: checkContrast(doc),
    altText: checkAltText(doc),
  };
  return {
    metrics: {
      blockiness: checks.blockiness.metric,
      colorDrift: checks.colorDrift.metric,
      fontDrift: checks.fontDrift.metric,
      spacing: checks.spacing.metric,
      contrast: checks.contrast.metric,
      altText: checks.altText.metric,
    },
    findings: Object.values(checks).flatMap((c) => c.findings),
  };
}

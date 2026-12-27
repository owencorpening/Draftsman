// The brand profile: what a document is checked against, and the four
// questions about who it is for and how it sounds. Kept in the working
// folder, `.draftsman/brand.json`; docs/brand-profile.md describes it.
// Imports nothing but Zod, so the panels can read it too.

import * as z from 'zod';

import { PARAGRAPH_KINDS, type BrandProfile } from './document-checks.js';

export const BRAND_PATH = '.draftsman/brand.json';

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, { error: 'a color like #1f2933' });
const points = z.number({ error: 'a number of points' }).min(0, { error: '0 points or more' }).max(400, { error: 'at most 400 points' });
const sides = z.strictObject({ before: points.optional(), after: points.optional() });
const words = (what: string, max = 600) => z.string({ error: what }).trim().min(1, { error: what }).max(max, { error: `at most ${max} characters` });

export const BrandFile = z.strictObject({
  version: z.literal(1).default(1),
  palette: z.array(hex).max(40).default([]).describe('Every color text may have'),
  fonts: z.array(words('a font name', 80)).max(20).default([]).describe('Every font text may have'),
  spacing: z.partialRecord(z.enum([...PARAGRAPH_KINDS, 'table']), sides).default({}).describe('Space before and after, in points, by kind of paragraph'),
  captions: z
    .strictObject({
      font: words('a font name', 80).optional(),
      size: points.optional(),
      italic: z.boolean().optional(),
      position: z.enum(['above', 'below']).optional(),
      align: z.enum(['left', 'center', 'right']).optional(),
      label: words('a label like Figure', 30).optional().describe('What comes before the number: Figure, Table, Chart'),
    })
    .optional(),
  quiz: z
    .strictObject({
      audience: words('who it is for and what it saves them').optional(),
      positioning: words('why choose it over the usual way').optional(),
      valueProposition: words('one plain sentence on what the reader gets', 240).optional(),
      tone: words('how it sounds').optional(),
    })
    .optional(),
});
export type BrandFile = z.infer<typeof BrandFile>;

/** The part of the brand file the checks use. */
export const checksProfile = (b: BrandFile): BrandProfile => ({ palette: b.palette.map((c) => c.toLowerCase()), fonts: b.fonts, spacing: b.spacing });

export interface BrandQuestion {
  /** Where the answer goes in the brand file. */
  field: string;
  question: string;
  /** What the answer changes. */
  why: string;
}

/** The questions, in the order to ask them: the look first, then the brand quiz. */
export const BRAND_QUESTIONS: BrandQuestion[] = [
  { field: 'palette', question: 'Which colors may text be? Hex codes, like #1f2933, or a page or file that lists them.', why: 'Text in any other color is flagged as off the brand, and low contrast is measured against these.' },
  { field: 'fonts', question: 'Which fonts may text use?', why: 'Text in any other font is flagged.' },
  { field: 'spacing', question: 'How much space goes before and after body paragraphs, headings and list items, in points?', why: 'Paragraphs spaced differently are flagged.' },
  { field: 'captions', question: 'How should captions look: font, size, italic or not, above or below the figure, alignment, and the label before the number (Figure, Table)?', why: 'Captions that look different are flagged, and new captions are written this way.' },
  { field: 'quiz.audience', question: 'Who is this for, and what exact pain does it take away for them?', why: 'Drafted captions and headings speak to them.' },
  { field: 'quiz.positioning', question: 'Why would someone choose this over what they do now, or a spreadsheet? Is it the fast one, the private one, the simple one?', why: 'Summaries lead with that.' },
  { field: 'quiz.valueProposition', question: 'In one plain sentence, what does the reader get?', why: 'It becomes the opening line suggested for covers and summaries.' },
  { field: 'quiz.tone', question: 'How does it sound: crisp and plain, warm and friendly, or rugged and hands-on?', why: 'Drafted captions and headings take this tone. Alt text never does: it describes the picture plainly.' },
];

const answered = (b: BrandFile, field: string): boolean => {
  const v = field.startsWith('quiz.') ? b.quiz?.[field.slice(5) as keyof NonNullable<BrandFile['quiz']>] : b[field as 'palette' | 'fonts' | 'spacing' | 'captions'];
  if (v === undefined) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
};

/** The questions the file has no answer to yet, in order. */
export const unanswered = (b: BrandFile) => BRAND_QUESTIONS.filter((q) => !answered(b, q.field));

/** The brand file in a sentence per problem, or the file. */
export function checkBrandFile(raw: unknown): { ok: true; brand: BrandFile } | { ok: false; problems: string[] } {
  const r = BrandFile.safeParse(raw);
  if (r.success) return { ok: true, brand: r.data };
  return { ok: false, problems: r.error.issues.map((i) => `${i.path.join('.') || 'the file'}: ${i.message}`) };
}

/** Answers laid over a brand file: a list or a section given replaces the one there; the quiz's answers replace one by one. */
export function withAnswers(b: BrandFile, answers: Partial<Omit<BrandFile, 'version'>>): BrandFile {
  return {
    ...b,
    ...(answers.palette ? { palette: answers.palette } : {}),
    ...(answers.fonts ? { fonts: answers.fonts } : {}),
    ...(answers.spacing ? { spacing: { ...b.spacing, ...answers.spacing } } : {}),
    ...(answers.captions ? { captions: { ...b.captions, ...answers.captions } } : {}),
    ...(answers.quiz ? { quiz: { ...b.quiz, ...answers.quiz } } : {}),
  };
}

/** A correction's change, as the mailbox has it. */
export type BrandChange =
  | { set: 'color'; from?: string; to: string }
  | { set: 'font'; from?: string; to: string }
  | { set: 'spacing'; from?: { before?: number; after?: number }; to: { before?: number; after?: number } };

/**
 * A correction saved into the brand: a color or font takes the place of the
 * one it replaces, or joins the list; spacing is the body text's (the
 * mailbox's change doesn't say which kind of paragraph).
 */
export function withCorrection(b: BrandFile, change: BrandChange): BrandFile {
  const swap = (list: string[], from: string | undefined, to: string, same: (a: string, c: string) => boolean) => {
    const out = list.filter((x) => !(from !== undefined && same(x, from)) && !same(x, to));
    const at = from === undefined ? -1 : list.findIndex((x) => same(x, from));
    out.splice(at < 0 ? out.length : Math.min(at, out.length), 0, to);
    return out;
  };
  const ci = (a: string, c: string) => a.toLowerCase() === c.toLowerCase();
  if (change.set === 'color') return { ...b, palette: swap(b.palette, change.from, change.to.toLowerCase(), ci) };
  if (change.set === 'font') return { ...b, fonts: swap(b.fonts, change.from, change.to, ci) };
  return { ...b, spacing: { ...b.spacing, text: { ...b.spacing.text, ...change.to } } };
}

export const describeChange = (c: BrandChange): string =>
  c.set === 'spacing'
    ? `body text spacing ${[c.to.before !== undefined ? `${c.to.before} pt before` : '', c.to.after !== undefined ? `${c.to.after} pt after` : ''].filter(Boolean).join(' and ')}`
    : `${c.set} ${c.from ? `${c.from} to ` : ''}${c.to}`;

/** The brand as a Word file keeps it for the side panel: one <brand> element in Draftsman's namespace, holding the brand file as JSON. */
export const BRAND_NS = 'urn:draftsman:brand';

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function brandXml(b: BrandFile): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<brand xmlns="${BRAND_NS}">${escapeXml(JSON.stringify(b, null, 2))}</brand>`;
}

/** The brand in a part's text, or null when it isn't one, or can't be read. */
export function brandFromXml(xml: string): BrandFile | null {
  const m = new RegExp(`^(?:<\\?xml[^>]*\\?>\\s*)?<brand xmlns="${BRAND_NS}">([\\s\\S]*)</brand>\\s*$`).exec(xml);
  if (!m) return null;
  const text = m[1]!.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  try {
    const checked = checkBrandFile(JSON.parse(text));
    return checked.ok ? checked.brand : null;
  } catch {
    return null;
  }
}

// The mailbox: what the AI leaves in a document for the Word and Google Docs
// side panels to read, and what the panels write back. This is the format
// only; docs/mailbox.md explains each field.
//
// The panels run in a browser, so this file imports nothing but Zod.
//
// Every `error` below is the end of a sentence, "expected …"; checkMailbox
// writes the start.

import * as z from 'zod';

/** Goes up with every change to the format, since a reader refuses any field or word it doesn't know. */
export const MAILBOX_VERSION = 2;

/** What the six document checks report. A picture with no alt text has the name review_article gives it. */
export const MAILBOX_FINDING_KINDS = ['blockiness', 'color-drift', 'font-drift', 'spacing', 'contrast', 'alt-missing'] as const;
export const FINDING_STATUSES = ['open', 'applied', 'skipped'] as const;
export const ALT_TEXT_STATUSES = ['pending', 'approved', 'edited', 'rejected', 'decorative'] as const;
export const CORRECTION_STATUSES = ['pending', 'approved', 'rejected'] as const;
export const CORRECTION_SCOPES = ['document', 'document-kind', 'brand'] as const;
export const LOG_WHO = ['panel', 'agent'] as const;

const oneOf = <const T extends readonly [string, ...string[]]>(words: T) => z.enum(words, { error: `one of ${words.join(', ')}` });
const filled = (what: string) => z.string({ error: what }).min(1, { error: what });
const text = (what: string) => z.string({ error: what });
const count = (min: number, what: string) => z.int({ error: what }).min(min, { error: what });
const object = <T extends z.core.$ZodLooseShape>(shape: T, what = 'an object') => z.strictObject(shape, { error: what });
const list = <T extends z.ZodType>(item: T, what: string) => z.array(item, { error: `a list of ${what}, [] if there are none` });
/** For a union told apart by one field: the wrong word there, or no object at all. */
const told = (words: string[]) => (issue: { code?: string }) => (issue.code === 'invalid_type' ? 'an object' : `one of ${words.join(', ')}`);

const Color = text('a color like #1f2933').regex(/^#[0-9a-fA-F]{6}$/, { error: 'a color like #1f2933' });
const FontName = filled('the name of a font');
const points = 'a number of points, 0 or more';
const Points = z.number({ error: points }).min(0, { error: points });
const Spacing = object({
  before: Points.optional().describe('Space before the paragraph, in points'),
  after: Points.optional().describe('Space after the paragraph, in points'),
}).refine((s) => s.before !== undefined || s.after !== undefined, { error: 'before, after or both' });

const paragraph = count(0, 'a paragraph number, counted from 0').describe('The paragraph it was in when it was found, counted from 0. Where to look first');

const part = filled('where it is, such as the header of section 2')
  .optional()
  .describe('Where it is when that isn’t the main text, in words for the writer that go after "in", such as "the header of section 2". The paragraph number then counts from 0 in that place. Left out, it is in the main text');

/** Where a finding is. The words count, not the number: the text may have moved since. */
export const Location = z.discriminatedUnion(
  'type',
  [
    object({
      type: z.literal('text'),
      paragraph,
      text: text('the words the finding is about').describe('The words it is about, exactly as in the document; when it covers several paragraphs, those in the first one. Empty only for an empty paragraph'),
      before: text('the words just before it').optional().describe('Up to about 30 characters just before the text, in the same paragraph'),
      after: text('the words just after it').optional().describe('Up to about 30 characters just after the text, in the same paragraph'),
      paragraphs: count(1, 'a whole number, 1 or more').optional().describe('How many paragraphs it covers, counting the first. Left out, 1'),
      part,
    }),
    object({
      type: z.literal('picture'),
      paragraph,
      picture: filled('the picture’s id').describe('The id the document gives the picture. In a header, footer, note or comment of a Word file, its part’s name and a colon come first, such as header1:3'),
      part,
    }),
  ],
  { error: told(['text', 'picture']) },
);
export type Location = z.infer<typeof Location>;

/** The same sides, before or after, on both ends of a change. An end with none has its own message. */
const sameSides = (c: { set: string; from?: unknown; to: unknown }) => {
  if (c.set !== 'spacing' || c.from === undefined) return true;
  const [from, to] = [c.from, c.to].map((s) => Object.keys(s as object).sort().join());
  return !from || !to || from === to;
};
const SIDES = { error: 'the same sides as from', path: ['to'] };

/** A change to the text at a finding's location, exact enough to make without asking the AI again. */
export const Fix = z
  .discriminatedUnion(
    'set',
    [
      object({ set: z.literal('color'), from: Color, to: Color }),
      object({ set: z.literal('font'), from: FontName, to: FontName }),
      object({ set: z.literal('spacing'), from: Spacing, to: Spacing }),
    ],
    { error: told(['color', 'font', 'spacing']) },
  )
  .refine(sameSides, SIDES);
export type Fix = z.infer<typeof Fix>;

export const MailboxFinding = object({
  id: filled('an id').describe('No other finding in the mailbox has it'),
  kind: oneOf(MAILBOX_FINDING_KINDS),
  location: Location,
  message: filled('a sentence for the writer').describe('What is wrong, in plain words, for the writer to read'),
  fix: Fix.optional().describe('Only when there is one certain fix; left out otherwise'),
  status: oneOf(FINDING_STATUSES),
});
export type MailboxFinding = z.infer<typeof MailboxFinding>;

export const AltTextDraft = object({
  picture: filled('the picture’s id').describe('The id the document gives the picture. One draft for each picture'),
  text: text('the alt text').describe('The draft or, once edited, the writer’s own words. Empty only for a decorative picture'),
  status: oneOf(ALT_TEXT_STATUSES),
}).refine((d) => d.text.trim() !== '' || d.status === 'decorative', { error: 'the alt text; only a decorative picture has none', path: ['text'] });
export type AltTextDraft = z.infer<typeof AltTextDraft>;

/** Like a fix, but `from` can be left out: the brand gets a value it didn't have. */
const BrandChange = z
  .discriminatedUnion(
    'set',
    [
      object({ set: z.literal('color'), from: Color.optional(), to: Color }),
      object({ set: z.literal('font'), from: FontName.optional(), to: FontName }),
      object({ set: z.literal('spacing'), from: Spacing.optional(), to: Spacing }),
    ],
    { error: told(['color', 'font', 'spacing']) },
  )
  .refine(sameSides, SIDES);

export const BrandCorrection = object({
  id: filled('an id').describe('No other correction in the mailbox has it'),
  change: BrandChange.describe('What changed. With no from, the value is new to the brand'),
  scope: oneOf(CORRECTION_SCOPES).describe('Where it holds: this document, this kind of document, or the whole brand'),
  status: oneOf(CORRECTION_STATUSES),
});
export type BrandCorrection = z.infer<typeof BrandCorrection>;

export const LogEntry = object({
  who: oneOf(LOG_WHO),
  what: filled('what was done').describe('What was done, in plain words'),
  at: z.iso.datetime({ error: 'a UTC date and time like 2027-01-12T09:30:00.000Z' }).describe('When, in UTC'),
});
export type LogEntry = z.infer<typeof LogEntry>;

/** Marks every item whose key an earlier one already has. */
function unique<T>(items: T[], key: (item: T) => string, report: (index: number) => void) {
  const seen = new Set<string>();
  items.forEach((item, i) => (seen.has(key(item)) ? report(i) : seen.add(key(item))));
}

export const Mailbox = object({
  version: z.literal(MAILBOX_VERSION, { error: String(MAILBOX_VERSION) }).describe('The version of this format'),
  findings: list(MailboxFinding, 'findings'),
  altText: list(AltTextDraft, 'alt text drafts'),
  corrections: list(BrandCorrection, 'brand corrections'),
  log: list(LogEntry, 'log entries').describe('Oldest first'),
}).superRefine((m, ctx) => {
  const say = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
  unique(m.findings, (f) => f.id, (i) => say(['findings', i, 'id'], 'an id no other finding has'));
  unique(m.altText, (d) => d.picture, (i) => say(['altText', i, 'picture'], 'a picture no other draft is for'));
  unique(m.corrections, (c) => c.id, (i) => say(['corrections', i, 'id'], 'an id no other correction has'));
});
export type Mailbox = z.infer<typeof Mailbox>;

export interface MailboxProblem {
  /** Such as findings[0].id, where 0 is the first; empty when it's the mailbox as a whole. */
  field: string;
  /** A full sentence that names the field. */
  message: string;
}
export type MailboxCheck = { ok: true; mailbox: Mailbox } | { ok: false; problems: MailboxProblem[] };

/** Checks a mailbox as it is stored, as JSON text. When it's broken, says which fields are wrong and what was expected. */
export function checkMailbox(stored: string): MailboxCheck {
  let json: unknown;
  try {
    json = JSON.parse(stored);
  } catch {
    return broken('', stored.trim() === '' ? 'The mailbox is empty text, expected JSON.' : 'The mailbox isn’t JSON, or part of it is missing.');
  }
  // First, because a newer mailbox may also have fields this version calls wrong.
  const version = isObject(json) ? json['version'] : undefined;
  if (typeof version === 'number' && Number.isInteger(version) && version > MAILBOX_VERSION) {
    return broken('version', `version is ${version}, and only mailboxes up to version ${MAILBOX_VERSION} can be read here. Update Draftsman’s side panel to read this one.`);
  }
  // Version 1 had no `part` in a location, and was otherwise the same.
  if (version === 1) json = { ...(json as object), version: MAILBOX_VERSION };
  const parsed = Mailbox.safeParse(json);
  if (parsed.success) return { ok: true, mailbox: parsed.data };
  const problems = parsed.error.issues.flatMap((issue): MailboxProblem[] => {
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => {
        const field = fieldName([...issue.path, key]);
        return { field, message: `${field} isn’t part of the format.` };
      });
    }
    const field = fieldName(issue.path);
    return [{ field, message: `${field || 'The mailbox'} ${shown(valueAt(json, issue.path))}, expected ${issue.message}.` }];
  });
  return { ok: false, problems };
}

const broken = (field: string, message: string): MailboxCheck => ({ ok: false, problems: [{ field, message }] });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const fieldName = (path: PropertyKey[]) => path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`)).join('').replace(/^\./, '');

function valueAt(json: unknown, path: PropertyKey[]): unknown {
  return path.reduce<unknown>((v, p) => (typeof v === 'object' && v !== null && Object.hasOwn(v, p) ? (v as Record<PropertyKey, unknown>)[p] : undefined), json);
}

/** The value found, as the middle of a sentence. */
function shown(v: unknown): string {
  if (v === undefined) return 'is missing';
  if (Array.isArray(v)) return 'is a list';
  if (isObject(v)) return Object.keys(v).length ? 'is an object' : 'is an empty object';
  if (typeof v === 'string' && v.trim() === '') return 'is empty';
  const s = JSON.stringify(v);
  return `is ${s.length > 60 ? `${s.slice(0, 59)}…` : s}`;
}

export function mailboxJsonSchema(): Record<string, unknown> {
  return { ...z.toJSONSchema(Mailbox, { io: 'input', target: 'draft-2020-12' }), title: 'Draftsman mailbox' };
}

// The mailbox format (src/mailbox.ts, docs/mailbox.md).

import { readFileSync } from 'node:fs';

import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';

import {
  ALT_TEXT_STATUSES,
  checkMailbox,
  CORRECTION_SCOPES,
  CORRECTION_STATUSES,
  FINDING_STATUSES,
  LOG_WHO,
  MAILBOX_FINDING_KINDS,
  mailboxJsonSchema,
  type Mailbox,
} from '../src/mailbox.js';
import { FINDING_KINDS } from '../src/review.js';
import { browserSafety } from './browser-safe.js';

const EMPTY: Mailbox = { version: 2, findings: [], altText: [], corrections: [], log: [] };

/** One of every kind, status, scope, location, fix and writer. */
const full = (): Mailbox => ({
  version: 2,
  findings: MAILBOX_FINDING_KINDS.map((kind, i) => ({
    id: `f${i}`,
    kind,
    location:
      kind === 'alt-missing'
        ? { type: 'picture', paragraph: 3, picture: 'kix.a1', part: 'the header of section 2' }
        : { type: 'text', paragraph: i, text: 'three dams', before: 'has ', after: ' above', paragraphs: kind === 'blockiness' ? 12 : 1 },
    message: 'Something to look at.',
    status: FINDING_STATUSES[i % FINDING_STATUSES.length]!,
    ...(kind === 'color-drift' ? { fix: { set: 'color' as const, from: '#1F4E7A', to: '#1f4e79' } } : {}),
    ...(kind === 'font-drift' ? { fix: { set: 'font' as const, from: 'Arial', to: 'Source Sans 3' } } : {}),
    ...(kind === 'spacing' ? { fix: { set: 'spacing' as const, from: { after: 0 }, to: { after: 7.5 } } } : {}),
  })),
  altText: ALT_TEXT_STATUSES.map((status, i) => ({ picture: `kix.${i}`, text: status === 'decorative' ? '' : 'A dam', status })),
  corrections: [
    ...CORRECTION_SCOPES.map((scope, i) => ({ id: `c${i}`, change: { set: 'font' as const, from: 'Arial', to: 'Lato' }, scope, status: CORRECTION_STATUSES[i]! })),
    { id: 'new', change: { set: 'color', to: '#aabbcc' }, scope: 'brand', status: 'pending' },
  ],
  log: LOG_WHO.map((who) => ({ who, what: 'Did a thing.', at: '2027-01-12T09:30:00.000Z' })),
});

const schema = JSON.parse(readFileSync('schemas/mailbox.schema.json', 'utf8')) as object;
const matchesSchema = new Ajv2020({ strict: false, validateFormats: false }).compile(schema);

/** The full mailbox with one field set, or taken out when the value is undefined. */
function withField(path: (string | number)[], value: unknown): string {
  const m = full();
  let at = m as unknown as Record<string | number, unknown>;
  for (const p of path.slice(0, -1)) at = at[p] as typeof at;
  at[path.at(-1)!] = value;
  return JSON.stringify(m);
}
const problems = (stored: string) => {
  const r = checkMailbox(stored);
  return r.ok ? [] : r.problems;
};
const messages = (stored: string) => problems(stored).map((p) => p.message);

describe('the committed JSON schema', () => {
  it('is up to date (if not: npm run schema)', () => {
    expect(schema).toEqual(JSON.parse(JSON.stringify(mailboxJsonSchema())));
  });
});

describe('a good mailbox', () => {
  const page = /```json\n([\s\S]*?)```/.exec(readFileSync('docs/mailbox.md', 'utf8'))![1]!;
  it.each([
    ['an empty one', JSON.stringify(EMPTY)],
    ['one with every kind, status and scope', JSON.stringify(full())],
    ['the example in docs/mailbox.md', page],
  ])('%s passes, unchanged', (_name, stored) => {
    expect(checkMailbox(stored)).toEqual({ ok: true, mailbox: JSON.parse(stored) });
    expect(matchesSchema(JSON.parse(stored)), JSON.stringify(matchesSchema.errors)).toBe(true);
  });
});

describe('a broken mailbox', () => {
  it.each<[string, (string | number)[], unknown, string]>([
    ['a missing id', ['findings', 0, 'id'], undefined, 'findings[0].id is missing, expected an id.'],
    ['an empty id', ['findings', 0, 'id'], '', 'findings[0].id is empty, expected an id.'],
    ['an unknown finding status', ['findings', 1, 'status'], 'done', 'findings[1].status is "done", expected one of open, applied, skipped.'],
    ['an unknown alt text status', ['altText', 0, 'status'], 'ok', 'altText[0].status is "ok", expected one of pending, approved, edited, rejected, decorative.'],
    ['an unknown scope', ['corrections', 0, 'scope'], 'everywhere', 'corrections[0].scope is "everywhere", expected one of document, document-kind, brand.'],
    ['an unknown kind', ['findings', 0, 'kind'], 'link-dead', 'findings[0].kind is "link-dead", expected one of blockiness, color-drift, font-drift, spacing, contrast, alt-missing.'],
    ['a bad date', ['log', 0, 'at'], '2027-02-30T09:30:00Z', 'log[0].at is "2027-02-30T09:30:00Z", expected a UTC date and time like 2027-01-12T09:30:00.000Z.'],
    ['a date that isn’t UTC', ['log', 0, 'at'], '2027-01-12T09:30:00-06:00', 'log[0].at is "2027-01-12T09:30:00-06:00", expected a UTC date and time like 2027-01-12T09:30:00.000Z.'],
    ['a version of 0', ['version'], 0, 'version is 0, expected 2.'],
    ['a version in quotes', ['version'], '1', 'version is "1", expected 2.'],
    ['no version', ['version'], undefined, 'version is missing, expected 2.'],
    ['a missing list', ['log'], undefined, 'log is missing, expected a list of log entries, [] if there are none.'],
    ['a list that isn’t one', ['findings'], {}, 'findings is an empty object, expected a list of findings, [] if there are none.'],
    ['a field the format doesn’t have', ['findings', 0, 'line'], 4, 'findings[0].line isn’t part of the format.'],
    ['no location', ['findings', 0, 'location'], undefined, 'findings[0].location is missing, expected an object.'],
    ['an unknown location type', ['findings', 0, 'location', 'type'], 'table', 'findings[0].location.type is "table", expected one of text, picture.'],
    ['a paragraph counted wrong', ['findings', 0, 'location', 'paragraph'], 1.5, 'findings[0].location.paragraph is 1.5, expected a paragraph number, counted from 0.'],
    ['a fix that is null', ['findings', 0, 'fix'], null, 'findings[0].fix is null, expected an object.'],
    ['a fix with a color name', ['findings', 1, 'fix', 'to'], 'blue', 'findings[1].fix.to is "blue", expected a color like #1f2933.'],
    ['a fix that sets something else', ['findings', 1, 'fix', 'set'], 'size', 'findings[1].fix.set is "size", expected one of color, font, spacing.'],
    ['spacing with other sides', ['findings', 3, 'fix', 'to'], { before: 6 }, 'findings[3].fix.to is an object, expected the same sides as from.'],
    ['spacing with no side', ['findings', 3, 'fix', 'from'], {}, 'findings[3].fix.from is an empty object, expected before, after or both.'],
    ['empty alt text', ['altText', 1, 'text'], ' ', 'altText[1].text is empty, expected the alt text; only a decorative picture has none.'],
    ['an id used twice', ['findings', 2, 'id'], 'f0', 'findings[2].id is "f0", expected an id no other finding has.'],
    ['two drafts for a picture', ['altText', 1, 'picture'], 'kix.0', 'altText[1].picture is "kix.0", expected a picture no other draft is for.'],
  ])('%s: says which field and what was expected', (_name, path, value, message) => {
    expect(messages(withField(path, value))).toEqual([message]);
  });

  it('from before places outside the main text were read (version 1) still opens, with what was decided', () => {
    const { findings, ...rest } = full();
    const old = { ...rest, version: 1, findings: findings.map((f) => ({ ...f, location: { ...f.location, part: undefined } })) };
    const r = checkMailbox(JSON.stringify(old));
    expect(r).toEqual({ ok: true, mailbox: JSON.parse(JSON.stringify({ ...old, version: 2 })) });
    expect(messages(JSON.stringify({ ...old, findings: [{}] }))).toHaveLength(5);
  });

  it('names the field apart from the message, and every problem at once', () => {
    const m = full() as unknown as { findings: { id?: string; status: string }[] };
    delete m.findings[0]!.id;
    m.findings[1]!.status = 'done';
    expect(problems(JSON.stringify(m)).map((p) => p.field)).toEqual(['findings[0].id', 'findings[1].status']);
  });

  it('made by a newer Draftsman: says so, and nothing about fields it can’t know', () => {
    const newer = JSON.stringify({ version: 3, notes: [] });
    expect(problems(newer)).toEqual([
      { field: 'version', message: 'version is 3, and only mailboxes up to version 2 can be read here. Update Draftsman’s side panel to read this one.' },
    ]);
  });

  it.each([
    ['text that isn’t JSON', 'hello', 'The mailbox isn’t JSON, or part of it is missing.'],
    ['a mailbox cut short', JSON.stringify(EMPTY).slice(0, -5), 'The mailbox isn’t JSON, or part of it is missing.'],
    ['empty text', '', 'The mailbox is empty text, expected JSON.'],
    ['JSON that isn’t an object', '[]', 'The mailbox is a list, expected an object.'],
  ])('%s', (_name, stored, message) => {
    expect(problems(stored)).toEqual([{ field: '', message }]);
  });
});

describe('beside the rest of Draftsman', () => {
  it('shares one finding kind with review_article, a picture with no alt text', () => {
    expect(MAILBOX_FINDING_KINDS.filter((k) => (FINDING_KINDS as readonly string[]).includes(k))).toEqual(['alt-missing']);
  });

  it('uses nothing of Node, a browser, an editor or the network, and no package but Zod', () => {
    expect(browserSafety('src/mailbox.ts')).toEqual({ errors: [], packages: ['zod'] });
  });

  it('would notice if it did', () => {
    const http = browserSafety('src/http.ts');
    expect(http.packages).toEqual(['node:fs']);
    expect(http.errors.join('\n')).toMatch(/'node:fs'[\s\S]*'Buffer'/);
  });
});

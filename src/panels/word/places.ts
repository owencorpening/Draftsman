// Finding a finding's place again, as docs/mailbox.md ("When the text has
// moved") says: look in its paragraph first, then in the whole document, and
// call it lost when the words are nowhere or in more than one place. Pure.

import type { Location } from '../../mailbox.js';

type TextLocation = Extract<Location, { type: 'text' }>;
type PictureLocation = Extract<Location, { type: 'picture' }>;

/** Found: the paragraph, and which of the paragraph's matches of the text it is (from 0). Lost: gone, or in more than one place. */
export type Place = { found: true; paragraph: number; occurrence: number } | { found: false; why: 'gone' | 'twice' };

/** What Word's text has where a picture, a footnote mark, a comment or the end of a table cell is, and its special hyphens. The checks' text has none of them. */
// eslint-disable-next-line no-control-regex
const MARKS = /[\u0000-\u0008\u000e-\u001f\ufffc]/g;

/** Without Word's marks, and every run of spaces, tabs and line breaks as one space. */
export const squash = (s: string) => s.replace(MARKS, '').replace(/\s+/g, ' ');

/** Whether two texts are the same words, whatever the spaces and marks between them. */
export const sameWords = (a: string, b: string) => squash(a).trim() === squash(b).trim();

/** How many times `text` is in `paragraph`. */
export const timesIn = (paragraph: string, text: string) => matches(paragraph, { type: 'text', paragraph: 0, text }).length;

/** Where `text` is in `paragraph`, with what is around it: the index of each match among all its matches. */
function matches(paragraph: string, loc: TextLocation): number[] {
  const p = squash(paragraph);
  const t = squash(loc.text);
  const out: number[] = [];
  let n = 0;
  for (let at = p.indexOf(t); at >= 0; at = p.indexOf(t, at + Math.max(t.length, 1)), n++) {
    const before = loc.before === undefined || p.slice(0, at).endsWith(squash(loc.before));
    const after = loc.after === undefined || p.slice(at + t.length).startsWith(squash(loc.after));
    if (before && after) out.push(n);
  }
  return out;
}

/** `whole`: only a paragraph with these words and no others will do, as when the finding is about the paragraph itself. */
export function findText(paragraphs: string[], loc: TextLocation, whole = false): Place {
  if (loc.text === '') {
    const p = paragraphs[loc.paragraph];
    return p !== undefined && squash(p).trim() === '' ? { found: true, paragraph: loc.paragraph, occurrence: 0 } : { found: false, why: 'gone' };
  }
  const matchesIn = whole ? (p: string) => (sameWords(p, loc.text) ? [0] : []) : (p: string) => matches(p, loc);
  const first = paragraphs[loc.paragraph] === undefined ? [] : matchesIn(paragraphs[loc.paragraph]!);
  if (first.length === 1) return { found: true, paragraph: loc.paragraph, occurrence: first[0]! };
  const all = paragraphs.flatMap((p, i) => matchesIn(p).map((occurrence) => ({ paragraph: i, occurrence })));
  if (all.length === 1) return { found: true, ...all[0]! };
  return { found: false, why: all.length ? 'twice' : 'gone' };
}

/** `pictures` holds each paragraph's picture ids, in order. */
export function findPicture(pictures: string[][], loc: PictureLocation): Place {
  const all = pictures.flatMap((ids, i) => ids.flatMap((id, occurrence) => (id === loc.picture ? [{ paragraph: i, occurrence }] : [])));
  if (all.length === 1) return { found: true, ...all[0]! };
  return { found: false, why: all.length ? 'twice' : 'gone' };
}

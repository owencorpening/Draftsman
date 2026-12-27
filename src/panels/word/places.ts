// Finding a finding's place again, as docs/mailbox.md ("When the text has
// moved") says: look in its paragraph first, then in the whole document, and
// call it lost when the words are nowhere or in more than one place. Pure.

import type { Location } from '../../mailbox.js';

type TextLocation = Extract<Location, { type: 'text' }>;
type PictureLocation = Extract<Location, { type: 'picture' }>;

/** Found: the paragraph, and which of the paragraph's matches of the text it is (from 0). Lost: gone, or in more than one place. */
export type Place = { found: true; paragraph: number; occurrence: number } | { found: false; why: 'gone' | 'twice' };

/** Every run of spaces, tabs and line breaks as one space. */
export const squash = (s: string) => s.replace(/\s+/g, ' ');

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

export function findText(paragraphs: string[], loc: TextLocation): Place {
  if (loc.text === '') {
    const p = paragraphs[loc.paragraph];
    return p !== undefined && squash(p).trim() === '' ? { found: true, paragraph: loc.paragraph, occurrence: 0 } : { found: false, why: 'gone' };
  }
  const first = paragraphs[loc.paragraph] === undefined ? [] : matches(paragraphs[loc.paragraph]!, loc);
  if (first.length === 1) return { found: true, paragraph: loc.paragraph, occurrence: first[0]! };
  const all = paragraphs.flatMap((p, i) => matches(p, loc).map((occurrence) => ({ paragraph: i, occurrence })));
  if (all.length === 1) return { found: true, ...all[0]! };
  return { found: false, why: all.length ? 'twice' : 'gone' };
}

/** `pictures` holds each paragraph's picture ids, in order. */
export function findPicture(pictures: string[][], loc: PictureLocation): Place {
  const all = pictures.flatMap((ids, i) => ids.flatMap((id, occurrence) => (id === loc.picture ? [{ paragraph: i, occurrence }] : [])));
  if (all.length === 1) return { found: true, ...all[0]! };
  return { found: false, why: all.length ? 'twice' : 'gone' };
}

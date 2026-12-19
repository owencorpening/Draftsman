// Turning an image spot's description into search queries, and ranking what
// comes back. Stock sources match any word of a long query and sort by
// popularity, so "a small-town water tower at sunrise" brings back famous
// towers and sunrises. So: search the subject without style or time-of-day
// words, fall back to shorter phrases, and put results first whose title has
// every word searched for.

const DETERMINERS = new Set(['a', 'an', 'the', 'some', 'any', 'this', 'that', 'these', 'those', 'its', 'their', 'his', 'her', 'our', 'my', 'your', 'one']);

/** Words about how the picture looks, not what it shows. */
const STYLE = new Set([
  'hand-drawn', 'drawn', 'illustrated', 'illustration', 'photo', 'photograph', 'picture', 'image', 'sketch', 'sketched', 'watercolor',
  'painting', 'painted', 'stylized', 'cartoon', 'vector', 'close-up', 'closeup', 'detailed', 'simple', 'beautiful', 'realistic', 'stock',
]);

/** Words that start a phrase about the subject, not the subject itself. */
const PREPOSITIONS = new Set([
  'of', 'at', 'in', 'on', 'with', 'for', 'near', 'by', 'under', 'over', 'during', 'from', 'against', 'into', 'onto', 'beside', 'behind',
  'along', 'across', 'through', 'around', 'before', 'after', 'inside', 'outside', 'above', 'below',
]);

/** Times of day, light and seasons: "at sunrise", "in winter", "on a rainy day". */
const SETTING =
  /\b(?:at|in|during|before|after|around|by|on)\s+(?:the\s+|a\s+)?(?:(?:sunny|rainy|cloudy|foggy|snowy|winter|summer|clear|grey|gray)\s+(?:day|morning|evening|afternoon|night)|sunrise|sunset|dawn|dusk|night|nighttime|noon|midday|twilight|daybreak|morning|evening|afternoon|golden\s+hour|blue\s+hour|winter|summer|spring|autumn|fall)\b/g;

/** Tokens: lower case, possessives and punctuation dropped, hyphenated words kept whole. */
function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/hand\s+drawn/g, 'hand-drawn')
    .replace(/close\s+up/g, 'close-up')
    .replace(SETTING, ' ')
    .replace(/['’]s\b/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^-+|-+$/g, ''))
    .filter(Boolean);
}

/**
 * The queries to try for a description, best first: the subject as a whole,
 * then each phrase of it, longest first, a long phrase also shortened to its
 * first and last words and to its last two. "a small-town
 * water tower at sunrise" gives "small-town water tower", then "water tower".
 */
export function searchQueries(description: string): string[] {
  const words = tokens(description);
  // Phrases: split where a preposition starts one, or a verb ("operator checking a gauge": an -ing word before a determiner).
  const phrases: { words: string[]; after?: string }[] = [{ words: [] }];
  words.forEach((w, i) => {
    const verb = w.length > 4 && w.endsWith('ing') && DETERMINERS.has(words[i + 1] ?? '');
    if (PREPOSITIONS.has(w) || verb) phrases.push({ words: [], after: w });
    else if (!DETERMINERS.has(w) && !STYLE.has(w)) phrases.at(-1)!.words.push(w);
  });
  const kept = phrases.filter((p) => p.words.length);
  if (!kept.length) return [];

  // The subject as a whole: "map of a town's water lines" reads as "town water lines map".
  const [head, ...rest] = kept;
  let whole = [...head!.words];
  for (const p of rest) whole = p.after === 'of' ? [...p.words, ...whole] : p.after && PREPOSITIONS.has(p.after) ? whole : [...whole, ...p.words];

  // A long phrase also as its first and last words ("pump station gauge": "pump gauge"), then its last two ("water tower").
  const shorter = kept.map((p) => p.words).flatMap((w) => (w.length > 2 ? [w, [w[0]!, w.at(-1)!], w.slice(-2)] : [w]));
  shorter.sort((a, b) => b.length - a.length);
  const out: string[] = [];
  for (const q of [whole, ...shorter].map((w) => w.join(' '))) if (!out.includes(q)) out.push(q);
  return out;
}

const norm = (text: string) => text.toLowerCase().replace(/[-_,;]+/g, ' ').replace(/\s+/g, ' ');

/**
 * How well a result's title matches a query: 0 if any word is missing,
 * 1 if all are there, 2 if they appear together as a phrase ("water tower",
 * "water-tower" or "watertower").
 */
export function titleScore(title: string | undefined, query: string): number {
  const t = norm(title ?? '');
  const words = norm(query).split(' ').filter(Boolean);
  if (!words.length || !words.every((w) => t.includes(w))) return 0;
  if (words.length > 1 && (t.includes(words.join(' ')) || t.replace(/ /g, '').includes(words.join('')))) return 2;
  return 1;
}

/** Results with every word of the query first, phrase matches first of all; others keep their order behind them. */
export function rankByTitle<T extends { title?: string }>(results: T[], query: string): { ranked: T[]; matching: number } {
  const scored = results.map((r, i) => ({ r, i, s: titleScore(r.title, query) }));
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  return { ranked: scored.map((x) => x.r), matching: scored.filter((x) => x.s > 0).length };
}

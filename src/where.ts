// Saying where something is in a Google Doc. Tools give places as lines of
// the article's markdown view, which a Docs user can't see: a Doc has no line
// numbers and shows no markdown. So for a Doc each result with a line also
// gets `where`: the nearest heading above it and a few words of the text
// there, as the user sees them.

const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;

/** A line's text as a reader sees it: markdown marks, links and pictures reduced to their words. */
export function plainLine(line: string): string {
  return line
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, '')
    // An image spot shows in a Doc as its own text; say which it is by its description.
    .replace(/!\[([^\]]*)\]\(draftsman:pending\)/g, (_, alt: string) => `the image placeholder "${alt.trim()}"`)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt: string) => (alt.trim() ? `[picture: ${alt.trim()}]` : '[picture]'))
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|\*|_|~~|`)(.+?)\1/g, '$2')
    .replace(/^\|\s*|\s*\|\s*$/g, '')
    .replace(/\s*\|\s*/g, ' · ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The first few words of a line, with an ellipsis if it goes on. */
function firstWords(text: string, count = 8): string {
  if (text.startsWith('the image placeholder')) return text;
  const words = text.split(' ');
  return words.length > count ? `${words.slice(0, count).join(' ')}…` : text;
}

/** A table's separator row (|---|:--:|) has no words of its own. */
const separator = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

/**
 * Where a line of the markdown view is, in words a Docs user can find:
 * `the heading "Costs"`, or `under "Costs", at "Most towns pay for…"`.
 * A blank line is described by the text just after it (or before, at the end).
 */
export function where(text: string, line: number): string {
  const lines = text.split('\n');
  const i = Math.min(Math.max(line, 1), lines.length) - 1;
  const own = HEADING.exec(lines[i] ?? '');
  if (own) return `the heading "${plainLine(own[2]!)}"`;

  let at = i;
  const hasWords = (k: number) => !!lines[k]?.trim() && !separator(lines[k]!) && !HEADING.test(lines[k]!);
  if (!hasWords(at)) {
    const after = lines.findIndex((_, k) => k > i && k <= i + 3 && hasWords(k));
    const before = [...lines.keys()].reverse().find((k) => k < i && k >= i - 3 && hasWords(k));
    at = after >= 0 ? after : (before ?? i);
  }
  let heading: string | undefined;
  for (let k = Math.min(at, i); k >= 0; k--) {
    const h = HEADING.exec(lines[k]!);
    if (h) {
      heading = plainLine(h[2]!);
      break;
    }
  }
  const words = hasWords(at) ? firstWords(plainLine(lines[at]!)) : '';
  const near = !words ? 'in an empty paragraph' : words.startsWith('the image placeholder') ? `at ${words}` : `at "${words}"`;
  return heading ? `under "${heading}", ${near}` : `before the first heading, ${near}`;
}

const LINE_KEYS = ['line', 'startLine'] as const;

/**
 * Adds `where` beside every `line` or `startLine` in a tool's result, for the
 * Docs it names. `textOf` gives a Doc's markdown view by its path, or
 * undefined for anything that isn't a Doc; an object's own `path` names the
 * Doc for what's inside it, otherwise the one the tool was called with.
 */
export function addWhere<T>(value: T, textOf: (p: string) => string | undefined, p: string): T {
  const walk = (v: unknown, current: string): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x, current));
    if (!v || typeof v !== 'object') return v;
    const o = v as Record<string, unknown>;
    const here = typeof o.path === 'string' ? o.path : current;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) out[k] = walk(x, here);
    const text = textOf(here);
    const key = LINE_KEYS.find((k) => typeof o[k] === 'number');
    if (text !== undefined && key && out.where === undefined) out.where = where(text, o[key] as number);
    return out;
  };
  return walk(value, p) as T;
}

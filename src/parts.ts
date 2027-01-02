// Answers that fit an AI app. An app cuts a long tool answer, or refuses it,
// and the AI then works from half a list without knowing. So a list too long
// for one answer comes in parts, as read_article's text does: each part says
// it is one, and gives the line the next one starts at.

/** An answer holds about this many characters, counted as the AI app gets them. */
export const ANSWER_CHARS = 20_000;

type Item = object;
type Lists<K extends string> = Record<K, Item[] | undefined>;

/** The characters an item takes in an answer, which is indented JSON. */
const size = (item: unknown) => JSON.stringify(item, null, 2).split('\n').reduce((n, line) => n + line.length + 5, 0);

const lineOf = (item: Item): number => {
  const i = item as { line?: number; startLine?: number };
  return i.startLine ?? i.line ?? 0;
};

/** The last line an item stands on. */
const endOf = (item: Item): number => (item as { endLine?: number }).endLine ?? lineOf(item);

/** An item that is too long by itself, with its texts and lists cut, and a note that they are. */
function shorten<T extends Item>(item: T, limit: number): T {
  const cutTo = (v: unknown, chars: number, length: number): unknown => {
    if (typeof v === 'string') return v.length > chars ? `${v.slice(0, chars)}…` : v;
    if (Array.isArray(v)) return v.slice(0, length).map((x) => cutTo(x, chars, length));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cutTo(x, chars, length)]));
    return v;
  };
  const lines = endOf(item) > lineOf(item) ? `lines ${lineOf(item)} to ${endOf(item)}` : `line ${lineOf(item)}`;
  const cut = `This one is too long to give whole, so its texts and lists are cut. All of it is on ${lines}: read_article gives them.`;
  let out = item;
  for (const [chars, length] of [[2000, 100], [1000, 50], [500, 20], [200, 10], [100, 3]] as const) {
    out = { ...(cutTo(item, chars, length) as T), cut };
    if (size(out) <= limit) break;
  }
  return out;
}

export interface Part {
  /** Where the next part starts; absent when this is the last. */
  nextLine?: number;
  /** For the AI: that this isn't everything, and how to get the rest. */
  more?: string;
}

/**
 * The part of a tool's answer that starts at `startLine`. `lists` names its
 * lists and what to call what's in each; their items have a line, and those on
 * one line stay together. An answer that fits is given back as it is.
 */
export function partFrom<K extends string, T extends Lists<K>>(answer: T, lists: Record<K, string>, startLine = 1, limit = ANSWER_CHARS): T & Part {
  const keys = Object.keys(lists) as K[];
  const all = keys.flatMap((key) => (answer[key] ?? []).map((item) => ({ key, item, line: lineOf(item) })));
  const rest = all.filter((x) => x.line >= startLine).sort((a, b) => a.line - b.line);
  const room = limit - size({ ...answer, ...Object.fromEntries(keys.map((k) => [k, []])) });

  const given = Object.fromEntries(keys.map((k) => [k, [] as Item[]])) as Record<K, Item[]>;
  let used = 0;
  let count = 0;
  let nextLine: number | undefined;
  let leftOut = '';
  for (let i = 0; i < rest.length; ) {
    let end = i;
    while (end < rest.length && rest[end]!.line === rest[i]!.line) end++;
    let here = rest.slice(i, end);
    let length = here.reduce((n, x) => n + size(x.item), 0);
    if (used + length > room) {
      if (used) {
        nextLine = rest[i]!.line;
        break;
      }
      // One line has more than an answer holds by itself. It is cut, so the next part gets further.
      here = here.map((x) => ({ ...x, item: shorten(x.item, Math.max(500, Math.floor(room / here.length))) }));
      const fits = firstOf(here.map((x) => x.item), Math.max(room, size(here[0]!.item)));
      here = here.slice(0, fits.given.length);
      if (fits.left) leftOut = `${fits.left} more on line ${rest[i]!.line} are left out, because that line alone has too many. `;
      length = here.reduce((n, x) => n + size(x.item), 0);
    }
    for (const x of here) given[x.key].push(x.item);
    used += length;
    count += here.length;
    i = end;
  }
  // Nothing was left out or cut: the answer as it was, lists in their own order.
  if (count === all.length && used <= room && nextLine === undefined && !keys.some((k) => given[k].some((x) => 'cut' in x))) return answer;
  const totals = keys.filter((k) => answer[k]?.length).map((k) => `${given[k].length} of ${answer[k]!.length} ${lists[k]}`);
  return {
    ...answer,
    ...Object.fromEntries(keys.filter((k) => answer[k]).map((k) => [k, given[k]])),
    ...(nextLine !== undefined ? { nextLine } : {}),
    more: `This is part of the answer: ${totals.join(', ')}. ${leftOut}${nextLine === undefined ? 'There is nothing after these.' : `Call again with startLine ${nextLine} for the next part.`}`,
  } as T & Part;
}

/**
 * The first items of a list that no later call can give, such as what an edit
 * changed, and how many were left out.
 */
export function firstOf<T>(items: T[], limit: number): { given: T[]; left: number } {
  let used = 0;
  const end = items.findIndex((item) => (used += size(item)) > limit);
  return end < 0 ? { given: items, left: 0 } : { given: items.slice(0, end), left: items.length - end };
}

/** Lists of one answer cut to fit it together, the first ones first, and how many of each were left out. */
function cutLists(lists: Record<string, unknown[]>, limit: number): { given: Record<string, unknown[]>; left: [string, number][] } {
  let room = limit;
  const given: Record<string, unknown[]> = {};
  const left: [string, number][] = [];
  for (const [k, list] of Object.entries(lists)) {
    const part = firstOf(list, room);
    given[k] = part.given;
    room -= part.given.reduce((n: number, x) => n + size(x), 0);
    if (part.left) left.push([k, part.left]);
  }
  return { given, left };
}

/** An export's answer: its warnings and findings before its pictures. The image list it wrote has everything. */
export function shortExport<T extends { warnings: string[]; findings: Item[]; images: Item[] }>(r: T, limit = ANSWER_CHARS * 0.9): T & { more?: string } {
  const { given, left } = cutLists({ warnings: r.warnings, findings: r.findings, images: r.images }, limit);
  if (!left.length) return r;
  return { ...r, ...(given as unknown as Pick<T, 'warnings' | 'findings' | 'images'>), more: `The lists are cut because they are long. Not shown: ${left.map(([k, n]) => `${n} more ${k}`).join(', ')}. All of them are in the file imageList names, and review_article gives the findings in parts.` };
}

/** What a renumbering changed, with its lists cut when a long article has hundreds of references. Problems come whole before the rest. */
export function shortRenumbering<T extends { updated: Item[]; problems: Item[]; figures?: Item[] }>(r: T, limit = ANSWER_CHARS * 0.75): T & { more?: string } {
  const { given, left } = cutLists({ problems: r.problems, updated: r.updated, ...(r.figures ? { figures: r.figures } : {}) }, limit);
  if (!left.length) return r;
  const words = { problems: 'references that couldn’t be followed', updated: 'references that were updated in the same way', figures: 'captions' } as Record<string, string>;
  return { ...r, ...(given as unknown as Pick<T, 'problems' | 'updated'>), more: `The lists are cut because they are long. Not shown: ${left.map(([k, n]) => `${n} more ${words[k]}`).join(', ')}. The article has every change.` };
}

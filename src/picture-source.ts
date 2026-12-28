// Whether anyone can say where a picture came from: a record of it (its
// provenance file), a credit readers can see, or the user's word that it is
// their own. review_article and export_article both ask here, so they can't
// disagree. It only looks; it never guesses a credit or a license.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { CAPTION } from './figures.js';
import { LICENSES } from './imagelib/index.js';

const PICTURE = 'photos?|photographs?|images?|pictures?|illustrations?|drawings?|paintings?|sketch(?:es)?|maps?|charts?|graphs?|graphics?|diagrams?|plans?|artworks?|screenshots?|figures?|cartoons?|infographics?';
/** Words that give a credit wherever they stand in a caption. */
const CREDIT = new RegExp(
  String.raw`\b(?:${PICTURE})\s*(?:credits?\s*)?(?::|\bby\b|\bcourtesy\b|\bvia\b|©)|\b(?:credits?|source|copyright)\s*:|\bcourtesy of\b|©|\(c\)\s|` +
    String.raw`\b(?:taken|drawn|painted|made|created|designed|photographed|illustrated)\s+by\b|\b(?:my|our) own\b|\bown (?:work|photo|picture|image|drawing)\b|` +
    String.raw`\bCC(?:0|[ -]BY)\b|\bpublic domain\b|\b(?:Getty Images|Reuters|AP Photo|Associated Press|Shutterstock|Unsplash|Pexels|Pixabay|Flickr|Wikimedia)\b`,
  'i',
);
/** A plain line that is a credit and nothing else: it opens with one, after a camera or the like, and is short. */
const CREDIT_LINE = new RegExp(String.raw`^\[?(?:\p{Extended_Pictographic}\uFE0F?\s*)?(?:(?:${PICTURE})\s*(?:credits?\s*)?(?::|by\b|courtesy\b|via\b|©)|(?:credits?|source|copyright)\s*:|courtesy of\b|©|\(c\)\s|(?:taken|drawn|painted|made|created|designed|photographed|illustrated)\s+by\b)`, 'iu');
const LINE_LENGTH = 200;
/**
 * A credit naming the writer: "Photo by the author", "Drawing: own work".
 * "Own work" after a name is that person's, as Wikimedia Commons words its
 * credits, and "the author of the report" is someone else.
 */
const BY_AUTHOR = /(?:\bby|:)\s*(?:the )?(?:author|writer|me)\b(?!\s+of\b)|\b(?:my|our) own\b|(?:^|:)[\s[*_]*own (?:work|photo|picture|image|drawing)\b/i;

/** Pictures in a line, links and all. An address or a description may hold a pair of brackets, as Wikipedia's addresses do. */
const PICTURES_IN_LINE = /\[?!\[(?:\\.|\[[^[\]\n]*\]|[^[\]\\])*\]\(\s*(?:<[^>\n]*>|(?:[^\s()]|\([^\s()]*\))+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)(?:\]\((?:[^()\n]|\([^()\n]*\))*\))?/g;

export interface UnderPicture {
  caption: string | null;
  /** The credit under it, as markdown. */
  credit: string | null;
  /** A credit is there to be seen: under the picture, in its caption or beside it. */
  credited: boolean;
  /** That credit says the picture is the writer's own. */
  own: boolean;
}

/**
 * The caption and credit of the picture on `line`: what stands beside it, the
 * lines after it in its own block, then up to two blocks below. A picture in
 * the middle of a sentence has none.
 */
export function underPicture(lines: string[], blocks: [number, number][], line: number, recorded?: string): UnderPicture {
  const out: UnderPicture = { caption: null, credit: null, credited: false, own: false };
  const seen = (text: string) => {
    out.credited = true;
    out.own ||= BY_AUTHOR.test(text);
  };
  const at = blocks.findIndex(([s, e]) => s <= line - 1 && line - 1 <= e);
  if (at < 0) return out;
  const beside = lines[line - 1]!.replace(PICTURES_IN_LINE, ' ').replace(/^[\s>*+|-]+$/, '').trim();
  if (beside) {
    const emphasis = /^([*_])(?!\1)([\s\S]*[^\\])\1$/.exec(beside);
    if (emphasis ? CREDIT.test(emphasis[2]!) : beside.length <= LINE_LENGTH && CREDIT_LINE.test(beside)) seen(beside);
    return out;
  }
  const own = lines.slice(line, blocks[at]![1] + 1);
  const below = blocks.slice(at + 1, at + 3).map(([s, e]) => lines.slice(s, e + 1).join('\n'));
  for (const text of [...own, ...below].map((t) => t.trim())) {
    if (/!\[/.test(text)) break;
    const emphasis = /^([*_])(?!\1)([\s\S]*[^\\])\1$/.exec(text);
    const words = emphasis ? emphasis[2]!.trim() : text;
    if (CAPTION.test(text) && !out.caption) {
      out.caption = words;
      if (CREDIT.test(words)) seen(words);
    } else if (recorded && text.includes(recorded) && !out.credit) {
      out.credit = recorded;
      seen(recorded);
    } else if (emphasis && !out.credit && /^(?:photo|image|picture|illustration|credit|source|courtesy)\b/i.test(words.replace(/^\[/, ''))) {
      out.credit = words;
      seen(words);
    } else if (!emphasis && !out.credit && text.length <= LINE_LENGTH && CREDIT_LINE.test(text)) {
      out.credit = words;
      seen(words);
    } else if (emphasis && !out.caption) {
      out.caption = words;
      if (CREDIT.test(words)) seen(words);
    } else break;
  }
  return out;
}

/** What a provenance file says that matters here. */
export interface SourceRecord {
  image?: { sha256?: string; /** The original, when the file is a copy of it in another format. */ convertedFrom?: { sha256?: string } };
}

export type SourceProblem =
  /** No record, no credit, and nobody has said it is their own. */
  | 'no-source'
  /** There is a record, but for a file with other contents. */
  | 'other-file';

/** What is missing, or undefined when the picture is accounted for. `bytes`: the picture's file, where there is one to compare. */
export function sourceProblem(p: { record: SourceRecord | undefined; under: Pick<UnderPicture, 'credited'>; own: boolean; bytes?: Uint8Array | undefined }): SourceProblem | undefined {
  if (p.record) {
    const recorded = p.record.image?.sha256;
    if (!p.bytes || !recorded) return undefined;
    const is = createHash('sha256').update(p.bytes).digest('hex');
    return is === recorded || is === p.record.image?.convertedFrom?.sha256 ? undefined : 'other-file';
  }
  return p.own || p.under.credited ? undefined : 'no-source';
}

/** The file beside a picture that can say whose it is: the sidecar images in the user's own folder have. */
export const sidecarOf = (file: string): string => file.replace(/\.[^./\\]+$/, '') + '.json';

/** Whether the picture's sidecar says it is the user's own work. */
export async function saidOwn(file: string): Promise<boolean> {
  const sidecar = sidecarOf(file);
  if (!existsSync(sidecar)) return false;
  try {
    const said = (JSON.parse(await readFile(sidecar, 'utf8')) as { license?: unknown } | null)?.license;
    return typeof said === 'string' && said.trim().toLowerCase() === LICENSES['own']!.id;
  } catch {
    return false;
  }
}

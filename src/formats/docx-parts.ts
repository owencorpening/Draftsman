// The text of a Word file outside its main text: headers, footers, footnotes,
// endnotes and comments. Each comes with words for where it is that a writer
// knows, such as "the header of section 2". Text boxes are found where they
// are anchored; docx-model.ts reads them, with the help of the last functions.
//
// Only what the document shows counts: a header Word keeps in the file but
// doesn't use, or a note nothing refers to, is left out.
//
// The side panel runs this in a browser: nothing here may use Node.

import { child, elements, kids, parseXml, W, wval, type DocxPackage } from './docx.js';
import { on } from './docx-colors.js';
import { checkXml, DOCX_LIMITS } from './safe-docx.js';
import type { Element } from '@xmldom/xmldom';

export interface OtherText {
  /** Such as "the header of section 2", to go after "in". */
  where: string;
  /** Its file in the .docx without the ending, such as "header1": ids of pictures are unique only inside one. */
  file: string;
  /** Holds the paragraphs and tables. */
  root: Element;
  /** Word shows it beside the page, not on it. */
  offPage: boolean;
}

const attr = (el: Element | undefined, name: string) => el?.getAttributeNS(W, name) || undefined;

/** Whether an element is inside tracked, deleted text. */
function deleted(el: Element): boolean {
  for (let p = el.parentNode as Element | null; p; p = p.parentNode as Element | null) {
    if (p.namespaceURI === W && (p.localName === 'del' || p.localName === 'moveFrom')) return true;
  }
  return false;
}

/** The headers or footers that show, each once, at the first section that shows it. */
function headers(pkg: DocxPackage, sections: Element[], settings: Element | undefined, kind: 'header' | 'footer', part: (id: string | undefined) => string | undefined): { where: string; name: string }[] {
  const evenAndOdd = on(child(settings, 'evenAndOddHeaders'));
  const names = { default: evenAndOdd ? `odd-page ${kind}` : kind, first: `first-page ${kind}`, even: `even-page ${kind}` } as const;
  const out = new Map<string, string>();
  // A section without one of its own shows the one of the section before it.
  const now: Partial<Record<keyof typeof names, string>> = {};
  sections.forEach((section, i) => {
    for (const ref of kids(section, `${kind}Reference`)) {
      const type = attr(ref, 'type') ?? 'default';
      const name = part(ref.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? undefined);
      if (type in names && name) now[type as keyof typeof names] = name;
    }
    const shown = { default: true, first: on(child(section, 'titlePg')), even: evenAndOdd };
    for (const type of ['default', 'first', 'even'] as const) {
      const name = shown[type] && now[type];
      if (name && !out.has(name)) out.set(name, `the ${names[type]}${sections.length > 1 ? ` of section ${i + 1}` : ''}`);
    }
  });
  return [...out].map(([name, where]) => ({ where, name }));
}

const ROMAN: [string, number][] = [['m', 1000], ['cm', 900], ['d', 500], ['cd', 400], ['c', 100], ['xc', 90], ['l', 50], ['xl', 40], ['x', 10], ['ix', 9], ['v', 5], ['iv', 4], ['i', 1]];
function roman(n: number): string {
  let out = '';
  for (const [letters, value] of ROMAN) for (; n >= value; n -= value) out += letters;
  return out;
}

/** The notes the text refers to, in its order. Numbered as Word numbers them, when the file leaves no doubt about how. */
function notes(pkg: DocxPackage, sections: Element[], settings: Element | undefined, kind: 'footnote' | 'endnote', root: Element): { where: string; root: Element }[] {
  const byId = new Map(kids(root, kind).filter((n) => ['normal', undefined].includes(attr(n, 'type'))).map((n) => [attr(n, 'id'), n]));
  const rules = [settings, ...sections].map((el) => child(el, `${kind}Pr`)).filter((el) => !!el);
  const formats = new Set(rules.map((r) => wval(child(r, 'numFmt'))).filter((f) => !!f));
  const format = formats.size > 1 ? undefined : ([...formats][0] ?? (kind === 'footnote' ? 'decimal' : 'lowerRoman'));
  const plain = rules.every((r) => (wval(child(r, 'numStart')) ?? '1') === '1' && (wval(child(r, 'numRestart')) ?? 'continuous') === 'continuous');
  const number = !plain ? undefined : format === 'decimal' ? String : format === 'lowerRoman' ? roman : undefined;

  const out = new Map<Element, string>();
  let n = 0;
  for (const ref of Array.from(pkg.body.getElementsByTagNameNS(W, `${kind}Reference`))) {
    const note = byId.get(attr(ref, 'id'));
    if (!note || out.has(note) || deleted(ref)) continue;
    // One with a mark of the writer's own, such as *, has no number.
    const marked = !!attr(ref, 'customMarkFollows') && !['0', 'false', 'off'].includes(attr(ref, 'customMarkFollows')!);
    if (!marked) n++;
    out.set(note, marked || !number ? (kind === 'footnote' ? 'a footnote' : 'an endnote') : `${kind} ${number(n)}`);
  }
  return [...out].map(([note, where]) => ({ where, root: note }));
}

/** Every text outside the main one, in the order a writer meets them: headers, footers, notes, comments. Empty when the package was opened without them. */
export function otherTexts(pkg: DocxPackage): OtherText[] {
  if (!pkg.otherXml?.size) return [];
  // All of them together may be as large as the main text, and no larger.
  let left: number = DOCX_LIMITS.documentPieces;
  const roots = new Map<string, Element>();
  const file = (name: string) => name.replace(/^.*\//, '').replace(/\.[^.]*$/, '');
  const root = (name: string): Element | undefined => {
    const xml = pkg.otherXml!.get(name);
    if (xml === undefined) return undefined;
    if (!roots.has(name)) {
      left -= checkXml(xml, file(name), left);
      roots.set(name, parseXml(xml, file(name), DOCX_LIMITS.documentPieces).documentElement as Element);
    }
    return roots.get(name);
  };
  const named = (type: string) => [...pkg.rels.values()].filter((r) => !r.external && r.type.endsWith(`/${type}`)).map((r) => partName(r.target))[0];
  const byId = (id: string | undefined) => {
    const rel = pkg.rels.get(id ?? '');
    return rel && !rel.external ? partName(rel.target) : undefined;
  };

  let settings: Element | undefined;
  try {
    settings = pkg.settingsXml ? (parseXml(pkg.settingsXml, 'settings').documentElement as Element) : undefined;
  } catch {
    // As for the colors: settings that can't be read count as none.
  }
  // A tracked change to a section keeps the old one inside it.
  const sections = Array.from(pkg.body.getElementsByTagNameNS(W, 'sectPr')).filter((s) => (s.parentNode as Element | null)?.localName !== 'sectPrChange');

  const out: OtherText[] = [];
  for (const kind of ['header', 'footer'] as const) {
    for (const { where, name } of headers(pkg, sections, settings, kind, byId)) {
      const el = root(name);
      if (el) out.push({ where, file: file(name), root: el, offPage: false });
    }
  }
  for (const kind of ['footnote', 'endnote'] as const) {
    const name = named(`${kind}s`);
    const el = name && root(name);
    if (el) out.push(...notes(pkg, sections, settings, kind, el).map((n) => ({ ...n, file: file(name), offPage: false })));
  }
  const name = named('comments');
  for (const comment of kids(name && root(name) ? root(name) : undefined, 'comment')) {
    const author = attr(comment, 'author')?.trim().slice(0, 60);
    out.push({ where: author ? `a comment by ${author}` : 'a comment', file: file(name!), root: comment, offPage: true });
  }
  return out;
}

/** A part's name, from a relationship of the main text. */
export const partName = (target: string) => (target.startsWith('/') ? target.slice(1) : `word/${target}`);

/** The names of the parts otherTexts reads, by the document's relationships. */
export function otherPartNames(rels: DocxPackage['rels']): string[] {
  const types = ['header', 'footer', 'footnotes', 'endnotes', 'comments'];
  return [...new Set([...rels.values()].filter((r) => !r.external && types.some((t) => r.type.endsWith(`/${t}`))).map((r) => partName(r.target)))];
}

// --- text boxes ---

export interface TextBox {
  /** Holds the paragraphs and tables. */
  content: Element;
  /** The shape it is in, if the file says. */
  shape: Element | undefined;
}

/** The text boxes in a drawing, or in the old kind of picture that came before drawings. Word saves a box as both, for old versions: the new one is read. */
export function textBoxes(el: Element, shape?: Element): TextBox[] {
  if (el.localName === 'txbxContent' && el.namespaceURI === W) return [{ content: el, shape }];
  const inner = elements(el);
  if (el.localName === 'AlternateContent') {
    for (const choice of inner) {
      const boxes = textBoxes(choice, shape);
      if (boxes.length) return boxes;
    }
    return [];
  }
  const own = el.localName === 'wsp' || inner.some((c) => c.localName === 'textbox') ? el : shape;
  return inner.flatMap((c) => textBoxes(c, own));
}

/**
 * What a text box is filled with: a color, or "unknown". One with no fill
 * shows what it lies on, which may be a picture, so that is unknown too.
 * `themed` looks up a theme color by the name drawings use.
 */
export function boxFill(shape: Element | undefined, themed: (name: string) => string | undefined): string {
  if (!shape) return 'unknown';
  if (shape.localName === 'wsp') {
    const fill = elements(elements(shape).find((c) => c.localName === 'spPr')).find((c) => c.localName === 'solidFill');
    const color = elements(fill)[0];
    // With something inside, the color is made lighter, darker or see-through.
    if (!color || elements(color).length) return 'unknown';
    const val = color.getAttribute('val') ?? '';
    if (color.localName === 'srgbClr' && /^[0-9a-f]{6}$/i.test(val)) return `#${val.toLowerCase()}`;
    return (color.localName === 'schemeClr' && themed(val)) || 'unknown';
  }
  // The old kind is white unless it says something else.
  if (/^f/i.test(shape.getAttribute('filled') ?? '') || elements(shape).some((c) => c.localName === 'fill')) return 'unknown';
  const color = (shape.getAttribute('fillcolor') || 'white').toLowerCase().replace(/ .*/, '');
  if (/^#[0-9a-f]{6}$/.test(color)) return color;
  if (/^#[0-9a-f]{3}$/.test(color)) return `#${[...color.slice(1)].map((d) => d + d).join('')}`;
  return color === 'white' ? '#ffffff' : 'unknown';
}

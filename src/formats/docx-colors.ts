// What color a Word file's text shows in, and what is right behind it, for the
// contrast check: from the text itself, its styles, the styles those are based
// on, the table's style, the document's defaults and the theme, in Word's
// order. Where that order or the file leaves a doubt, the answer is "unknown":
// the check says it can't tell, and never guesses.
//
// The side panel runs this in a browser: nothing here may use Node.

import { rgb } from '../contrast.js';
import { A, child, elements, kids, parseXml, W, wval, type DocxPackage } from './docx.js';
import { DOCX_LIMITS } from './safe-docx.js';
import type { Element } from '@xmldom/xmldom';

/** A color like #1f2933, "auto" (said to be automatic, or no shading) or "unknown". Undefined: nothing is said, so look further. */
export type Found = string | undefined;

/** Word's highlight names, as colors. "none" is no highlight. */
const HIGHLIGHTS: Record<string, string> = {
  black: '#000000',
  blue: '#0000ff',
  cyan: '#00ffff',
  darkblue: '#000080',
  darkcyan: '#008080',
  darkgray: '#808080',
  darkgreen: '#008000',
  darkmagenta: '#800080',
  darkred: '#800000',
  darkyellow: '#808000',
  green: '#00ff00',
  lightgray: '#c0c0c0',
  magenta: '#ff00ff',
  red: '#ff0000',
  white: '#ffffff',
  yellow: '#ffff00',
};

/** The names a document uses for theme colors, and the theme's own. Settings can map the first twelve differently. */
const MAPPED: Record<string, [setting: string, color: string]> = {
  background1: ['bg1', 'light1'],
  text1: ['t1', 'dark1'],
  background2: ['bg2', 'light2'],
  text2: ['t2', 'dark2'],
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`accent${n}`, [`accent${n}`, `accent${n}`]])),
  hyperlink: ['hyperlink', 'hyperlink'],
  followedHyperlink: ['followedHyperlink', 'followedHyperlink'],
};
const IN_THEME: Record<string, string> = { dark1: 'dk1', light1: 'lt1', dark2: 'dk2', light2: 'lt2', hyperlink: 'hlink', followedHyperlink: 'folHlink' };

const attr = (el: Element | undefined, name: string) => el?.getAttributeNS(W, name) || undefined;
const off = (v: string) => ['0', 'false', 'off'].includes(v.toLowerCase());

/** Whether a switch such as <w:vanish/> is on. */
export const on = (el: Element | undefined) => !!el && !off(wval(el) ?? '');

/** A six-digit color from Word's hex, or undefined for "auto" and anything else. */
export function hexColor(v: string | undefined): string | undefined {
  return v && /^[0-9a-f]{6}$/i.test(v) ? `#${v.toLowerCase()}` : undefined;
}

/** The first that says something. */
function first<T>(items: T[], read: (item: T) => Found): Found {
  for (const item of items) {
    const found = read(item);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** What shows with `top` over `under`; undefined is the white page. */
const over = (top: Found, under: string | undefined) => (top === undefined || top === 'auto' ? under : top);

/** A color made lighter (to white at 0) or darker (to black at 0), as Word's themeTint and themeShade do: by its lightness, in HSL. */
function withLightness(hex: string, change: (lightness: number) => number): string {
  const c = rgb(hex).map((v) => v / 255);
  const [max, min] = [Math.max(...c), Math.min(...c)];
  const l = (max + min) / 2;
  const spread = max - min;
  const s = spread ? spread / (1 - Math.abs(2 * l - 1)) : 0;
  const to = change(l);
  const newSpread = s * (1 - Math.abs(2 * to - 1));
  return `#${c.map((v) => Math.round(((spread ? (v - min) / spread - 0.5 : 0) * newSpread + to) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** An XML part that only makes the colors surer: one that can't be read counts as missing. */
function optional(xml: string | undefined, name: string): Element | undefined {
  try {
    return xml ? (parseXml(xml, name).documentElement as Element) : undefined;
  } catch {
    return undefined;
  }
}

/** What a table's style gives the text of one cell, and what is behind it. */
export interface CellLook {
  /** Behind everything in the cell. */
  behind: string | undefined;
  text: Found;
  paragraphShade: Found;
  textShade: Found;
}

/** Whether one of a table style's parts, such as its first row, applies to a cell. */
type Applies = 'yes' | 'no' | 'maybe';

export class DocxColors {
  /** What the page shows: a color, "unknown", or undefined for white. */
  readonly page: string | undefined;
  private readonly styles = new Map<string, Element>();
  private readonly defaults = new Map<string, string>();
  private readonly docDefaults: Element | undefined;
  private readonly theme = new Map<string, string>();
  private readonly mapping: Element | undefined;
  private readonly chains = new Map<string, Element[]>();

  constructor(pkg: DocxPackage) {
    for (const s of kids(pkg.stylesRoot, 'style')) {
      const [type, id] = [attr(s, 'type') ?? 'paragraph', attr(s, 'styleId')];
      if (!id) continue;
      this.styles.set(`${type} ${id}`, s);
      const isDefault = attr(s, 'default');
      if (isDefault && !off(isDefault)) this.defaults.set(type, id);
    }
    this.docDefaults = child(pkg.stylesRoot, 'docDefaults');
    const scheme = child(child(optional(pkg.themeXml, 'theme'), 'themeElements', A), 'clrScheme', A);
    for (const c of elements(scheme)) {
      const value = elements(c)[0];
      const hex = hexColor((value?.localName === 'srgbClr' ? value.getAttribute('val') : value?.localName === 'sysClr' ? value.getAttribute('lastClr') : null) ?? undefined);
      if (hex && c.localName && !elements(value).length) this.theme.set(c.localName, hex);
    }
    const settings = optional(pkg.settingsXml, 'settings');
    this.mapping = child(settings, 'clrSchemeMapping');

    const background = child(pkg.document.documentElement as Element, 'background');
    if (background) {
      const color = elements(background).length ? 'unknown' : this.color(background, 'color', 'themeColor', 'themeTint', 'themeShade');
      // Word shows the color only when the settings say so.
      if (color !== 'auto') this.page = on(child(settings, 'displayBackgroundShape')) || color === '#ffffff' ? color : 'unknown';
    }
  }

  /** A color an element gives, as itself or by its name in the theme. The theme's wins, as in Word. */
  private color(el: Element, value: string, theme: string, tint: string, shade: string): string {
    const saved = hexColor(attr(el, value));
    const name = attr(el, theme);
    if (!name || name === 'none') return saved ?? 'auto';
    const made = this.themeColor(name, attr(el, tint), attr(el, shade));
    if (!made) return saved ?? 'unknown';
    // Word saves the color beside its name. One that is off only by rounding is Word's own.
    return saved && rgb(saved).every((v, i) => Math.abs(v - rgb(made)[i]!) <= 2) ? saved : made;
  }

  /** A theme color by the name drawings use, such as bg1 or accent2. */
  drawn(name: string): string | undefined {
    const long = Object.keys(MAPPED).find((n) => MAPPED[n]![0] === ({ tx1: 't1', tx2: 't2' }[name] ?? name));
    return long ? this.themeColor(long, undefined, undefined) : this.theme.get(name);
  }

  private themeColor(name: string, tint: string | undefined, shade: string | undefined): string | undefined {
    const [setting, usual] = MAPPED[name] ?? [undefined, name];
    const own = (setting && attr(this.mapping, setting)) || usual;
    const color = this.theme.get(IN_THEME[own] ?? own);
    if (!color || (tint && shade)) return undefined;
    const by = tint ?? shade;
    if (!by) return color;
    if (!/^[0-9a-f]{1,2}$/i.test(by)) return undefined;
    const part = parseInt(by, 16) / 255;
    return withLightness(color, (l) => (tint ? l * part + 1 - part : l * part));
  }

  private textColor(rPr: Element | undefined): Found {
    const el = child(rPr, 'color');
    return el && this.color(el, 'val', 'themeColor', 'themeTint', 'themeShade');
  }

  /** What a shading shows: a plain one its fill, a solid one its pattern's color. A pattern of two colors is unknown. */
  private shading(props: Element | undefined): Found {
    const shd = child(props, 'shd');
    if (!shd) return undefined;
    const pattern = wval(shd) ?? 'clear';
    if (pattern === 'nil') return 'auto';
    if (pattern === 'clear') return this.color(shd, 'fill', 'themeFill', 'themeFillTint', 'themeFillShade');
    const solid = pattern === 'solid' ? this.color(shd, 'color', 'themeColor', 'themeTint', 'themeShade') : 'auto';
    return solid === 'auto' ? 'unknown' : solid;
  }

  /** A style and the ones it is based on, nearest first. No style, or one that isn't there, is the default one. */
  private chain(type: string, id: string | undefined): Element[] {
    const start = id && this.styles.has(`${type} ${id}`) ? id : this.defaults.get(type);
    const key = `${type} ${start}`;
    let out = this.chains.get(key);
    if (!out) {
      const seen = new Set<Element>();
      for (let s = this.styles.get(key); s && !seen.has(s) && seen.size < DOCX_LIMITS.styleDepth; s = this.styles.get(`${type} ${wval(child(s, 'basedOn'))}`)) seen.add(s);
      this.chains.set(key, (out = [...seen]));
    }
    return out;
  }

  /** The color text shows in and what is behind it. Hidden text and text in an automatic color, which Word picks to be read, have no color. */
  text(rPr: Element | undefined, pPr: Element | undefined, cell: CellLook | undefined): { color?: string; behind?: string } {
    const paragraph = this.chain('paragraph', wval(child(pPr, 'pStyle')));
    const character = this.chain('character', wval(child(rPr, 'rStyle')));
    const rPrs = (styles: Element[]) => styles.map((s) => child(s, 'rPr'));
    const near = [rPr, ...rPrs(character)];
    const styled = [...near, ...rPrs(paragraph)];
    const defaults = child(child(this.docDefaults, 'rPrDefault'), 'rPr');

    const highlight = wval(child(rPr, 'highlight'))?.toLowerCase();
    // Word lets a style have a highlight in the file, but not in its own windows: whether it shows isn't certain.
    const lit = highlight ? HIGHLIGHTS[highlight] : first(styled, (r) => wval(child(r, 'highlight'))?.toLowerCase().replace(/^(?!none$).*/, 'unknown').replace('none', 'auto'));
    const textShade = first([...styled], (r) => this.shading(r)) ?? cell?.textShade ?? this.shading(defaults);
    const shade = first([pPr, ...paragraph.map((s) => child(s, 'pPr'))], (p) => this.shading(p)) ?? cell?.paragraphShade ?? this.shading(child(child(this.docDefaults, 'pPrDefault'), 'pPr'));
    const behind = over(lit, over(textShade, over(shade, cell ? cell.behind : this.page)));

    // On the text itself it decides; in styles it is a switch that each kind of style flips.
    const own = child(rPr, 'vanish');
    const vanish = (styles: Element[]) => on(rPrs(styles).map((r) => child(r, 'vanish')).find(Boolean));
    const hidden = own ? on(own) : vanish(character) !== vanish(paragraph);
    const color = hidden ? 'auto' : this.styledColor(near, paragraph, cell) ?? this.textColor(defaults) ?? 'auto';
    return { ...(color !== 'auto' && { color }), ...(behind && { behind }) };
  }

  private styledColor(near: (Element | undefined)[], paragraph: Element[], cell: CellLook | undefined): Found {
    const own = first(near, (r) => this.textColor(r));
    if (own !== undefined) return own;
    const from = paragraph.find((s) => this.textColor(child(s, 'rPr')) !== undefined);
    if (!from) return cell?.text;
    const color = this.textColor(child(from, 'rPr'));
    // Word doesn't always let the default style (Normal) win from a table's style.
    const contested = attr(from, 'styleId') === this.defaults.get('paragraph') && cell?.text !== undefined && cell.text !== color;
    return contested ? 'unknown' : color;
  }

  /** The looks of a table's cells, by row and cell, as its w:tr and w:tc elements are. `outer` is the cell the table is in. */
  table(tbl: Element, outer: CellLook | undefined): CellLook[][] {
    const tblPr = child(tbl, 'tblPr');
    const chain = this.chain('table', wval(child(tblPr, 'tblStyle')));
    const parts = new Map<string, Element[]>();
    for (const s of chain) for (const p of kids(s, 'tblStylePr')) parts.set(attr(p, 'type') ?? '', [...(parts.get(attr(p, 'type') ?? '') ?? []), p]);
    const bandSize = (name: string) => Number(wval(chain.map((s) => child(child(s, 'tblPr'), name)).find(Boolean)) ?? 1);
    const rows = kids(tbl, 'tr');
    // Rows in a content control aren't read, so the others can't be counted.
    const counted = !elements(tbl).some((c) => c.localName === 'sdt' || c.localName === 'customXml');
    const headers = rows.filter((tr) => on(child(child(tr, 'trPr'), 'tblHeader'))).length;
    // Word doesn't say whether a shading on the whole table shows behind its cells.
    const whole = first([tblPr, ...chain.map((s) => child(s, 'tblPr'))], (p) => this.shading(p));
    const under = whole === undefined || whole === 'auto' ? (outer ? outer.behind : this.page) : 'unknown';

    return rows.map((tr, r) => {
      const look = child(tblPr, 'tblLook');
      const bits = parseInt(wval(look) ?? '0', 16);
      const exception = child(tr, 'tblPrEx');
      const has = (name: string, bit: number): Applies => {
        if (!look || child(exception, 'tblLook')) return 'maybe';
        const v = attr(look, name);
        return (v ? !off(v) : !!(bits & bit)) ? 'yes' : 'no';
      };
      const flip = (a: Applies): Applies => (a === 'yes' ? 'no' : a === 'no' ? 'yes' : a);
      /** Bands leave out a last row or column with a look of its own. Whether they do when the style gives it none isn't certain. */
      const notLast = (last: Applies, name: string): Applies => (last === 'yes' && !parts.has(name) ? 'maybe' : flip(last));
      const both = (...all: Applies[]): Applies => (all.includes('no') ? 'no' : all.includes('maybe') ? 'maybe' : 'yes');
      const at = (here: boolean, flag: Applies): Applies => (here ? flag : 'no');
      /** Whether band 1 or 2 applies to row or column `n`, which may be after a first one that isn't counted. */
      const band = (which: 1 | 2, n: number, flag: Applies, size: number, firstFlag: Applies, firstPart: string, sure: boolean): Applies => {
        if (flag === 'no' || (firstFlag === 'yes' && parts.has(firstPart) && n === 0)) return 'no';
        if (!sure || flag === 'maybe' || firstFlag === 'maybe' || !(size >= 1) || (firstFlag === 'yes' && !parts.has(firstPart))) return 'maybe';
        return (Math.floor((n - (firstFlag === 'yes' ? 1 : 0)) / size) % 2) + 1 === which ? 'yes' : 'no';
      };

      const [firstRow, lastRow, firstCol, lastCol] = [has('firstRow', 0x20), has('lastRow', 0x40), has('firstColumn', 0x80), has('lastColumn', 0x100)];
      const cells = kids(tr, 'tc');
      let column = Number(wval(child(child(tr, 'trPr'), 'gridBefore')) ?? 0);
      return cells.map((tc, c) => {
        const tcPr = child(tc, 'tcPr');
        const span = Number(wval(child(tcPr, 'gridSpan')) ?? 1);
        const start = column;
        column += span;
        const maybeIf = (doubt: boolean, a: Applies): Applies => (doubt && a === 'yes' ? 'maybe' : a);
        // Whether the first row's look goes on to a second header row isn't certain.
        const top = r === 0 ? maybeIf(!counted, firstRow) : maybeIf(true, at(r < headers, firstRow));
        const bottom = at(r === rows.length - 1, maybeIf(!counted, lastRow));
        const left = at(start === 0, firstCol);
        const right = at(c === cells.length - 1, lastCol);
        const h = (which: 1 | 2) => both(notLast(bottom, 'lastRow'), band(which, r, flip(has('noHBand', 0x200)), bandSize('tblStyleRowBandSize'), firstRow, 'firstRow', counted && headers < 2));
        const v = (which: 1 | 2) => both(notLast(right, 'lastCol'), band(which, start, flip(has('noVBand', 0x400)), bandSize('tblStyleColBandSize'), firstCol, 'firstCol', span === 1));
        // From what wins to what gives way. Two that count alike here, such as a first row and a first column, must agree.
        const order: [string, Applies][][] = [
          [['nwCell', both(top, left)], ['neCell', both(top, right)], ['swCell', both(bottom, left)], ['seCell', both(bottom, right)]],
          [['firstRow', top], ['lastRow', bottom], ['firstCol', left], ['lastCol', right]],
          [['band1Horz', h(1)], ['band2Horz', h(2)], ['band1Vert', v(1)], ['band2Vert', v(2)]],
          [['wholeTable', 'yes']],
        ];
        const styled = (read: (part: Element) => Found): Found => {
          const found = new Set<string>();
          for (const group of order) {
            let sure = false;
            for (const [name, applies] of group) {
              const value = applies === 'no' ? undefined : first(parts.get(name) ?? [], read);
              if (value === undefined) continue;
              found.add(value);
              sure ||= applies === 'yes';
            }
            if (sure) return found.size === 1 ? [...found][0] : 'unknown';
          }
          const base = first(chain, read);
          if (!found.size) return base;
          return found.size === 1 && found.has(base ?? '') ? base : 'unknown';
        };
        const shade = this.shading(tcPr) ?? (child(exception, 'shd') ? 'unknown' : styled((p) => this.shading(child(p, 'tcPr'))));
        const text = styled((p) => this.textColor(child(p, 'rPr')));
        return {
          behind: over(shade, under),
          // Whether a table's style goes on into a table inside it isn't certain.
          text: text ?? (outer?.text === undefined ? undefined : 'unknown'),
          paragraphShade: styled((p) => this.shading(child(p, 'pPr'))),
          textShade: styled((p) => this.shading(child(p, 'rPr'))),
        };
      });
    });
  }
}

// The HTML for an article's cover (its header or link-preview image): the
// title, an optional subtitle, an optional photo behind them, and a foot with
// the photo's credit and the watermark. The title is sized in the page, once
// its fonts are there, by `fitCover`.

import type { Page } from 'puppeteer-core';

import type { LoadedStyle, Style } from '../styles.js';

/** WCAG's contrast for normal text, and the least any text over a photo gets. */
export const MIN_CONTRAST = 4.5;

/** Text smaller than this, in pixels, isn't worth drawing. */
const MIN_TITLE = 18;
const MIN_FOOT = 12;

type Rgb = [number, number, number];

const escape = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const fam = (family: string, fallback: string) => `${JSON.stringify(family)}, ${fallback}`;

/** A style color's red, green and blue; any alpha is dropped. */
export function rgb(hex: string): Rgb {
  const h = hex.slice(1);
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as Rgb;
}

/** WCAG relative luminance. */
export function luminance(c: Rgb): number {
  const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const BLACK: Rgb = [0, 0, 0];
const WHITE: Rgb = [255, 255, 255];

/**
 * The colors for text over a photo: a shade drawn over the whole photo, the
 * text's color, and how solid the shade must be. A photo pixel can be any
 * color, so the shade is made solid enough for the worst two, black and white:
 * every other pixel, once shaded, is between those.
 */
export function photoColors(style: Style): { shade: Rgb; text: Rgb; opacity: number } {
  const own = [rgb(style.colors.background), rgb(style.colors.text)].sort((a, b) => luminance(a) - luminance(b)) as [Rgb, Rgb];
  const shade = style.cover.shadeColor ? rgb(style.cover.shadeColor) : own[0];
  const readable = own.filter((c) => contrast(c, shade) > MIN_CONTRAST + 0.5).sort((a, b) => contrast(b, shade) - contrast(a, shade))[0];
  // One of black and white reads on any color.
  const text = readable ?? (contrast(WHITE, shade) >= contrast(BLACK, shade) ? WHITE : BLACK);
  const worst = (opacity: number) =>
    Math.min(...[BLACK, WHITE].map((p) => contrast(text, shade.map((s, i) => s * opacity + p[i]! * (1 - opacity)) as Rgb)));
  let opacity = style.cover.shadeOpacity;
  // A little over the line, for the browser's rounding.
  while (opacity < 1 && worst(opacity) < MIN_CONTRAST + 0.1) opacity = Math.min(1, opacity + 0.01);
  return { shade, text, opacity: Math.round(opacity * 100) / 100 };
}

export interface CoverContent {
  title: string;
  subtitle?: string | null;
  width: number;
  height: number;
  /** The photo, as a data: address, since rendering has no network. */
  photo?: string | null;
  /** The credit to draw, as plain text. */
  credit?: string | null;
}

export function coverHtml(o: CoverContent, loaded: LoadedStyle): string {
  const { style } = loaded;
  const c = style.colors;
  const v = style.cover;
  // The style's sizes are for 1200 by 630; other sizes scale with the image.
  const k = Math.min(o.width / 1200, o.height / 630);
  const px = (n: number) => Math.round(n * k);
  const heading = v.font === 'heading' && style.fonts.heading;
  const font = heading ? style.fonts.heading! : style.fonts.text;
  const over = o.photo ? photoColors(style) : null;
  const text = over ? `rgb(${over.text.join(',')})` : c.text;
  const quiet = over ? text : c.muted;
  const sans = fam(style.fonts.text.family, 'sans-serif');
  const accent = v.accentColor ?? c.strongRule;
  // Over a photo, an accent too close to the shade would vanish; the text's color never does.
  const rule = over && contrast(rgb(accent), over.shade) < 3 ? text : accent;
  const wm = style.watermark;

  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
  html { --title: ${Math.max(MIN_TITLE, px(v.fontSize))}px; }
  body { margin: 0; position: relative; box-sizing: border-box; width: ${o.width}px; height: ${o.height}px; overflow: hidden; background: ${c.background}; color: ${text}; display: flex; flex-direction: column; padding: ${px(v.padding)}px; }
  .photo, .shade { position: absolute; inset: 0; width: 100%; height: 100%; }
  .photo { object-fit: cover; }
  ${over ? `.shade { background: rgb(${over.shade.join(',')}); opacity: ${over.opacity}; }` : ''}
  .main { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: center; }
  .rule { width: ${px(96)}px; height: ${Math.max(2, px(8))}px; margin-bottom: ${px(28)}px; background: ${rule}; }
  .title { font-family: ${fam(font.family, heading ? 'serif' : 'sans-serif')}; font-weight: bold; font-size: var(--title); line-height: 1.2; }
  .subtitle { margin-top: 0.7em; font-family: ${sans}; font-size: max(${MIN_FOOT}px, calc(var(--title) * 0.45)); line-height: 1.35; color: ${quiet}; }
  .break .title, .subtitle, .credit, .watermark { overflow-wrap: anywhere; }
  .foot { position: relative; display: flex; flex-direction: ${wm?.position === 'bottom-left' ? 'row-reverse' : 'row'}; justify-content: space-between; align-items: flex-end; gap: ${px(32)}px; padding-top: ${px(20)}px; font-family: ${sans}; font-size: ${Math.max(MIN_FOOT, px(18))}px; line-height: 1.3; color: ${quiet}; }
  .credit { flex: 1; min-width: 0; }
  .watermark { max-width: 50%; }
</style></head>
<body>${o.photo ? `<img class="photo" src="${escape(o.photo)}" alt=""><div class="shade"></div>` : ''}
<div class="main"><div class="text"><div class="rule"></div><div class="title">${escape(o.title)}</div>${o.subtitle ? `\n<div class="subtitle">${escape(o.subtitle)}</div>` : ''}</div></div>
<div class="foot"><div class="credit">${o.credit ? escape(o.credit) : ''}</div>${wm ? `<div class="watermark">${escape(wm.text)}</div>` : ''}</div></body></html>`;
}

/**
 * Sizes the title so everything fits: the largest size, from the style's down,
 * at which the whole title fits with no word broken. Below half the style's
 * size a very long word is broken over lines instead of shrinking the rest
 * further. Throws, so nothing is drawn, when even the smallest size doesn't fit.
 */
export async function fitCover(page: Page): Promise<void> {
  // (No named functions inside: tsx injects a __name helper the page lacks.)
  const problem = await page.evaluate(async (min: number) => {
    const photo = document.querySelector<HTMLImageElement>('.photo');
    if (photo && !(await photo.decode().then(() => true, () => false))) return 'photo';
    const root = document.documentElement;
    const main = document.querySelector<HTMLElement>('.main')!;
    const text = document.querySelector<HTMLElement>('.text')!;
    const title = document.querySelector<HTMLElement>('.title')!;
    const foot = document.querySelector<HTMLElement>('.foot')!;
    const largest = parseFloat(getComputedStyle(root).getPropertyValue('--title'));
    if (foot.scrollWidth > foot.clientWidth) return 'space';
    for (const breaking of [false, true]) {
      root.classList.toggle('break', breaking);
      for (let size = largest; size >= (breaking ? min : Math.max(min, largest / 2)); size--) {
        root.style.setProperty('--title', `${size}px`);
        if (text.offsetHeight <= main.clientHeight && title.scrollWidth <= title.clientWidth) return null;
      }
    }
    return 'space';
  }, MIN_TITLE);
  if (problem === 'photo') throw new Error('The photo could not be read as an image, so no cover was made.');
  if (problem) throw new Error('The title doesn’t fit on a cover of this size, even in small text. Give a shorter title or subtitle, or use a larger size.');
}

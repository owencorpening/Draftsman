import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { Changes } from '../src/changes.js';
import { Covers, type RenderCoverArgs } from '../src/cover.js';
import { contrast, MIN_CONTRAST } from '../src/contrast.js';
import { coverHtml, fitCover, photoColors, type CoverContent } from '../src/render/cover.js';
import { renderHtml, type RenderOptions } from '../src/render/index.js';
import { coverSizes, loadStyle, parseStyle, STYLES_DIR, type LoadedStyle } from '../src/styles.js';
import { workspace } from './helpers.js';
import { COMPARES_PIXELS, TEST_CHROME, testBrowserPath } from './test-browser.js';

const fixtures = path.resolve('test/fixtures');
process.env['FONTCONFIG_FILE'] = path.join(fixtures, 'fonts.conf');

const TITLE = 'Who Owns the Water Under Texas?';
const LONG = 'Why the Rule of Capture Outlived the Windmill, the Dust Bowl, Seven Decades of Falling Aquifers and Every Attempt by the Legislature to Replace It with Something a Hydrologist Would Recognize';
const WORD = 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft'.repeat(2);
const CREDIT = '[Old \\[steel\\] windmill](https://x.test/p) by [Kim Lee](https://x.test/kim), [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/)';

/** A picture by formula: each pixel's color from its place. */
function picture(width: number, height: number, at: (x: number, y: number) => [number, number, number]): Buffer {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) png.data.set([...at(x, y), 255], (y * width + x) * 4);
  return PNG.sync.write(png);
}
/** A sky over hills with a bright sun: light, dark and busy parts. */
const SCENE = picture(800, 500, (x, y) => {
  if (Math.hypot(x - 600, y - 130) < 70) return [255, 252, 235];
  if (y > 330 + 50 * Math.sin(x / 90)) return (x >> 3) % 2 ? [38, 70, 40] : [70, 105, 52];
  return [120 + (y >> 2), 170 + (y >> 3), 225];
});
const url = (png: Buffer) => `data:image/png;base64,${png.toString('base64')}`;

type Over = Record<string, unknown>;
const provenance = (bytes: Buffer, license: Over = {}, top: Over = {}) =>
  JSON.stringify({
    image: { file: 'mill.png', sha256: createHash('sha256').update(bytes).digest('hex') },
    license: { pass: true, id: 'cc-by-sa', name: 'CC BY-SA', version: '2.0', obligations: ['Credit is required by the license; keep the credit line with the image.', 'Share-alike: a changed version of the image must be shared under the same license.'], ...license },
    credit: CREDIT,
    ...top,
  });

const ARTICLE = `---\nslug: water\n---\n\n# ${TITLE}\n\nThe aquifer has dropped.\n\n![A windmill](images/mill.png)\n\nMore.\n`;

async function setup(o: { article?: string; prov?: string | null; style?: LoadedStyle; fail?: boolean } = {}) {
  const ws = await workspace({ article: o.article ?? ARTICLE });
  const images = path.join(ws.dir, 'images');
  await mkdir(images);
  await writeFile(path.join(images, 'mill.png'), SCENE);
  if (o.prov !== null) await writeFile(path.join(images, 'mill.provenance.json'), o.prov ?? provenance(SCENE));
  const calls: { html: string; options: RenderOptions }[] = [];
  const covers = new Covers({
    cwd: ws.dir,
    imagesFolder: 'images',
    style: o.style ?? loadStyle('default', ws.dir),
    render: async (html, options) => {
      calls.push({ html, options: options! });
      if (o.fail) throw new Error('browser crashed');
      return Buffer.from('png');
    },
    now: () => new Date('2026-12-24T12:00:00Z'),
  });
  const make = (args: Partial<RenderCoverArgs> = {}) => covers.render({ path: 'post.md', ...args });
  const text = () => readFile(ws.article, 'utf8');
  return { ...ws, images, calls, make, text };
}

describe('render_cover', () => {
  it('makes a 1200 by 630 image from the article’s title and leaves the article alone', async () => {
    const s = await setup();
    const r = await s.make({ subtitle: 'A short history' });
    expect(r).toMatchObject({ title: TITLE, subtitle: 'A short history', size: { name: 'link-preview', width: 1200, height: 630 }, placed: false, photo: null, obligations: [], alt: `${TITLE}: A short history` });
    expect(path.relative(s.dir, r.image)).toBe(path.join('images', 'who-owns-the-water-under-texas-cover.png'));
    expect(s.calls[0]!.options).toMatchObject({ width: 1200, height: 630, scale: 1 });
    expect(await s.text()).toBe(ARTICLE);
    expect(JSON.parse(await readFile(r.provenance, 'utf8'))).toMatchObject({ kind: 'cover', title: TITLE, article: { file: '../post.md' }, photo: null, style: { id: 'default' }, image: { sha256: expect.stringMatching(/^[0-9a-f]{64}$/) } });
    expect(path.basename((await s.make()).image)).toMatch(/-cover-2\.png$/);
  });

  it('escapes the title, subtitle and credit', async () => {
    const s = await setup({ article: ARTICLE.replace(TITLE, 'A \\<script>alert(1)\\</script> & "more"'), prov: provenance(SCENE, {}, { credit: '<img src=x onerror=y> by Kim' }) });
    await s.make({ subtitle: '<b>&</b>', photo: 'mill.png' });
    const { html } = s.calls[0]!;
    expect(html).not.toMatch(/<script|<b>|<img src=x/);
    expect(html).toContain('&lt;b&gt;&amp;&lt;/b&gt;');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;more&quot;');
  });

  it('reads an escaped character in the title as the character', async () => {
    const s = await setup({ article: '# What\\_is a \\*star\\* in **snake_case**?\n' });
    expect((await s.make()).title).toBe('What_is a *star* in snake_case?');
  });

  it('takes a title when the article has none, and asks for one otherwise', async () => {
    const s = await setup({ article: '---\nslug: x\n---\nText.\n' });
    await expect(s.make()).rejects.toThrow(/give the title/);
    await s.make({ title: 'Given', place: true });
    expect(await s.text()).toBe('---\nslug: x\n---\n\n![Given](images/given-cover.png)\n\nText.\n');
  });

  it('puts the cover under the title only when asked, once, and undo_change reverses it', async () => {
    const s = await setup();
    const r = await s.make({ place: true });
    expect(r.placed).toBe(true);
    const placed = await s.text();
    expect(placed).toBe(ARTICLE.replace(`# ${TITLE}\n`, `# ${TITLE}\n\n![${TITLE}](images/who-owns-the-water-under-texas-cover.png)\n`));
    await expect(s.make({ place: true })).rejects.toThrow(/already has a cover, at line 7/);
    const changes = new Changes({ cwd: s.dir, cacheDir: s.cacheDir });
    await changes.record(s.article, ARTICLE, placed, 'render_cover');
    expect(await changes.undo({ path: 'post.md' })).toMatchObject({ tool: 'render_cover', note: expect.stringMatching(/cover image/) });
    expect(await s.text()).toBe(ARTICLE);
  });

  it('leaves nothing behind when drawing fails', async () => {
    const s = await setup({ fail: true });
    await expect(s.make({ place: true })).rejects.toThrow(/browser crashed/);
    expect(await s.text()).toBe(ARTICLE);
    expect((await readdir(s.images)).sort()).toEqual(['mill.png', 'mill.provenance.json']);
  });

  it('refuses a size the style doesn’t have', async () => {
    const s = await setup();
    await expect(s.make({ size: 'banner' })).rejects.toThrow(/no cover size "banner"\. It has: link-preview/);
    await expect(s.make({ size: 'constructor' })).rejects.toThrow(/no cover size/);
  });
});

describe('a photo on a cover', () => {
  it('is used when its provenance shows it passed; a required credit is drawn and share-alike reported', async () => {
    for (const photo of ['mill.png', 'images/mill.png']) {
      const s = await setup();
      const r = await s.make({ photo });
      expect(r.photo).toEqual({ file: path.join(s.images, 'mill.png'), credit: CREDIT, creditDrawn: true, license: 'CC BY-SA 2.0' });
      expect(r.obligations).toEqual([expect.stringMatching(/^Credit is required, and the cover shows it/), expect.stringMatching(/^Share-alike: .*CC BY-SA/)]);
      expect(s.calls[0]!.html).toContain('Old [steel] windmill by Kim Lee, CC BY-SA 2.0 (cropped and shaded)');
      expect(JSON.parse(await readFile(r.provenance, 'utf8')).photo).toMatchObject({ file: 'mill.png', credit: CREDIT, creditDrawn: true, license: { id: 'cc-by-sa' } });
    }
  });

  it('returns a credit the license doesn’t require instead of drawing it', async () => {
    const s = await setup({ prov: provenance(SCENE, { id: 'pexels', name: 'Pexels License', version: null, obligations: ['No reselling.'] }, { credit: 'Photo by Kim' }) });
    const r = await s.make({ photo: 'mill.png' });
    expect(r.photo).toMatchObject({ credit: 'Photo by Kim', creditDrawn: false });
    expect(r.obligations).toEqual(['No reselling.', expect.stringMatching(/doesn’t require a credit/)]);
    expect(s.calls[0]!.html).not.toContain('Photo by Kim');
  });

  const refused: [string, string | null, RegExp][] = [
    ['no provenance file', null, /no readable provenance/],
    ['an unreadable provenance file', '{"license": {"pass": true', /no readable provenance/],
    ['a provenance file that isn’t an object', '"pass"', /doesn’t show|no readable/],
    ['no license', provenance(SCENE, {}, { license: undefined }), /doesn’t show that it passed/],
    ['a failed check', provenance(SCENE, { pass: false }), /doesn’t show that it passed/],
    ['a pass that isn’t true', provenance(SCENE, { pass: 'true' }), /doesn’t show that it passed/],
    ['an unknown license placed on the user’s say-so', provenance(SCENE, { pass: false, id: 'unknown', unknown: { placedAt: 'x' } }), /doesn’t show that it passed/],
    ['a license that fails, marked as passed', provenance(SCENE, { id: 'cc-by-nd' }), /doesn’t show that it passed/],
    ['a license Draftsman doesn’t know', provenance(SCENE, { id: 'toString' }), /doesn’t show that it passed/],
    ['a file swapped since the check', provenance(Buffer.from('another')), /isn’t the one its provenance/],
    ['a required credit that is missing', provenance(SCENE, {}, { credit: ' ' }), /requires a credit/],
    ['an image Draftsman drew', provenance(SCENE, {}, { kind: 'table' }), /isn’t a photo/],
  ];
  for (const [what, prov, why] of refused) {
    it(`is refused with ${what}`, async () => {
      const s = await setup({ prov });
      await expect(s.make({ photo: 'mill.png', place: true })).rejects.toThrow(why);
      expect(s.calls).toHaveLength(0);
      expect(await s.text()).toBe(ARTICLE);
    });
  }

  it('is refused when it isn’t in the article, or is only linked', async () => {
    const s = await setup({ article: `# T\n\n![x](https://x.test/a.png)\n` });
    await expect(s.make({ photo: 'mill.png' })).rejects.toThrow(/isn't an image in this article/);
    await expect(s.make({ photo: 'https://x.test/a.png' })).rejects.toThrow(/no file on this computer/);
  });
});

describe('the cover section of a style', () => {
  it('has defaults, so an older style file loads unchanged, and keeps link-preview beside the user’s own sizes', () => {
    const file = path.join(STYLES_DIR, 'default.json');
    const old = JSON.parse(readFileSync(file, 'utf8'));
    delete old.cover;
    const load = (cover?: object) => parseStyle(file, JSON.stringify({ ...old, ...(cover ? { cover } : {}) })).style;
    expect(coverSizes(load())).toEqual({ 'link-preview': { width: 1200, height: 630 } });
    expect(coverSizes(load({ sizes: { header: { width: 1456, height: 816 } } }))).toEqual({ 'link-preview': { width: 1200, height: 630 }, header: { width: 1456, height: 816 } });
    expect(() => load({ sizes: { header: { width: 10, height: 816 } } })).toThrow(/cover\.sizes\.header\.width/);
  });
});

function draw(o: Partial<CoverContent>, style: LoadedStyle, css = '', prepare = fitCover): Promise<Buffer> {
  const browser = testBrowserPath();
  if (!existsSync(browser)) throw new Error(`Needs Chrome for Testing ${TEST_CHROME}: npm run test-browser`);
  const size = { width: o.width ?? 1200, height: o.height ?? 630 };
  const html = coverHtml({ title: TITLE, ...size, ...o }, style).replace('</style>', `${css}</style>`);
  return renderHtml(html, { ...size, scale: 1, executablePath: browser, noSandbox: true, fonts: style.fonts, prepare });
}

describe('a long title', () => {
  const sizes: [number, number][] = [[1200, 630], [1080, 1350], [600, 315]];
  for (const [what, title] of [['many words', LONG], ['one very long word', WORD], ['a long word among short ones', `The ${WORD} of old`]] as const) {
    it(`fits: ${what}`, async () => {
      for (const [width, height] of sizes) {
        let seen: { inside: boolean; clear: boolean; size: number } | undefined;
        await draw({ title, subtitle: 'A subtitle of a few more words', credit: 'Old windmill by Kim Lee', width, height }, loadStyle('sample-brand', '/tmp'), '', async (page) => {
          await fitCover(page);
          // Measured from the letters themselves, not their boxes.
          seen = await page.evaluate(() => {
            const rects = ['.title', '.subtitle', '.credit', '.watermark'].map((s) => {
              const range = document.createRange();
              range.selectNodeContents(document.querySelector(s)!);
              return range.getBoundingClientRect();
            });
            return {
              inside: rects.every((r) => r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight),
              clear: rects[0]!.bottom <= rects[1]!.top + 1 && rects[1]!.bottom <= rects[2]!.top + 1,
              size: parseFloat(getComputedStyle(document.querySelector('.title')!).fontSize),
            };
          });
        });
        expect(seen, `${width} by ${height}`).toMatchObject({ inside: true, clear: true });
        expect(seen!.size).toBeGreaterThanOrEqual(18);
      }
    });
  }

  it('is refused, with no image, when it can’t fit; so is a photo that can’t be read', async () => {
    const style = loadStyle('default', '/tmp');
    await expect(draw({ title: `${LONG} `.repeat(30) }, style)).rejects.toThrow(/doesn’t fit/);
    await expect(draw({ photo: 'data:image/png;base64,AAAA' }, style)).rejects.toThrow(/could not be read/);
  });
});

describe('text over a photo', () => {
  const photos: Record<string, Buffer> = {
    white: picture(60, 30, () => [255, 255, 255]),
    black: picture(60, 30, () => [0, 0, 0]),
    checks: picture(60, 30, (x, y) => ((x + y) % 2 ? [255, 255, 255] : [0, 0, 0])),
    scene: SCENE,
  };
  const variants: [string, LoadedStyle][] = ['default', 'sample-brand'].map((id) => [id, loadStyle(id, '/tmp')]);
  // A style that asks for too light a shade in an awkward color still gets readable text.
  const awkward = structuredClone(variants[0]![1]);
  Object.assign(awkward.style.cover, { shadeColor: '#808080', shadeOpacity: 0 });
  variants.push(['a mid-grey shade', awkward]);

  for (const [name, style] of variants) {
    it(`has a contrast of at least ${MIN_CONTRAST} to 1, measured: ${name}`, async () => {
      const { text } = photoColors(style.style);
      for (const [what, bytes] of Object.entries(photos)) {
        const o = { subtitle: 'A subtitle', credit: 'Kim', photo: url(bytes) };
        // The same cover without its text: every pixel the text could sit on.
        const behind = PNG.sync.read(await draw(o, style, '.main, .foot { visibility: hidden; }'));
        let worst = Infinity;
        const seen = new Set<number>();
        for (let i = 0; i < behind.data.length; i += 4) {
          const c: [number, number, number] = [behind.data[i]!, behind.data[i + 1]!, behind.data[i + 2]!];
          const key = (c[0] << 16) | (c[1] << 8) | c[2];
          if (seen.has(key)) continue;
          seen.add(key);
          worst = Math.min(worst, contrast(text, c));
        }
        expect(worst, what).toBeGreaterThanOrEqual(MIN_CONTRAST);
        // And the text is drawn in that color.
        const front = PNG.sync.read(await draw(o, style));
        let drawn = 0;
        for (let i = 0; i < front.data.length; i += 4) if (text.every((v, k) => front.data[i + k] === v)) drawn++;
        expect(drawn, what).toBeGreaterThan(500);
      }
    }, 60_000);
  }
});

describe('cover images', () => {
  const cases: Record<string, Partial<CoverContent>> = {
    plain: { subtitle: 'A short history of the rule of capture' },
    photo: { subtitle: 'A short history of the rule of capture', photo: url(SCENE), credit: 'Old windmill by Kim Lee, CC BY-SA 2.0 (cropped and shaded)' },
    long: { title: LONG },
    word: { title: WORD, photo: url(SCENE) },
  };
  for (const id of ['default', 'sample-brand']) {
    for (const [name, content] of Object.entries(cases)) {
      it(`match the reference image: ${name}, in the ${id} style`, async () => {
        const png = await draw(content, loadStyle(id, '/tmp'));
        const a = PNG.sync.read(png);
        expect([a.width, a.height]).toEqual([1200, 630]);
        // Pixels are compared on Linux only (see COMPARES_PIXELS); elsewhere, drawn is enough.
        if (!COMPARES_PIXELS) return;
        const reference = path.join(fixtures, `cover-${name}-${id}.png`);
        if (process.env['UPDATE_REFERENCE'] === '1' || !existsSync(reference)) {
          if (process.env['CI']) throw new Error('reference image missing in CI');
          await writeFile(reference, png);
        }
        const b = PNG.sync.read(readFileSync(reference));
        const changed = pixelmatch(a.data, b.data, undefined, a.width, a.height, { threshold: 0.1 });
        if (changed > 8) {
          await mkdir(path.resolve('test/output'), { recursive: true });
          await writeFile(path.resolve(`test/output/cover-${name}-${id}.actual.png`), png);
        }
        expect(changed).toBeLessThanOrEqual(8);
      });
    }
  }
});

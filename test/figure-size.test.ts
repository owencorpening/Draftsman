import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';

import { FIGURE_TEXT_PT, fitWidth, printSize, tablePixelsPerPoint, withPrintSize } from '../src/figure-size.js';

const png = (width: number, height: number) => PNG.sync.write(new PNG({ width, height }));

describe('a figure’s print size', () => {
  it('is written into a PNG and read back, and the picture itself is unchanged', () => {
    const plain = png(600, 90);
    expect(printSize(plain)).toBeUndefined();
    const sized = withPrintSize(plain, 3);
    expect(printSize(sized)).toEqual({ width: expect.closeTo(200, 1) as number, height: expect.closeTo(30, 1) as number });
    const a = PNG.sync.read(plain);
    const b = PNG.sync.read(sized);
    expect([b.width, b.height]).toEqual([a.width, a.height]);
    expect(b.data.equals(a.data)).toBe(true);
    // Set again, it replaces the old one rather than adding a second.
    expect(printSize(withPrintSize(sized, 6))).toEqual({ width: expect.closeTo(100, 1) as number, height: expect.closeTo(15, 1) as number });
  });

  it('leaves anything that isn’t a PNG alone', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
    expect(withPrintSize(jpeg, 3)).toBe(jpeg);
    expect(printSize(jpeg)).toBeUndefined();
  });

  it('puts every table’s text at one size, a narrow table narrow and a wide one capped at the page', () => {
    const k = tablePixelsPerPoint(2, 15);
    // Text 15 CSS pixels tall, drawn at 2 pixels to the CSS pixel, is 30 pixels: FIGURE_TEXT_PT on the page.
    expect(30 / k).toBeCloseTo(FIGURE_TEXT_PT);
    const narrow = printSize(withPrintSize(png(2 * 500, 2 * 200), k))!;
    const wide = printSize(withPrintSize(png(2 * 1100, 2 * 200), k))!;
    expect(fitWidth(narrow, 468)).toEqual({ width: 333.3, height: 133.3 });
    expect(fitWidth(wide, 468).width).toBe(468);
  });
});

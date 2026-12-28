// Whose picture it is, from the words around it (src/picture-source.ts).
// review.test.ts and export.test.ts test the usual credits through the tools.

import { describe, expect, it } from 'vitest';

import { underPicture } from '../src/picture-source.js';

/** What is found under a picture written this way, with this block below it. */
function under(below: string, picture = '![a](a.png)') {
  const lines = [picture, '', below];
  return underPicture(lines, [[0, 0], [2, 2]], 1);
}

describe('the credit under a picture', () => {
  it('isn’t taken for the writer’s own when it names someone else', () => {
    // The first two are how Wikimedia Commons words a photographer's own upload.
    for (const credit of ['*Photo: Jane Doe, own work, CC BY-SA 4.0*', '*Photo by Jane Doe - Own work, CC BY-SA 4.0*', '*Photo by the author of the report*', '*Photo by Mei Lin*']) {
      expect(under(credit), credit).toMatchObject({ credited: true, own: false });
    }
    for (const credit of ['*Photo by the author*', '*Drawing: own work*', '*Photo by me.*', '*My own photo*', 'Photo: the writer', '*Own work*']) expect(under(credit).own, credit).toBe(true);
  });

  it('is found under a picture whose address, link or description has brackets in it', () => {
    for (const picture of ['![a](https://example.org/Mill_(town).jpg)', '![a [b] c](a.png)', '[![a](a.png "t")](https://example.org/Mill_(town))']) {
      expect(under('*Photo by Jo*', picture), picture).toMatchObject({ credit: 'Photo by Jo', credited: true });
    }
  });

  it('may open with a camera', () => {
    expect(under('📷 Photo by Jo')).toMatchObject({ credit: '📷 Photo by Jo', credited: true });
    expect(under('📷 The crew at work.').credited).toBe(false);
  });

  it('is nothing for a line that holds no block', () => {
    expect(underPicture(['', 'x'], [[1, 1]], 1)).toEqual({ caption: null, credit: null, credited: false, own: false });
  });
});

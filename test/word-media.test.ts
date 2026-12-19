import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sourceOf, sourcesOf, wordMediaFiles, wordMediaIndex } from '../src/word-media.js';

describe('Word media', () => {
  it('traces a picture to every file with its bytes', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'word-media-'));
    const bytes = Buffer.from('same picture');
    await writeFile(path.join(dir, 'b.png'), bytes);
    await writeFile(path.join(dir, 'a.png'), bytes);
    await writeFile(path.join(dir, 'c.png'), Buffer.from('another'));
    const hex = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
    const url = `docx:word/media/draftsman-${hex}.png`;

    expect(sourcesOf(url, await wordMediaFiles(dir))).toEqual([path.join(dir, 'a.png'), path.join(dir, 'b.png')]);
    expect(sourceOf(url, await wordMediaIndex(dir))).toBe(path.join(dir, 'a.png'));
    expect(sourcesOf('docx:word/media/image1.png', await wordMediaFiles(dir))).toEqual([]);
  });
});

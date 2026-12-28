// A WebP picture chosen for a Word file, which holds only PNG, JPEG or GIF.

import { createHash } from 'node:crypto';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import { loadSources } from '../src/config.js';
import { docxAdapter } from '../src/formats/index.js';
import { ImageService, type ImageServiceOptions } from '../src/images.js';
import { fakeKeys, workspace } from './helpers.js';
import { replayHttp } from './recordings.js';

/**
 * 24 by 12 pixels, made with Pillow 12.1.1. photo, turned, lossless and moving:
 * red on the left, blue on the right. turned also says, in its EXIF, that it is
 * shown a quarter turn clockwise. moving has a second, green frame. The
 * see-through ones are empty on the left and green on the right.
 */
const WEBP = {
  photo: 'UklGRmIAAABXRUJQVlA4IFYAAABwBACdASoYAAwAPjEUiEKiISEYBAAgAwSgC7LoB+AFGA/ACu/9wAAmZ2/w8AD++Ez/5rEn/87BmyseFm3y7+KPMrf//XmXkYWavEP62D+xW+EXAX04AA==',
  turned: 'UklGRpYAAABXRUJQVlA4WAoAAAAIAAAAFwAACwAAVlA4IFYAAABwBACdASoYAAwAPjEUiEKiISEYBAAgAwSgC7LoB+AFGA/ACu/9wAAmZ2/w8AD++Ez/5rEn/87BmyseFm3y7+KPMrf//XmXkYWavEP62D+xW+EXAX04AEVYSUYaAAAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAA=',
  seeThrough: 'UklGRigAAABXRUJQVlA4TBsAAAAvF8ACEA8woOMxPPMf8BASEP6v9UC3IKL/gQ0A',
  seeThroughLossy: 'UklGRoIAAABXRUJQVlA4WAoAAAAQAAAAFwAACwAAQUxQSBQAAAABDzD/ERFCSED4v9YD3YKI/gc2AFZQOCBIAAAAcAMAnQEqGAAMAD4xFIhCoiEhGAQAIAMEoAnRyAKv/3AADccAAP77XP//zuebyTndm+Sc7p//pv4enOn/5l+HpzfF7fEZFAAA',
  lossless: 'UklGRioAAABXRUJQVlA4TB0AAAAvF8ACAA8wHvfwvRD3/EcLhASEB/6v1S2I6H8kAwA=',
  moving: 'UklGRpQAAABXRUJQVlA4WAoAAAACAAAAFwAACwAAQU5JTQYAAAAAAAAAAABBTk1GNgAAAAAAAAAAABcAAAsAAGQAAAJWUDhMHQAAAC8XwAIADzAe9/C9EPf8RwuEBIQH/q+VPYjofyQfAEFOTUYqAAAAAAAAAAAAFwAACwAAZAAAAFZQOEwRAAAALxfAAgAHUO561KP/gYjofwAA',
};

/** A Word file with one image spot, and a picture for it in the user's own folder. */
async function setup(webp: string, options: Partial<ImageServiceOptions> = {}) {
  const ws = await workspace({
    config: { sources: { pixabay: false, local: { folder: 'pictures' } } },
    files: { 'pictures/harbor.json': JSON.stringify({ license: 'cc0', title: 'Harbor', creator: 'Kim' }) },
  });
  await writeFile(path.join(ws.dir, 'pictures', 'harbor.webp'), Buffer.from(webp, 'base64'));
  const article = path.join(ws.dir, 'post.docx');
  await copyFile(path.join(import.meta.dirname, 'fixtures', 'docx', 'demo.docx'), article);
  const { sources, config } = loadSources(ws.dir);
  const images = new ImageService({ sources, config, cwd: ws.dir, http: replayHttp([], []).http, keys: fakeKeys({}), cacheDir: ws.cacheDir, ...options });
  await images.search('harbor', 10);
  expect(images.check('local:harbor.webp').pass).toBe(true);
  const text = async () => (await docxAdapter.read(article, ws.dir)).text;
  const line = (await text()).split('\n').findIndex((l) => l.includes('(draftsman:pending)')) + 1;
  expect(line).toBeGreaterThan(0);
  const place = (file = 'post.docx') => images.place({ path: file, line, ref: 'local:harbor.webp', alt: 'A harbor' });
  return { ...ws, article, text, line, place, images };
}

describe('a WebP picture for a Word file', () => {
  it('today', async () => {
    const { place, article } = await setup(WEBP.photo);
    const before = await readFile(article);
    await expect(place()).rejects.toThrow('Word files take PNG, JPEG or GIF pictures; this picture is none of those.');
    expect((await readFile(article)).equals(before)).toBe(true);
  });
});
void [createHash, JSZip];

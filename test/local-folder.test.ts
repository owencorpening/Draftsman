import { existsSync } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { Batch } from '../src/batch.js';
import { Changes } from '../src/changes.js';
import { ImageError, ImageService } from '../src/images.js';
import { Review } from '../src/review.js';
import { FolderError, loadConfig, loadSources, setImageFolder } from '../src/sources/load.js';
import { fakeKeys, workspace } from './helpers.js';
import { replayHttp } from './recordings.js';

const NOW = new Date('2026-12-15T12:00:00Z');

/**
 * A project whose only source is a local folder of images, each with the given sidecar.
 * metas gives CreditLine captures, saved as <image>.meta.json, for images of their own or beside a sidecar.
 */
async function folder(sidecars: Record<string, object | null>, config: object = {}, metas: Record<string, object> = {}) {
  const files: Record<string, string> = {};
  for (const [name, sidecar] of Object.entries(sidecars)) {
    files[`pictures/${name}.png`] = 'not really a png';
    if (sidecar) files[`pictures/${name}.json`] = JSON.stringify(sidecar);
  }
  for (const [name, meta] of Object.entries(metas)) {
    files[`pictures/${name}.png`] = 'not really a png';
    files[`pictures/${name}.meta.json`] = JSON.stringify(meta, null, 2);
  }
  const ws = await workspace({ config: { sources: { pixabay: false, local: { folder: 'pictures' } }, ...config }, files });
  const { sources, config: loaded } = loadSources(ws.dir);
  const images = new ImageService({
    sources,
    config: loaded,
    cwd: ws.dir,
    http: replayHttp([], []).http,
    keys: fakeKeys({}),
    cacheDir: ws.cacheDir,
    now: () => NOW,
  });
  await images.search('harbor', 10);
  return { ...ws, images, sources, config: loaded };
}

const provenanceOf = async (file: string) => JSON.parse(await readFile(file, 'utf8'));

describe('local folder: Unsplash and Pexels', () => {
  it('passes "unsplash" and credits it the way Unsplash asks, linking the creator and the photo’s page', async () => {
    const { images } = await folder({
      'harbor-unsplash': { license: 'unsplash', title: 'Harbor', creator: 'Ann Lee', creatorUrl: 'https://unsplash.com/@annlee', sourceUrl: 'https://unsplash.com/photos/harbor-abc' },
    });
    const verdict = images.check('local:harbor-unsplash.png');
    expect(verdict.pass).toBe(true);
    expect(verdict.license?.id).toBe('unsplash');
    const placed = await images.place({ path: 'post.md', line: 5, ref: 'local:harbor-unsplash.png' });
    expect(placed.credit).toBe('Photo by [Ann Lee](https://unsplash.com/@annlee) on [Unsplash](https://unsplash.com/photos/harbor-abc)');
    const p = await provenanceOf(placed.provenance);
    expect(p.license.url).toBe('https://unsplash.com/license');
    expect(p.original.sourceUrl).toBe('https://unsplash.com/photos/harbor-abc');
    expect(p.license.unknown).toBeUndefined();
  });

  it('passes "pexels"; with no links in the sidecar the credit is plain text', async () => {
    const { images } = await folder({ 'harbor-pexels': { license: 'pexels', creator: 'Bob Ray' } });
    expect(images.check('local:harbor-pexels.png').pass).toBe(true);
    const placed = await images.place({ path: 'post.md', line: 5, ref: 'local:harbor-pexels.png' });
    expect(placed.credit).toBe('Photo by Bob Ray on Pexels');
    const p = await provenanceOf(placed.provenance);
    expect(p.license.url).toBe('https://www.pexels.com/license/');
    expect(p.original.sourceUrl).toBeNull();
  });
});

describe('local folder: the credit', () => {
  it('links the title to the page the image came from, as Creative Commons asks', async () => {
    const { images } = await folder({
      'harbor-ccby': { license: 'cc-by', licenseVersion: '2.0', title: 'Lighthouse', creator: 'Kim', creatorUrl: 'https://flickr.example/kim', pageUrl: 'https://flickr.example/photos/1' },
    });
    images.check('local:harbor-ccby.png');
    const placed = await images.place({ path: 'post.md', line: 5, ref: 'local:harbor-ccby.png' });
    expect(placed.credit).toBe('[Lighthouse](https://flickr.example/photos/1) by [Kim](https://flickr.example/kim), [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/)');
  });

  it('links "Image" to the page when there is no title, and never to the file on disk', async () => {
    const a = await folder({ 'harbor-page': { license: 'cc0', creator: 'Kim', pageUrl: 'https://example.org/harbor' } });
    a.images.check('local:harbor-page.png');
    const withPage = await a.images.place({ path: 'post.md', line: 5, ref: 'local:harbor-page.png' });
    expect(withPage.credit).toMatch(/^\[Image\]\(https:\/\/example\.org\/harbor\) by Kim, \[CC0\]/);
    const b = await folder({ 'harbor-bare': { license: 'cc0', creator: 'Lu' } });
    b.images.check('local:harbor-bare.png');
    const bare = await b.images.place({ path: 'post.md', line: 5, ref: 'local:harbor-bare.png' });
    expect(bare.credit).toMatch(/^Image by Lu, \[CC0\]/);
    expect(bare.credit).not.toMatch(/file:/);
  });
});

describe('local folder: license unknown', () => {
  it('fails "unknown" and a sidecar with no license alike, marking both unknown', async () => {
    const { images } = await folder({ 'harbor-unknown': { license: 'unknown', creator: 'Cy' }, 'harbor-nolicense': { creator: 'Di' } });
    for (const ref of ['local:harbor-unknown.png', 'local:harbor-nolicense.png']) {
      const v = images.check(ref);
      expect(v.pass, ref).toBe(false);
      expect(v.unknown, ref).toBe(true);
    }
  });

  it('refuses to place it without allowUnknownLicense, telling the AI to ask the user', async () => {
    const { images, article } = await folder({ 'harbor-unknown': { license: 'unknown' } });
    images.check('local:harbor-unknown.png');
    const before = await readFile(article, 'utf8');
    await expect(images.place({ path: 'post.md', line: 5, ref: 'local:harbor-unknown.png' })).rejects.toThrow(
      /unknown license.*Ask the user whether to use this image anyway.*allowUnknownLicense: true/,
    );
    expect(await readFile(article, 'utf8')).toBe(before);
  });

  it('places it with allowUnknownLicense, recording that it was the user’s say-so', async () => {
    const { images, article } = await folder({ 'harbor-unknown': { license: 'unknown', creator: 'Cy' } });
    images.check('local:harbor-unknown.png');
    const placed = await images.place({ path: 'post.md', line: 5, ref: 'local:harbor-unknown.png', allowUnknownLicense: true });
    expect((await readFile(article, 'utf8')).split('\n')[4]).toMatch(/^!\[a lighthouse at dusk\]\(images\//);
    const p = await provenanceOf(placed.provenance);
    expect(p.license).toMatchObject({ pass: false, id: 'unknown', unknown: { note: "license unknown, placed on user's say-so", placedAt: NOW.toISOString() } });
  });

  it('never lets the flag through for an image that fails for another reason', async () => {
    const { images } = await folder({ 'harbor-nc': { license: 'cc-by-nc' }, 'harbor-nosidecar': null });
    for (const ref of ['local:harbor-nc.png', 'local:harbor-nosidecar.png']) {
      expect(images.check(ref).unknown, ref).toBeUndefined();
      await expect(images.place({ path: 'post.md', line: 5, ref, allowUnknownLicense: true }), ref).rejects.toThrow(/failed check_license/);
    }
  });

  it('is never auto-accepted: autoAccept doesn’t place it, and a batch plan says so', async () => {
    const { images, dir, cacheDir } = await folder({ 'harbor-unknown': { license: 'unknown' } }, { autoAccept: true });
    images.check('local:harbor-unknown.png');
    await expect(images.place({ path: 'post.md', line: 5, ref: 'local:harbor-unknown.png' })).rejects.toBeInstanceOf(ImageError);
    const { config } = loadConfig(dir);
    const batch = new Batch({ cwd: dir, cacheDir, config, changes: new Changes({ cwd: dir, cacheDir }) });
    const plan = await batch.plan({ target: 'post.md' });
    expect(plan.warnings).toContainEqual(expect.stringMatching(/never one whose license is unknown/));
  });

  it('is listed by review_article every time, until it is placed again with a real license', async () => {
    const { images, dir } = await folder({ 'harbor-unknown': { license: 'unknown' } });
    images.check('local:harbor-unknown.png');
    await images.place({ path: 'post.md', line: 5, ref: 'local:harbor-unknown.png', allowUnknownLicense: true });
    const review = () => new Review({ cwd: dir, imagesFolder: 'images', http: replayHttp([], []).http }).review({ path: 'post.md', checkLinks: false });
    for (let i = 0; i < 2; i++) {
      const found = (await review()).findings.filter((f) => f.kind === 'license-unknown');
      expect(found).toHaveLength(1);
      expect(found[0]!.message).toMatch(/placed with its license unknown on 2026-12-15, on your say-so/);
      expect(found[0]!.fix).toBeNull();
    }
  });
});

/** A capture as CreditLine saves it beside the image (extension/capture.js metaJson). */
const capture = (name: string, url: string, photographer: string, license: string) => ({
  name,
  url,
  photographer,
  license,
  imageSrc: `https://images.example/${name}.jpg`,
});

describe('local folder: CreditLine captures (.meta.json)', () => {
  it('reads an Unsplash capture: license, photographer and the page it came from', async () => {
    const { images } = await folder({}, {}, {
      harborUnsplash: capture('harborUnsplash', 'https://unsplash.com/photos/harbor-abc', 'Ann Lee', 'Unsplash License'),
    });
    const verdict = images.check('local:harborUnsplash.png');
    expect(verdict.pass).toBe(true);
    expect(verdict.license?.id).toBe('unsplash');
    const placed = await images.place({ path: 'post.md', line: 5, ref: 'local:harborUnsplash.png' });
    expect(placed.credit).toBe('Photo by Ann Lee on [Unsplash](https://unsplash.com/photos/harbor-abc)');
    const p = await provenanceOf(placed.provenance);
    expect(p.original.sourceUrl).toBe('https://unsplash.com/photos/harbor-abc');
  });

  it('passes Pexels and Pixabay captures by their license names', async () => {
    const { images } = await folder({}, {}, {
      harborPexels: capture('harborPexels', 'https://www.pexels.com/photo/harbor-1/', 'Bob Ray', 'Pexels License'),
      harborPixabay: capture('harborPixabay', 'https://pixabay.com/photos/harbor-2/', 'UNKNOWN', 'Pixabay Content License'),
    });
    expect(images.check('local:harborPexels.png').license?.id).toBe('pexels');
    const pixabay = images.check('local:harborPixabay.png');
    expect(pixabay.pass).toBe(true);
    expect(pixabay.license?.id).toBe('pixabay');
  });

  it('treats "MANUAL CHECK REQUIRED" as license unknown, keeping the page, and drops an UNKNOWN photographer', async () => {
    const { images, article } = await folder({}, {}, {
      harborBlog: capture('harborBlog', 'https://blog.example/harbor-post', 'UNKNOWN', 'MANUAL CHECK REQUIRED'),
    });
    const v = images.check('local:harborBlog.png');
    expect(v.pass).toBe(false);
    expect(v.unknown).toBe(true);
    await expect(images.place({ path: 'post.md', line: 5, ref: 'local:harborBlog.png' })).rejects.toThrow(/allowUnknownLicense: true/);
    const placed = await images.place({ path: 'post.md', line: 5, ref: 'local:harborBlog.png', allowUnknownLicense: true });
    expect(placed.credit).not.toMatch(/UNKNOWN/);
    expect((await readFile(article, 'utf8')).split('\n')[4]).toMatch(/^!\[a lighthouse at dusk\]\(images\//);
    const p = await provenanceOf(placed.provenance);
    expect(p.original.sourceUrl).toBe('https://blog.example/harbor-post');
    expect(p.license).toMatchObject({ id: 'unknown', unknown: { note: "license unknown, placed on user's say-so" } });
  });

  it('reads a license CreditLine read from the page: its name, version and link, credited as such', async () => {
    const { images } = await folder({}, {}, {
      harborCommons: { ...capture('harborCommons', 'https://commons.wikimedia.org/wiki/File:Harbor.jpg', 'Kim Lee', 'CC BY-SA 2.0'), licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0', licenseFrom: 'the Wikimedia Commons license box' },
      harborZero: { ...capture('harborZero', 'https://museum.example/obj/1', 'City Museum', 'CC0 1.0'), licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' },
      harborNc: capture('harborNc', 'https://flickr.example/p/1', 'Dee', 'CC BY-NC-SA 2.0'),
    });
    const v = images.check('local:harborCommons.png');
    expect(v.pass).toBe(true);
    expect(v.license).toMatchObject({ id: 'cc-by-sa', version: '2.0', url: 'https://creativecommons.org/licenses/by-sa/2.0' });
    expect(images.check('local:harborZero.png').license?.id).toBe('cc0');
    const nc = images.check('local:harborNc.png');
    expect(nc.pass).toBe(false);
    expect(nc.unknown).toBeUndefined();
    expect(nc.license?.id).toBe('cc-by-nc-sa');
    const placed = await images.place({ path: 'post.md', line: 5, ref: 'local:harborCommons.png' });
    expect(placed.credit).toBe('[Image](https://commons.wikimedia.org/wiki/File:Harbor.jpg) by Kim Lee, [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0)');
  });

  it('prefers the image’s own sidecar when both are there', async () => {
    const { images } = await folder({ harbor: { license: 'cc0', creator: 'Own Sidecar' } }, {}, {
      harbor: capture('harbor', 'https://blog.example/harbor', 'UNKNOWN', 'MANUAL CHECK REQUIRED'),
    });
    const v = images.check('local:harbor.png');
    expect(v.pass).toBe(true);
    expect(v.license?.id).toBe('cc0');
  });
});

describe('set_image_folder', () => {
  it('writes only the local source’s folder, turns it on and keeps the rest of the config', async () => {
    const ws = await workspace({ config: { sources: { openverse: true }, imagesFolder: 'pics', autoAccept: { lists: true } }, files: { 'photos/a.png': 'x' } });
    const { sources, config } = loadSources(ws.dir);
    const out = await setImageFolder(ws.dir, sources, { folder: 'photos' }, 'local', config);
    expect(out).toEqual({ file: path.join(ws.dir, '.draftsman', 'config.json'), enabled: true, folder: path.join(ws.dir, 'photos') });
    const written = JSON.parse(await readFile(out.file, 'utf8'));
    expect(written).toEqual({ sources: { openverse: true, local: { enabled: true, folder: 'photos' } }, imagesFolder: 'pics', autoAccept: { lists: true } });
    // The running server sees it at once.
    expect(sources.find((s) => s.def.id === 'local')).toMatchObject({ enabled: true, folder: path.join(ws.dir, 'photos') });
  });

  it('refuses a folder that doesn’t exist, or a file, and changes nothing', async () => {
    const ws = await workspace({ config: { sources: { openverse: true } }, files: { 'note.txt': 'x' } });
    const file = path.join(ws.dir, '.draftsman', 'config.json');
    const before = await readFile(file, 'utf8');
    const { sources } = loadSources(ws.dir);
    await expect(setImageFolder(ws.dir, sources, { folder: 'nowhere' })).rejects.toThrow(FolderError);
    await expect(setImageFolder(ws.dir, sources, { folder: 'nowhere' })).rejects.toThrow(/doesn't exist/);
    await expect(setImageFolder(ws.dir, sources, { folder: 'note.txt' })).rejects.toThrow(/is a file, not a folder/);
    expect(await readFile(file, 'utf8')).toBe(before);
  });

  it('makes the config when there is none, with only the local source in it', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-folder-'));
    await writeFile(path.join(dir, 'post.md'), '# Post\n');
    const file = path.join(dir, '.draftsman', 'config.json');
    expect(existsSync(file)).toBe(false);
    const { sources } = loadSources(dir);
    await setImageFolder(dir, sources, { folder: '.' });
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({ sources: { local: { enabled: true, folder: '.' } } });
  });
});

describe('search_images with no folder', () => {
  it('tells the AI, in plain words, to ask the user and save the answer, then stops asking after none: true', async () => {
    const ws = await workspace({ config: { sources: { pixabay: false } } });
    const { sources, config } = loadSources(ws.dir);
    const images = new ImageService({ sources, config, cwd: ws.dir, http: replayHttp([], []).http, keys: fakeKeys({}), cacheDir: ws.cacheDir });
    const first = await images.search('harbor', 5);
    expect(first.skipped).toEqual([
      { source: 'local', reason: expect.stringMatching(/^No image folder is set\. Ask the user where their image folder is, or whether they have one\. If they name a folder, call set_image_folder with it/) },
    ]);
    await setImageFolder(ws.dir, sources, { none: true }, 'local', config);
    expect((await images.search('harbor', 5)).skipped).toEqual([]);
    expect(JSON.parse(await readFile(path.join(ws.dir, '.draftsman', 'config.json'), 'utf8')).sources).toEqual({ pixabay: false, local: { enabled: false } });
  });
});

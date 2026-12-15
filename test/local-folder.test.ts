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

/** A project whose only source is a local folder of images, each with the given sidecar. */
async function folder(sidecars: Record<string, object | null>, config: object = {}) {
  const files: Record<string, string> = {};
  for (const [name, sidecar] of Object.entries(sidecars)) {
    files[`pictures/${name}.png`] = 'not really a png';
    if (sidecar) files[`pictures/${name}.json`] = JSON.stringify(sidecar);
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

// Tracing a Google Doc's pictures back to their files.
//
// A Doc's view shows a picture as gdoc:<object ID>, an ID Google makes up when
// the picture goes in. So each time a write inserts a picture Draftsman made or
// placed, the ID Google gave it is added to that picture's provenance file in
// the Doc's folder (.draftsman/gdocs/<document ID>/), under image.gdocObjectIds.
// Review and the carousel read it back to find the file and its provenance, and
// an undo that puts a removed picture back uploads it again from its file.

import { existsSync } from 'node:fs';
import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const PROVENANCE = '.provenance.json';

/** A provenance file in a Doc's folder, and the picture it is for. */
export interface PictureRecord {
  /** The provenance file. */
  provenance: string;
  /** The picture's file, for one saved on this computer. */
  file?: string;
  /** Its web address, for one from a source that hotlinks. */
  hotlink?: string;
  /** The src a write gives it: its file relative to the Doc's folder, or its web address. */
  src: string;
  /** The IDs Google has given it in the Doc, oldest first. */
  objectIds: string[];
}

interface ProvenanceImage {
  file?: unknown;
  hotlink?: unknown;
  gdocObjectIds?: unknown;
}

const posix = (p: string) => p.split(path.sep).join('/');

async function provenanceFiles(dir: string, out: string[] = []): Promise<string[]> {
  if (!existsSync(dir)) return out;
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await provenanceFiles(full, out);
    else if (e.name.endsWith(PROVENANCE)) out.push(full);
  }
  return out;
}

/** Every picture with a provenance file in a Doc's folder. An unreadable provenance file is left out. */
export async function pictureRecords(folder: string): Promise<PictureRecord[]> {
  const out: PictureRecord[] = [];
  for (const provenance of (await provenanceFiles(folder)).sort()) {
    let image: ProvenanceImage | undefined;
    try {
      image = (JSON.parse(await readFile(provenance, 'utf8')) as { image?: ProvenanceImage }).image;
    } catch {
      continue;
    }
    const objectIds = Array.isArray(image?.gdocObjectIds) ? image.gdocObjectIds.filter((i): i is string => typeof i === 'string') : [];
    if (typeof image?.file === 'string') {
      const file = path.join(path.dirname(provenance), image.file);
      out.push({ provenance, file, src: encodeURI(posix(path.relative(folder, file))), objectIds });
    } else if (typeof image?.hotlink === 'string') {
      out.push({ provenance, hotlink: image.hotlink, src: image.hotlink, objectIds });
    }
  }
  return out;
}

/** The pictures in a Doc's folder by every ID Google has given them. */
export async function pictureIndex(folder: string): Promise<Map<string, PictureRecord>> {
  const index = new Map<string, PictureRecord>();
  for (const r of await pictureRecords(folder)) for (const id of r.objectIds) index.set(id, r);
  return index;
}

/**
 * Adds the IDs Google gave a write's pictures to their provenance files. A
 * picture is matched by the src it went in from: its file, its web address,
 * or gdoc:<id> for one copied from a picture already traced. A picture with
 * no provenance file (the user's own) is left alone.
 */
export async function recordPictureIds(folder: string, pictures: { src: string; objectId: string }[]): Promise<void> {
  if (!pictures.length) return;
  const records = await pictureRecords(folder);
  const added = new Map<string, string[]>();
  for (const { src, objectId } of pictures) {
    const record = src.startsWith('gdoc:')
      ? records.find((r) => r.objectIds.includes(src.slice('gdoc:'.length)))
      : /^https?:\/\//i.test(src)
        ? records.find((r) => r.hotlink === src)
        : records.find((r) => r.file === path.resolve(folder, decodeURI(src)));
    if (!record) continue;
    added.set(record.provenance, [...(added.get(record.provenance) ?? []), objectId]);
  }
  for (const [file, ids] of added) {
    const prov = JSON.parse(await readFile(file, 'utf8')) as { image: ProvenanceImage };
    const had = Array.isArray(prov.image.gdocObjectIds) ? (prov.image.gdocObjectIds as string[]) : [];
    prov.image.gdocObjectIds = [...new Set([...had, ...ids])];
    await writeFile(`${file}.tmp`, JSON.stringify(prov, null, 2) + '\n');
    await rename(`${file}.tmp`, file);
  }
}

// A picture in a Word file's view points at its media part inside the .docx
// (docx:word/media/…). Pictures Draftsman put in are named for their bytes
// (draftsman-<first 12 hex digits of the SHA-256>), so each can be traced back
// to the image file in the images folder it was made from, and from there to
// its provenance file, as for a markdown article.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { readArticleFile } from './article-files.js';

const OURS = /^docx:word\/media\/draftsman-([0-9a-f]{12})\.[a-z]+$/;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;

/** Whether an image link in a view is a picture inside a Word file. */
export const isWordMedia = (url: string): boolean => url.startsWith('docx:');

/** Whether Draftsman put that picture in: it names its pictures for their bytes. */
export const isOurWordMedia = (url: string): boolean => OURS.test(url);

/**
 * The image files in `imagesDir`, by the media name Draftsman gives them in a
 * Word file. Look a picture up with `sourceOf`.
 */
export async function wordMediaIndex(imagesDir: string): Promise<Map<string, string>> {
  return new Map([...(await wordMediaFiles(imagesDir))].map(([hex, files]) => [hex, files[0]!]));
}

/**
 * Like `wordMediaIndex`, but every image file with that media name: files with
 * the same bytes share one. Look a picture up with `sourcesOf`.
 */
export async function wordMediaFiles(imagesDir: string): Promise<Map<string, string[]>> {
  const index = new Map<string, string[]>();
  if (!existsSync(imagesDir)) return index;
  for (const name of (await readdir(imagesDir)).sort()) {
    if (!IMAGE.test(name)) continue;
    const file = path.join(imagesDir, name);
    // A link here that leads out of the article's folder isn't one of its pictures.
    const bytes = await readArticleFile(file, [path.dirname(imagesDir)]);
    if (typeof bytes === 'string') continue;
    const hex = createHash('sha256')
      .update(bytes)
      .digest('hex')
      .slice(0, 12);
    index.set(hex, [...(index.get(hex) ?? []), file]);
  }
  return index;
}

/** The images-folder file a Word picture was made from, if Draftsman put it in and the file is still there. */
export function sourceOf(url: string, index: Map<string, string>): string | undefined {
  const m = OURS.exec(url);
  return m ? index.get(m[1]!) : undefined;
}

/** Every images-folder file a Word picture could have been made from: more than one when files share their bytes. */
export function sourcesOf(url: string, index: Map<string, string[]>): string[] {
  const m = OURS.exec(url);
  return m ? (index.get(m[1]!) ?? []) : [];
}

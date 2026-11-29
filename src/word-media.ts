// A picture in a Word file's view points at its media part inside the .docx
// (docx:word/media/…). Pictures Draftsman put in are named for their bytes
// (draftsman-<first 12 hex digits of the SHA-256>), so each can be traced back
// to the image file in the images folder it was made from, and from there to
// its provenance file, as for a markdown article.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const OURS = /^docx:word\/media\/draftsman-([0-9a-f]{12})\.[a-z]+$/;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;

/** Whether an image link in a view is a picture inside a Word file. */
export const isWordMedia = (url: string): boolean => url.startsWith('docx:');

/**
 * The image files in `imagesDir`, by the media name Draftsman gives them in a
 * Word file. Look a picture up with `sourceOf`.
 */
export async function wordMediaIndex(imagesDir: string): Promise<Map<string, string>> {
  const index = new Map<string, string>();
  if (!existsSync(imagesDir)) return index;
  for (const name of await readdir(imagesDir)) {
    if (!IMAGE.test(name)) continue;
    const file = path.join(imagesDir, name);
    const hex = createHash('sha256')
      .update(await readFile(file))
      .digest('hex')
      .slice(0, 12);
    if (!index.has(hex)) index.set(hex, file);
  }
  return index;
}

/** The images-folder file a Word picture was made from, if Draftsman put it in and the file is still there. */
export function sourceOf(url: string, index: Map<string, string>): string | undefined {
  const m = OURS.exec(url);
  return m ? index.get(m[1]!) : undefined;
}

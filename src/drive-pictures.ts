// Getting a new picture into a Google Doc. Docs inserts a picture only from an
// address it can fetch, so a picture on this computer goes up to the user's
// Drive first. The recipe, found in the Google spike (SPEC.md, Google Docs):
// upload the file under drive.file, share it with anyone who has the link,
// insert it from https://drive.google.com/uc?export=view&id=<file id>, then
// take the share off again. Google keeps its own copy, so the picture stays in
// the Doc after the share is gone.
//
// A session covers one write: imageUri uploads and shares each new picture as
// the writer asks for it, and finish takes every share off once the batch is
// sent (or has failed). A share that can't be taken off is reported, never
// hidden: the picture is still in the Doc, and the user turns sharing off in
// Drive by hand.

import path from 'node:path';

import { PROBLEM, readArticleFile } from './article-files.js';
import { FormatError } from './formats/index.js';

/** What the uploader needs from Google Drive. The Google class provides it. */
export interface PictureDrive {
  uploadImage(name: string, bytes: Uint8Array, mimeType: string): Promise<{ id: string }>;
  /** Shares the file with anyone who has the link; returns the permission's id. */
  shareByLink(fileId: string): Promise<string>;
  unshare(fileId: string, permissionId: string): Promise<void>;
}

/** The address Docs fetches an uploaded picture from while it is shared. */
export const viewUrl = (fileId: string): string => `https://drive.google.com/uc?export=view&id=${encodeURIComponent(fileId)}`;

/** The picture types Docs takes, by their first bytes. */
export function pictureType(bytes: Uint8Array): string | undefined {
  const b = Buffer.from(bytes.subarray(0, 4));
  if (b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return 'image/png';
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (b.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  return undefined;
}

export interface Uploaded {
  /** The picture as the article names it. */
  src: string;
  fileId: string;
}

export interface LeftoverShare extends Uploaded {
  /** Why the share couldn't be taken off. */
  error: string;
}

export interface PictureReport {
  /** Pictures uploaded to Drive in this session. */
  uploaded: Uploaded[];
  /** Pictures still shared with anyone who has the link, because taking the share off failed. */
  leftoverShares: LeftoverShare[];
}

export interface PictureSession {
  /** The address to insert a new picture from: uploaded and shared for a local file, as it is for a web address. `bytes` for one that is in no file. */
  imageUri(src: string, bytes?: Buffer): Promise<string>;
  /** Takes every share this session made off again. Never throws. */
  finish(): Promise<PictureReport>;
}

/**
 * A session for one write. Local pictures are found relative to `base`, the
 * Doc's folder on this computer. A web address (from a source that hotlinks)
 * is passed to Docs as it is, since Docs can fetch it itself. An upload is
 * shared by link for a moment, so only a file in `base` or `roots` goes up.
 */
export function pictureSession(drive: PictureDrive, base: string, roots: readonly string[] = []): PictureSession {
  const uploaded: Uploaded[] = [];
  const shared: (Uploaded & { permissionId: string })[] = [];
  return {
    async imageUri(src, given) {
      if (/^https?:\/\//i.test(src)) return src;
      const file = path.resolve(base, decodeURI(src));
      const bytes = given ?? (await readArticleFile(file, [base, ...roots]));
      if (typeof bytes === 'string') throw new FormatError(`The picture ${src} can't be read: ${file} ${PROBLEM[bytes]}. The Doc wasn't changed.`);
      const type = pictureType(bytes);
      if (!type) throw new FormatError(`The picture ${src} isn't a PNG, JPEG or GIF, the kinds Google Docs takes. Save it as a PNG or JPEG and use that file. (place_image converts a WebP itself.)`);

      let fileId: string;
      try {
        fileId = (await drive.uploadImage(path.basename(file), bytes, type)).id;
      } catch (e) {
        throw new FormatError(`Couldn't upload the picture ${src} to Google Drive, so the Doc wasn't changed: ${(e as Error).message}`, { cause: e });
      }
      uploaded.push({ src, fileId });
      let permissionId: string;
      try {
        permissionId = await drive.shareByLink(fileId);
      } catch (e) {
        throw new FormatError(`Uploaded the picture ${src} to Google Drive, but couldn't share it so Docs can fetch it, so the Doc wasn't changed: ${(e as Error).message}`, { cause: e });
      }
      shared.push({ src, fileId, permissionId });
      return viewUrl(fileId);
    },

    async finish() {
      const leftoverShares: LeftoverShare[] = [];
      for (const s of shared.splice(0)) {
        try {
          await drive.unshare(s.fileId, s.permissionId);
        } catch (e) {
          leftoverShares.push({ src: s.src, fileId: s.fileId, error: (e as Error).message });
        }
      }
      return { uploaded: [...uploaded], leftoverShares };
    },
  };
}

/** What to tell the AI about a share left on: the picture is in, but the user must turn sharing off. */
export function leftoverShareNote(s: LeftoverShare): string {
  return (
    `The picture ${s.src} is in the Doc, but its copy in Drive's "Draftsman images" folder (file ${s.fileId}) is still shared ` +
    `with anyone who has the link, because taking the share off failed: ${s.error}. Ask the user to open it in Drive and turn link sharing off.`
  );
}

/** What to tell the AI about a picture that went in without its alt text. */
export function altTextNote(src: string, alt: string): string {
  return (
    `Google Docs doesn't take alt text through its API, so the picture ${src} went in without it. ` +
    `Ask the user to add it by hand (right-click the picture, then Alt text): "${alt}"`
  );
}

// The Google Docs adapter: reads a Doc through the Docs API and writes a job's
// edit back as one batchUpdate, uploading each new picture to Drive on the way
// (src/drive-pictures.ts). Every job that places a picture (place_image,
// render_table, render_pullquote) writes through an adapter, so this is the one
// place a Doc's pictures are handled.
//
// adapterFor doesn't hand this out yet: a Doc is opened only after the user
// picks it in Google's Picker, and the jobs don't yet know where a Doc's local
// files go. Both come in the next piece (SPEC.md, Google Docs).

import path from 'node:path';

import { altTextNote, leftoverShareNote, pictureSession, type PictureDrive, type PictureReport } from './drive-pictures.js';
import {
  docIdOf,
  gdocViewOf,
  looksLikeGoogleDoc,
  OBJECT_PREFIX,
  writeGdoc,
  type ArticleView,
  type DocsClient,
  type FormatAdapter,
  type GdocOptions,
  type Splice,
  type WriteOptions,
  type WriteResult,
} from './formats/index.js';

export interface GdocAdapterOptions extends GdocOptions {
  docs: DocsClient;
  /** Where new pictures go up to; without one, a write with a new picture is refused. */
  drive?: PictureDrive;
  /** The folder on this computer a Doc's pictures are found in, by document ID. */
  folder: (documentId: string) => string;
}

/** The working folder's place for a Doc's files: .draftsman/gdocs/<document ID>. */
export const gdocFolder = (cwd: string) => (documentId: string) => path.join(cwd, '.draftsman', 'gdocs', documentId);

/** New pictures in a write's inserted lines that carry alt text: ![alt](src), not one already in the Doc. */
function newPicturesWithAlt(splices: Splice[]): { src: string; alt: string }[] {
  const out: { src: string; alt: string }[] = [];
  for (const line of splices.flatMap((s) => s.insert)) {
    for (const m of line.matchAll(/!\[((?:\\.|[^\]\\])*)\]\(([^)\s]+)\)/g)) {
      const alt = m[1]!.replace(/\\(.)/g, '$1').trim();
      if (alt && !m[2]!.startsWith(OBJECT_PREFIX)) out.push({ src: m[2]!, alt });
    }
  }
  return out;
}

/** Notes for the AI from one write's pictures: alt text to add by hand, shares left on. */
function pictureNotes(splices: Splice[], report: PictureReport): string[] {
  return [...newPicturesWithAlt(splices).map((p) => altTextNote(p.src, p.alt)), ...report.leftoverShares.map(leftoverShareNote)];
}

export function gdocAdapter(o: GdocAdapterOptions): FormatAdapter {
  const { docs, drive, folder, ...options } = o;
  return {
    kind: 'gdoc',
    handles: looksLikeGoogleDoc,
    async read(target: string): Promise<ArticleView> {
      return gdocViewOf(await docs.get(docIdOf(target)), options);
    },
    async write(view: ArticleView, newText: string, writeOptions: WriteOptions = {}): Promise<WriteResult> {
      const session = drive ? pictureSession(drive, folder(view.target)) : undefined;
      let result: WriteResult;
      try {
        result = await writeGdoc(view, newText, docs, { ...options, ...writeOptions, ...(session ? { imageUri: (src) => session.imageUri(src) } : {}) });
      } catch (e) {
        // The batch wasn't sent, or Google refused it: take the shares off, and say so if one stays on.
        const report = await session?.finish();
        if (report?.leftoverShares.length && e instanceof Error) e.message += `\n${report.leftoverShares.map(leftoverShareNote).join('\n')}`;
        throw e;
      }
      const report = session ? await session.finish() : { uploaded: [], leftoverShares: [] };
      const notes = pictureNotes(result.splices, report);
      return notes.length ? { ...result, notes } : result;
    },
  };
}

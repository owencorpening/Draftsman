// The Google Docs adapter: reads a Doc through the Docs API and writes a job's
// edit back as one batchUpdate, uploading each new picture to Drive on the way
// (src/drive-pictures.ts). Every job that places a picture (place_image,
// render_table, render_pullquote) writes through an adapter, so this is the one
// place a Doc's pictures are handled.
//
// The server registers it (googleDocsAdapter) with the Google client's docs()
// and the Google class as its PictureDrive. A Doc opens only after the user
// picks it in Google's Picker (pick_google_doc, or `draftsman google-sign-in
// --pick`): under drive.file, Google answers 403 or 404 for any other Doc, and
// that becomes an error saying to pick it first.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type { Google } from './google.js';
import { GoogleError } from './google.js';
import { fitWidth, printSize, TEXT_WIDTH_PT } from './figure-size.js';
import { pictureIndex, recordPictureIds } from './gdoc-pictures.js';
import { altTextNote, leftoverShareNote, pictureSession, type PictureDrive, type PictureReport } from './drive-pictures.js';
import {
  docIdOf,
  gdocLink,
  gdocViewOf,
  looksLikeGoogleDoc,
  OBJECT_PREFIX,
  writeGdoc,
  type ArticleView,
  FormatError,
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

/** A local picture's print size, capped at the page's text width; undefined for a web address or one without a print size. */
async function fileSize(dir: string, src: string): Promise<{ width: number; height: number } | undefined> {
  if (/^https?:\/\//i.test(src)) return undefined;
  const bytes = await readFile(path.resolve(dir, decodeURI(src))).catch(() => undefined);
  const size = bytes && printSize(bytes);
  return size ? fitWidth(size, TEXT_WIDTH_PT) : undefined;
}

export function gdocAdapter(o: GdocAdapterOptions): FormatAdapter {
  const { docs, drive, folder, ...options } = o;
  return {
    kind: 'gdoc',
    handles: looksLikeGoogleDoc,
    key: (target) => gdocLink(docIdOf(target)),
    folder: (view) => folder(view.target),
    async read(target: string): Promise<ArticleView> {
      return gdocViewOf(await docs.get(docIdOf(target)), options);
    },
    async write(view: ArticleView, newText: string, writeOptions: WriteOptions = {}): Promise<WriteResult> {
      const dir = folder(view.target);
      const session = drive ? pictureSession(drive, dir) : undefined;
      // A picture an undo puts back goes in again from its file, found by the ID it had.
      const traced = await pictureIndex(dir);
      let result: WriteResult;
      try {
        result = await writeGdoc(view, newText, docs, {
          ...options,
          ...writeOptions,
          pictureSource: (id) => traced.get(id)?.src,
          ...(session ? { imageUri: (src) => session.imageUri(src), pictureSize: (src) => fileSize(dir, src) } : {}),
        });
      } catch (e) {
        // The batch wasn't sent, or Google refused it: take the shares off, and say so if one stays on.
        const report = await session?.finish();
        if (report?.leftoverShares.length && e instanceof Error) e.message += `\n${report.leftoverShares.map(leftoverShareNote).join('\n')}`;
        if (e instanceof Error) {
          const note = unansweredNote(e);
          if (note) e.message += `\n${note}`;
        }
        throw e;
      }
      const report = session ? await session.finish() : { uploaded: [], leftoverShares: [] };
      const notes = pictureNotes(result.splices, report);
      try {
        await recordPictureIds(dir, result.pictures ?? []);
      } catch (e) {
        notes.push(`The Doc was changed, but the IDs Google gave its new pictures couldn't be saved in ${dir}, so review won't find their provenance: ${(e as Error).message}`);
      }
      return notes.length ? { ...result, notes } : result;
    },
  };
}

/**
 * What to say when a write failed because Google sent no full answer: the
 * edit itself may have gone in, but anything before it changed nothing in the Doc.
 */
function unansweredNote(e: Error): string | undefined {
  const g = e instanceof GoogleError ? e : e.cause instanceof GoogleError ? e.cause : undefined;
  if (!g?.unanswered) return undefined;
  if (g.unanswered.edit) {
    return 'Google may have made the edit before the connection closed. Read the Doc again (find_slots or review_article) to see whether it went in before trying again: if it did, undo_change has no record of it.';
  }
  const upload = g.unanswered.call === 'the picture upload to Drive' ? ' A copy of the picture may be left, unshared, in the "Draftsman images" folder in your Drive.' : '';
  return `${/wasn't changed/.test(e.message) ? "It's" : "The Doc wasn't changed, so it's"} safe to try again.${upload}`;
}

/** What a tool says about a Doc Google won't show Draftsman: it wasn't picked. */
export const notPicked = (target: string) =>
  `Draftsman can't open ${target}: it can only open a Google Doc you picked in Google's Picker. ` +
  'Pick it with pick_google_doc first (or run `npx draftsman google-sign-in --pick` in a terminal), then try again with the link it returns.';

/** A 403 that says the API is switched off in the Cloud project, not that the Doc wasn't picked. */
const API_OFF = /has not been used in project|is disabled|SERVICE_DISABLED/i;

/**
 * The Docs calls a tool makes, with Google's refusals turned into errors the
 * AI can read: not signed in gets the sign-in message, and a Doc Google
 * answers 403 or 404 for on reading gets "pick it first".
 */
export function pickedDocs(google: Pick<Google, 'docs' | 'unavailable'>): DocsClient {
  const docs = google.docs();
  const guard = async <T>(target: string, reading: boolean, call: () => Promise<T>): Promise<T> => {
    const why = await google.unavailable();
    if (why) throw new FormatError(why);
    try {
      return await call();
    } catch (e) {
      if (!(e instanceof GoogleError)) throw e;
      if (reading && (e.status === 404 || (e.status === 403 && !API_OFF.test(e.message)))) throw new FormatError(notPicked(target));
      throw new FormatError(e.message, { cause: e });
    }
  };
  return {
    get: (documentId) => guard(documentId, true, () => docs.get(documentId)),
    batchUpdate: (documentId, batch) => guard(documentId, false, () => docs.batchUpdate(documentId, batch)),
  };
}

/** The Google Docs adapter the tools use: this sign-in's Docs calls, and the Google class uploading pictures. */
export function googleDocsAdapter(google: Google, cwd: string, options: GdocOptions = {}): FormatAdapter {
  return gdocAdapter({ ...options, docs: pickedDocs(google), drive: google, folder: gdocFolder(cwd) });
}

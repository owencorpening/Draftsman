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

import path from 'node:path';

import { readArticleFile } from './article-files.js';
import type { Google } from './google.js';
import { GoogleError } from './google.js';
import { printSize } from './figure-size.js';
import { pictureIndex, recordPictureIds } from './gdoc-pictures.js';
import { altTextNote, leftoverShareNote, pictureSession, pictureType, type PictureDrive, type PictureReport } from './drive-pictures.js';
import {
  docIdOf,
  FIRST_TAB,
  gdocLink,
  gdocViewOf,
  looksLikeGoogleDoc,
  OBJECT_PREFIX,
  tabIdOf,
  writeGdoc,
  type ArticleView,
  FormatError,
  type DocsClient,
  type FormatAdapter,
  type GdocOptions,
  type SavedDocPicture,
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
  /** The working folder: a picture may come from there too. */
  cwd?: string;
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

/** What a picture undo puts back from its kept copy goes by while it is written: it has no file. */
const KEPT = 'kept:';

/** What an undone picture came back without, for the AI to pass on. */
function broughtBackNote(p: SavedDocPicture): string[] {
  const lost = [
    ...(p.adjusted ? ["without its cropping, rotation or color changes, which Google Docs doesn't take through its API: ask the user to make them again"] : []),
    ...(p.alt ? [`without its alt text, for the same reason: ask the user to add it by hand (right-click the picture, then Alt text): "${p.alt}"`] : []),
  ];
  return lost.map((l) => `The picture is back in the Doc, but ${l}`);
}

/** Notes for the AI from one write's pictures: alt text to add by hand, shares left on. */
function pictureNotes(splices: Splice[], report: PictureReport): string[] {
  return [...newPicturesWithAlt(splices).map((p) => altTextNote(p.src, p.alt)), ...report.leftoverShares.map(leftoverShareNote)];
}

/** A local picture's print size; undefined for a web address or one without a print size. The writer fits it to the Doc's text width. */
async function fileSize(dir: string, roots: readonly string[], src: string): Promise<{ width: number; height: number } | undefined> {
  if (/^https?:\/\//i.test(src)) return undefined;
  const bytes = await readArticleFile(path.resolve(dir, decodeURI(src)), [dir, ...roots]);
  return (typeof bytes !== 'string' && printSize(bytes)) || undefined;
}

/** Said after a write to a Doc with several tabs, so nobody looks for the change in another one. */
const tabNote = (tab: ArticleView['tab']): string[] => (tab && tab.count > 1 ? [`This Doc has ${tab.count} tabs. The change is in the tab "${tab.title}" only.`] : []);

export function gdocAdapter(o: GdocAdapterOptions): FormatAdapter {
  const { docs, drive, folder: docFolder, cwd, ...options } = o;
  const roots = cwd === undefined ? [] : [cwd];
  // Another tab is an article of its own: its pictures and carousel don't mix with the first tab's.
  const folder = ({ target, tab }: ArticleView) => (tab && tab.count > 1 && tab.id !== FIRST_TAB ? path.join(docFolder(target), tab.id) : docFolder(target));
  return {
    kind: 'gdoc',
    handles: looksLikeGoogleDoc,
    key: (target) => gdocLink(docIdOf(target), tabIdOf(target)),
    folder,
    async read(target: string): Promise<ArticleView> {
      const tabId = tabIdOf(target);
      return gdocViewOf(await docs.get(docIdOf(target)), { ...options, ...(tabId ? { tabId } : {}) });
    },
    async write(view: ArticleView, newText: string, writeOptions: WriteOptions = {}): Promise<WriteResult> {
      const dir = folder(view);
      const session = drive ? pictureSession(drive, dir, roots) : undefined;
      // A picture an undo puts back goes in again from its file, found by the ID it had.
      const traced = await pictureIndex(dir);
      // One Draftsman has no file of goes in from the copy kept with the change that took it out.
      const kept = new Map((writeOptions.restore ?? []).flatMap((b) => b.docPictures ?? []).map((p) => [KEPT + p.id, p]));
      let result: WriteResult;
      try {
        result = await writeGdoc(view, newText, docs, {
          ...options,
          ...(view.tab ? { tabId: view.tab.id } : {}),
          ...writeOptions,
          pictureSource: (id) => traced.get(id)?.src ?? (kept.has(KEPT + id) ? KEPT + id : undefined),
          ...(docs.picture ? { keepPicture: (uri) => insertable(docs, uri) } : {}),
          ...(session
            ? {
                imageUri: (src: string) => (kept.has(src) ? session.imageUri('pasted-picture', Buffer.from(kept.get(src)!.bytes, 'base64')) : session.imageUri(src)),
                pictureSize: async (src: string) => (kept.has(src) ? kept.get(src)!.size : fileSize(dir, roots, src)),
              }
            : {}),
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
      const back = (result.pictures ?? []).flatMap((p) => kept.get(p.src) ?? []);
      const notes = [...(result.splices.length ? tabNote(view.tab) : []), ...(result.notes ?? []), ...pictureNotes(result.splices, report), ...back.flatMap(broughtBackNote)];
      try {
        await recordPictureIds(dir, result.pictures ?? []);
      } catch (e) {
        notes.push(`The Doc was changed, but the IDs Google gave its new pictures couldn't be saved in ${dir}, so review won't find their provenance: ${(e as Error).message}`);
      }
      return notes.length ? { ...result, notes } : result;
    },
    async picture(view, url) {
      const uri = view.pictures?.get(url.slice(OBJECT_PREFIX.length))?.uri;
      if (!uri || !docs.picture) throw new FormatError('Google gives no copy of this picture, as for a drawing made in Docs.');
      return docs.picture(uri);
    },
  };
}

/** A picture's bytes from Google, if Docs would take them back. */
async function insertable(docs: DocsClient, uri: string): Promise<Buffer> {
  const bytes = await docs.picture!(uri);
  if (!pictureType(bytes)) throw new FormatError("what Google sent isn't a PNG, JPEG or GIF, the kinds Google Docs takes");
  return bytes;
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
    picture: (uri) => guard('the picture', false, () => docs.picture!(uri)),
  };
}

/** The Google Docs adapter the tools use: this sign-in's Docs calls, and the Google class uploading pictures. */
export function googleDocsAdapter(google: Google, cwd: string, options: GdocOptions = {}): FormatAdapter {
  return gdocAdapter({ ...options, docs: pickedDocs(google), drive: google, folder: gdocFolder(cwd), cwd });
}

// The adapters, by target. Markdown and Word (.docx) files are open to every
// tool. A Google Doc needs a sign-in, so its adapter (src/gdoc-adapter.ts) is
// built by the server around the Google client and passed in; without it, a
// Doc link is refused.

import { docxAdapter } from './docx-write.js';
import { looksLikeGoogleDoc } from './gdoc.js';
import { markdownAdapter } from './markdown.js';
import { saveAsDocx } from './safe-docx.js';
import { FormatError, type FormatAdapter } from './types.js';

export { analyze, type Analysis } from './analyze.js';
export { applySplices, lineSplices } from './diff.js';
export { docxAdapter, imageSize, lockFiles, writeDocx } from './docx-write.js';
export { docxCopy, type DocxCopy } from './docx-copy.js';
export { docxParts, docxPicture, docxViewOf, readDocx } from './docx.js';
export { docIdOf, FIRST_TAB, gdocLink, gdocViewOf, looksLikeGoogleDoc, OBJECT_PREFIX, QUOTE_STYLES, quoteStyleOf, tabIdOf, tabLinks, type GdocOptions, type GoogleDocument, type NamedStyleType } from './gdoc.js';
export { insertedPictures, planGdocEdit, writeGdoc, type InsertedPicture, type DocsBatch, type DocsClient, type DocsRequest, type GdocEdit, type GdocWriteOptions } from './gdoc-write.js';
export { parseBlocks, parseInline, type Block, type Inline } from './blocks.js';
export { escapeViewLine, escapeViewText } from './escape.js';
export { markdownAdapter, markdownView } from './markdown.js';
export { refuseLoss } from './regions.js';
export * from './types.js';

const ADAPTERS: FormatAdapter[] = [markdownAdapter, docxAdapter];

/** Whether a path names a file the tools open: markdown or Word. */
export const isArticleFile = (target: string): boolean => ADAPTERS.some((a) => a.handles(target));

/** Why a target isn't one the tools open. */
export const notAnArticle = (target: string): string => `${target} is not a markdown file (.md or .markdown) or a Word file (.docx).${saveAsDocx(target)}`;

/**
 * The adapter for a target. `google` is the Google Docs adapter the server
 * builds around its sign-in; without it a Doc link is refused.
 */
export function adapterFor(target: string, google?: FormatAdapter): FormatAdapter {
  const found = ADAPTERS.find((a) => a.handles(target));
  if (found) return found;
  if (google?.handles(target)) return google;
  if (looksLikeGoogleDoc(target)) throw new FormatError(`${target} looks like a Google Doc, and Google Docs can't be opened here.`);
  throw new FormatError(notAnArticle(target));
}

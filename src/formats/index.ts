// The adapters, by target. Markdown and Word (.docx) files are open to every
// tool in 1.0. The Google Docs reader and writer are built, but a Doc is still
// refused until the Google test settles how Docs are opened (SPEC.md,
// Decision 7).

import { docxAdapter } from './docx-write.js';
import { looksLikeGoogleDoc } from './gdoc.js';
import { markdownAdapter } from './markdown.js';
import { FormatError, type FormatAdapter } from './types.js';

export { analyze, type Analysis } from './analyze.js';
export { applySplices, lineSplices } from './diff.js';
export { docxAdapter, imageSize, lockFiles, writeDocx } from './docx-write.js';
export { docxViewOf, readDocx } from './docx.js';
export { docIdOf, gdocViewOf, looksLikeGoogleDoc, type GdocOptions, type GoogleDocument, type NamedStyleType } from './gdoc.js';
export { planGdocEdit, writeGdoc, type DocsBatch, type DocsClient, type DocsRequest, type GdocEdit, type GdocWriteOptions } from './gdoc-write.js';
export { parseBlocks, parseInline, type Block, type Inline } from './blocks.js';
export { escapeViewLine, escapeViewText } from './escape.js';
export { markdownAdapter, markdownView } from './markdown.js';
export * from './types.js';

const ADAPTERS: FormatAdapter[] = [markdownAdapter, docxAdapter];

/** Whether a path names a file the tools open: markdown or Word. */
export const isArticleFile = (target: string): boolean => ADAPTERS.some((a) => a.handles(target));

/** Why a target isn't one the tools open. */
export const notAnArticle = (target: string): string => `${target} is not a markdown file (.md or .markdown) or a Word file (.docx).`;

export function adapterFor(target: string): FormatAdapter {
  const found = ADAPTERS.find((a) => a.handles(target));
  if (found) return found;
  if (looksLikeGoogleDoc(target)) throw new FormatError(`${target} looks like a Google Doc. Google Docs aren't supported yet; they come in a later version.`);
  throw new FormatError(notAnArticle(target));
}

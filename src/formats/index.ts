// The adapters, by target. The markdown and Word adapters and the Google Docs
// reader are built, but adapterFor hands out only markdown: a .docx or a Google
// Doc is refused until the version 2 door opens after 1.0 (SPEC.md, Decision
// 7). Nothing in the server uses this yet.

import path from 'node:path';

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

const ADAPTERS: FormatAdapter[] = [markdownAdapter];

export function adapterFor(target: string): FormatAdapter {
  const found = ADAPTERS.find((a) => a.handles(target));
  if (found) return found;
  if (path.extname(target).toLowerCase() === '.docx') throw new FormatError(`${target} is a Word file. Word files aren't supported yet; they come in version 2.`);
  if (looksLikeGoogleDoc(target)) throw new FormatError(`${target} looks like a Google Doc. Google Docs aren't supported yet; they come in version 2.`);
  throw new FormatError(`${target} is not a markdown file (.md or .markdown).`);
}

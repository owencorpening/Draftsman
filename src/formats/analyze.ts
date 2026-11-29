// Everything the jobs' finders see in a view, in one call. The Word and
// Google Docs adapters are tested by comparing this with the matching
// markdown fixture.

import { DEFAULT_SUMMARY_HEADINGS, findSummary, type Summary } from '../carousel.js';
import { renumberFigures } from '../figures.js';
import { findLists, type MarkdownList } from '../lists.js';
import { findBlockquotes, type Blockquote } from '../quotes.js';
import { findSlots, type Slot } from '../slots.js';
import { findTables, type Table } from '../tables.js';

export interface Analysis {
  slots: Slot[];
  tables: Table[];
  lists: MarkdownList[];
  blockquotes: Blockquote[];
  /** The summary block, null when there is none. */
  summary: Summary | null;
  /** Why the summary block couldn't be read, when it couldn't. */
  summaryError: string | null;
  /** Figure captions: their lines and the numbers they have now. */
  figures: { line: number; number: string }[];
  /** Whether renumber_figures would change anything. */
  figuresOutOfOrder: boolean;
}

export function analyze(text: string, summaryHeadings: string[] = DEFAULT_SUMMARY_HEADINGS): Analysis {
  let summary: Summary | null = null;
  let summaryError: string | null = null;
  try {
    summary = findSummary(text, summaryHeadings);
  } catch (e) {
    summaryError = (e as Error).message;
  }
  const renumbered = renumberFigures(text);
  return {
    slots: findSlots(text),
    tables: findTables(text),
    lists: findLists(text),
    blockquotes: findBlockquotes(text),
    summary,
    summaryError,
    figures: renumbered.figures.map((f) => ({ line: f.line, number: f.from })),
    figuresOutOfOrder: renumbered.text !== text,
  };
}

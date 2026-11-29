// The format layer: one markdown view of any document Draftsman works on.
//
// Every job's finders read markdown. Version 2 adds Google Docs and Word by
// turning each document into a markdown view, with a map from each view line
// back to the place in the document it came from. The finders run on the view
// unchanged, and a job's edit (the view's new text) goes back through the
// adapter as that format's own edit. See SPEC.md, Decision 7.

export type FormatKind = 'markdown' | 'docx' | 'gdoc';

/** A view line that is a line of a markdown file: the same line number. */
export interface MarkdownSource {
  kind: 'markdown';
  /** 1-based line in the file. */
  line: number;
}

/** Where one view line came from. Word and Google Docs add their own kinds. */
export type SourceRef = MarkdownSource;

export interface ArticleView {
  readonly kind: FormatKind;
  /** The file's absolute path, or the Google Doc's ID. */
  readonly target: string;
  /** The document as markdown. Line numbers in tool results refer to this text. */
  readonly text: string;
  /** Changes whenever the document does, so an edit is never made against a stale reading. */
  readonly version: string;
  /** Where 1-based view line `line` came from, or undefined for a line the adapter added (such as a blank between blocks). */
  source(line: number): SourceRef | undefined;
}

/** One change to a view: lines removed at `start`, lines inserted in their place. */
export interface Splice {
  /** 1-based line of the old view where the change starts. For a pure insert, the line it goes before (one past the last line to append). */
  start: number;
  /** The old view's lines that go, word for word. */
  remove: string[];
  /** The lines that take their place. */
  insert: string[];
}

export interface WriteResult {
  /** The document as it is now. */
  view: ArticleView;
  /** What changed, against the view that was written to. Empty when nothing did. */
  splices: Splice[];
}

export interface FormatAdapter {
  readonly kind: FormatKind;
  /** Whether this adapter opens `target` (a path, or a Google Doc link or ID). */
  handles(target: string): boolean;
  read(target: string, cwd: string): Promise<ArticleView>;
  /**
   * Makes the document match `newText`, the view's new text after a job's
   * edit. Refuses with StaleViewError, changing nothing, if the document
   * changed since `view` was read.
   */
  write(view: ArticleView, newText: string): Promise<WriteResult>;
}

/** The document changed since its view was read. Nothing was written. */
export class StaleViewError extends Error {}

/** A target no adapter opens, or one whose adapter isn't built yet. */
export class FormatError extends Error {}

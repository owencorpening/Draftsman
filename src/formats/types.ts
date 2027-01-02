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

/** A view line from a Word file: the body block (paragraph or table, in document order with content controls opened) it came from. */
export interface DocxSource {
  kind: 'docx';
  /** 0-based index into the body's paragraphs and tables. */
  block: number;
  element: 'paragraph' | 'table';
  /** For a table, the row (0 is the header); absent on the delimiter line. */
  row?: number;
  /** For a paragraph with line breaks, which line of it (absent for the first). */
  part?: number;
}

/** A view line from a Google Doc: the paragraph or table it came from, by its index range in the Doc. */
export interface GdocSource {
  kind: 'gdoc';
  /** The element's start index in the Doc (0 for the first, which Google leaves out of its JSON). */
  startIndex: number;
  /** One past its last index. */
  endIndex: number;
  element: 'paragraph' | 'table';
  /** For a table, the row (0 is the header); absent on the delimiter line. */
  row?: number;
  /** For a paragraph with line breaks, which line of it (absent for the first). */
  part?: number;
}

/** Where one view line came from. */
export type SourceRef = MarkdownSource | DocxSource | GdocSource;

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
  /** The document's own title, for a format that has one apart from its file name (a Google Doc). */
  readonly title?: string;
  /** What the block at a line (1-based) holds that this markdown doesn't, and replacing it would drop. Absent for markdown, which holds nothing else. */
  hidden?(line: number): string[];
  /** A Google Doc's pictures by the ID Google gave each. Absent for other formats. */
  readonly pictures?: ReadonlyMap<string, DocPicture>;
  /** The tab of a Google Doc this is a view of. Absent for other formats. */
  readonly tab?: DocTab;
}

/** One tab of a Google Doc, and how many the Doc has. */
export interface DocTab {
  id: string;
  title: string;
  count: number;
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

/**
 * A block a write took out, kept in the format's own form so an undo can put
 * it back as it was (formatting the markdown view can't show included).
 */
export interface SavedBlock {
  /** Its view lines when it was taken out. */
  lines: string[];
  /** The format's own form of it (for Word, the paragraph or table XML). */
  data: string;
  /** For Word, the pictures that left the text with this block, so putting it back puts them back too. */
  pictures?: SavedPicture[];
  /** The same for a Google Doc: the writer's own pictures, which Google drops with the text. */
  docPictures?: SavedDocPicture[];
}

/** A picture a view found in a Google Doc. */
export interface DocPicture {
  /** Google's address for its bytes: good for about 30 minutes, for anyone who has it, so it is never shown or kept. A drawing has none. */
  uri?: string;
  alt: string;
  /** Its size in the Doc, in points. */
  size?: { width: number; height: number };
  /** It is cropped, rotated or recolored in the Doc, which the Docs API can't set again. */
  adjusted?: true;
  /** It went in from Draftsman's upload to Drive. */
  uploaded?: true;
}

/** A picture taken out of a Google Doc that Draftsman has no file of. */
export interface SavedDocPicture extends Pick<DocPicture, 'alt' | 'size' | 'adjusted'> {
  /** The ID Google gave it. */
  id: string;
  /** Its bytes, in base64. */
  bytes: string;
}

/**
 * A picture in a Word file, taken out of the text with the last block that
 * showed it. One of the writer's own stays inside the file, but Word drops it
 * the next time it saves, so undo needs the copy for either.
 */
export interface SavedPicture {
  /** The relationship id the block's XML names it by. */
  id: string;
  /** Its part in the .docx: word/media/… */
  part: string;
  /** Its bytes, in base64. */
  bytes: string;
}

export interface WriteOptions {
  /**
   * Blocks an earlier write took out. A new block whose view lines match one
   * exactly is put back from it rather than built from the markdown.
   */
  restore?: SavedBlock[];
  /** For a Google Doc: refuse, changing nothing, when no copy can be kept of a picture the write takes out. Otherwise a note says so. */
  mustKeepPictures?: boolean;
  /**
   * For a file: runs when the new version is ready and checked, just before it takes the old one's place, and can
   * still stop it by throwing. What it writes down is there whatever happens next. A Google Doc's write never calls it.
   */
  ready?: (result: Pick<WriteResult, 'view' | 'saved'>) => Promise<void>;
  /** Folders a new picture may come from, beside the article's own: the working folder. */
  roots?: string[];
}

export interface WriteResult {
  /** The document as it is now. */
  view: ArticleView;
  /** What changed, against the view that was written to. Empty when nothing did. */
  splices: Splice[];
  /** Blocks this write took out, for undo. Empty for markdown, whose lines are the whole story. */
  saved: SavedBlock[];
  /** What the AI must tell the user about this write, such as a picture that needs its alt text added by hand. */
  notes?: string[];
  /** For a Google Doc, each picture the write inserted and the ID Google gave it, so it can be traced back to its file. */
  pictures?: { src: string; objectId: string }[];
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
  write(view: ArticleView, newText: string, options?: WriteOptions): Promise<WriteResult>;
  /** The one name a target goes by, so every way of writing it (a Doc's links, its bare ID) keys the same undo history. Default: the target as given. */
  key?(target: string): string;
  /** The folder on this computer the document's own files (pictures, provenance, carousel) go in. Default: the folder the file is in. */
  folder?(view: ArticleView): string;
  /** The bytes of a picture the view names, for a format that has to ask for them (a Google Doc). Throws a FormatError saying why there are none. */
  picture?(view: ArticleView, url: string): Promise<Buffer>;
}

/** The document changed since its view was read. Nothing was written. */
export class StaleViewError extends Error {}

/** A target no adapter opens, or one whose adapter isn't built yet. */
export class FormatError extends Error {}

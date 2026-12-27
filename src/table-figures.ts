// render_table: a markdown table becomes a styled image with a numbered
// caption, linked to a new Google Sheet of its data when Google is set up.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { Articles, articleRef } from './articles.js';
import { tablePixelsPerPoint, withPrintSize } from './figure-size.js';
import { newCaption, renumberFigures, type Renumbered } from './figures.js';
import { refuseLoss } from './formats/index.js';
import { GoogleError, type Google, type Sheet } from './google.js';
import { ImageError } from './images.js';
import { formatDoc, isBlank, parseDoc } from './markdown.js';
import { renderHtml, type RenderOptions } from './render/index.js';
import { tableHtml } from './render/table.js';
import { markdownUrl } from './imagelib/index.js';
import type { LoadedStyle } from './styles.js';
import { readBrand } from './brand-store.js';
import type { SheetLook } from './sheet-look.js';
import { dataSource, sourceLine, type DataSource } from './table-source.js';
import { findTables, plainText, type Table } from './tables.js';
import { findTablePictures, PICTURES_NOT_CHECKED, PICTURES_NOTE, type TablePicture } from './table-pictures.js';
import { VERSION } from './version.js';

export type Render = (html: string, options: RenderOptions) => Promise<Buffer>;

export interface TableFigureOptions {
  cwd: string;
  /** Opens and saves articles; the server shares one between its jobs. */
  articles?: Articles;
  imagesFolder: string;
  style: LoadedStyle;
  google: Google;
  render?: Render;
  /** Extra render options, e.g. a pinned browser in tests. */
  renderOptions?: RenderOptions;
  log?: (message: string) => void;
  now?: () => Date;
}

export interface RenderTableResult {
  path: string;
  figure: number;
  caption: string;
  image: string;
  alt: string;
  sheet: Sheet | null;
  /** Whose data it is, as written under the caption; null when none was given. */
  source: DataSource | null;
  /** Why there's no sheet, or why it isn't shared, when that happens. */
  warnings: string[];
  provenance: string;
  renumbered: Pick<Renumbered, 'updated' | 'problems'>;
}

export function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50)
      .replace(/-+$/, '') || 'table'
  );
}

/** A default alt text: what the table is and its shape; the numbers are in the sheet. */
export function defaultAlt(table: Table, caption: string, linked: boolean): string {
  const cols = table.header.map(plainText).join(', ');
  return `Table: ${caption}. Columns: ${cols}. ${table.rows.length} row${table.rows.length === 1 ? '' : 's'}${linked ? '; the data is in the linked sheet' : ''}.`;
}

export class TableFigures {
  private readonly articles: Articles;

  constructor(private readonly o: TableFigureOptions) {
    this.articles = o.articles ?? new Articles(o.cwd);
  }

  /** The article's tables and, apart from them, the pictures that may be tables. */
  async find(p: string): Promise<{ path: string; tables: Table[]; pictures: TablePicture[]; picturesNote?: string }> {
    const a = await this.articles.open(p);
    const pictures = await findTablePictures(a, this.o.imagesFolder);
    const note = a.kind === 'gdoc' ? PICTURES_NOT_CHECKED : pictures.length ? PICTURES_NOTE : undefined;
    return { path: a.path, tables: findTables(a.text), pictures, ...(note ? { picturesNote: note } : {}) };
  }

  /** The sheet's look: the brand's first color and font, when there is a brand profile, and where the table comes from. */
  private async sheetLook(article: string, isDoc: boolean, caption: string, source: string | undefined): Promise<SheetLook> {
    const brand = await readBrand(this.o.cwd).then(
      (b) => (b.exists ? { ...(b.brand.palette[0] ? { color: b.brand.palette[0] } : {}), ...(b.brand.fonts[0] ? { font: b.brand.fonts[0] } : {}) } : undefined),
      () => undefined, // a brand file that can't be read is review's to report; the sheet takes the default look
    );
    return {
      ...(brand ? { brand } : {}),
      about: { article: isDoc ? 'a Google Doc' : path.basename(article), caption, ...(isDoc ? { link: article } : {}), ...(source ? { source } : {}) },
    };
  }

  async renumber(p: string): Promise<{ path: string } & Renumbered> {
    const a = await this.articles.open(p);
    const r = renumberFigures(a.text);
    if (r.text !== a.text) await this.articles.write(a, r.text);
    return { path: a.path, ...r };
  }

  async render(args: { path: string; line: number; caption: string; alt?: string; source?: string; sourceLink?: string }): Promise<RenderTableResult> {
    const opened = await this.articles.open(args.path);
    const full = opened.path;
    const { text } = opened;
    const table = findTables(text).find((t) => t.startLine <= args.line && args.line <= t.endLine);
    if (!table) throw new ImageError(`There's no table at line ${args.line} of ${args.path}. Use find_tables to list them.`);
    const caption = args.caption.trim().replace(/\.$/, '');
    if (!caption || /[\r\n]/.test(caption)) throw new ImageError('The caption must be one line of text.');
    const source = dataSource(args.source, args.sourceLink);

    // Before anything is made: a refusal at the end would leave a shared sheet behind.
    refuseLoss(opened.view.hidden?.(table.startLine) ?? [], [table.header.join(' ')], opened.kind === 'gdoc' ? 'Google Docs' : 'Word');

    const dir = opened.dir;
    const imagesDir = path.join(dir, this.o.imagesFolder);
    let base = `${slug(caption)}-table`;
    for (let n = 2; existsSync(path.join(imagesDir, `${base}.png`)); n++) base = `${slug(caption)}-table-${n}`;
    const imageFile = path.join(imagesDir, `${base}.png`);
    const provenanceFile = path.join(imagesDir, `${base}.provenance.json`);
    const written: string[] = [];
    const warnings: string[] = [];

    try {
      // 1. The image.
      const renderOptions = { width: 1200, height: 800, scale: 2, ...this.o.renderOptions, fonts: this.o.style.fonts };
      // Its print size puts its text at one size on the page, whatever the table's width.
      const png = withPrintSize(
        await (this.o.render ?? renderHtml)(tableHtml(table, this.o.style), renderOptions),
        tablePixelsPerPoint(renderOptions.scale, this.o.style.style.table.fontSize),
      );
      await mkdir(imagesDir, { recursive: true });
      await writeFile(imageFile, png);
      written.push(imageFile);

      // 2. The sheet, when Google is set up. A failure here is a warning, not an error: the image still goes in.
      let sheet: Sheet | null = null;
      const why = await this.o.google.unavailable();
      if (why) warnings.push(`No sheet: ${why}`);
      else {
        try {
          const rows = [table.header, ...table.rows].map((r) => r.map(plainText));
          const look = await this.sheetLook(args.path, opened.kind === 'gdoc', caption, source?.text);
          const made = await this.o.google.createSheet(caption.slice(0, 100), rows, look);
          sheet = { id: made.id, url: made.url, shared: made.shared };
          if (made.extrasFailed?.length) warnings.push(`The sheet was made, without ${made.extrasFailed.join(', ')}: Google refused ${made.extrasFailed.length === 1 ? 'it' : 'them'}. The data is all there.`);
          if (!made.shared) warnings.push(`The sheet was made but couldn't be shared with anyone who has the link: ${made.shareError}. Readers can't open it until it's shared.`);
        } catch (e) {
          if (!(e instanceof GoogleError)) throw e;
          warnings.push(`No sheet: ${e.message}`);
          this.o.log?.(`render_table: ${e.message}`);
        }
      }
      const linked = !!sheet?.shared;

      // 3. The article text: the image (linked to the sheet when shared) and a caption numbered later.
      const alt = (args.alt ?? defaultAlt(table, caption, linked)).trim();
      if (/[\r\n]/.test(alt)) throw new ImageError('The alt text must be one line.');
      const rel = path.relative(dir, imageFile).split(path.sep).join('/');
      const image = `![${alt.replace(/[\\[\]]/g, '\\$&')}](${markdownUrl(rel)})`;
      const imageLine = linked ? `[${image}](${markdownUrl(sheet!.url)})` : image;
      const captionLine = newCaption(caption);

      const doc = parseDoc(text);
      const start = table.startLine - 1;
      const end = table.endLine; // exclusive, 0-based
      const insert = [imageLine, '', captionLine, ...(source ? ['', sourceLine(source)] : [])];
      if (start > 0 && !isBlank(doc.lines[start - 1]!)) insert.unshift('');
      if (end < doc.lines.length && !isBlank(doc.lines[end]!)) insert.push('');
      doc.lines.splice(start, end - start, ...insert);
      const captionIndex = start + insert.indexOf(captionLine);
      const renumbered = renumberFigures(formatDoc(doc));
      const number = renumbered.figures.find((f) => f.line === captionIndex + 1)!.to;

      // 4. Provenance beside the image.
      const provenance = {
        draftsman: VERSION,
        kind: 'table',
        renderedAt: (this.o.now ?? (() => new Date()))().toISOString(),
        article: { file: articleRef(opened, imagesDir), lines: [table.startLine, table.endLine] },
        image: { file: path.basename(imageFile), sha256: createHash('sha256').update(png).digest('hex'), bytes: png.length, alt },
        figure: { number, caption },
        style: { id: this.o.style.style.id, name: this.o.style.style.name },
        table: { markdown: table.markdown, header: table.header, align: table.align, rows: table.rows },
        sheet,
        dataSource: source,
        warnings,
      };
      await writeFile(provenanceFile, this.scrub(JSON.stringify(provenance, null, 2)) + '\n');
      written.push(provenanceFile);

      // 5. The article, last.
      await this.articles.write(opened, renumbered.text);

      return {
        path: full,
        figure: number,
        caption,
        image: imageFile,
        alt,
        sheet,
        source,
        warnings,
        provenance: provenanceFile,
        renumbered: { updated: renumbered.updated, problems: renumbered.problems },
      };
    } catch (e) {
      await Promise.all(written.map((f) => rm(f, { force: true })));
      throw e instanceof ImageError ? e : new ImageError(this.scrub((e as Error).message));
    }
  }

  private scrub(text: string): string {
    let out = text;
    for (const s of this.o.google.secrets) if (s) out = out.split(s).join('REDACTED');
    return out;
  }
}

// save_table: a table's data as a file beside the article, CSV or Excel, for
// users without Google. The data comes from the table in the article or, for a
// table already made a figure, from the provenance file beside its image.
//
// The Excel file is written here, with the zip library the Word writer already
// uses: one sheet of text and numbers needs six small XML parts, not a
// spreadsheet library.

import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import JSZip from 'jszip';

import { Articles, type Article } from './articles.js';
import { CAPTION } from './figures.js';
import { OBJECT_PREFIX } from './formats/index.js';
import { pictureIndex } from './gdoc-pictures.js';
import { ImageError } from './images.js';
import { formatDoc, isBlank, parseDoc } from './markdown.js';
import { findRefs, localPath, type ImageRef } from './review.js';
import { slug } from './table-figures.js';
import { findTables, plainText } from './tables.js';
import { isWordMedia, sourcesOf, wordMediaFiles } from './word-media.js';

export const TABLE_FORMATS = ['csv', 'xlsx'] as const;
export type TableFormat = (typeof TABLE_FORMATS)[number];

/** The most characters an Excel cell can hold. */
const EXCEL_CELL = 32_767;

// ---------------------------------------------------------------------------
// CSV

/** A number as an article writes one: a sign, a currency, grouped digits, a percent sign or a unit. Letters alone can't run anything. */
const NUMBER = /^[-+]?\s?\p{Sc}?\s?(?:\d[\d.,'’\u00a0\u202f]*|\.\d+)(?:e[-+]?\d+)?\s?(?:%|\p{Sc}|[\p{L}°µ‰/²³]{1,12})?$/iu;

/** Whether a spreadsheet could take the cell for a formula: it starts like one, and isn't just a number or a dash. */
export function couldRun(cell: string): boolean {
  return /^[=+\-@\t\r＝＋－＠]/.test(cell) && !NUMBER.test(cell) && !/^[-+]+$/.test(cell);
}

/**
 * Rows as CSV: comma-separated, CRLF line ends, and a byte order mark, without
 * which Excel reads UTF-8 as the computer's old code page. A cell that could
 * run as a formula gets a leading apostrophe.
 */
export function toCsv(rows: string[][]): string {
  const cell = (text: string) => {
    const safe = couldRun(text) ? `'${text}` : text;
    return /[",;\r\n]|^\s|\s$/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return '\uFEFF' + rows.map((r) => r.map(cell).join(',') + '\r\n').join('');
}

// ---------------------------------------------------------------------------
// Excel

/** A cell that is plainly a number, and the Excel format that shows it as the article does. Anything in doubt stays text. */
export function numberCell(text: string): { value: number; format: string } | undefined {
  const m = /^([-−]?)(0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d+))?(%?)$/.exec(text);
  if (!m) return undefined;
  const [, sign, whole, decimals = '', percent] = m;
  const digits = whole!.replace(/,/g, '');
  if (digits.length + decimals.length > 15) return undefined; // more than Excel keeps
  const size = Number(`${digits}${decimals ? `.${decimals}` : ''}`);
  const value = (sign ? -1 : 1) * (percent ? Number((size / 100).toPrecision(15)) : size);
  return { value: value === 0 ? 0 : value, format: `${whole!.includes(',') ? '#,##0' : '0'}${decimals ? `.${'0'.repeat(decimals.length)}` : ''}${percent}` };
}

const xml = (s: string) =>
  s
    // Characters XML can't hold, and halves of a pair.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
    // Excel reads _x0041_ in text as an escape.
    .replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_')
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function columnName(i: number): string {
  let out = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
}

/** Rows as an Excel workbook of one sheet: a bold header row that stays in view, columns sized to fit, and no formulas. */
export async function toXlsx(rows: string[][]): Promise<Buffer> {
  const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const PKG = 'http://schemas.openxmlformats.org/package/2006';
  const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

  const formats: string[] = [];
  const styleOf = (format: string) => {
    if (!formats.includes(format)) formats.push(format);
    return formats.indexOf(format) + 2; // after plain and header
  };
  const sheetRows = rows.map((row, r) => {
    const cells = row.map((text, c) => {
      if (text.length > EXCEL_CELL) throw new ImageError(`A cell has ${text.length} characters, more than Excel's ${EXCEL_CELL}. Save the table as CSV instead.`);
      const at = `r="${columnName(c)}${r + 1}"`;
      const number = r > 0 ? numberCell(text) : undefined;
      if (number) return `<c ${at} s="${styleOf(number.format)}"><v>${number.value}</v></c>`;
      return text ? `<c ${at}${r === 0 ? ' s="1"' : ''} t="inlineStr"><is><t xml:space="preserve">${xml(text)}</t></is></c>` : '';
    });
    return `<row r="${r + 1}">${cells.join('')}</row>`;
  });
  const widths = (rows[0] ?? []).map((_, c) => Math.min(60, Math.max(8, ...rows.map((r) => [...(r[c] ?? '')].length + 2))));
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');

  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `${head}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/></Types>`,
  );
  zip.file('_rels/.rels', `${head}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `${head}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="Data" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file(
    'xl/_rels/workbook.xml.rels',
    `${head}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
  );
  zip.file(
    'xl/styles.xml',
    `${head}<styleSheet xmlns="${MAIN}">` +
      (formats.length ? `<numFmts count="${formats.length}">${formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${f}"/>`).join('')}</numFmts>` : '') +
      '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${formats.length + 2}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
      formats.map((_, i) => `<xf numFmtId="${164 + i}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`).join('') +
      '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    `${head}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
      `<cols>${cols}</cols><sheetData>${sheetRows.join('')}</sheetData></worksheet>`,
  );
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// ---------------------------------------------------------------------------
// Saving

interface Found {
  from: 'table' | 'figure';
  rows: string[][];
  /** What the file is called unless the user names it, without its extension. */
  name: string;
  /** The figure's image in the article. */
  image?: ImageRef;
}

export interface SaveTableResult {
  path: string;
  file: string;
  format: TableFormat;
  /** Whether the data came from a table in the article or from a figure's provenance file. */
  from: 'table' | 'figure';
  rows: number;
  columns: number;
  /** Cells given a leading apostrophe so a spreadsheet can't run them as a formula (CSV only). */
  apostrophes: string[];
  overwritten: boolean;
  linked: boolean;
  /** The link the figure had before, when the file's link took its place. */
  replacedLink?: string;
}

const isCells = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

export class TableFiles {
  private readonly articles: Articles;

  constructor(private readonly o: { cwd: string; articles?: Articles; imagesFolder: string }) {
    this.articles = o.articles ?? new Articles(o.cwd);
  }

  async save(args: { path: string; line: number; format?: TableFormat; file?: string; overwrite?: boolean; link?: boolean }): Promise<SaveTableResult> {
    const article = await this.articles.open(args.path);
    const found = await this.find(article, args.line, args.path);
    const format = args.format ?? (args.file && /\.xlsx$/i.test(args.file) ? 'xlsx' : 'csv');
    if (args.overwrite && !args.file) throw new ImageError('To replace a file, name it in `file`.');
    if (args.link) {
      if (!found.image) throw new ImageError('Only a figure can link to the file. Turn the table into a figure with render_table first, then save it with link.');
      if (article.kind === 'gdoc') throw new ImageError('A Google Doc can’t link to a file on this computer: nobody else could open it. The figure can link to a Google Sheet instead.');
    }

    const file = await this.target(article, found.name, format, args.file, args.overwrite ?? false);
    const bytes = format === 'csv' ? Buffer.from(toCsv(found.rows)) : await toXlsx(found.rows);
    const old = existsSync(file) ? await readFile(file) : undefined;
    await put(file, bytes, args.overwrite ?? false);

    let replacedLink: string | undefined;
    if (args.link) {
      try {
        replacedLink = await this.link(article, found.image!, path.basename(file));
      } catch (e) {
        // The article didn't take the link, so the folder goes back to how it was too.
        if (old) await put(file, old, true);
        else await rm(file, { force: true });
        throw e;
      }
    }
    return {
      path: article.path,
      file,
      format,
      from: found.from,
      rows: found.rows.length - 1,
      columns: found.rows[0]!.length,
      apostrophes: format === 'csv' ? found.rows.flat().filter(couldRun) : [],
      overwritten: !!old,
      linked: !!args.link,
      ...(replacedLink ? { replacedLink } : {}),
    };
  }

  /** The table at a line, or the data behind the table figure there (its image or its caption). */
  private async find(article: Article, line: number, asked: string): Promise<Found> {
    const plain = (rows: string[][]) => rows.map((r) => r.map(plainText));
    const table = findTables(article.text).find((t) => t.startLine <= line && line <= t.endLine);
    if (table) {
      const base = article.kind === 'gdoc' ? 'google-doc' : slug(path.basename(article.path).replace(/\.[^.]+$/, ''));
      return { from: 'table', rows: plain([table.header, ...table.rows]), name: `${base}-table` };
    }
    const { lines } = parseDoc(article.text);
    let at = line - 1;
    if (CAPTION.test(lines[at] ?? '')) {
      at--;
      while (at >= 0 && isBlank(lines[at]!)) at--;
    }
    const images = findRefs(article.text).images.filter((i) => i.line === at + 1 && !i.url.startsWith('draftsman:'));
    if (!images.length) throw new ImageError(`There's no table or table figure at line ${line} of ${asked}. Use find_tables to list the tables.`);
    for (const image of images) {
      const data = await this.behind(article, image.url);
      if (data) return { from: 'figure', rows: plain(data.rows), name: data.name, image };
    }
    throw new ImageError(
      `The data behind the picture at line ${line} isn't available, so it can't be saved. Draftsman keeps a table's data in the provenance file beside ` +
        `the image it made (${this.o.imagesFolder}/<name>.provenance.json); here there is none, or it isn't for a table.`,
    );
  }

  /** The table a figure's provenance file kept, if Draftsman made the picture from one and the file is still there. */
  private async behind(article: Article, url: string): Promise<{ rows: string[][]; name: string } | undefined> {
    const imagesDir = path.join(article.dir, this.o.imagesFolder);
    const beside = (image: string) => image.replace(/\.[^./\\]+$/, '') + '.provenance.json';
    let files: string[] = [];
    if (isWordMedia(url)) files = sourcesOf(url, await wordMediaFiles(imagesDir)).map(beside);
    else if (url.startsWith(OBJECT_PREFIX)) {
      const record = (await pictureIndex(article.dir)).get(url.slice(OBJECT_PREFIX.length));
      if (record) files = [record.provenance];
    } else if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) {
      const image = path.resolve(article.dir, localPath(url));
      if (image.startsWith(imagesDir + path.sep)) files = [beside(image)];
    }
    for (const file of files) {
      let p: { kind?: unknown; table?: { header?: unknown; rows?: unknown } } | null;
      try {
        p = JSON.parse(await readFile(file, 'utf8')) as typeof p;
      } catch {
        continue;
      }
      const { header, rows } = p?.kind === 'table' ? (p.table ?? {}) : {};
      if (isCells(header) && header.length && Array.isArray(rows) && rows.every(isCells)) {
        return { rows: [header, ...rows.map((r) => header.map((_, i) => r[i] ?? ''))], name: path.basename(file, '.provenance.json') };
      }
    }
    return undefined;
  }

  /** Where the file goes: beside the article, inside the working folder, and not over anything unless asked. */
  private async target(article: Article, name: string, format: TableFormat, asked: string | undefined, overwrite: boolean): Promise<string> {
    if (asked !== undefined) {
      // eslint-disable-next-line no-control-regex
      if (/[\\/:*?"<>|\u0000-\u001f]/.test(asked) || /^[.\s]|\s$/.test(asked)) {
        throw new ImageError(`"${asked}" can't be the file's name. Give a name only, without a folder: the file goes beside the article.`);
      }
      if (!asked.toLowerCase().endsWith(`.${format}`)) throw new ImageError(`"${asked}" should end in .${format}.`);
    }
    const inside = async (dir: string) => {
      const [root, real] = await Promise.all([realpath(this.o.cwd), realpath(dir)]);
      const rel = path.relative(root, real);
      return rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
    };
    if (article.kind === 'gdoc') await mkdir(article.dir, { recursive: true });
    if (!(await inside(article.dir))) {
      throw new ImageError(`The article is outside the working folder (${this.o.cwd}), so nothing was written. Start Draftsman in the article's folder, or a folder above it, to save its tables.`);
    }
    if (asked !== undefined) {
      const file = path.join(article.dir, asked);
      const there = await lstat(file).catch(() => undefined);
      if (there && !overwrite) throw new ImageError(`${asked} already exists, so nothing was written. Ask the user whether to replace it (overwrite) or give another name.`);
      if (there && !there.isFile()) throw new ImageError(`${asked} isn't an ordinary file, so it wasn't replaced.`);
      return file;
    }
    const free = async (n: number): Promise<string> => {
      const file = path.join(article.dir, `${name}${n > 1 ? `-${n}` : ''}.${format}`);
      return (await lstat(file).catch(() => undefined)) ? free(n + 1) : file;
    };
    return free(1);
  }

  /** Links the figure's image to the file, where a Sheet's link goes. Returns the link it had, if any. */
  private async link(article: Article, image: ImageRef, name: string): Promise<string | undefined> {
    const doc = parseDoc(article.text);
    const line = doc.lines[image.line - 1]!;
    let picture = line.slice(image.start, image.end);
    let before = line.slice(0, image.start);
    let after = line.slice(image.end);
    const linked = before.endsWith('[') ? /^\]\(\s*(<[^>]*>|[^\s)]+)[^)]*\)/.exec(after) : null;
    if (linked) {
      before = before.slice(0, -1);
      after = after.slice(linked[0].length);
      // The alt text Draftsman writes says where the data is.
      picture = picture.replace('; the data is in the linked sheet.]', '; the data is in the linked file.]');
    }
    const url = encodeURIComponent(name).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'));
    doc.lines[image.line - 1] = `${before}[${picture}](${url})${after}`;
    await this.articles.write(article, formatDoc(doc));
    return linked?.[1]!.replace(/^<|>$/g, '');
  }
}

/** Writes a file whole: a new one never over anything, a replaced one in a single step. */
async function put(file: string, bytes: Buffer, overwrite: boolean): Promise<void> {
  const name = path.basename(file);
  try {
    if (!overwrite) return await writeFile(file, bytes, { flag: 'wx' });
    const temp = path.join(path.dirname(file), `.${name}.${randomBytes(4).toString('hex')}.tmp`);
    try {
      await writeFile(temp, bytes, { flag: 'wx' });
      await rename(temp, file);
    } catch (e) {
      await rm(temp, { force: true });
      throw e;
    }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') throw new ImageError(`${name} already exists, so nothing was written.`);
    if (overwrite && (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES')) throw new ImageError(`${name} couldn't be replaced. If it's open in Excel, close it there and try again.`);
    throw e;
  }
}

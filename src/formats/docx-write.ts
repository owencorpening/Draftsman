// Writing a job's edit back into a Word (.docx) file.
//
// The edit arrives as the view's new text. Only the blocks whose lines changed
// are rebuilt: each changed place is widened to whole markdown blocks, the
// old Word blocks there are matched with the new markdown blocks, and any
// that read the same are kept as they are. A rebuilt paragraph keeps the
// paragraph and run look of the one it replaces. Every other part, style,
// setting and paragraph is left exactly as it was.

import { createHash } from 'node:crypto';
import { access } from 'node:fs/promises';
import path from 'node:path';

import { DOMParser, XMLSerializer, type Document, type Element } from '@xmldom/xmldom';

import { PROBLEM, readArticleFile } from '../article-files.js';
import { printSize } from '../figure-size.js';
import { CAPTION } from '../figures.js';
import { replaceFile, withLock } from '../safe-write.js';
import { type Align } from '../tables.js';
import { plainInline, type Block, type Inline } from './blocks.js';
import { lineSplices } from './diff.js';
import { linesOf, planRegions, refuseLoss, takeRestore } from './regions.js';
import {
  A,
  bodyBlocks,
  child,
  docxViewOf,
  readDocx,
  elements,
  docxBytes,
  hiddenInWord,
  IMAGE_REL,
  is,
  kids,
  LINK_REL,
  MEDIA_PREFIX,
  openDocx,
  paragraphKind,
  parseXml,
  PR,
  R,
  W,
  WP,
  type DocxPackage,
} from './docx.js';
import { readBytes, readText } from './safe-docx.js';
import { FormatError, StaleViewError, type ArticleView, type FormatAdapter, type SavedBlock, type SavedPicture, type Splice, type WriteOptions, type WriteResult } from './types.js';

const PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const NUMBERING_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering';
const STYLES_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles';
const DOCUMENT_RELS = 'word/_rels/document.xml.rels';
/** The name Draftsman gives a picture it puts in: the first 12 hex digits of its bytes' SHA-256. */
const OUR_PICTURE = /^word\/media\/draftsman-([0-9a-f]{12})\.[a-z]+$/;
/** Content types of the pictures a Word file can hold, by extension. */
const MEDIA_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
  emf: 'image/x-emf', wmf: 'image/x-wmf', svg: 'image/svg+xml', webp: 'image/webp',
};
const NS = `xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="${WP}" xmlns:a="${A}" xmlns:pic="${PIC}"`;

/** 6.5 inches, the text width of a Letter page with 1-inch margins, in EMU. */
const DEFAULT_TEXT_WIDTH = 5943600;
const EMU_PER_PX = 9525; // at 96 dpi
const EMU_PER_PT = 12700;
const EMU_PER_TWIP = 635;

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ---------------------------------------------------------------------------
// Open files

/** Word's lock file names for a document, and LibreOffice's. */
export function lockFiles(file: string): string[] {
  const dir = path.dirname(file);
  const base = path.basename(file);
  const names = new Set([`~$${base}`, `.~lock.${base}#`]);
  if (base.length > 2) names.add(`~$${base.slice(2)}`);
  return [...names].map((n) => path.join(dir, n));
}

async function refuseIfOpen(file: string): Promise<void> {
  for (const lock of lockFiles(file)) {
    const there = await access(lock).then(
      () => true,
      () => false,
    );
    if (there) {
      throw new FormatError(
        `${path.basename(file)} is open in Word or LibreOffice (its lock file ${path.basename(lock)} is beside it). Close the document there and try again. Nothing was changed.`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Picture sizes

/** Width and height in pixels, from a PNG, JPEG or GIF header. */
export function imageSize(bytes: Buffer): { type: 'png' | 'jpeg' | 'gif'; width: number; height: number } {
  if (bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47) return { type: 'png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  if (bytes.length > 10 && bytes.toString('latin1', 0, 3) === 'GIF') return { type: 'gif', width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = bytes[i + 1]!;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: 'jpeg', height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
      }
      i += 2 + bytes.readUInt16BE(i + 2);
    }
  }
  throw new FormatError('Word files take PNG, JPEG or GIF pictures; this picture is none of those. Save it as a PNG or JPEG and use that file. (place_image converts a WebP itself.)');
}

// ---------------------------------------------------------------------------
// The editor: one write's changes to a package


class Editor {
  private readonly serializer = new XMLSerializer();
  private rels: Document;
  private types: Document;
  private styles?: Document;
  private numbering?: Document;
  private dirty = new Set<string>();
  private nextDocPr: number;
  private nextRel: number;
  private readonly textWidth: number;
  /** Lists this write made, by numId, so a nested level can take its own kind. */
  private madeLists = new Map<string, Element>();
  /** Pictures that left the file with the blocks being put back, by part, for a block that has to be rebuilt from its markdown. */
  private savedPictures = new Map<string, SavedPicture>();

  constructor(
    private readonly pkg: DocxPackage,
    private readonly dir: string,
    /** Folders beside `dir` that a new picture may come from. */
    private readonly roots: readonly string[],
    private readonly relsXml: string | undefined,
    typesXml: string,
    stylesXml: string | undefined,
    numberingXml: string | undefined,
  ) {
    this.rels = parseXml(relsXml ?? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${PR}"/>`, 'relationships');
    this.types = parseXml(typesXml, '[Content_Types].xml');
    if (stylesXml) this.styles = parseXml(stylesXml, 'styles');
    if (numberingXml) this.numbering = parseXml(numberingXml, 'numbering');

    let maxDocPr = 0;
    const walk = (el: Element) => {
      for (const c of elements(el)) {
        if (is(c, WP, 'docPr')) maxDocPr = Math.max(maxDocPr, Number(c.getAttribute('id')) || 0);
        walk(c);
      }
    };
    walk(pkg.body);
    this.nextDocPr = maxDocPr + 1;

    let maxRel = 0;
    for (const id of pkg.rels.keys()) maxRel = Math.max(maxRel, Number(/(\d+)$/.exec(id)?.[1] ?? 0));
    this.nextRel = maxRel + 1;

    const sect = child(pkg.body, 'sectPr');
    const size = Number(child(sect, 'pgSz')?.getAttributeNS(W, 'w') ?? 0);
    const mar = child(sect, 'pgMar');
    const margins = Number(mar?.getAttributeNS(W, 'left') ?? 0) + Number(mar?.getAttributeNS(W, 'right') ?? 0);
    this.textWidth = size > margins && margins > 0 ? (size - margins) * EMU_PER_TWIP : DEFAULT_TEXT_WIDTH;
  }

  // -- parts ---------------------------------------------------------------

  private addRel(type: string, target: string, external: boolean): string {
    for (const [id, r] of this.pkg.rels) if (r.type === type && r.target === target && r.external === external) return id;
    let id = `rId${this.nextRel++}`;
    while (this.pkg.rels.has(id)) id = `rId${this.nextRel++}`;
    const el = this.rels.createElementNS(PR, 'Relationship');
    el.setAttribute('Id', id);
    el.setAttribute('Type', type);
    el.setAttribute('Target', target);
    if (external) el.setAttribute('TargetMode', 'External');
    this.rels.documentElement!.appendChild(el);
    this.pkg.rels.set(id, { type, target, external });
    this.dirty.add('rels');
    return id;
  }

  private ensureDefault(ext: string, type: string): void {
    const root = this.types.documentElement!;
    if (kidsAny(root, 'Default').some((d) => d.getAttribute('Extension')?.toLowerCase() === ext)) return;
    const el = this.types.createElementNS(CT, 'Default');
    el.setAttribute('Extension', ext);
    el.setAttribute('ContentType', type);
    root.insertBefore(el, root.firstChild);
    this.dirty.add('types');
  }

  private ensureOverride(part: string, type: string): void {
    const root = this.types.documentElement!;
    if (kidsAny(root, 'Override').some((d) => d.getAttribute('PartName') === part)) return;
    const el = this.types.createElementNS(CT, 'Override');
    el.setAttribute('PartName', part);
    el.setAttribute('ContentType', type);
    root.appendChild(el);
    this.dirty.add('types');
  }

  /** The relationship id for a picture part of the document. */
  private pictureRel(part: string): string {
    return this.addRel(IMAGE_REL, path.posix.relative('word', part), false);
  }

  /**
   * Puts a picture an earlier write took out back into the package, and gives
   * the part it is in. That is a new one if Word has since given the old
   * name to another picture.
   */
  private async putBack(p: SavedPicture): Promise<string> {
    const bytes = Buffer.from(p.bytes, 'base64');
    const ext = path.posix.extname(p.part);
    let part = p.part;
    for (let n = 2; this.pkg.zip.file(part); n++) {
      if ((await readBytes(this.pkg.zip, part))?.equals(bytes)) return part;
      part = `${p.part.slice(0, p.part.length - ext.length)}-${n}${ext}`;
    }
    this.pkg.zip.file(part, bytes);
    this.ensureDefault(ext.slice(1).toLowerCase(), MEDIA_TYPES[ext.slice(1).toLowerCase()] ?? `image/${imageSize(bytes).type}`);
    return part;
  }

  /** Gives a block being put back its pictures again, under new ids if its old ones are taken by now. */
  private async restorePictures(el: Element, block: SavedBlock): Promise<void> {
    const ids = new Map<string, string>();
    for (const p of block.pictures ?? []) {
      ids.set(p.id, this.pictureRel(await this.putBack(p)));
    }
    for (const a of attributesIn(el)) if (a.namespaceURI === R && ids.has(a.value)) a.value = ids.get(a.value)!;
    for (const blip of descendants(el)) {
      const id = is(blip, A, 'blip') ? blip.getAttributeNS(R, 'embed') : null;
      if (id && !this.pkg.rels.has(id)) throw new FormatError(`The part that reads “${block.lines.join(' ')}” had a picture that isn't in the Word file any more, so it can't be put back. Nothing was changed.`);
    }
  }

  /**
   * Takes out of the package each picture Draftsman had put in that only the
   * blocks just taken out showed, and keeps it with them for undo. A picture
   * still shown anywhere (the text, a text box, a header, a comment) stays,
   * and so does every picture Draftsman didn't put in. One of those that the
   * text no longer shows is kept for undo too: Word drops it when it saves.
   */
  private async dropPictures(taken: { block: SavedBlock; ids: Set<string> }[]): Promise<void> {
    const inUse = new Set(attributesIn(this.pkg.document.documentElement!).map((a) => a.value));
    let elsewhere: Set<string> | undefined;
    for (const id of new Set(taken.flatMap((t) => [...t.ids]))) {
      const rel = this.pkg.rels.get(id);
      if (!rel || rel.type !== IMAGE_REL || rel.external || inUse.has(id)) continue;
      const part = partOf('word', rel.target);
      const hex = OUR_PICTURE.exec(part)?.[1];
      const bytes = await readBytes(this.pkg.zip, part);
      if (!bytes) continue;

      for (const t of taken) if (t.ids.has(id)) (t.block.pictures ??= []).push({ id, part, bytes: bytes.toString('base64') });
      if (createHash('sha256').update(bytes).digest('hex').slice(0, 12) !== hex) continue; // the writer's own
      for (const el of elements(this.rels.documentElement)) if (el.getAttribute('Id') === id) el.parentNode?.removeChild(el);
      this.pkg.rels.delete(id);
      this.dirty.add('rels');

      elsewhere ??= await this.partsUsedElsewhere();
      if (elsewhere.has(part) || [...this.pkg.rels.values()].some((r) => !r.external && partOf('word', r.target) === part)) continue;
      this.pkg.zip.remove(part);
      for (const el of kidsAny(this.types.documentElement!, 'Override')) {
        if (el.getAttribute('PartName') !== `/${part}`) continue;
        el.parentNode?.removeChild(el);
        this.dirty.add('types');
      }
    }
  }

  /** Every part that something other than the document's own text points at: headers, footers, comments, notes. */
  private async partsUsedElsewhere(): Promise<Set<string>> {
    const used = new Set<string>();
    for (const name of Object.keys(this.pkg.zip.files)) {
      const m = /^(.*?)\/?_rels\/[^/]*\.rels$/.exec(name);
      if (!m || name === DOCUMENT_RELS) continue;
      const rels = parseXml((await readText(this.pkg.zip, name))!, name);
      for (const r of elements(rels.documentElement)) if (r.getAttribute('TargetMode') !== 'External') used.add(partOf(m[1]!, r.getAttribute('Target') ?? ''));
    }
    return used;
  }

  // -- styles --------------------------------------------------------------

  /** The id of the paragraph style with this name, adding a plain one when the document has none. */
  private styleId(name: string, definition: () => string): string {
    for (const [id, s] of this.pkg.styles) if (s.name === name) return id;
    if (!this.styles) {
      this.styles = parseXml(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${NS}/>`, 'styles');
      this.addRel(STYLES_REL, 'styles.xml', false);
      this.ensureOverride('/word/styles.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml');
    }
    let id = name.replace(/(^|\s)(\w)/g, (_, _s, c: string) => c.toUpperCase()).replace(/\s+/g, '');
    while (this.pkg.styles.has(id)) id += 'Draftsman';
    const normal = [...this.pkg.styles].find(([, s]) => s.name === 'normal')?.[0];
    const style = fragment(
      `<w:style w:type="paragraph" w:customStyle="0" w:styleId="${xml(id)}"><w:name w:val="${xml(name)}"/>${normal ? `<w:basedOn w:val="${xml(normal)}"/>` : ''}<w:qFormat/>${definition()}</w:style>`,
      this.styles,
    )[0]!;
    this.styles.documentElement!.appendChild(style);
    this.pkg.styles.set(id, { name, basedOn: normal });
    this.dirty.add('styles');
    return id;
  }

  private headingStyle(level: number): string {
    const size = [0, 32, 28, 26, 24, 22, 22][level]!;
    return this.styleId(
      `heading ${level}`,
      () => `<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr>`,
    );
  }

  private quoteStyle(): string {
    return this.styleId('quote', () => '<w:pPr><w:ind w:left="720" w:right="720"/></w:pPr><w:rPr><w:i/></w:rPr>');
  }

  private captionStyle(): string {
    return this.styleId('caption', () => '<w:pPr><w:spacing w:after="200"/></w:pPr><w:rPr><w:i/><w:sz w:val="18"/></w:rPr>');
  }

  private tableStyle(): string | undefined {
    for (const [id, s] of this.pkg.styles) if (s.name === 'table grid') return id;
    return undefined;
  }

  // -- lists ---------------------------------------------------------------

  /** A new list (its own numbering, so it starts at 1), bulleted or numbered at every level. */
  private newList(ordered: boolean): string {
    if (!this.numbering) {
      this.numbering = parseXml(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ${NS}/>`, 'numbering');
      this.addRel(NUMBERING_REL, 'numbering.xml', false);
      this.ensureOverride('/word/numbering.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml');
    }
    const root = this.numbering.documentElement!;
    const abstracts = kids(root, 'abstractNum');
    const nums = kids(root, 'num');
    const abstractId = Math.max(-1, ...abstracts.map((a) => Number(a.getAttributeNS(W, 'abstractNumId')) || 0)) + 1;
    const numId = Math.max(0, ...nums.map((n) => Number(n.getAttributeNS(W, 'numId')) || 0), ...[...this.pkg.numbering.keys()].map(Number)) + 1;
    const bullets = ['•', '◦', '▪'];
    const levels = Array.from({ length: 9 }, (_, k) => {
      const fmt = ordered ? (['decimal', 'lowerLetter', 'lowerRoman'][k % 3] as string) : 'bullet';
      const text = ordered ? `%${k + 1}.` : bullets[k % 3]!;
      return `<w:lvl w:ilvl="${k}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (k + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
    }).join('');
    const nsid = createHash('sha256').update(`${numId}-${ordered}-${this.madeLists.size}`).digest('hex').slice(0, 8).toUpperCase();
    const [abstract] = fragment(`<w:abstractNum w:abstractNumId="${abstractId}"><w:nsid w:val="${nsid}"/><w:multiLevelType w:val="hybridMultilevel"/>${levels}</w:abstractNum>`, this.numbering);
    const [num] = fragment(`<w:num w:numId="${numId}"><w:abstractNumId w:val="${abstractId}"/></w:num>`, this.numbering);
    // Every abstractNum comes before every num.
    root.insertBefore(abstract!, nums[0] ?? null);
    root.appendChild(num!);
    this.pkg.numbering.set(String(numId), new Map(Array.from({ length: 9 }, (_, k) => [k, ordered ? (['decimal', 'lowerLetter', 'lowerRoman'][k % 3] as string) : 'bullet'])));
    this.madeLists.set(String(numId), abstract!);
    this.dirty.add('numbering');
    return String(numId);
  }

  /** In a list this write made, gives a level the kind its items have (a bulleted list nested in a numbered one). */
  private fitLevel(numId: string, level: number, ordered: boolean): void {
    const abstract = this.madeLists.get(numId);
    const levels = this.pkg.numbering.get(numId);
    if (!abstract || !levels || (levels.get(level) !== 'bullet') === ordered) return;
    const lvl = kids(abstract, 'lvl').find((l) => l.getAttributeNS(W, 'ilvl') === String(level));
    const fmt = ordered ? 'decimal' : 'bullet';
    child(lvl, 'numFmt')?.setAttributeNS(W, 'w:val', fmt);
    child(lvl, 'lvlText')?.setAttributeNS(W, 'w:val', ordered ? `%${level + 1}.` : '•');
    levels.set(level, fmt);
  }

  // -- pictures and links --------------------------------------------------

  private async picture(src: string): Promise<{ rel: string; cx: number; cy: number; name: string }> {
    let part: string;
    let bytes: Buffer;
    if (src.startsWith(MEDIA_PREFIX)) {
      part = src.slice(MEDIA_PREFIX.length);
      const was = this.savedPictures.get(part);
      if (was) part = await this.putBack(was);
      const kept = await readBytes(this.pkg.zip, part);
      if (!kept) {
        throw new FormatError(
          `The picture ${src} isn't in the Word file.${OUR_PICTURE.test(part) ? ' A picture Draftsman put in leaves the file with the last place that shows it. To put it in again, use its file in the images folder.' : ''}`,
        );
      }
      bytes = kept;
    } else {
      if (/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^file:/i.test(src)) throw new FormatError(`Pictures in a Word file have to be files on this computer; ${src} isn't one.`);
      const file = path.resolve(this.dir, decodeURI(src.replace(/^file:\/\//i, '')));
      const got = await readArticleFile(file, [this.dir, ...this.roots]);
      if (typeof got === 'string') throw new FormatError(got === 'missing' ? `The picture ${file} does not exist.` : `The picture ${file} ${PROBLEM[got]}. Nothing was changed.`);
      bytes = got;
      const { type } = imageSize(bytes);
      const ext = type === 'jpeg' ? 'jpeg' : type;
      part = `word/media/draftsman-${createHash('sha256').update(bytes).digest('hex').slice(0, 12)}.${ext}`;
      if (!this.pkg.zip.file(part)) this.pkg.zip.file(part, bytes);
      this.ensureDefault(ext, `image/${type}`);
    }
    const size = imageSize(bytes);
    // A picture with a print size (a table figure) goes in at it; any other at 96 pixels to the inch.
    const print = printSize(bytes);
    let cx = print ? Math.round(print.width * EMU_PER_PT) : size.width * EMU_PER_PX;
    let cy = print ? Math.round(print.height * EMU_PER_PT) : size.height * EMU_PER_PX;
    if (cx > this.textWidth) {
      cy = Math.round((cy * this.textWidth) / cx);
      cx = this.textWidth;
    }
    return { rel: this.pictureRel(part), cx, cy, name: path.posix.basename(part) };
  }

  private link(url: string): string {
    return this.addRel(LINK_REL, url, true);
  }

  // -- runs and blocks -----------------------------------------------------

  /** Runs for inline markdown, each with `base` (run properties from the block it replaces) plus bold and italic. */
  private async runs(inline: Inline[], base: Element | undefined, caption: 'seq' | 'plain' | 'none'): Promise<string> {
    const rPr = (bold: boolean, italic: boolean) => runProperties(base, bold, italic, this.serializer);
    const out: string[] = [];
    let captionDone = caption === 'none';
    for (const r of inline) {
      if (r.type === 'break') {
        out.push('<w:r><w:br/></w:r>');
        continue;
      }
      if (r.type === 'image') {
        const p = await this.picture(r.src);
        const id = this.nextDocPr++;
        const click = r.link ? `<a:hlinkClick xmlns:a="${A}" r:id="${this.link(r.link)}"/>` : '';
        out.push(
          `<w:r>${rPr(false, false)}<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${p.cx}" cy="${p.cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
            `<wp:docPr id="${id}" name="Picture ${id}" descr="${xml(r.alt)}">${click}</wp:docPr><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="${A}" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
            `<a:graphic xmlns:a="${A}"><a:graphicData uri="${PIC}"><pic:pic xmlns:pic="${PIC}"><pic:nvPicPr><pic:cNvPr id="0" name="${xml(p.name)}" descr="${xml(r.alt)}"/><pic:cNvPicPr/></pic:nvPicPr>` +
            `<pic:blipFill><a:blip r:embed="${p.rel}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${p.cx}" cy="${p.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`,
        );
        continue;
      }
      let text = r.text;
      let run = '';
      if (!captionDone) {
        // A caption's number becomes a SEQ Figure field, as Word's caption tool makes it.
        captionDone = true;
        const m = /^(\s*(?:Figure|Fig\.)\s+)(\d+|\?)(?=[.:])/.exec(text);
        if (m && caption === 'seq') {
          run += textRun(m[1]!, rPr(r.bold, r.italic));
          // A complex field, as Word itself writes one, so every part carries the run's look.
          const look = rPr(r.bold, r.italic);
          run +=
            `<w:r>${look}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${look}<w:instrText xml:space="preserve"> SEQ Figure \\* ARABIC </w:instrText></w:r>` +
            `<w:r>${look}<w:fldChar w:fldCharType="separate"/></w:r>${textRun(m[2]!, look)}<w:r>${look}<w:fldChar w:fldCharType="end"/></w:r>`;
          text = text.slice(m[0].length);
        }
      }
      run += textRun(text, rPr(r.bold, r.italic));
      out.push(r.link ? `<w:hyperlink r:id="${this.link(r.link)}">${run}</w:hyperlink>` : run);
    }
    return out.join('');
  }

  /** A new Word block for a markdown block, looking like `like` (the block it replaces) where there is one. */
  async render(block: Block, like: Element | undefined, list: { numId?: string }): Promise<string> {
    const pPrOf = (el: Element | undefined) => {
      const p = el ? child(el, 'pPr') : undefined;
      return p ? this.serializer.serializeToString(p) : '';
    };
    const baseRun = like ? mainTextRun(like) : undefined;
    switch (block.kind) {
      case 'heading':
        return `<w:p>${like ? pPrOf(like) : `<w:pPr><w:pStyle w:val="${xml(this.headingStyle(block.level))}"/></w:pPr>`}${await this.runs(block.inline, baseRun, 'none')}</w:p>`;
      case 'quote':
        return `<w:p>${like ? pPrOf(like) : `<w:pPr><w:pStyle w:val="${xml(this.quoteStyle())}"/></w:pPr>`}${await this.runs(block.inline, baseRun, 'none')}</w:p>`;
      case 'list': {
        let pPr = like ? pPrOf(like) : '';
        if (!like) {
          list.numId ??= this.newList(block.ordered);
          this.fitLevel(list.numId, block.level, block.ordered);
          const style = [...this.pkg.styles].find(([, s]) => s.name === 'list paragraph')?.[0];
          pPr = `<w:pPr>${style ? `<w:pStyle w:val="${xml(style)}"/>` : ''}<w:numPr><w:ilvl w:val="${block.level}"/><w:numId w:val="${list.numId}"/></w:numPr></w:pPr>`;
        }
        return `<w:p>${pPr}${await this.runs(block.inline, baseRun, 'none')}</w:p>`;
      }
      case 'paragraph': {
        const isCaption = CAPTION.test(plainInline(block.inline));
        const seq = !isCaption ? 'none' : like ? (hasSeqField(like, this.serializer) ? 'seq' : 'plain') : 'seq';
        const pPr = like ? pPrOf(like) : isCaption ? `<w:pPr><w:pStyle w:val="${xml(this.captionStyle())}"/></w:pPr>` : '';
        return `<w:p>${pPr}${await this.runs(block.inline, baseRun, seq)}</w:p>`;
      }
      case 'table':
        return this.table(block, like);
    }
  }

  private async table(block: Extract<Block, { kind: 'table' }>, like: Element | undefined): Promise<string> {
    const width = block.align.length;
    const keep = like && kids(child(like, 'tblGrid'), 'gridCol').length === width;
    const col = Math.floor(this.textWidth / EMU_PER_TWIP / width);
    const style = this.tableStyle();
    const tblPr = keep
      ? this.serializer.serializeToString(child(like, 'tblPr')!)
      : `<w:tblPr>${style ? `<w:tblStyle w:val="${xml(style)}"/>` : ''}<w:tblW w:w="0" w:type="auto"/>${
          style ? '' : `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`).join('')}</w:tblBorders>`
        }<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>`;
    const grid = keep ? this.serializer.serializeToString(child(like, 'tblGrid')!) : `<w:tblGrid>${`<w:gridCol w:w="${col}"/>`.repeat(width)}</w:tblGrid>`;
    const jc = (a: Align) => (a ? `<w:pPr><w:jc w:val="${a}"/></w:pPr>` : '');
    const row = async (cells: Inline[][], header: boolean) =>
      `<w:tr>${header ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}${(
        await Promise.all(cells.map(async (c, i) => `<w:tc><w:tcPr><w:tcW w:w="${col}" w:type="dxa"/></w:tcPr><w:p>${jc(block.align[i] ?? null)}${await this.runs(c, undefined, 'none')}</w:p></w:tc>`))
      ).join('')}</w:tr>`;
    const rows = [await row(block.header, true)];
    for (const r of block.rows) rows.push(await row(r, false));
    return `<w:tbl>${tblPr}${grid}${rows.join('')}</w:tbl>`;
  }

  // -- applying an edit ----------------------------------------------------

  async apply(view: ArticleView, splices: Splice[], restore: SavedBlock[]): Promise<SavedBlock[]> {
    const blocks = bodyBlocks(this.pkg.body);
    const elementAt = (line: number) => {
      const s = view.source(line);
      return s?.kind === 'docx' ? blocks[s.block] : undefined;
    };

    const old = linesOf(view.text);
    const saved: SavedBlock[] = [];
    const taken: { block: SavedBlock; ids: Set<string> }[] = [];
    for (const p of restore.flatMap((b) => b.pictures ?? [])) this.savedPictures.set(p.part, p);
    const restoreLeft = [...restore];
    for (const region of planRegions(view, splices, elementAt)) {
      const { units, fresh, kept, pairs } = region;
      const paired = new Set(pairs.values());
      const all = new Set(kept.values());
      units.forEach((u, i) => {
        if (all.has(i)) return;
        const how = paired.has(i) && is(u.element, W, 'p') ? 'rebuilt' : fresh.length > kept.size ? 'replaced' : 'deleted';
        refuseLoss(hiddenInWord(this.pkg, u.element, how), u.lines, 'Word');
      });
      let anchor: Element | null = units[0]?.element ?? null;
      if (!anchor) {
        for (let l = region.hi + 1; l <= old.length && !anchor; l++) anchor = elementAt(l) ?? null;
      }
      const parent = anchor?.parentNode ?? this.pkg.body;
      const end = anchor ?? sectionEnd(this.pkg.body);

      let prev: Element | null = null;
      /** Old paragraphs whose section break the paragraph written in their place now holds. */
      const sectionMoved = new Set<number>();
      const tables: Element[] = [];
      let list: { numId?: string } = {};
      for (let i = 0; i < fresh.length; i++) {
        const block = fresh[i]!;
        let el: Element;
        if (kept.has(i)) el = units[kept.get(i)!]!.element;
        else {
          const restored = takeRestore(restoreLeft, block.lines);
          const like = pairs.get(i) !== undefined ? units[pairs.get(i)!]!.element : undefined;
          if (block.kind === 'list' && !like && !restored) {
            // Continue the list just before, or start a new one.
            const before = prev && is(prev, W, 'p') ? paragraphKind(this.pkg, prev).list : undefined;
            list = before && (block.level > 0 || before.ordered === block.ordered) ? { numId: before.numId } : {};
          }
          el = fragment(restored?.data ?? (await this.render(block, like, list)), this.pkg.document)[0]!;
          if (restored) await this.restorePictures(el, restored);
          if (like && !restored && is(like, W, 'p')) carryMarks(like, el);
          // The empty paragraph a section break was left in goes when the paragraph that held it comes back.
          const holder = prev ? nextElement(prev) : end ? previousElement(end) : elements(parent).pop();
          if (restored && holder && sectionBreak(el) && sectionBreak(holder) && !elements(holder).some((c) => !is(c, W, 'pPr'))) holder.parentNode?.removeChild(holder);
          if (prev) parent.insertBefore(el, prev.nextSibling);
          else (anchor ? anchor.parentNode! : parent).insertBefore(el, end);
          if (block.kind === 'table' && !restored) tables.push(el);
          if (like && sectionBreak(el)) sectionMoved.add(pairs.get(i)!);
        }
        prev = el;
      }

      // Take out the old blocks nothing kept.
      const keptUnits = new Set(kept.values());
      units.forEach((u, i) => {
        if (keptUnits.has(i)) return;
        const block: SavedBlock = { lines: u.lines, data: this.serializer.serializeToString(u.element) };
        saved.push(block);
        taken.push({ block, ids: new Set(attributesIn(u.element).filter((a) => a.namespaceURI === R).map((a) => a.value)) });
        if (sectionBreak(u.element) && !sectionMoved.has(i)) {
          // A section break lives in this paragraph; keep an empty one that holds it.
          for (const c of elements(u.element)) if (!is(c, W, 'pPr')) u.element.removeChild(c);
        } else u.element.parentNode?.removeChild(u.element);
      });
      for (const t of tables) keepApart(t);
    }
    await this.dropPictures(taken);
    return saved;
  }

  async save(documentXml: string): Promise<Buffer> {
    let out = this.serializer.serializeToString(this.pkg.document);
    const declaration = /^<\?xml[^>]*\?>\s*/.exec(documentXml)?.[0];
    if (declaration && !out.startsWith('<?xml')) out = declaration + out;
    const zip = this.pkg.zip;
    zip.file('word/document.xml', out);
    const put = (name: string, doc: Document | undefined, key: string) => {
      if (doc && this.dirty.has(key)) {
        let s = this.serializer.serializeToString(doc);
        if (!s.startsWith('<?xml')) s = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + s;
        zip.file(name, s);
      }
    };
    put(DOCUMENT_RELS, this.rels, 'rels');
    put('[Content_Types].xml', this.types, 'types');
    put('word/styles.xml', this.styles, 'styles');
    put('word/numbering.xml', this.numbering, 'numbering');
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  }
}

// ---------------------------------------------------------------------------
// Helpers

function kidsAny(el: Element, local: string): Element[] {
  return elements(el).filter((c) => c.localName === local);
}

/** An element and everything in it. */
const descendants = (el: Element): Element[] => [el, ...elements(el).flatMap(descendants)];

/** Every attribute of an element and of everything in it. */
const attributesIn = (el: Element) => descendants(el).flatMap((e) => Array.from(e.attributes));

/** The part a relationship points at, from the folder of the part that has it. */
const partOf = (folder: string, target: string): string => (target.startsWith('/') ? path.posix.normalize(target.slice(1)) : path.posix.join(folder, target));

const DECLARED = new Map([...NS.matchAll(/xmlns:(\w+)="([^"]+)"/g)].map((m) => [m[1]!, m[2]!]));

/** Drops namespace declarations the document already makes (a serialized element repeats them). */
function tidy(el: Element): void {
  for (const a of [...Array.from(el.attributes)]) {
    const m = /^xmlns:(\w+)$/.exec(a.name);
    if (m && DECLARED.get(m[1]!) === a.value) el.removeAttribute(a.name);
  }
  for (const c of elements(el)) tidy(c);
}

/** Elements from an XML string, made in `doc` and ready to insert. */
function fragment(source: string, doc: Document): Element[] {
  const parsed = new DOMParser().parseFromString(`<draftsman ${NS}>${source}</draftsman>`, 'application/xml');
  return elements(parsed.documentElement).map((e) => {
    tidy(e);
    return doc.importNode(e, true) as Element;
  });
}

function textRun(text: string, rPr: string): string {
  if (!text) return '';
  return text
    .split('\t')
    .map((part, i) => `${i ? `<w:r>${rPr}<w:tab/></w:r>` : ''}${part ? `<w:r>${rPr}<w:t xml:space="preserve">${xml(part)}</w:t></w:r>` : ''}`)
    .join('');
}

const sectionBreak = (el: Element) => (is(el, W, 'p') ? child(child(el, 'pPr'), 'sectPr') : undefined);

/** Puts an empty paragraph between a new table and one right beside it: Word shows two with nothing between them as one. */
function keepApart(table: Element): void {
  const gap = () => table.ownerDocument!.createElementNS(W, 'w:p');
  const [before, after] = [previousElement(table), nextElement(table)];
  if (before && is(before, W, 'tbl')) table.parentNode!.insertBefore(gap(), table);
  if (after && is(after, W, 'tbl')) table.parentNode!.insertBefore(gap(), after);
}

function nextElement(el: Element): Element | undefined {
  const all = elements(el.parentNode);
  return all[all.indexOf(el) + 1];
}

function previousElement(el: Element): Element | undefined {
  const all = elements(el.parentNode);
  return all[all.indexOf(el) - 1];
}

/** A paragraph's runs, in order, wherever they sit (in a link, a content control), but not deleted ones. */
function runsOf(el: Element): Element[] {
  return elements(el).flatMap((c) => (is(c, W, 'r') ? [c] : is(c, W, 'del') || is(c, W, 'pPr') ? [] : runsOf(c)));
}

const runText = (r: Element) => kids(r, 't').map((t) => t.textContent ?? '').join('');

/** The run with the most text in a paragraph, whose look new text takes on: a first word set apart doesn't speak for the rest. */
function mainTextRun(el: Element): Element | undefined {
  if (!is(el, W, 'p')) return undefined;
  let main: Element | undefined;
  for (const r of runsOf(el)) if (child(r, 't') && (!main || runText(r).length > runText(main).length)) main = r;
  return main;
}

// ---------------------------------------------------------------------------
// Notes, comments and bookmarks, which a rebuilt paragraph takes with it

const NOTES = new Set(['footnoteReference', 'endnoteReference', 'commentReference']);
const MARKS = new Set(['bookmarkStart', 'bookmarkEnd', 'commentRangeStart', 'commentRangeEnd']);

/** The characters one piece of a run counts for, so a place in the old text can be found in the new. */
function charsOf(c: Element): string {
  if (is(c, W, 't')) return c.textContent ?? '';
  if (is(c, W, 'tab')) return ' ';
  if (is(c, W, 'noBreakHyphen')) return '-';
  if (is(c, W, 'br') || is(c, W, 'cr')) return '\n';
  return is(c, W, 'drawing') ? '\ufffc' : '';
}

/** A paragraph's text, and each mark in it with how much text comes before it. */
function marksOf(p: Element): { text: string; marks: { node: Element; at: number }[] } {
  let text = '';
  const marks: { node: Element; at: number }[] = [];
  const walk = (el: Element) => {
    for (const c of elements(el)) {
      if (is(c, W, 'pPr')) continue;
      if (c.namespaceURI === W && MARKS.has(c.localName ?? '')) marks.push({ node: c, at: text.length });
      else if (is(c, W, 'r')) {
        for (const piece of elements(c)) {
          if (piece.namespaceURI === W && NOTES.has(piece.localName ?? '')) {
            // The mark's own run, with its look and nothing else in it.
            const run = c.cloneNode(false) as Element;
            const look = child(c, 'rPr');
            if (look) run.appendChild(look.cloneNode(true));
            run.appendChild(piece.cloneNode(true));
            marks.push({ node: run, at: text.length });
          } else text += charsOf(piece);
        }
      } else walk(c);
    }
  };
  walk(p);
  return { text, marks };
}

/** Puts `node` where `at` characters of the paragraph's text come before it, splitting a run if it has to. */
function insertAt(p: Element, node: Element, at: number): void {
  let left = at;
  for (const r of runsOf(p)) {
    for (const piece of elements(r)) {
      const { length } = charsOf(piece);
      if (left >= length) {
        left -= length;
        continue;
      }
      // This piece holds the place: what comes before stays in this run, the rest goes in a copy of it.
      const rest = r.cloneNode(false) as Element;
      const look = child(r, 'rPr');
      if (look) rest.appendChild(look.cloneNode(true));
      if (left > 0) {
        const tail = piece.cloneNode(true) as Element;
        const text = piece.textContent ?? '';
        piece.textContent = text.slice(0, left);
        tail.textContent = text.slice(left);
        rest.appendChild(tail);
        while (piece.nextSibling) rest.appendChild(piece.nextSibling);
      } else {
        const before = elements(r).slice(0, elements(r).indexOf(piece)).filter((c) => !is(c, W, 'rPr'));
        if (!before.length) {
          r.parentNode!.insertBefore(node, r);
          return;
        }
        while (piece.nextSibling) rest.appendChild(piece.nextSibling);
        rest.insertBefore(piece, look ? rest.firstChild!.nextSibling : rest.firstChild);
      }
      r.parentNode!.insertBefore(rest, r.nextSibling);
      r.parentNode!.insertBefore(node, rest);
      return;
    }
  }
  p.appendChild(node);
}

/**
 * Moves the notes, comments and bookmarks of the paragraph being replaced into
 * the one written in its place. One in text that reads the same stays at that
 * text; one inside the words that changed goes to their start or end.
 */
function carryMarks(from: Element, to: Element): void {
  const { text: old, marks } = marksOf(from);
  if (!marks.length) return;
  const now = marksOf(to).text;
  let head = 0;
  while (head < old.length && head < now.length && old[head] === now[head]) head++;
  let tail = 0;
  while (tail < old.length - head && tail < now.length - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  // Never between the two halves of an emoji.
  const halves = (s: string, i: number) => /[\ud800-\udbff]/.test(s[i - 1] ?? '') && /[\udc00-\udfff]/.test(s[i] ?? '');
  while (head > 0 && halves(now, head)) head--;
  while (tail > 0 && halves(now, now.length - tail)) tail--;
  for (const { node, at } of marks) {
    const opens = /Start$/.test(node.localName ?? '');
    const place = at <= head ? at : at >= old.length - tail ? now.length - (old.length - at) : opens ? head : now.length - tail;
    insertAt(to, node.cloneNode(true) as Element, place);
  }
}

// Run properties in schema order: rStyle and rFonts come before b, bCs, i, iCs.
const EMPHASIS = new Set(['b', 'bCs', 'i', 'iCs']);
const BEFORE_EMPHASIS = new Set(['rStyle', 'rFonts']);

function runProperties(base: Element | undefined, bold: boolean, italic: boolean, serializer: XMLSerializer): string {
  const own = base ? child(base, 'rPr') : undefined;
  const props = own ? elements(own).filter((c) => !EMPHASIS.has(c.localName ?? '') && !is(c, W, 'rStyle')) : [];
  const head = props.filter((c) => BEFORE_EMPHASIS.has(c.localName ?? '')).map((c) => serializer.serializeToString(c));
  const tail = props.filter((c) => !BEFORE_EMPHASIS.has(c.localName ?? '')).map((c) => serializer.serializeToString(c));
  // The second of each pair is for right-to-left text, which takes no notice of the first.
  const emphasis = `${bold ? '<w:b/><w:bCs/>' : ''}${italic ? '<w:i/><w:iCs/>' : ''}`;
  const all = head.join('') + emphasis + tail.join('');
  return all ? `<w:rPr>${all}</w:rPr>` : '';
}

function hasSeqField(el: Element, serializer: XMLSerializer): boolean {
  return /SEQ\s/.test(serializer.serializeToString(el));
}

/** Where a new block goes when nothing follows it: before the body's section properties. */
function sectionEnd(body: Element): Element | null {
  const last = elements(body).pop();
  return last && is(last, W, 'sectPr') ? last : null;
}

// ---------------------------------------------------------------------------
// The adapter's write

export async function writeDocx(view: ArticleView, newText: string, options: WriteOptions = {}): Promise<WriteResult> {
  if (view.kind !== 'docx') throw new FormatError(`A ${view.kind} view can't be written as a Word file.`);
  return withLock(view.target, () => write(view, newText, options));
}

async function write(view: ArticleView, newText: string, options: WriteOptions): Promise<WriteResult> {
  const file = view.target;
  await refuseIfOpen(file);
  const bytes = await docxBytes(file).catch((e: NodeJS.ErrnoException) => {
    throw e.code === 'ENOENT' ? new FormatError(`${file} does not exist.`) : e;
  });
  const pkg = await openDocx(bytes, file);
  const now = docxViewOf(file, pkg);
  if (now.version !== view.version || now.text !== view.text) {
    throw new StaleViewError(`${file} changed since it was read. Read it again and redo the change.`);
  }
  const splices = lineSplices(view.text, newText);
  if (!splices.length) return { view: now, splices, saved: [] };

  const part = async (name: string) => readText(pkg.zip, name);
  const types = await part('[Content_Types].xml');
  if (!types) throw new FormatError(`${file} has no [Content_Types].xml, so it isn't a Word file Draftsman can change.`);
  const editor = new Editor(pkg, path.dirname(file), options.roots ?? [], await part(DOCUMENT_RELS), types, await part('word/styles.xml'), await part('word/numbering.xml'));
  const saved = await editor.apply(now, splices, options.restore ?? []);
  const out = await editor.save(pkg.documentXml);

  const result: WriteResult = { view: docxViewOf(file, await openDocx(out, file)), splices, saved };
  await options.ready?.(result);
  await refuseIfOpen(file);
  await replaceFile(file, out);
  return result;
}


/** Word files. Not yet given to the tools: adapterFor refuses .docx until the version 2 door opens. */
export const docxAdapter: FormatAdapter = {
  kind: 'docx',
  handles: (target) => path.extname(target).toLowerCase() === '.docx',
  read: async (target, cwd) => (await readDocx(target, cwd)).view,
  write: writeDocx,
};

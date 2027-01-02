// Opening a Word file someone else sent. A .docx is a zip of XML, and a small
// one can be built to unpack to gigabytes, or to take the XML reader minutes
// and all the memory there is. Everything Draftsman takes out of a .docx comes
// through here, so a file like that is refused before it does harm.
//
// The limits, and why each is where it is, are in docs/untrusted-files.md. Runs
// in the side panel too: it imports nothing from Node.

import JSZip from 'jszip';

import { FormatError } from './types.js';

const MB = 1024 * 1024;

export const DOCX_LIMITS = {
  /** The file itself. */
  fileBytes: 250 * MB,
  /** Files in the zip. */
  parts: 10_000,
  /** Everything in the zip, unpacked. */
  totalBytes: 1024 * MB,
  /** One XML part, unpacked. */
  xmlBytes: 64 * MB,
  /** Headers, footers, notes and comments together, unpacked. */
  otherBytes: 64 * MB,
  /** One picture, unpacked. */
  pictureBytes: 100 * MB,
  /** Elements and attributes in the document's text. */
  documentPieces: 1_000_000,
  /** The same in any other part: styles, lists, relationships. */
  partPieces: 250_000,
  /** Elements inside each other. */
  depth: 256,
  /** The links' addresses, each counted every time the text uses it. */
  linkChars: 20 * MB,
  /** Styles based on styles; further ones are ignored. */
  styleDepth: 100,
} as const;

const ASK = 'If you trust the file, open it in Word, save it under a new name and try that one. If someone sent it to you, ask them for a new copy.';
const refuse = (why: string) => new FormatError(`${why} Nothing was changed. ${ASK}`);

export const sizeText = (bytes: number) => (bytes >= 1024 * MB ? `${(bytes / 1024 / MB).toFixed(1)} GB` : `${Math.ceil(bytes / MB)} MB`);

/** Refuses a file too large to read into memory. Call it with the size on disk, before reading. */
export function checkFileSize(size: number, file: string): void {
  if (size > DOCX_LIMITS.fileBytes) {
    throw new FormatError(`${file} is ${sizeText(size)}, and Draftsman opens Word files up to ${sizeText(DOCX_LIMITS.fileBytes)}. In Word, make its pictures smaller (Picture Format, Compress Pictures), save it and try again.`);
  }
}

/** JSZip's own stream of an entry, which its types leave out. */
interface Stream {
  on(event: 'data', f: (chunk: Uint8Array) => void): Stream;
  on(event: 'error' | 'end', f: () => void): Stream;
  pause(): Stream;
  resume(): Stream;
}
/** What JSZip keeps of an entry and its types don't say. */
type Entry = JSZip.JSZipObject & { _data?: { uncompressedSize?: unknown }; unsafeOriginalName?: string; internalStream(type: 'uint8array'): Stream };
const declared = (e: JSZip.JSZipObject): number | undefined => {
  const size = (e as Entry)._data?.uncompressedSize;
  return typeof size === 'number' ? size : undefined;
};

/** A name that, unpacked to a folder, would land outside it. */
const leadsOut = (name: string) => /^[/\\]|^[a-z]:|(?:^|[/\\])\.\.(?:[/\\]|$)/i.test(name);

/** What to do with a file of another kind than .docx, when Word opens it. Follows a sentence, or is empty. */
export const saveAsDocx = (file: string): string =>
  /\.(docm?|dotx?|dotm|rtf|odt)$/i.test(file) ? ' Open it in Word, save it as a Word Document (.docx), and use that copy.' : '';

/** Word keeps old .doc files, and any file with a password, in a container that isn't a zip. */
function notZip(bytes: Uint8Array, file: string): FormatError {
  if (![0xd0, 0xcf, 0x11, 0xe0].every((b, i) => bytes[i] === b)) return new FormatError(`${file} isn't a Word file Draftsman can open (it isn't a valid .docx zip).`);
  // The container lists what it holds by name, two bytes to a letter. An encrypted document is its EncryptedPackage.
  const name = [...'EncryptedPackage'].flatMap((c) => [c.charCodeAt(0), 0]);
  let locked = false;
  for (let at = bytes.indexOf(name[0]!); at >= 0 && !locked; at = bytes.indexOf(name[0]!, at + 1)) locked = name.every((b, i) => bytes[at + i] === b);
  return new FormatError(
    locked
      ? `${file} has a password, so Draftsman can't read it. Nothing was changed. Open it in Word, choose File, Info, Protect Document, Encrypt with Password, and empty the box; or save a copy without the password and use that.`
      : `${file} is an old Word document (.doc) under the name .docx. Nothing was changed. Open it in Word, save it as a Word Document (.docx), and use that copy.`,
  );
}

/** Opens a .docx, or refuses it. Nothing is unpacked yet: that is readText's and readBytes's work. */
export async function openZip(bytes: Uint8Array, file: string): Promise<JSZip> {
  checkFileSize(bytes.length, file);
  // Each part has one of these in the zip's list. Counted before the list is read, whatever count the file gives.
  let parts = 0;
  for (let at = bytes.indexOf(0x50); at >= 0; at = bytes.indexOf(0x50, at + 1)) {
    if (bytes[at + 1] === 0x4b && bytes[at + 2] === 1 && bytes[at + 3] === 2 && ++parts > DOCX_LIMITS.parts) {
      throw refuse(`${file} holds more than ${DOCX_LIMITS.parts.toLocaleString('en-US')} files inside it, far more than a Word document needs, so it wasn't opened.`);
    }
  }
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw notZip(bytes, file);
  }
  let total = 0;
  for (const e of Object.values(zip.files) as Entry[]) {
    const name = e.unsafeOriginalName ?? e.name;
    if (leadsOut(name)) throw refuse(`${file} has a part named ${JSON.stringify(name.slice(0, 80))}, which points outside the file. Word never writes that, so it wasn't opened.`);
    total += declared(e) ?? 0;
  }
  if (total > DOCX_LIMITS.totalBytes) throw refuse(`${file} is ${sizeText(bytes.length)} and would unpack to ${sizeText(total)}, more than the ${sizeText(DOCX_LIMITS.totalBytes)} Draftsman opens, so it wasn't opened.`);
  return zip;
}

/**
 * One part's bytes, never more than `limit` of them, nor more than the zip
 * says it has: what a zip says of itself can be a lie, so the bytes are
 * counted as they come, and reading stops there.
 */
async function read(zip: JSZip, name: string, limit: number): Promise<Uint8Array | undefined> {
  const entry = zip.file(name);
  if (!entry) return undefined;
  const size = declared(entry);
  const tooLarge = () => refuse(`The Word file's ${name} is larger than ${sizeText(limit)} unpacked, more than Draftsman opens.`);
  if (size !== undefined && size > limit) throw tooLarge();
  const most = size ?? limit;
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let length = 0;
    let done = false;
    const stream = (entry as Entry).internalStream('uint8array');
    stream
      .on('data', (chunk) => {
        if (done) return;
        length += chunk.length;
        if (length > most) {
          done = true;
          stream.pause();
          chunks.length = 0;
          reject(size === undefined ? tooLarge() : refuse(`The Word file's ${name} is larger than the file says it is, so it wasn't read.`));
        } else chunks.push(chunk);
      })
      .on('error', () => {
        if (done) return;
        done = true;
        reject(new FormatError(`The Word file is damaged: its ${name} can't be read. Open it in Word, which may be able to repair it, and save it again.`));
      })
      .on('end', () => {
        if (done) return;
        done = true;
        const all = new Uint8Array(length);
        let at = 0;
        for (const c of chunks) {
          all.set(c, at);
          at += c.length;
        }
        resolve(all);
      })
      .resume();
  });
}

/** An XML part as text, or undefined when the file has no such part. */
export async function readText(zip: JSZip, name: string): Promise<string | undefined> {
  const bytes = await read(zip, name, DOCX_LIMITS.xmlBytes);
  // Without the byte order mark some programs put first, which the XML reader takes for text.
  return bytes && new TextDecoder('utf-8').decode(bytes);
}

/** A picture's bytes, or undefined when the file has no such part. */
export async function readBytes(zip: JSZip, name: string): Promise<Buffer | undefined> {
  const bytes = await read(zip, name, DOCX_LIMITS.pictureBytes);
  return bytes && Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/**
 * Refuses XML that would cost far more to read than its size says: entities,
 * elements nested very deep, or too many of them. Looks at the text only, so
 * it is done before the XML reader has built anything. `part` is for messages.
 * Gives how many elements and attributes there are.
 */
export function checkXml(text: string, part: string, pieces: number = DOCX_LIMITS.partPieces): number {
  let depth = 0;
  let count = 0;
  for (let at = text.indexOf('<'); at >= 0; at = text.indexOf('<', at)) {
    const next = text.charCodeAt(at + 1);
    if (next === 0x21 /* ! */ || next === 0x3f /* ? */) {
      const close = text.startsWith('<!--', at) ? '-->' : text.startsWith('<![CDATA[', at) ? ']]>' : next === 0x3f ? '?>' : undefined;
      if (!close) throw refuse(`The Word file's ${part} declares its own document type or entities, which Word never writes and which can be used to read other files or fill the memory.`);
      const end = text.indexOf(close, at + 2);
      if (end < 0) return count; // broken: the XML reader says so
      at = end + close.length;
      continue;
    }
    // To the tag's end, past any ">" inside an attribute's quotes.
    let end = at + 1;
    for (; end < text.length; end++) {
      const c = text.charCodeAt(end);
      if (c === 0x3e /* > */) break;
      if (c === 0x22 /* " */ || c === 0x27 /* ' */) {
        end = text.indexOf(c === 0x22 ? '"' : "'", end + 1);
        if (end < 0) return count;
        count++;
      }
    }
    if (next === 0x2f /* / */) depth--;
    else {
      count++;
      if (text.charCodeAt(end - 1) !== 0x2f && ++depth > DOCX_LIMITS.depth) {
        throw refuse(`The Word file's ${part} has more than ${DOCX_LIMITS.depth} elements inside each other, which no ordinary document has.`);
      }
    }
    if (count > pieces) throw refuse(`The Word file's ${part} has more than ${pieces.toLocaleString('en-US')} elements and attributes, more than Draftsman can read safely. If it is a very long document, split it into parts.`);
    at = end;
  }
  return count;
}

/**
 * A Word file's bytes. JSZip compresses again every part whose way of
 * compression isn't the one asked for, so a picture stored as it is stays so:
 * it wouldn't get smaller, and a report with hundreds takes seconds longer.
 */
export function saveZip(zip: JSZip): Promise<Buffer> {
  for (const e of Object.values(zip.files)) {
    const { compression } = (e as unknown as { _data?: { compression?: { magic?: string } } })._data ?? {};
    if (compression?.magic === '\x00\x00') e.options.compression = 'STORE';
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

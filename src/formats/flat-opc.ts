// Word's "flat OPC": a whole document as one XML file, each part of the
// .docx a <pkg:part> in it. It is what Word's add-in API gives for
// body.getOoxml(), so the side panel can read the document with the same code
// that reads a .docx. Runs in a browser: it imports nothing from Node.

import { DOMParser, XMLSerializer, type Element } from '@xmldom/xmldom';

import { packageFromParts, readRels, themePart, type DocxPackage } from './docx.js';
import { otherPartNames } from './docx-parts.js';
import { checkXml, DOCX_LIMITS } from './safe-docx.js';
import { FormatError } from './types.js';

export const PKG = 'http://schemas.microsoft.com/office/2006/xmlPackage';

/**
 * The same as flatOpcParts, for the parts asked for, cut out of the text as it
 * stands: a long document's pictures are most of it, and reading them as XML
 * only to drop them took most of the panel's time. Null when the text isn't
 * laid out as Word lays it out; then the whole is read.
 */
function cutParts(xml: string, wanted: (name: string) => boolean): Map<string, string> | null {
  const root = /^\uFEFF?\s*(?:<\?[^>]*\?>\s*)*<pkg:package\s+xmlns:pkg=(["'])([^"']*)\1\s*>/.exec(xml);
  // Another namespace named here could be used inside a part; a comment or CDATA could hold what looks like a tag.
  if (!root || root[2] !== PKG || xml.includes('<!--') || xml.includes('<![CDATA[')) return null;
  const out = new Map<string, string>();
  for (let at = xml.indexOf('<pkg:part ', root[0].length); at >= 0; ) {
    const open = xml.indexOf('>', at);
    const end = xml.indexOf('</pkg:part>', open);
    if (open < 0 || end < 0) return null;
    const name = /\spkg:name=(["'])\/?([^"']*)\1/.exec(xml.slice(at, open))?.[2];
    if (name !== undefined && wanted(name)) {
      const data = /^\s*<pkg:xmlData\s*>\s*/.exec(xml.slice(open + 1, open + 200));
      const close = xml.lastIndexOf('</pkg:xmlData>', end);
      if (!data || close < open || out.has(name)) return null;
      out.set(name, xml.slice(open + 1 + data[0].length, close).trim());
    }
    at = xml.indexOf('<pkg:part ', end);
  }
  return out;
}

/** Each XML part of a flat OPC document, by its name without the leading slash, as text. Binary parts, such as pictures, are left out. */
export function flatOpcParts(xml: string): Map<string, string> {
  checkXml(xml, 'text', DOCX_LIMITS.documentPieces);
  let root: Element | null;
  try {
    root = new DOMParser({ onError: () => undefined }).parseFromString(xml, 'text/xml').documentElement as Element | null;
  } catch {
    root = null;
  }
  if (!root || root.namespaceURI !== PKG || root.localName !== 'package') throw new FormatError('What Word gave isn’t a flat Word document (pkg:package), so it can’t be checked.');
  const out = new Map<string, string>();
  const serializer = new XMLSerializer();
  for (const part of Array.from(root.getElementsByTagNameNS(PKG, 'part'))) {
    const name = (part.getAttributeNS(PKG, 'name') ?? '').replace(/^\//, '');
    const data = Array.from(part.childNodes).find((n): n is Element => n.nodeType === 1 && (n as Element).namespaceURI === PKG && (n as Element).localName === 'xmlData');
    const content = data && Array.from(data.childNodes).find((n): n is Element => n.nodeType === 1);
    if (name && content) out.set(name, serializer.serializeToString(content));
  }
  return out;
}

/** The parts the reader below uses. */
const READ = ['word/document.xml', 'word/styles.xml', 'word/numbering.xml', 'word/_rels/document.xml.rels', 'word/theme/theme1.xml', 'word/settings.xml'];
/** And the other text, under the names Word gives it. */
const read = (name: string) => READ.includes(name) || /^word\/(header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/.test(name);

/** The package Draftsman's Word reader works on, from a flat OPC document. */
export function packageFromFlatOpc(xml: string): DocxPackage {
  const cut = cutParts(xml, read);
  // The names of these are in the relationships. Under one not looked for above, all parts are read to find it.
  const named = (parts: Map<string, string> | null) => {
    const relsXml = parts?.get('word/_rels/document.xml.rels');
    return { theme: themePart(relsXml), others: otherPartNames(readRels(relsXml)) };
  };
  const { theme, others } = named(cut);
  const parts = cut?.get('word/document.xml') && [theme, ...others].every(read) ? cut : flatOpcParts(xml);
  const documentXml = parts.get('word/document.xml');
  if (documentXml === undefined) throw new FormatError('What Word gave has no document part, so it can’t be checked.');
  return packageFromParts({
    documentXml,
    themeXml: parts.get(named(parts).theme),
    otherXml: new Map(named(parts).others.flatMap((name) => (parts.has(name) ? [[name, parts.get(name)!] as const] : []))),
    settingsXml: parts.get('word/settings.xml'),
    stylesXml: parts.get('word/styles.xml'),
    numberingXml: parts.get('word/numbering.xml'),
    relsXml: parts.get('word/_rels/document.xml.rels'),
  });
}

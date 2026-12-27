// Word's "flat OPC": a whole document as one XML file, each part of the
// .docx a <pkg:part> in it. It is what Word's add-in API gives for
// body.getOoxml(), so the side panel can read the document with the same code
// that reads a .docx. Runs in a browser: it imports nothing from Node.

import { DOMParser, XMLSerializer, type Element } from '@xmldom/xmldom';

import { packageFromParts, type DocxPackage } from './docx.js';
import { FormatError } from './types.js';

export const PKG = 'http://schemas.microsoft.com/office/2006/xmlPackage';

/** Each XML part of a flat OPC document, by its name without the leading slash, as text. Binary parts, such as pictures, are left out. */
export function flatOpcParts(xml: string): Map<string, string> {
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

/** The package Draftsman's Word reader works on, from a flat OPC document. */
export function packageFromFlatOpc(xml: string): DocxPackage {
  const parts = flatOpcParts(xml);
  const documentXml = parts.get('word/document.xml');
  if (documentXml === undefined) throw new FormatError('What Word gave has no document part, so it can’t be checked.');
  return packageFromParts({
    documentXml,
    stylesXml: parts.get('word/styles.xml'),
    numberingXml: parts.get('word/numbering.xml'),
    relsXml: parts.get('word/_rels/document.xml.rels'),
  });
}

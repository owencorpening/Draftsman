// The mailbox (docs/mailbox.md) kept inside a Word file, as a custom XML part,
// where the Word side panel reads it through Office.js. The part is
// customXml/itemN.xml: one element, <mailbox> in MAILBOX_NS, holding the
// mailbox's JSON as text. Word keeps custom XML parts when it saves, and shows
// nothing of them on the page.
//
// Only the mailbox's own parts are added or changed: every other part of the
// zip keeps its bytes.

import { randomUUID } from 'node:crypto';

import { XMLSerializer, type Document } from '@xmldom/xmldom';
import type JSZip from 'jszip';

import { mailboxFromXml, mailboxXml, MAILBOX_NS } from '../mailbox-part.js';
import type { Mailbox, MailboxProblem } from '../mailbox.js';
import { elements, parseXml, PR } from './docx.js';
import { readText } from './safe-docx.js';

/** The namespace the panel asks Office.js for: customXmlParts.getByNamespaceAsync(MAILBOX_NS). */
export { MAILBOX_NS, mailboxXml };

const CUSTOM_XML_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml';
const PROPS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXmlProps';
const PROPS_TYPE = 'application/vnd.openxmlformats-officedocument.customXmlProperties+xml';
const TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';

const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export type StoredMailbox =
  /** No mailbox in the file yet. */
  | { found: false }
  | { found: true; part: string; mailbox: Mailbox }
  /** A part that is a mailbox but can't be read: a newer version, or damaged. */
  | { found: true; part: string; problems: MailboxProblem[] };

/** The mailbox part's XML. */

const ITEM = /^customXml\/item(\d+)\.xml$/;

/** The mailbox in a Word file's zip, if there is one. */
export async function readStoredMailbox(zip: JSZip): Promise<StoredMailbox> {
  for (const name of Object.keys(zip.files).filter((n) => ITEM.test(n)).sort()) {
    const checked = mailboxFromXml((await readText(zip, name))!);
    if (!checked) continue;
    return checked.ok ? { found: true, part: name, mailbox: checked.mailbox } : { found: true, part: name, problems: checked.problems };
  }
  return { found: false };
}

function serialize(doc: Document, original: string): string {
  const s = new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^>]*\?>\s*/, '');
  const declaration = /^<\?xml[^>]*\?>\s*/.exec(original)?.[0] ?? DECLARATION;
  return declaration + s;
}

/**
 * Puts the mailbox in the zip: over the part it was read from, or as a new
 * part with its properties, relationships and content type. `documentRels` is
 * the document's relationships part (DocxPackage.parts.rels).
 */
export async function putMailbox(zip: JSZip, mailbox: Mailbox, existing: string | undefined, documentRels = 'word/_rels/document.xml.rels'): Promise<string> {
  return putPart(zip, MAILBOX_NS, mailboxXml(mailbox), existing, documentRels);
}

/** The custom XML part whose root is in `ns`, if the zip has one. */
export async function findPart(zip: JSZip, ns: string): Promise<string | undefined> {
  for (const name of Object.keys(zip.files).filter((n) => ITEM.test(n)).sort()) {
    const head = (await readText(zip, name))!.slice(0, 400);
    if (head.includes(`xmlns="${ns}"`)) return name;
  }
  return undefined;
}

/**
 * Puts a custom XML part whose root is in `ns` in the zip: over `existing`,
 * or as a new part with its properties, relationships and content type, named
 * in `documentRels`, the document's relationships part.
 */
export async function putPart(zip: JSZip, ns: string, xml: string, existing: string | undefined, documentRels = 'word/_rels/document.xml.rels'): Promise<string> {
  if (existing) {
    zip.file(existing, xml);
    return existing;
  }
  const taken = Object.keys(zip.files)
    .map((n) => /^customXml\/item(?:Props)?(\d+)\.xml$/.exec(n)?.[1])
    .filter((n): n is string => !!n)
    .map(Number);
  const n = Math.max(0, ...taken) + 1;
  const item = `customXml/item${n}.xml`;
  const props = `itemProps${n}.xml`;
  zip.file(item, xml);
  zip.file(
    `customXml/${props}`,
    `${DECLARATION}<ds:datastoreItem ds:itemID="{${randomUUID().toUpperCase()}}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"><ds:schemaRefs><ds:schemaRef ds:uri="${ns}"/></ds:schemaRefs></ds:datastoreItem>`,
  );
  zip.file(
    `customXml/_rels/item${n}.xml.rels`,
    `${DECLARATION}<Relationships xmlns="${PR}"><Relationship Id="rId1" Type="${PROPS_REL}" Target="${props}"/></Relationships>`,
  );

  // The document points at the item, as Word's own custom XML parts are found.
  const relsText = (await readText(zip, documentRels)) ?? `${DECLARATION}<Relationships xmlns="${PR}"></Relationships>`;
  const rels = parseXml(relsText, 'document.xml.rels');
  const relsRoot = rels.documentElement!;
  const ids = new Set(elements(relsRoot).map((r) => r.getAttribute('Id')));
  let id = 1;
  while (ids.has(`rId${id}`)) id++;
  const rel = rels.createElementNS(PR, 'Relationship');
  rel.setAttribute('Id', `rId${id}`);
  rel.setAttribute('Type', CUSTOM_XML_REL);
  rel.setAttribute('Target', `../${item}`);
  relsRoot.appendChild(rel);
  zip.file(documentRels, serialize(rels, relsText));

  // The properties part needs its content type; .xml parts are application/xml by default.
  const typesText = (await readText(zip, '[Content_Types].xml')) ?? '';
  const types = parseXml(typesText, '[Content_Types].xml');
  const typesRoot = types.documentElement!;
  const has = (local: string, attr: string, value: string) => elements(typesRoot).some((e) => e.localName === local && e.getAttribute(attr)?.toLowerCase() === value.toLowerCase());
  if (!has('Default', 'Extension', 'xml')) {
    const d = types.createElementNS(TYPES_NS, 'Default');
    d.setAttribute('Extension', 'xml');
    d.setAttribute('ContentType', 'application/xml');
    typesRoot.insertBefore(d, typesRoot.firstChild);
  }
  const o = types.createElementNS(TYPES_NS, 'Override');
  o.setAttribute('PartName', `/customXml/${props}`);
  o.setAttribute('ContentType', PROPS_TYPE);
  typesRoot.appendChild(o);
  zip.file('[Content_Types].xml', serialize(types, typesText));
  return item;
}

// The mailbox as the XML a document keeps it in: one <mailbox> element in
// Draftsman's namespace, holding the mailbox as JSON (docs/mailbox.md). Word
// keeps it as a custom XML part; the side panel reads and writes the same
// text through Word's add-in API. Runs in a browser: no Node imports.

import { DOMParser, type Element } from '@xmldom/xmldom';

import { checkXml } from './formats/safe-docx.js';
import { checkMailbox, type Mailbox, type MailboxCheck } from './mailbox.js';

export const MAILBOX_NS = 'urn:draftsman:mailbox';

const DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The mailbox as the text of its part. */
export function mailboxXml(mailbox: Mailbox): string {
  return `${DECLARATION}<mailbox xmlns="${MAILBOX_NS}">${escape(JSON.stringify(mailbox, null, 2))}</mailbox>`;
}

/** The mailbox in a part's text: null when the part isn't a mailbox at all, else what checkMailbox says of it. */
export function mailboxFromXml(xml: string): MailboxCheck | null {
  if (!xml.includes(MAILBOX_NS)) return null; // not worth reading
  let root: Element | null;
  try {
    checkXml(xml, 'side panel notes');
    root = new DOMParser({ onError: () => undefined }).parseFromString(xml, 'text/xml').documentElement as Element | null;
  } catch {
    return null; // someone else's broken part is no mailbox
  }
  if (root?.namespaceURI !== MAILBOX_NS || root.localName !== 'mailbox') return null;
  return checkMailbox(root.textContent ?? '');
}

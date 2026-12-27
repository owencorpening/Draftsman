// The Word side panel's page: wires Office.js to the panel's core and draws
// the metrics strip and the findings list. Built into
// panels/word/out/taskpane.js by scripts/build-word-panel.ts. Everything that
// can be tested without Word lives in panel.ts, places.ts and strip.ts.

import { MAILBOX_NS } from '../../mailbox-part.js';
import type { MailboxFinding } from '../../mailbox.js';
import { checkOpenDocument, jumpTo, officeHost, openFindings, readMailbox, skipFinding, type CustomXmlParts, type OfficeGlobals, type PanelState, type WordHost } from './panel.js';

declare const Office: { onReady(callback: (info: { host: unknown }) => void): void; context: { document: { customXmlParts: CustomXmlParts } } };
declare const Word: OfficeGlobals['word'];

const el = <K extends keyof HTMLElementTagNameMap>(page: Document, tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] => {
  const e = page.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (className) e.className = className;
  return e;
};

/** Draws the strip. Text only: nothing from the document is read as HTML. */
export function drawStrip(page: Document, state: PanelState): void {
  page.getElementById('strip')!.replaceChildren(
    ...state.strip.map((item) => {
      const li = el(page, 'li', undefined, item.tone);
      li.title = item.note;
      li.append(el(page, 'span', item.label, 'label'), el(page, 'span', item.value, 'value'));
      return li;
    }),
  );
  page.getElementById('status')!.textContent = 'Checked just now.';
}

/** Draws the open findings, each with Jump and Skip. */
export function drawFindings(page: Document, host: WordHost, findings: MailboxFinding[], redraw: () => Promise<void>): void {
  page.getElementById('findings')!.replaceChildren(
    ...findings.map((f) => {
      const li = el(page, 'li');
      li.append(el(page, 'span', f.message));
      const actions = el(page, 'span', undefined, 'actions');
      const jump = el(page, 'button', 'Jump');
      jump.type = 'button';
      jump.setAttribute('aria-label', `Jump to: ${f.message}`);
      jump.addEventListener('click', () => {
        void jumpTo(host, f).then((place) => {
          li.querySelector('.lost')?.remove();
          if (!place.found) li.append(el(page, 'span', 'The text has changed since the check. Ask your AI to check the document again.', 'lost'));
        });
      });
      const skip = el(page, 'button', 'Skip');
      skip.type = 'button';
      skip.setAttribute('aria-label', `Skip: ${f.message}`);
      skip.addEventListener('click', () => void skipFinding(host, f.id).then(redraw));
      actions.append(jump, skip);
      li.append(actions);
      return li;
    }),
  );
}

async function refresh(host: WordHost): Promise<void> {
  const status = document.getElementById('status')!;
  const listStatus = document.getElementById('list-status')!;
  status.textContent = 'Reading the document…';
  try {
    drawStrip(document, await checkOpenDocument(host));
  } catch (e) {
    status.textContent = `The document couldn’t be checked: ${(e as Error).message}`;
  }
  const state = await readMailbox(host).catch(() => ({ kind: 'none' as const }));
  const findings = state.kind === 'ok' ? openFindings(state.mailbox) : [];
  drawFindings(document, host, findings, () => refresh(host));
  listStatus.textContent =
    state.kind === 'none'
      ? 'Ask your AI to check this document with Draftsman. Its list shows here.'
      : state.kind === 'unreadable'
        ? 'This list was written by a newer Draftsman. Update the panel to read it.'
        : findings.length
          ? `${findings.length} ${findings.length === 1 ? 'thing' : 'things'} from your AI’s last check.`
          : 'Nothing open from your AI’s last check.';
}

Office.onReady(() => {
  const host = officeHost({ word: Word, customXmlParts: Office.context.document.customXmlParts, namespace: MAILBOX_NS });
  document.getElementById('refresh')!.addEventListener('click', () => void refresh(host));
  void refresh(host);
});

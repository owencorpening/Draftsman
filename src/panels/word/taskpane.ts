// The Word side panel's page: wires Office.js to the panel's core and draws
// the metrics strip and the findings list. Built into
// panels/word/out/taskpane.js by scripts/build-word-panel.ts. Everything that
// can be tested without Word lives in panel.ts, places.ts and strip.ts.

import { MAILBOX_NS } from '../../mailbox-part.js';
import { enterPackKey, features, PACK_WHY, storedPack, type Features } from './pack.js';
import { describeChange, type BrandChange } from '../../brand.js';
import type { AltTextDraft, BrandCorrection, MailboxFinding } from '../../mailbox.js';
import { applyFinding, checkOpenDocument, decideAltText, decideCorrection, documentBrand, pendingCorrections, jumpTo, officeHost, openFindings, pendingDrafts, readMailbox, skipFinding, type AltTextDecision, type DecisionResult, type CustomXmlParts, type OfficeGlobals, type PanelState, type WordHost } from './panel.js';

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
export function drawFindings(page: Document, host: WordHost, findings: MailboxFinding[], redraw: () => Promise<void>, can: Features = features(false)): void {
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
      actions.append(jump);
      if (can.apply && f.fix && f.location.type === 'text') {
        const apply = el(page, 'button', 'Apply');
        apply.type = 'button';
        apply.setAttribute('aria-label', `Apply the fix: ${f.message}`);
        apply.addEventListener('click', () => {
          void applyFinding(host, f.id).then((r) => {
            li.querySelector('.lost')?.remove();
            if (r.done) void redraw();
            else li.append(el(page, 'span', r.why === 'changed' ? 'This place has changed since the check, so it was left alone. Ask your AI to check again.' : 'The text has changed since the check. Ask your AI to check the document again.', 'lost'));
          });
        });
        actions.append(apply);
      }
      actions.append(skip);
      li.append(actions);
      return li;
    }),
  );
}

const WHY: Record<Exclude<DecisionResult, { done: true }>['why'], string> = {
  'no-draft': 'This draft is no longer in the document. Check again.',
  lost: 'The picture can’t be found, or there are two with the same id. Set its alt text in Word: right-click it, then View Alt Text.',
  floating: 'This picture floats beside the text, and Word’s add-in API can’t reach it. Set its alt text in Word: right-click it, then View Alt Text.',
  empty: 'Alt text can’t be empty. For a picture that needs none, choose Decorative.',
};

/** Draws the alt text drafts waiting for the person: the draft to edit, Approve, Reject and Decorative. */
export function drawDrafts(page: Document, host: WordHost, drafts: AltTextDraft[], redraw: () => Promise<void>): void {
  const status = page.getElementById('alt-status')!;
  page.getElementById('drafts')!.replaceChildren(
    ...drafts.map((d) => {
      const li = el(page, 'li');
      const box = el(page, 'textarea');
      box.value = d.text;
      box.setAttribute('aria-label', `Alt text for picture ${d.picture}`);
      const decide = (decision: () => AltTextDecision, done: string) => () =>
        void decideAltText(host, d.picture, decision()).then((r) => {
          status.textContent = r.done ? done : WHY[r.why];
          if (r.done) void redraw();
        });
      const button = (label: string, onClick: () => void) => {
        const b = el(page, 'button', label);
        b.type = 'button';
        b.addEventListener('click', onClick);
        return b;
      };
      const actions = el(page, 'span', undefined, 'actions');
      actions.append(
        button('Approve', decide(() => (box.value.trim() === d.text.trim() ? { kind: 'approve' } : { kind: 'edit', text: box.value }), 'The alt text is in the picture.')),
        button('Reject', decide(() => ({ kind: 'reject' }), 'Rejected. Your AI can draft another.')),
        button('Decorative', decide(() => ({ kind: 'decorative' }), 'Noted. Also tick Mark as decorative in Word: right-click the picture, then View Alt Text.')),
      );
      li.append(box, actions);
      return li;
    }),
  );
}

const SCOPE = { brand: 'for every document', document: 'for this document', 'document-kind': 'for documents like this one' } as const;

/** Draws the brand corrections waiting for a yes or no: "Save this to the brand?" */
export function drawCorrections(page: Document, host: WordHost, corrections: BrandCorrection[], redraw: () => Promise<void>): void {
  page.getElementById('corrections')!.replaceChildren(
    ...corrections.map((c) => {
      const li = el(page, 'li');
      li.append(el(page, 'span', `Save ${describeChange(c.change as BrandChange)} ${SCOPE[c.scope]}?`));
      const actions = el(page, 'span', undefined, 'actions');
      for (const [label, yes] of [['Save', true], ['Don’t save', false]] as const) {
        const b = el(page, 'button', label);
        b.type = 'button';
        b.addEventListener('click', () => void decideCorrection(host, c.id, yes).then(redraw));
        actions.append(b);
      }
      li.append(actions);
      return li;
    }),
  );
  page.getElementById('corrections-section')!.hidden = corrections.length === 0;
}

let can = features(false);

async function refresh(host: WordHost): Promise<void> {
  const status = document.getElementById('status')!;
  const listStatus = document.getElementById('list-status')!;
  status.textContent = 'Reading the document…';
  try {
    drawStrip(document, await checkOpenDocument(host, await documentBrand(host)));
  } catch (e) {
    status.textContent = `The document couldn’t be checked: ${(e as Error).message}`;
  }
  const state = await readMailbox(host).catch(() => ({ kind: 'none' as const }));
  const findings = state.kind === 'ok' ? openFindings(state.mailbox) : [];
  drawFindings(document, host, findings, () => refresh(host), can);
  drawCorrections(document, host, can.brand && state.kind === 'ok' ? pendingCorrections(state.mailbox) : [], () => refresh(host));
  const drafts = can.altText && state.kind === 'ok' ? pendingDrafts(state.mailbox) : [];
  drawDrafts(document, host, drafts, () => refresh(host));
  // A message from a decision just made stays; otherwise say why the list is empty.
  const altStatus = document.getElementById('alt-status')!;
  if (!can.altText) altStatus.textContent = 'Approving alt text, Apply and brand corrections come with the Accessibility and Brand Pack.';
  else if (!drafts.length && !altStatus.textContent) altStatus.textContent = 'No drafts waiting. Your AI can draft alt text with Draftsman.';
  document.getElementById('pack-section')!.hidden = can.apply;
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
  const packStatus = document.getElementById('pack-status')!;
  document.getElementById('pack-form')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('pack-key') as HTMLInputElement;
    void enterPackKey(localStorage, input.value).then((r) => {
      packStatus.textContent = r.ok ? `Unlocked for ${r.license.seats} ${r.license.seats === 1 ? 'seat' : 'seats'}.` : PACK_WHY[r.why];
      if (r.ok) {
        can = features(true);
        document.getElementById('alt-status')!.textContent = ''; // it said the pack was needed
        input.value = '';
        void refresh(host);
      }
    });
  });
  void storedPack(localStorage).then((r) => {
    can = features(r.ok);
    void refresh(host);
  });
});

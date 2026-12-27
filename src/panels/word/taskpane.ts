// The Word side panel's page: wires Office.js to the panel's core and draws the
// metrics strip. Built into panels/word/out/taskpane.js by
// scripts/build-word-panel.ts. Everything that can be tested without Word
// lives in panel.ts and strip.ts.

import { checkOpenDocument, officeHost, type PanelState } from './panel.js';

declare const Office: { onReady(callback: (info: { host: unknown }) => void): void };
declare const Word: Parameters<typeof officeHost>[0];

/** Draws the strip into the page. Text only: nothing from the document is read as HTML. */
export function drawStrip(page: Document, state: PanelState): void {
  const list = page.getElementById('strip')!;
  list.replaceChildren(
    ...state.strip.map((item) => {
      const li = page.createElement('li');
      li.className = item.tone;
      li.title = item.note;
      const label = page.createElement('span');
      label.className = 'label';
      label.textContent = item.label;
      const value = page.createElement('span');
      value.className = 'value';
      value.textContent = item.value;
      li.append(label, value);
      return li;
    }),
  );
  const open = state.findings.length;
  page.getElementById('status')!.textContent = open ? `${open} ${open === 1 ? 'thing needs' : 'things need'} a look. Ask your AI to go through them with Draftsman.` : 'Nothing to fix that Draftsman can check.';
}

async function refresh(): Promise<void> {
  const status = document.getElementById('status')!;
  status.textContent = 'Reading the document…';
  try {
    drawStrip(document, await checkOpenDocument(officeHost(Word)));
  } catch (e) {
    status.textContent = `The document couldn’t be checked: ${(e as Error).message}`;
  }
}

Office.onReady(() => {
  document.getElementById('refresh')!.addEventListener('click', () => void refresh());
  void refresh();
});

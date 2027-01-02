// The Word side panel's page: wires Office.js to the panel's core and draws
// the metrics strip and the findings list. Built into
// panels/word/out/taskpane.js by scripts/build-word-panel.ts. Everything that
// can be tested without Word lives in panel.ts, places.ts and strip.ts.

import { MAILBOX_NS } from '../../mailbox-part.js';
import { darkTheme, type OfficeTheme } from './theme.js';
import { enterPackKey, features, PACK_WHY, storedPack, type Features } from './pack.js';
import { describeChange, type BrandChange } from '../../brand.js';
import type { AltTextDraft, BrandCorrection, MailboxFinding } from '../../mailbox.js';
import { applyFinding, checkOpenDocument, decideAltText, decideCorrection, documentBrand, pendingCorrections, jumpTo, officeHost, openFindings, pendingDrafts, readMailbox, skipFinding, whatNext, type AltTextDecision, type ApplyResult, type DecisionResult, type CustomXmlParts, type MailboxState, type OfficeGlobals, type PanelState, type WordHost } from './panel.js';

declare const Office: { onReady(callback: (info: { host: unknown }) => void): void; context: { officeTheme?: OfficeTheme; document: { customXmlParts: CustomXmlParts } } };
declare const Word: OfficeGlobals['word'];

const el = <K extends keyof HTMLElementTagNameMap>(page: Document, tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] => {
  const e = page.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (className) e.className = className;
  return e;
};

/** Says something to a screen reader, without moving focus. Emptied first, so the same words twice are heard twice. */
function say(page: Document, text: string): void {
  const region = page.getElementById('say')!;
  region.textContent = '';
  setTimeout(() => (region.textContent = text), 100);
}

/** What a decision on a list item came to. `said` is announced; with a problem the item stays, and shows it. */
type Outcome = { said: string; problem?: false } | { said: string; problem: true };
/** Draws the lists again; `changed`: the document changed too, so it is checked again. */
type Redraw = (changed: boolean) => Promise<void>;
type Lists = 'findings' | 'corrections' | 'drafts';

const STILL = 'Still working on the last thing. Try again in a moment.';

/** What the panel is doing with Word now. One thing at a time: a long document takes a while, and two at once would take longer and could cross. */
let running: Promise<void> | null = null;

async function oneAtATime(page: Document, task: () => Promise<void>): Promise<void> {
  const status = page.getElementById('status')!;
  if (running) {
    if (status.textContent !== STILL) status.dataset['was'] = status.textContent ?? '';
    status.textContent = STILL;
    say(page, STILL);
    return;
  }
  const again = page.getElementById('refresh')!;
  // Not `disabled`, which would take the focus away.
  again.setAttribute('aria-disabled', 'true');
  running = task();
  try {
    await running;
  } finally {
    running = null;
    again.removeAttribute('aria-disabled');
    if (status.textContent === STILL) status.textContent = status.dataset['was'] ?? '';
  }
}

/**
 * Runs what a button on a list item does, one at a time. Done: the lists are
 * drawn again, and focus goes to the item that took this one's place, or to
 * the list's heading when none is left. Not done, or Word threw: the item
 * stays, says why below itself, and keeps focus.
 */
async function decide(li: HTMLElement, list: Lists, action: () => Promise<Outcome>, redraw: () => Promise<void>, field?: HTMLElement): Promise<void> {
  const page = li.ownerDocument;
  await oneAtATime(page, async () => {
    clearProblem(li, field);
    const at = [...li.parentElement!.children].indexOf(li);
    const r = await action().catch((e: unknown): Outcome => ({ said: whatNext(e, 'change'), problem: true }));
    if (r.problem) {
      showProblem(li, r.said, field);
      say(page, r.said);
      return;
    }
    await redraw();
    const items = [...page.getElementById(list)!.children] as HTMLElement[];
    const section = page.getElementById(`${list}-section`);
    const heading = section?.hidden ? 'findings-title' : `${list}-title`;
    (items[Math.min(at, items.length - 1)] ?? page.getElementById(heading)!).focus();
    say(page, `${r.said} ${items.length ? `${items.length} left.` : 'None left.'}`);
  });
}

function clearProblem(li: HTMLElement, field?: HTMLElement): void {
  li.querySelector('.problem')?.remove();
  field?.removeAttribute('aria-invalid');
  field?.removeAttribute('aria-describedby');
}

function showProblem(li: HTMLElement, text: string, field?: HTMLElement): void {
  const problem = el(li.ownerDocument, 'span', text, 'problem');
  li.append(problem);
  if (!field) return;
  problem.id = `${field.id}-problem`;
  field.setAttribute('aria-describedby', problem.id);
}

/** A button whose name starts with the word on it and says what it is about. */
function button(page: Document, label: string, about: string, onClick: () => void): HTMLButtonElement {
  const b = el(page, 'button', label);
  b.type = 'button';
  b.setAttribute('aria-label', `${label}: ${about}`);
  b.addEventListener('click', onClick);
  return b;
}

/** A list item that can be given focus when the one before it goes. */
function item(page: Document): HTMLLIElement {
  const li = el(page, 'li');
  li.tabIndex = -1;
  return li;
}

const TONE = { good: 'Good', attention: 'Needs a look', neutral: '' } as const;

/** Draws the strip, and what each reading means below it. Text only: nothing from the document is read as HTML. */
export function drawStrip(page: Document, state: PanelState): void {
  page.getElementById('strip')!.replaceChildren(
    ...state.strip.map((reading) => {
      const li = el(page, 'li', undefined, reading.tone);
      li.append(el(page, 'span', reading.label, 'label'), ' ', el(page, 'span', reading.value, 'value'));
      // In words as well as in color.
      if (TONE[reading.tone]) li.append(' ', el(page, 'span', TONE[reading.tone], 'tone'));
      return li;
    }),
  );
  page.getElementById('notes-list')!.replaceChildren(...state.strip.flatMap((reading) => [el(page, 'dt', reading.label), el(page, 'dd', reading.note)]));
  page.getElementById('status')!.textContent = 'Checked just now.';
}

const GONE = 'The text has changed since the check. Ask your AI to check the document again.';
const NO_PICTURE = 'The picture can’t be found, or there are two with the same id. Ask your AI to check the document again.';
/** Where to look when the panel can't go there. */
const look = (loc: MailboxFinding['location'], part: string) => `The panel can’t jump there. Look in ${part}${loc.type === 'text' ? ` for “${[...loc.text.trim()].slice(0, 40).join('')}”` : ''}.`;
const NOT_APPLIED: Record<Exclude<ApplyResult, { done: true }>['why'], string> = {
  'no-fix': 'This is no longer open in the list. Choose Check again.',
  lost: GONE,
  changed: 'This place has changed since the check, so it was left alone. Ask your AI to check again.',
  mixed: 'This place has more than one color or font, so it was left alone. Choose Jump, and change it in Word.',
};

/** Draws the open findings, each with Jump and Skip. */
export function drawFindings(page: Document, host: WordHost, findings: MailboxFinding[], redraw: Redraw, can: Features = features(false)): void {
  page.getElementById('findings')!.replaceChildren(
    ...findings.map((f) => {
      const li = item(page);
      li.append(el(page, 'span', f.message));
      // Every picture with no alt text has the same message, so its buttons say which picture.
      // So do places with one color, such as the headings of a style: theirs say which words.
      const twice = f.location.type === 'text' && findings.filter((g) => g.message === f.message).length > 1;
      const about =
        f.location.type === 'picture'
          ? `picture ${f.location.picture}: ${f.message}`
          : twice
            ? `${f.message} In “${[...f.location.text.trim()].slice(0, 40).join('')}”${f.location.part ? '' : `, paragraph ${f.location.paragraph + 1}`}`
            : f.message;
      const actions = el(page, 'span', undefined, 'actions');
      actions.append(
        button(page, 'Jump', about, () => {
          void oneAtATime(page, async () => {
            clearProblem(li);
            const problem = await jumpTo(host, f).then(
              (place) => (place.found ? null : place.why === 'elsewhere' ? look(f.location, place.part) : f.location.type === 'picture' ? NO_PICTURE : GONE),
              (e: unknown) => whatNext(e, 'jump'),
            );
            if (problem) showProblem(li, problem);
            say(page, problem ?? 'Selected in the document.');
          });
        }),
      );
      if (can.apply && f.fix && f.location.type === 'text') {
        const apply = async (): Promise<Outcome> => {
          const r = await applyFinding(host, f.id);
          if (r.done) return { said: 'Applied.' };
          return { said: NOT_APPLIED[r.why], problem: true };
        };
        actions.append(button(page, 'Apply', about, () => void decide(li, 'findings', apply, () => redraw(true))));
      }
      const skip = async (): Promise<Outcome> => ({ said: (await skipFinding(host, f.id)) ? 'Skipped.' : 'That one was no longer in the list.' });
      actions.append(button(page, 'Skip', about, () => void decide(li, 'findings', skip, () => redraw(false))));
      li.append(actions);
      return li;
    }),
  );
}

const WHY: Record<Exclude<Exclude<DecisionResult, { done: true }>['why'], 'elsewhere'>, string> = {
  'no-draft': 'This draft is no longer in the document. Check again.',
  lost: 'The picture can’t be found, or there are two with the same id. Set its alt text in Word: right-click it, then View Alt Text.',
  floating: 'This picture floats beside the text, and Word’s add-in API can’t reach it. Set its alt text in Word: right-click it, then View Alt Text.',
  'by-hand': 'The panel can’t put alt text in a group, a drawn shape, ink or a picture in an old Word format, or in a picture in the same paragraph as one. Copy the draft, then right-click the picture in Word and choose View Alt Text.',
  empty: 'Alt text can’t be empty. For a picture that needs none, choose Decorative.',
};

/** Draws the alt text drafts waiting for the person: the draft to edit, Approve, Reject and Decorative. */
export function drawDrafts(page: Document, host: WordHost, drafts: AltTextDraft[], redraw: Redraw): void {
  const status = page.getElementById('alt-status')!;
  const list = page.getElementById('drafts')!;
  // Words typed into another draft and not approved yet stay when the list is drawn again.
  const typed = new Map([...list.querySelectorAll('textarea')].filter((b) => b.value !== b.defaultValue).map((b) => [`${b.dataset['picture']} ${b.defaultValue}`, b.value]));
  list.replaceChildren(
    ...drafts.map((d, i) => {
      const li = item(page);
      const box = el(page, 'textarea');
      box.id = `draft-${i}`;
      box.dataset['picture'] = d.picture;
      box.defaultValue = d.text;
      box.value = typed.get(`${d.picture} ${d.text}`) ?? d.text;
      const about = `Alt text for picture ${d.picture}`;
      const label = el(page, 'label', about);
      label.htmlFor = box.id;
      const act = (name: string, decision: () => AltTextDecision, done: string) =>
        button(page, name, about, () => {
          const action = async (): Promise<Outcome> => {
            const r = await decideAltText(host, d.picture, decision());
            if (!r.done) {
              if (r.why === 'empty') {
                box.setAttribute('aria-invalid', 'true');
                box.focus();
              }
              return { said: r.why === 'elsewhere' ? `The panel can’t reach this picture, which is in ${r.part}. Set its alt text in Word: right-click it, then View Alt Text.` : WHY[r.why], problem: true };
            }
            status.textContent = done;
            return { said: done };
          };
          void decide(li, 'drafts', action, () => redraw(name === 'Approve'), box);
        });
      const actions = el(page, 'span', undefined, 'actions');
      actions.append(
        act('Approve', () => (box.value.trim() === d.text.trim() ? { kind: 'approve' } : { kind: 'edit', text: box.value }), 'The alt text is in the picture.'),
        act('Reject', () => ({ kind: 'reject' }), 'Rejected. Your AI can draft another.'),
        act('Decorative', () => ({ kind: 'decorative' }), 'Noted. Also tick Mark as decorative in Word: right-click the picture, then View Alt Text.'),
      );
      li.append(label, box, actions);
      return li;
    }),
  );
}

const SCOPE = { brand: 'for every document', document: 'for this document', 'document-kind': 'for documents like this one' } as const;

/** Draws the brand corrections waiting for a yes or no: "Save this to the brand?" */
export function drawCorrections(page: Document, host: WordHost, corrections: BrandCorrection[], redraw: Redraw): void {
  page.getElementById('corrections')!.replaceChildren(
    ...corrections.map((c) => {
      const li = item(page);
      const what = `${describeChange(c.change as BrandChange)} ${SCOPE[c.scope]}`;
      li.append(el(page, 'span', `Save ${what}?`));
      const actions = el(page, 'span', undefined, 'actions');
      for (const [label, yes] of [['Save', true], ['Don’t save', false]] as const) {
        const answer = async (): Promise<Outcome> => ({
          said: !(await decideCorrection(host, c.id, yes)) ? 'That one was no longer in the list.' : yes ? 'Saved at your AI’s next check.' : 'Not saved.',
        });
        actions.append(button(page, label, what, () => void decide(li, 'corrections', answer, () => redraw(false))));
      }
      li.append(actions);
      return li;
    }),
  );
  page.getElementById('corrections-section')!.hidden = corrections.length === 0;
}

let can = features(false);

/** Checks the document and draws everything again. Returns what a screen reader should hear about it. */
async function refresh(host: WordHost): Promise<string> {
  const status = document.getElementById('status')!;
  let heard: string;
  status.textContent = 'Reading the document…';
  try {
    let brandProblem = '';
    const brand = await documentBrand(host).catch(() => void (brandProblem = ' The brand couldn’t be read from the document, so colors, fonts and spacing weren’t compared. Choose Check again.'));
    const checked = await checkOpenDocument(host, brand ?? undefined);
    drawStrip(document, checked);
    status.textContent += brandProblem;
    const look = checked.strip.filter((r) => r.tone === 'attention').map((r) => r.label);
    heard = (look.length ? `Checked. ${look.join(', ')}: needs a look.` : 'Checked. No reading needs a look.') + brandProblem;
  } catch (e) {
    heard = status.textContent = whatNext(e, 'check');
  }
  return `${heard} ${await refreshLists(host)}`;
}

/** Reads the mailbox and draws the lists. Returns the line above the findings. */
async function refreshLists(host: WordHost): Promise<string> {
  const listStatus = document.getElementById('list-status')!;
  let state: MailboxState;
  try {
    state = await readMailbox(host);
  } catch (e) {
    // The lists stay as they were.
    return (listStatus.textContent = whatNext(e, 'list'));
  }
  const redraw: Redraw = async (changed) => void (await (changed ? refresh(host) : refreshLists(host)));
  const findings = state.kind === 'ok' ? openFindings(state.mailbox) : [];
  drawFindings(document, host, findings, redraw, can);
  drawCorrections(document, host, can.brand && state.kind === 'ok' ? pendingCorrections(state.mailbox) : [], redraw);
  const drafts = can.altText && state.kind === 'ok' ? pendingDrafts(state.mailbox) : [];
  drawDrafts(document, host, drafts, redraw);
  // A message from a decision just made stays; otherwise say why the list is empty.
  const altStatus = document.getElementById('alt-status')!;
  if (!can.altText) altStatus.textContent = 'Approving alt text, Apply and brand corrections come with the Accessibility and Brand Pack.';
  else if (!drafts.length && !altStatus.textContent) altStatus.textContent = 'No drafts waiting. Your AI can draft alt text with Draftsman.';
  listStatus.textContent =
    state.kind === 'none'
      ? 'Ask your AI to check this document with Draftsman. Its list shows here.'
      : state.kind === 'unreadable'
        ? 'This list was written by a newer Draftsman. Update the panel to read it.'
        : findings.length
          ? `${findings.length} ${findings.length === 1 ? 'thing' : 'things'} from your AI’s last check.`
          : 'Nothing open from your AI’s last check.';
  return listStatus.textContent;
}

function start(): void {
  const host = officeHost({ word: Word, customXmlParts: Office.context.document.customXmlParts, namespace: MAILBOX_NS });
  // Word has no event for a changed theme, so it is read again whenever the panel gets focus.
  const theme = () => void (document.documentElement.dataset['theme'] = darkTheme(Office.context.officeTheme) ? 'dark' : 'light');
  theme();
  addEventListener('focus', theme);
  const check = () => oneAtATime(document, async () => say(document, await refresh(host)));
  document.getElementById('refresh')!.addEventListener('click', () => {
    theme();
    if (!running) document.getElementById('alt-status')!.textContent = '';
    void check();
  });
  const packStatus = document.getElementById('pack-status')!;
  const input = document.getElementById('pack-key') as HTMLInputElement;
  document.getElementById('pack-form')!.addEventListener('submit', (e) => {
    e.preventDefault();
    void enterKey(input.value).then(async (r) => {
      if (!r) {
        say(document, (packStatus.textContent = 'The key couldn’t be kept: this copy of Word doesn’t let the panel store anything. Allow cookies and site data for the panel, then unlock again.'));
        return;
      }
      packStatus.textContent = r.ok ? `Unlocked for ${r.license.seats} ${r.license.seats === 1 ? 'seat' : 'seats'}.` : PACK_WHY[r.why];
      if (r.ok) {
        can = features(true);
        document.getElementById('alt-status')!.textContent = ''; // it said the pack was needed
        input.value = '';
        input.removeAttribute('aria-invalid');
        // The form goes and the heading stays, with the message under it.
        document.getElementById('pack-offer')!.hidden = true;
        document.getElementById('pack-title')!.focus();
        while (running) await running.catch(() => undefined);
        await oneAtATime(document, async () => void (await refresh(host)));
      } else {
        input.setAttribute('aria-invalid', 'true');
        input.focus();
      }
      say(document, packStatus.textContent);
    });
  });
  void unlocked().then((ok) => {
    can = features(ok);
    document.getElementById('pack-section')!.hidden = ok;
    void check();
  });
}

/** In functions of their own: where storage is blocked, naming localStorage throws. */
const unlocked = async () => {
  try {
    return (await storedPack(localStorage)).ok;
  } catch {
    return false;
  }
};
const enterKey = async (key: string) => {
  try {
    return await enterPackKey(localStorage, key);
  } catch {
    return null;
  }
};

/** When the panel can't start at all. */
function cannot(why: string): void {
  document.getElementById('status')!.textContent = why;
  say(document, why);
}

if (typeof Office === 'undefined') cannot('Word’s add-in library didn’t load, so the document can’t be read. Check your internet connection, then close this panel and open it again.');
else
  Office.onReady(() => {
    if (typeof Word === 'undefined') cannot('This panel works inside Word. Open a document in Word, then choose Check document on the Home tab.');
    else start();
  });

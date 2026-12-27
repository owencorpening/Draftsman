// What the Word side panel does with the open document, apart from drawing it.
// The task pane gives a WordHost; tests give a stand-in. Nothing here touches
// Office or the page.

import { checkDocument, documentParagraphs, type BrandProfile, type DocumentModel, type Metrics, type Picture } from '../../document-checks.js';
import { docxModel } from '../../formats/docx-model.js';
import { packageFromFlatOpc } from '../../formats/flat-opc.js';
import { BRAND_NS, brandFromXml, checksProfile, describeChange, type BrandChange } from '../../brand.js';
import { mailboxFromXml, mailboxXml } from '../../mailbox-part.js';
import type { Fix, Mailbox, MailboxFinding, MailboxProblem } from '../../mailbox.js';
import { findPicture, findText, type Place } from './places.js';
import { metricsStrip, type StripItem } from './strip.js';

/** The little of Word's add-in API the panel uses. */
export interface WordHost {
  /** The document's body as a flat Word document (Word.Body.getOoxml). */
  bodyOoxml(): Promise<string>;
  /** Each paragraph's text, in order (Word.Body.paragraphs). */
  paragraphTexts(): Promise<string[]>;
  /** Selects the `occurrence`-th match of `text` in a paragraph, or the whole paragraph(s) when the text is too long to search for. */
  selectText(paragraph: number, text: string, occurrence: number, paragraphs: number): Promise<void>;
  /** Selects a whole paragraph. */
  selectParagraph(paragraph: number): Promise<void>;
  /** The text of the mailbox's custom XML part, or null when the document has none. */
  readMailbox(): Promise<string | null>;
  /** The text of the brand's custom XML part, which sync_panel keeps in the file, or null. */
  readBrand(): Promise<string | null>;
  /** Writes the mailbox's part, in place of the one there. */
  writeMailbox(xml: string): Promise<void>;
  /**
   * Sets the alt text of the `index`-th picture in a paragraph. `pictures` is
   * how many the paragraph should have: when Word counts another number (a
   * picture that floats beside the text isn't in its list), it changes nothing
   * and says so.
   */
  setAltText(paragraph: number, index: number, pictures: number, text: string): Promise<boolean>;
  /**
   * Makes a finding's fix at its place: the `occurrence`-th match of `text` in
   * a paragraph, or whole paragraphs when the text is too long to search for
   * or covers several. Checks first that the place still has the fix's `from`
   * value, in every paragraph it covers; if not, changes nothing and says so.
   */
  applyFix(paragraph: number, text: string, occurrence: number, paragraphs: number, fix: Fix): Promise<boolean>;
}

export interface PanelState {
  metrics: Metrics;
  findings: MailboxFinding[];
  strip: StripItem[];
}

const NO_BRAND: BrandProfile = { palette: [], fonts: [], spacing: {} };

async function model(host: WordHost): Promise<DocumentModel> {
  return docxModel(packageFromFlatOpc(await host.bodyOoxml()));
}

/** Reads the open document and checks it. Without a brand profile, colors, fonts and spacing aren't compared. */
export async function checkOpenDocument(host: WordHost, brand?: BrandProfile): Promise<PanelState> {
  const { metrics, findings } = checkDocument(await model(host), brand ?? NO_BRAND);
  const compared = !!brand && (brand.palette.length > 0 || brand.fonts.length > 0 || Object.keys(brand.spacing).length > 0);
  return { metrics, findings, strip: metricsStrip(metrics, compared) };
}

/** The brand profile sync_panel left in the document, for the checks; undefined when there is none. */
export async function documentBrand(host: WordHost): Promise<BrandProfile | undefined> {
  const xml = await host.readBrand().catch(() => null);
  const brand = xml === null ? null : brandFromXml(xml);
  return brand ? checksProfile(brand) : undefined;
}

/** The brand corrections waiting for the person: "Save this to the brand?" */
export const pendingCorrections = (mailbox: Mailbox) => mailbox.corrections.filter((c) => c.status === 'pending');

/** The person's yes or no to a correction. A yes is saved to the brand by the next sync_panel; the panel only records it. */
export async function decideCorrection(host: WordHost, id: string, yes: boolean, now: Date = new Date()): Promise<Mailbox | null> {
  const state = await readMailbox(host);
  if (state.kind !== 'ok') return null;
  const c = state.mailbox.corrections.find((x) => x.id === id && x.status === 'pending');
  if (!c) return null;
  const what = describeChange(c.change as BrandChange);
  const mailbox: Mailbox = {
    ...state.mailbox,
    corrections: state.mailbox.corrections.map((x) => (x.id === id ? { ...x, status: yes ? ('approved' as const) : ('rejected' as const) } : x)),
    log: [...state.mailbox.log, { who: 'panel' as const, what: yes ? `Said yes to saving ${what} to the brand.` : `Said no to saving ${what} to the brand.`, at: now.toISOString() }],
  };
  await host.writeMailbox(mailboxXml(mailbox));
  return mailbox;
}

/** What the document's mailbox holds: none yet, a mailbox, or one the panel can't read (a newer Draftsman wrote it, say). */
export type MailboxState = { kind: 'none' } | { kind: 'ok'; mailbox: Mailbox } | { kind: 'unreadable'; problems: MailboxProblem[] };

export async function readMailbox(host: WordHost): Promise<MailboxState> {
  const xml = await host.readMailbox();
  const checked = xml === null ? null : mailboxFromXml(xml);
  if (!checked) return { kind: 'none' };
  return checked.ok ? { kind: 'ok', mailbox: checked.mailbox } : { kind: 'unreadable', problems: checked.problems };
}

/** The findings the panel lists: those still open, in the mailbox's order. */
export const openFindings = (mailbox: Mailbox) => mailbox.findings.filter((f) => f.status === 'open');

/** Where a finding is now, looked for as docs/mailbox.md says. */
export async function placeOf(host: WordHost, finding: MailboxFinding): Promise<Place> {
  const loc = finding.location;
  if (loc.type === 'text') return findText(await host.paragraphTexts(), loc);
  const pictures = documentParagraphs(await model(host)).map((p) => p.content.filter((c): c is Picture => c.type === 'picture').map((c) => c.id));
  return findPicture(pictures, loc);
}

/** Selects the finding's place in the document. Lost: nothing is selected, and the panel says the text has changed since the check. */
export async function jumpTo(host: WordHost, finding: MailboxFinding): Promise<Place> {
  const place = await placeOf(host, finding);
  if (!place.found) return place;
  const loc = finding.location;
  if (loc.type === 'text') await host.selectText(place.paragraph, loc.text, place.occurrence, loc.paragraphs ?? 1);
  else await host.selectParagraph(place.paragraph);
  return place;
}

/**
 * Marks a finding skipped and logs it, in the mailbox as it is in the
 * document now (the AI may have written a new one since the panel read it).
 * Returns the mailbox as written; null when the finding is no longer there.
 */
export async function skipFinding(host: WordHost, id: string, now: Date = new Date()): Promise<Mailbox | null> {
  const state = await readMailbox(host);
  if (state.kind !== 'ok') return null;
  const finding = state.mailbox.findings.find((f) => f.id === id);
  if (!finding) return null;
  const mailbox: Mailbox = {
    ...state.mailbox,
    findings: state.mailbox.findings.map((f) => (f.id === id ? { ...f, status: 'skipped' as const } : f)),
    log: [...state.mailbox.log, { who: 'panel' as const, what: `Skipped: ${finding.message}`, at: now.toISOString() }],
  };
  await host.writeMailbox(mailboxXml(mailbox));
  return mailbox;
}

/** The alt text drafts waiting for the person, in the mailbox's order. */
export const pendingDrafts = (mailbox: Mailbox) => mailbox.altText.filter((d) => d.status === 'pending');

export type AltTextDecision = { kind: 'approve' } | { kind: 'edit'; text: string } | { kind: 'reject' } | { kind: 'decorative' };

/** What came of a decision: done, or why not; and the mailbox as written, when it was. */
export type DecisionResult = { done: true; mailbox: Mailbox } | { done: false; why: 'no-draft' | 'lost' | 'floating' | 'empty' };

/**
 * The person's decision on an alt text draft. Approve and Edit write the alt
 * text into the picture first, and only then mark the draft; Reject and
 * Decorative change only the mailbox (Word's add-in API can't mark a picture
 * decorative: the panel asks the person to tick it in Word). Each is logged,
 * and the picture's alt-missing finding is marked applied when its alt text
 * is in.
 */
export async function decideAltText(host: WordHost, picture: string, decision: AltTextDecision, now: Date = new Date()): Promise<DecisionResult> {
  const state = await readMailbox(host);
  if (state.kind !== 'ok') return { done: false, why: 'no-draft' };
  const draft = state.mailbox.altText.find((d) => d.picture === picture);
  if (!draft) return { done: false, why: 'no-draft' };
  const text = decision.kind === 'edit' ? decision.text.trim() : draft.text;
  if (decision.kind === 'edit' && !text) return { done: false, why: 'empty' };

  const writes = decision.kind === 'approve' || decision.kind === 'edit';
  if (writes) {
    const byParagraph = documentParagraphs(await model(host)).map((p) => p.content.filter((c): c is Picture => c.type === 'picture').map((c) => c.id));
    const place = findPicture(byParagraph, { type: 'picture', paragraph: 0, picture });
    if (!place.found) return { done: false, why: 'lost' };
    if (!(await host.setAltText(place.paragraph, place.occurrence, byParagraph[place.paragraph]!.length, text))) return { done: false, why: 'floating' };
  }

  const status = { approve: 'approved', edit: 'edited', reject: 'rejected', decorative: 'decorative' } as const;
  const said = {
    approve: `Approved the alt text for picture ${picture}.`,
    edit: `Edited and approved the alt text for picture ${picture}.`,
    reject: `Rejected the alt text draft for picture ${picture}.`,
    decorative: `Marked picture ${picture} decorative.`,
  };
  const mailbox: Mailbox = {
    ...state.mailbox,
    altText: state.mailbox.altText.map((d) => (d.picture === picture ? { picture, text: decision.kind === 'decorative' ? '' : text, status: status[decision.kind] } : d)),
    findings: writes
      ? state.mailbox.findings.map((f) => (f.kind === 'alt-missing' && f.location.type === 'picture' && f.location.picture === picture ? { ...f, status: 'applied' as const } : f))
      : state.mailbox.findings,
    log: [...state.mailbox.log, { who: 'panel' as const, what: said[decision.kind], at: now.toISOString() }],
  };
  await host.writeMailbox(mailboxXml(mailbox));
  return { done: true, mailbox };
}

/** What came of Apply: done, or why not (the place is lost, someone changed it since the check, or the finding has no certain fix). */
export type ApplyResult = { done: true; mailbox: Mailbox } | { done: false; why: 'no-fix' | 'lost' | 'changed' };

/** Makes a finding's fix, after finding its place again and checking it still has the `from` value; marks it applied and logs it. */
export async function applyFinding(host: WordHost, id: string, now: Date = new Date()): Promise<ApplyResult> {
  const state = await readMailbox(host);
  if (state.kind !== 'ok') return { done: false, why: 'no-fix' };
  const finding = state.mailbox.findings.find((f) => f.id === id && f.status === 'open');
  if (!finding?.fix || finding.location.type !== 'text') return { done: false, why: 'no-fix' };
  const place = await placeOf(host, finding);
  if (!place.found) return { done: false, why: 'lost' };
  const loc = finding.location;
  if (!(await host.applyFix(place.paragraph, loc.text, place.occurrence, loc.paragraphs ?? 1, finding.fix))) return { done: false, why: 'changed' };
  const mailbox: Mailbox = {
    ...state.mailbox,
    findings: state.mailbox.findings.map((f) => (f.id === id ? { ...f, status: 'applied' as const } : f)),
    log: [...state.mailbox.log, { who: 'panel' as const, what: `Applied: ${finding.message}`, at: now.toISOString() }],
  };
  await host.writeMailbox(mailboxXml(mailbox));
  return { done: true, mailbox };
}

/** Editors keep spacing in steps as small as a twentieth of a point. */
const SAME_POINTS = 0.05;

/** Word's search takes at most 255 characters. */
export const MAX_SEARCH = 255;

/** What the panel uses of Office.js's globals, typed loosely: the panel uses so little of them. */
export interface OfficeGlobals {
  word: { run<T>(batch: (context: WordContext) => Promise<T>): Promise<T> };
  customXmlParts: CustomXmlParts;
  namespace: string;
}

export interface WordFont {
  color: string;
  name: string;
  load(props: string): void;
}
export interface WordRange {
  select(): void;
  font: WordFont;
}
export interface WordInlinePicture {
  altTextDescription: string;
}
export interface WordParagraph extends WordRange {
  text: string;
  spaceBefore: number;
  spaceAfter: number;
  load(props: string): void;
  inlinePictures: { items: WordInlinePicture[]; load(props: string): void };
  search(text: string, options: { matchCase: boolean }): { items: WordRange[]; load(props: string): void };
  getRange(where?: string): WordRange & { expandTo(other: WordRange): WordRange };
}
export interface WordContext {
  document: { body: { getOoxml(): { value: string }; paragraphs: { items: WordParagraph[]; load(props: string): void } } };
  sync(): Promise<void>;
}
type AsyncResult<T> = { status: string; value: T; error?: { message: string } };
export interface CustomXmlPart {
  getXmlAsync(callback: (r: AsyncResult<string>) => void): void;
  deleteAsync(callback: (r: AsyncResult<void>) => void): void;
}
export interface CustomXmlParts {
  getByNamespaceAsync(ns: string, callback: (r: AsyncResult<CustomXmlPart[]>) => void): void;
  addAsync(xml: string, callback: (r: AsyncResult<CustomXmlPart>) => void): void;
}

const call = <T>(start: (cb: (r: AsyncResult<T>) => void) => void) =>
  new Promise<T>((resolve, reject) => start((r) => (r.status === 'succeeded' ? resolve(r.value) : reject(new Error(r.error?.message ?? 'Word said no.')))));

/** Word's own API, as a WordHost. */
export function officeHost(o: OfficeGlobals): WordHost {
  const paragraphs = async (context: WordContext) => {
    const list = context.document.body.paragraphs;
    list.load('items/text');
    await context.sync();
    return list.items;
  };
  const parts = (ns = o.namespace) => call<CustomXmlPart[]>((cb) => o.customXmlParts.getByNamespaceAsync(ns, cb));
  return {
    bodyOoxml: () =>
      o.word.run(async (context) => {
        const ooxml = context.document.body.getOoxml();
        await context.sync();
        return ooxml.value;
      }),
    paragraphTexts: () => o.word.run(async (context) => (await paragraphs(context)).map((p) => p.text)),
    selectText: (paragraph, text, occurrence, count) =>
      o.word.run(async (context) => {
        const all = await paragraphs(context);
        const first = all[paragraph]!;
        if (text.length > MAX_SEARCH || count > 1) {
          const last = all[Math.min(paragraph + count - 1, all.length - 1)]!;
          first.getRange('Whole').expandTo(last.getRange('Whole')).select();
        } else {
          const found = first.search(text, { matchCase: true });
          found.load('items');
          await context.sync();
          (found.items[occurrence] ?? first).select();
        }
        await context.sync();
      }),
    selectParagraph: (paragraph) =>
      o.word.run(async (context) => {
        (await paragraphs(context))[paragraph]!.select();
        await context.sync();
      }),
    readMailbox: async () => {
      const [part] = await parts();
      return part ? call<string>((cb) => part.getXmlAsync(cb)) : null;
    },
    setAltText: (paragraph, index, count, text) =>
      o.word.run(async (context) => {
        const list = (await paragraphs(context))[paragraph]!.inlinePictures;
        list.load('items');
        await context.sync();
        if (list.items.length !== count || !list.items[index]) return false;
        list.items[index].altTextDescription = text;
        await context.sync();
        return true;
      }),
    readBrand: async () => {
      const [part] = await parts(BRAND_NS);
      return part ? call<string>((cb) => part.getXmlAsync(cb)) : null;
    },
    applyFix: (paragraph, text, occurrence, count, fix) =>
      o.word.run(async (context) => {
        const all = await paragraphs(context);
        const covered = all.slice(paragraph, paragraph + count);
        if (fix.set === 'spacing') {
          covered.forEach((p) => p.load('spaceBefore,spaceAfter'));
          await context.sync();
          const same = (a: number, b: number) => Math.abs(a - b) < SAME_POINTS;
          const was = (p: WordParagraph) => (fix.from.before === undefined || same(p.spaceBefore, fix.from.before)) && (fix.from.after === undefined || same(p.spaceAfter, fix.from.after));
          if (!covered.length || !covered.every(was)) return false;
          for (const p of covered) {
            if (fix.to.before !== undefined) p.spaceBefore = fix.to.before;
            if (fix.to.after !== undefined) p.spaceAfter = fix.to.after;
          }
          await context.sync();
          return true;
        }
        let range: WordRange;
        if (text.length > MAX_SEARCH || count > 1) {
          range = covered[0]!.getRange('Whole').expandTo(covered[covered.length - 1]!.getRange('Whole'));
        } else {
          const found = covered[0]!.search(text, { matchCase: true });
          found.load('items');
          await context.sync();
          if (!found.items[occurrence]) return false;
          range = found.items[occurrence];
        }
        range.font.load('color,name');
        await context.sync();
        // Mixed looks read as empty, so they never match.
        const now = fix.set === 'color' ? range.font.color : range.font.name;
        if (!now || now.toLowerCase() !== fix.from.toLowerCase()) return false;
        if (fix.set === 'color') range.font.color = fix.to;
        else range.font.name = fix.to;
        await context.sync();
        return true;
      }),
    writeMailbox: async (xml) => {
      for (const part of await parts()) await call<void>((cb) => part.deleteAsync(cb));
      await call<CustomXmlPart>((cb) => o.customXmlParts.addAsync(xml, cb));
    },
  };
}

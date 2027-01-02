// What the Word side panel does with the open document, apart from drawing it.
// The task pane gives a WordHost; tests give a stand-in. Nothing here touches
// Office or the page.

import { checkDocument, checkSpacing, documentParagraphs, type BrandProfile, type DocumentModel, type Metrics, type Picture } from '../../document-checks.js';
import { docxModel } from '../../formats/docx-model.js';
import { packageFromFlatOpc } from '../../formats/flat-opc.js';
import { BRAND_NS, brandFromXml, checksProfile, describeChange, type BrandChange } from '../../brand.js';
import { mailboxFromXml, mailboxXml } from '../../mailbox-part.js';
import type { Fix, Location, Mailbox, MailboxFinding, MailboxProblem } from '../../mailbox.js';
import { findPicture, findText, sameWords, squash, timesIn, type Place } from './places.js';
import { metricsStrip, type StripItem } from './strip.js';

type TextLocation = Extract<Location, { type: 'text' }>;

/**
 * Where a picture is in a document Word gave, and the alt text of every
 * picture in its paragraph. `byHand`: one of them is a group, a shape, ink or
 * an old picture. Word's list of a paragraph's pictures may or may not have
 * those, so which one in the list is which can't be known.
 */
export type PictureFinder = (ooxml: string) => { place: Place; altTexts: string[]; byHand: boolean };

/**
 * The little of Word's add-in API the panel uses. What changes or selects a
 * place finds it in the same batch, on the paragraphs it then works on: words
 * that moved while the panel was looking can't send a change somewhere else.
 */
export interface WordHost {
  /** The document's body as a flat Word document (Word.Body.getOoxml). */
  bodyOoxml(): Promise<string>;
  /** Each paragraph's text, in order (Word.Body.paragraphs). */
  paragraphTexts(): Promise<string[]>;
  /** Finds the words and selects them, or the whole paragraph(s) when Word's search can't take them. */
  selectText(loc: TextLocation): Promise<Place>;
  /** Selects the paragraph a picture is in. */
  selectPicture(find: PictureFinder): Promise<Place>;
  /** The text of the mailbox's custom XML part, or null when the document has none. */
  readMailbox(): Promise<string | null>;
  /** The text of the brand's custom XML part, which sync_panel keeps in the file, or null. */
  readBrand(): Promise<string | null>;
  /** Writes the mailbox's part, in place of the one there. When Word refuses, the one there stays. */
  writeMailbox(xml: string): Promise<void>;
  /**
   * Sets a picture's alt text. Changes nothing, and says so, when Word counts
   * another number of pictures in the paragraph ("floating": one that floats
   * beside the text isn't in its list) or the alt texts there aren't those of
   * the document it gave ("lost"). "by-hand": the paragraph has a kind of
   * picture Word may leave out of its list.
   */
  setAltText(find: PictureFinder, text: string): Promise<'done' | 'lost' | 'floating' | 'by-hand'>;
  /**
   * Finds the words again and makes the fix there. Changes nothing, and says
   * why, when they are gone or in several places ("lost"), the place no longer
   * has the fix's `from` value ("changed"), or it has several looks ("mixed").
   */
  applyFix(loc: TextLocation, fix: Fix): Promise<'done' | 'lost' | 'changed' | 'mixed'>;
}

/** Word took too long to answer. */
export class WordSilent extends Error {}

/** A change is in the document, but Word wouldn't save it in the mailbox. `cause` is what Word said. */
export class NotNoted extends Error {}

const SILENT_MINUTES = 2;

/** What went wrong and what to do next, in words for the person. */
export function whatNext(e: unknown, doing: 'check' | 'list' | 'jump' | 'change'): string {
  const noted = e instanceof NotNoted;
  const cause = noted ? e.cause : e;
  const silent = cause instanceof WordSilent;
  const said = (cause instanceof Error ? cause.message : String(cause)).replace(/[.\s]+$/, '') || 'no reason given';
  if (noted) return `The change is in the document, but it couldn’t be noted in this list: ${silent ? 'Word didn’t answer' : said}. Ask your AI to check the document again, which brings the list up to date.`;
  const no = silent ? `Word hasn’t answered for ${SILENT_MINUTES} minutes` : null;
  const close = 'Close any message Word is showing, then';
  switch (doing) {
    case 'check':
      return `${no ? `The document couldn’t be checked: ${no}` : `The document couldn’t be checked: ${said}`}. ${close} choose Check again. If it happens again, save the document, close it and open it.`;
    case 'list':
      return `Your AI’s list couldn’t be read: ${no ?? said}. ${close} choose Check again.`;
    case 'jump':
      return `Word couldn’t do that: ${no ?? said}. ${close} choose Jump again.`;
    case 'change':
      return silent
        ? `${no}, so the change may or may not be made. Look at the place in the document before you try again.`
        : `Word couldn’t do that: ${said}. If the document is protected or read-only, choose Enable Editing at the top of Word, or Review, Restrict Editing, Stop Protection. Then try again.`;
  }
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
  const xml = await host.readBrand();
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

/** Looks for a picture by its id, in a document Word gave. */
const finder = (picture: string): PictureFinder => (ooxml) => {
  const pictures = documentParagraphs(docxModel(packageFromFlatOpc(ooxml))).map((p) => p.content.filter((c): c is Picture => c.type === 'picture'));
  const place = findPicture(pictures.map((list) => list.map((c) => c.id)), { type: 'picture', paragraph: 0, picture });
  if (!place.found) return { place, altTexts: [], byHand: false };
  const here = pictures[place.paragraph]!;
  return { place, altTexts: here.map((c) => c.altText ?? ''), byHand: here.some((c) => c.kind) };
};

/** Not in the main text, which is all the panel can select in or change: where the person has to look. */
export interface Elsewhere {
  found: false;
  why: 'elsewhere';
  part: string;
}

/** Selects the finding's place in the document, looked for as docs/mailbox.md says. Lost: nothing is selected, and the panel says the text has changed since the check. */
export async function jumpTo(host: WordHost, finding: MailboxFinding): Promise<Place | Elsewhere> {
  const loc = finding.location;
  if (loc.part) return { found: false, why: 'elsewhere', part: loc.part };
  return loc.type === 'text' ? host.selectText(loc) : host.selectPicture(finder(loc.picture));
}

/** Notes a change the document already has. */
async function note(host: WordHost, mailbox: Mailbox): Promise<void> {
  try {
    await host.writeMailbox(mailboxXml(mailbox));
  } catch (cause) {
    throw new NotNoted('The change is made but not noted.', { cause });
  }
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
export type DecisionResult = { done: true; mailbox: Mailbox } | { done: false; why: 'no-draft' | 'lost' | 'floating' | 'by-hand' | 'empty' } | { done: false; why: 'elsewhere'; part: string };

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
    const part = state.mailbox.findings.find((f) => f.location.type === 'picture' && f.location.picture === picture)?.location.part;
    if (part) return { done: false, why: 'elsewhere', part };
    const set = await host.setAltText(finder(picture), text);
    if (set !== 'done') return { done: false, why: set };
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
  await (writes ? note(host, mailbox) : host.writeMailbox(mailboxXml(mailbox)));
  return { done: true, mailbox };
}

/** What came of Apply: done, or why not (the place is lost, someone changed it since the check, it has several looks, or the finding has no certain fix). */
export type ApplyResult = { done: true; mailbox: Mailbox } | { done: false; why: 'no-fix' | 'lost' | 'changed' | 'mixed' };

/**
 * Whether the check still gives this spacing finding for the paragraph with
 * its number. Asked when other paragraphs have the same words, or none: if
 * paragraphs were added above, that number may now be another one's, a table
 * cell or a heading with spacing of its own.
 */
async function stillGiven(host: WordHost, loc: TextLocation, fix: Extract<Fix, { set: 'spacing' }>): Promise<boolean> {
  const brand = await documentBrand(host);
  if (!brand) return false;
  const same = (a: { before?: number; after?: number }, b: { before?: number; after?: number }) => a.before === b.before && a.after === b.after;
  return checkSpacing(await model(host), brand).findings.some(
    (f) => f.location.type === 'text' && f.location.paragraph === loc.paragraph && sameWords(f.location.text, loc.text) && f.fix?.set === 'spacing' && same(f.fix.from, fix.from) && same(f.fix.to, fix.to),
  );
}

/** Makes a finding's fix, after finding its place again and checking it still has the `from` value; marks it applied and logs it. */
export async function applyFinding(host: WordHost, id: string, now: Date = new Date()): Promise<ApplyResult> {
  const state = await readMailbox(host);
  if (state.kind !== 'ok') return { done: false, why: 'no-fix' };
  const finding = state.mailbox.findings.find((f) => f.id === id && f.status === 'open');
  if (!finding?.fix || finding.location.type !== 'text' || finding.location.part) return { done: false, why: 'no-fix' };
  const { location: loc, fix } = finding;
  if (fix.set === 'spacing' && (await host.paragraphTexts()).filter((t) => sameWords(t, loc.text)).length > 1 && !(await stillGiven(host, loc, fix))) return { done: false, why: 'changed' };
  const made = await host.applyFix(loc, fix);
  if (made !== 'done') return { done: false, why: made };
  const mailbox: Mailbox = {
    ...state.mailbox,
    findings: state.mailbox.findings.map((f) => (f.id === id ? { ...f, status: 'applied' as const } : f)),
    log: [...state.mailbox.log, { who: 'panel' as const, what: `Applied: ${finding.message}`, at: now.toISOString() }],
  };
  await note(host, mailbox);
  return { done: true, mailbox };
}

/** Editors keep spacing in steps as small as a twentieth of a point. */
const SAME_POINTS = 0.05;

/** Word's search takes at most 255 characters. */
export const MAX_SEARCH = 255;

/** Text as Word's search takes it, where ^ starts a code: ^t is a tab and ^l a line break. */
const searchable = (text: string) => text.replace(/\^/g, '^^').replace(/\t/g, '^t').replace(/[\n\v]/g, '^l');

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
  text: string;
  load(props: string): void;
  select(): void;
  font: WordFont;
}
export interface WordInlinePicture {
  altTextDescription: string;
}
export interface WordParagraph extends WordRange {
  spaceBefore: number;
  spaceAfter: number;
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

/** Word's own API, as a WordHost. Every call gets an answer: Word's, or WordSilent after `patience` milliseconds. */
export function officeHost(o: OfficeGlobals, patience = SILENT_MINUTES * 60_000): WordHost {
  /** Runs `start`, which can ask whether the panel is still waiting: once it has told the person that Word is silent, nothing may change any more. */
  const answered = <T>(start: (waiting: () => void) => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      let over = false;
      const timer = setTimeout(() => {
        over = true;
        reject(new WordSilent('Word hasn’t answered.'));
      }, patience);
      const waiting = () => {
        if (over) throw new WordSilent('Word answered too late.');
      };
      // In a then, so that what throws at once is a refusal too.
      void Promise.resolve()
        .then(() => start(waiting))
        .then(resolve, reject)
        .finally(() => clearTimeout(timer));
    });
  const run = <T>(batch: (context: WordContext, waiting: () => void) => Promise<T>) => answered((waiting) => o.word.run((context) => batch(context, waiting)));
  const call = <T>(start: (cb: (r: AsyncResult<T>) => void) => void, late?: (value: T) => void) =>
    answered<T>(
      (waiting) =>
        new Promise<T>((resolve, reject) =>
          start((r) => {
            if (r.status !== 'succeeded') return reject(new Error(r.error?.message ?? 'Word said no.'));
            try {
              waiting();
            } catch {
              late?.(r.value);
            }
            resolve(r.value);
          }),
        ),
    );

  const paragraphs = async (context: WordContext) => {
    const list = context.document.body.paragraphs;
    list.load('items/text');
    await context.sync();
    return list.items;
  };
  const parts = (ns = o.namespace) => call<CustomXmlPart[]>((cb) => o.customXmlParts.getByNamespaceAsync(ns, cb));
  const remove = (part: CustomXmlPart) => call<void>((cb) => part.deleteAsync(cb));

  /**
   * The words of a location in a paragraph, as Word's search finds them. Word
   * takes some characters for others (straight and curly quotes), so what it
   * found is compared with the words, and must be there as often as in the
   * paragraph's text. Null when it isn't, or the words are too long to search for.
   */
  const words = async (context: WordContext, p: WordParagraph, text: string, occurrence: number): Promise<WordRange | null> => {
    const wanted = searchable(text);
    if (wanted.length > MAX_SEARCH) return null;
    const found = p.search(wanted, { matchCase: true });
    found.load('items/text');
    await context.sync();
    const same = found.items.filter((r) => squash(r.text) === squash(text));
    return same.length === timesIn(p.text, text) ? (same[occurrence] ?? null) : null;
  };
  const whole = (covered: WordParagraph[]) => covered[0]!.getRange('Whole').expandTo(covered.at(-1)!.getRange('Whole'));

  /** The document and its paragraphs as they are at one moment. */
  const pictureParagraph = async (context: WordContext, find: PictureFinder) => {
    const ooxml = context.document.body.getOoxml();
    const all = await paragraphs(context);
    const { place, altTexts, byHand } = find(ooxml.value);
    const paragraph = place.found ? all[place.paragraph] : undefined;
    return { place: place.found && !paragraph ? ({ found: false, why: 'gone' } as const) : place, paragraph, altTexts, byHand };
  };

  return {
    bodyOoxml: () =>
      run(async (context) => {
        const ooxml = context.document.body.getOoxml();
        await context.sync();
        return ooxml.value;
      }),
    paragraphTexts: () => run(async (context) => (await paragraphs(context)).map((p) => p.text)),
    selectText: (loc) =>
      run(async (context, waiting) => {
        const all = await paragraphs(context);
        const place = findText(all.map((p) => p.text), loc);
        if (!place.found) return place;
        const covered = all.slice(place.paragraph, place.paragraph + (loc.paragraphs ?? 1));
        // An empty paragraph has no words to search for.
        const range = covered.length > 1 || !loc.text ? null : await words(context, covered[0]!, loc.text, place.occurrence);
        waiting();
        (range ?? (covered.length > 1 || loc.text.length > MAX_SEARCH ? whole(covered) : covered[0]!)).select();
        await context.sync();
        return place;
      }),
    selectPicture: (find) =>
      run(async (context, waiting) => {
        const { place, paragraph } = await pictureParagraph(context, find);
        if (!paragraph) return place;
        waiting();
        paragraph.select();
        await context.sync();
        return place;
      }),
    readMailbox: async () => {
      const [part] = await parts();
      return part ? call<string>((cb) => part.getXmlAsync(cb)) : null;
    },
    setAltText: (find, text) =>
      run(async (context, waiting) => {
        const { paragraph, place, altTexts, byHand } = await pictureParagraph(context, find);
        if (!paragraph || !place.found) return 'lost';
        if (byHand) return 'by-hand';
        const list = paragraph.inlinePictures;
        list.load('items/altTextDescription');
        await context.sync();
        if (list.items.length !== altTexts.length) return 'floating';
        if (!list.items.every((p, i) => sameWords(p.altTextDescription ?? '', altTexts[i]!))) return 'lost';
        waiting();
        list.items[place.occurrence]!.altTextDescription = text;
        await context.sync();
        return 'done';
      }),
    readBrand: async () => {
      const [part] = await parts(BRAND_NS);
      return part ? call<string>((cb) => part.getXmlAsync(cb)) : null;
    },
    applyFix: (loc, fix) =>
      run(async (context, waiting) => {
        const all = await paragraphs(context);
        const count = loc.paragraphs ?? 1;
        const place = findText(all.map((p) => p.text), loc, fix.set === 'spacing' || count > 1);
        if (!place.found) return 'lost';
        const covered = all.slice(place.paragraph, place.paragraph + count);
        if (covered.length < count) return 'lost';
        const texts = covered.map((p) => p.text);
        /** Whether the words are still those found, read together with the look. */
        const unmoved = () => covered.every((p, i) => p.text === texts[i]);

        if (fix.set === 'spacing') {
          covered.forEach((p) => p.load('text,spaceBefore,spaceAfter'));
          await context.sync();
          const same = (a: number, b: number) => Math.abs(a - b) < SAME_POINTS;
          const was = (p: WordParagraph) => (fix.from.before === undefined || same(p.spaceBefore, fix.from.before)) && (fix.from.after === undefined || same(p.spaceAfter, fix.from.after));
          if (!unmoved() || !covered.every(was)) return 'changed';
          waiting();
          for (const p of covered) {
            if (fix.to.before !== undefined) p.spaceBefore = fix.to.before;
            if (fix.to.after !== undefined) p.spaceAfter = fix.to.after;
          }
          await context.sync();
          return 'done';
        }

        const long = count > 1 || searchable(loc.text).length > MAX_SEARCH;
        // Words too long to search for are the whole paragraph's, or the place is mixed and nothing is changed.
        const range = long ? whole(covered) : await words(context, covered[0]!, loc.text, place.occurrence);
        if (!range) return 'lost';
        covered.forEach((p) => p.load('text'));
        range.font.load('color,name');
        await context.sync();
        if (!unmoved()) return 'changed';
        // Mixed looks read as empty.
        const now = fix.set === 'color' ? range.font.color : range.font.name;
        if (!now) return 'mixed';
        if (now.toLowerCase() !== fix.from.toLowerCase()) return 'changed';
        waiting();
        if (fix.set === 'color') range.font.color = fix.to;
        else range.font.name = fix.to;
        await context.sync();
        return 'done';
      }),
    writeMailbox: async (xml) => {
      const old = await parts();
      // The new one first: if Word refuses it, the document still has the old one. One that comes too late is taken out again.
      const added = await call<CustomXmlPart>((cb) => o.customXmlParts.addAsync(xml, cb), (part) => part.deleteAsync(() => undefined));
      try {
        // The first is the one that is read, so it goes last.
        for (const part of old.reverse()) await remove(part);
      } catch (e) {
        // Refused: back to the old one. Silent: Word may still do it, so the new one stays.
        if (!(e instanceof WordSilent)) await remove(added).catch(() => undefined);
        throw e;
      }
    },
  };
}

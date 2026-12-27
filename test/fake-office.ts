// A stand-in for the parts of Office.js the Word side panel uses: Word.run
// over one document, its paragraphs, search and selection, and the
// document's custom XML parts. Values are there only after sync, as in Word.

import { documentParagraphs } from '../src/document-checks.js';
import { openDocx } from '../src/formats/docx.js';
import { docxModel } from '../src/formats/docx-model.js';
import { MAILBOX_NS } from '../src/mailbox-part.js';
import type { CustomXmlPart, OfficeGlobals, WordContext, WordParagraph, WordRange } from '../src/panels/word/panel.js';
import { flat } from './flat-docx.js';

export interface FakeOffice extends OfficeGlobals {
  calls: string[];
  /** What is selected: a paragraph and which match of the text searched for, or a run of whole paragraphs. */
  selected: { paragraph: number; occurrence?: number; through?: number; text?: string } | null;
  /** The document's custom XML parts, by namespace. */
  parts: { ns: string; xml: string }[];
  /** Paragraph texts as Word gives them; tests change them to move text. */
  texts: string[];
  /** Each paragraph's pictures in Word's inline list, with their alt text; a test takes one out to make it float. */
  pictures: { alt: string }[][];
  /** Each paragraph's look, one for all its text: color, font and spacing. A run's own look is the paragraph's here. */
  looks: { color: string; font: string; before: number; after: number }[];
}

export async function fakeOffice(bytes: Buffer, o: { mailbox?: string } = {}): Promise<FakeOffice> {
  const ooxml = await flat(bytes);
  const paragraphs = documentParagraphs(docxModel(await openDocx(bytes)));
  const texts = paragraphs.map((p) => p.content.map((c) => (c.type === 'text' ? c.text : '')).join(''));
  const pictures = paragraphs.map((p) => p.content.flatMap((c) => (c.type === 'picture' ? [{ alt: c.altText ?? '' }] : [])));
  const looks = paragraphs.map((p) => {
    const run = p.content.find((c) => c.type === 'text' && c.text.trim()) as { color?: string; font?: string } | undefined;
    return { color: (run?.color ?? '#000000').toUpperCase(), font: run?.font ?? 'Calibri', before: p.spaceBefore ?? 0, after: p.spaceAfter ?? 0 };
  });
  const office: FakeOffice = {
    calls: [],
    selected: null,
    parts: o.mailbox ? [{ ns: MAILBOX_NS, xml: o.mailbox }] : [],
    texts,
    pictures,
    looks,
    namespace: MAILBOX_NS,
    word: {
      run: async <T>(batch: (context: WordContext) => Promise<T>): Promise<T> => {
        const pending: (() => void)[] = [];
        const ooxmlResult = { value: undefined as unknown as string };
        const items: WordParagraph[] = [];
        /** A font object over paragraph i's look: read after load and sync, set at the next sync. */
        const font = (i: number) => ({
          get color() {
            return office.looks[i]!.color;
          },
          set color(v: string) {
            pending.push(() => (office.looks[i]!.color = v));
          },
          get name() {
            return office.looks[i]!.font;
          },
          set name(v: string) {
            pending.push(() => (office.looks[i]!.font = v));
          },
          load: () => undefined,
        });
        const paragraph = (i: number): WordParagraph => ({
          text: office.texts[i]!,
          font: font(i),
          load: () => undefined,
          get spaceBefore() {
            return office.looks[i]!.before;
          },
          set spaceBefore(v: number) {
            pending.push(() => (office.looks[i]!.before = v));
          },
          get spaceAfter() {
            return office.looks[i]!.after;
          },
          set spaceAfter(v: number) {
            pending.push(() => (office.looks[i]!.after = v));
          },
          inlinePictures: {
            items: [],
            load() {
              pending.push(() => {
                this.items = (office.pictures[i] ?? []).map((pic) => ({
                  get altTextDescription() {
                    return pic.alt;
                  },
                  set altTextDescription(v: string) {
                    pending.push(() => (pic.alt = v));
                  },
                }));
              });
            },
          },
          select: () => pending.push(() => (office.selected = { paragraph: i })),
          search: (text) => {
            const found = { items: [] as WordRange[], load: () => undefined };
            pending.push(() => {
              let n = 0;
              for (let at = office.texts[i]!.indexOf(text); at >= 0; at = office.texts[i]!.indexOf(text, at + text.length), n++) {
                const occurrence = n;
                found.items.push({ font: font(i), select: () => pending.push(() => (office.selected = { paragraph: i, occurrence, text })) });
              }
            });
            return found;
          },
          getRange: () => ({
            font: font(i),
            select: () => pending.push(() => (office.selected = { paragraph: i })),
            expandTo: (other: WordRange) => ({ font: font(i), select: () => pending.push(() => (office.selected = { paragraph: i, through: (other as unknown as { at: number }).at })) }),
            at: i,
          }) as unknown as ReturnType<WordParagraph['getRange']>,
        });
        const context: WordContext = {
          document: {
            body: {
              getOoxml: () => (office.calls.push('getOoxml'), ooxmlResult),
              paragraphs: { items, load: () => pending.push(() => items.splice(0, items.length, ...office.texts.map((_t, i) => paragraph(i)))) },
            },
          },
          sync: async () => {
            office.calls.push('sync');
            ooxmlResult.value = ooxml;
            // What a sync runs may queue more: run until nothing is left.
            while (pending.length) pending.shift()!();
          },
        };
        return batch(context);
      },
    },
    customXmlParts: {
      getByNamespaceAsync: (ns, cb) => {
        const parts: CustomXmlPart[] = office.parts.filter((p) => p.ns === ns).map((p) => ({
          getXmlAsync: (done) => done({ status: 'succeeded', value: p.xml }),
          deleteAsync: (done) => {
            office.parts.splice(office.parts.indexOf(p), 1);
            done({ status: 'succeeded', value: undefined });
          },
        }));
        cb({ status: 'succeeded', value: parts });
      },
      addAsync: (xml, cb) => {
        const ns = /xmlns="([^"]+)"/.exec(xml)?.[1] ?? '';
        office.parts.push({ ns, xml });
        cb({ status: 'succeeded', value: { getXmlAsync: () => undefined, deleteAsync: () => undefined } });
      },
    },
  };
  return office;
}

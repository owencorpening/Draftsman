// What the Word side panel does with the open document, apart from drawing it.
// The task pane gives a WordHost; tests give a stand-in. Nothing here touches
// Office or the page.

import { checkDocument, type BrandProfile, type Metrics } from '../../document-checks.js';
import { docxModel } from '../../formats/docx-model.js';
import { packageFromFlatOpc } from '../../formats/flat-opc.js';
import type { MailboxFinding } from '../../mailbox.js';
import { metricsStrip, type StripItem } from './strip.js';

/** The little of Word's add-in API the panel uses, so far. */
export interface WordHost {
  /** The document's body as a flat Word document (Word.Body.getOoxml). */
  bodyOoxml(): Promise<string>;
}

export interface PanelState {
  metrics: Metrics;
  findings: MailboxFinding[];
  strip: StripItem[];
}

const NO_BRAND: BrandProfile = { palette: [], fonts: [], spacing: {} };

/** Reads the open document and checks it. Without a brand profile, colors, fonts and spacing aren't compared. */
export async function checkOpenDocument(host: WordHost, brand?: BrandProfile): Promise<PanelState> {
  const model = docxModel(packageFromFlatOpc(await host.bodyOoxml()));
  const { metrics, findings } = checkDocument(model, brand ?? NO_BRAND);
  const compared = !!brand && (brand.palette.length > 0 || brand.fonts.length > 0 || Object.keys(brand.spacing).length > 0);
  return { metrics, findings, strip: metricsStrip(metrics, compared) };
}

/**
 * Word's own API, as a WordHost. `word` is the Word global Office.js sets up;
 * typed loosely here, since the panel uses so little of it.
 */
export function officeHost(word: { run<T>(batch: (context: WordContext) => Promise<T>): Promise<T> }): WordHost {
  return {
    bodyOoxml: () =>
      word.run(async (context) => {
        const ooxml = context.document.body.getOoxml();
        await context.sync();
        return ooxml.value;
      }),
  };
}

export interface WordContext {
  document: { body: { getOoxml(): { value: string } } };
  sync(): Promise<void>;
}

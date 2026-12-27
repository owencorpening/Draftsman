// The Docs side panel's server side: what Apps Script runs when the sidebar
// asks (google.script.run). Bundled by scripts/build-gdocs-panel.ts into
// Panel.js as the global DraftsmanPanel; Code.js calls it.

import { checkDocument, type BrandProfile } from '../../document-checks.js';
import { metricsStrip, type StripItem } from '../word/strip.js';
import { docsModel, type DocsContainer } from './model.js';

export { docsModel };

export interface SidebarState {
  strip: StripItem[];
  /** How many findings the checks have now. */
  findings: number;
}

const NO_BRAND: BrandProfile = { palette: [], fonts: [], spacing: {} };

/** Checks the Doc's body. Without a brand profile, colors, fonts and spacing aren't compared. */
export function panelState(body: DocsContainer, brand?: BrandProfile): SidebarState {
  const { metrics, findings } = checkDocument(docsModel(body), brand ?? NO_BRAND);
  const compared = !!brand && (brand.palette.length > 0 || brand.fonts.length > 0 || Object.keys(brand.spacing).length > 0);
  return { strip: metricsStrip(metrics, compared), findings: findings.length };
}

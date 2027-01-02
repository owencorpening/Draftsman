// The metrics strip at the top of the Word side panel: six short readings of
// the document, each with a tone. Pure: the task pane draws what this gives.

import { MAX_RUN_WORDS, type Metrics } from '../../document-checks.js';

export type Tone = 'good' | 'attention' | 'neutral';

export interface StripItem {
  key: 'blockiness' | 'color' | 'font' | 'spacing' | 'contrast' | 'altText';
  label: string;
  value: string;
  tone: Tone;
  /** One sentence on what the reading means. */
  note: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The strip's items, in order. `brand` says whether a brand profile was compared with: without one, the three brand readings say so instead of a count. */
export function metricsStrip(m: Metrics, brand: boolean): StripItem[] {
  const noBrand = (key: StripItem['key'], label: string): StripItem => ({ key, label, value: 'No brand yet', tone: 'neutral', note: 'Set up a brand profile to compare with.' });
  const { unknown } = m.contrast;
  const long = m.blockiness.longestRun.words > MAX_RUN_WORDS;
  return [
    {
      key: 'blockiness',
      label: 'Blockiness',
      value: String(m.blockiness.score),
      tone: long ? 'attention' : 'good',
      note: `Higher is blockier. The longest run of plain text is ${plural(m.blockiness.longestRun.words, 'word')}${long ? `, over the ${MAX_RUN_WORDS} that reads easily` : ''}.`,
    },
    brand
      ? { key: 'color', label: 'Color', value: m.colorDrift.places ? plural(m.colorDrift.places, 'place') : 'On brand', tone: m.colorDrift.places ? 'attention' : 'good', note: m.colorDrift.places ? `Colors not in the brand: ${m.colorDrift.colors.join(', ')}.` : 'Every color set in the text is a brand color.' }
      : noBrand('color', 'Color'),
    brand
      ? { key: 'font', label: 'Fonts', value: m.fontDrift.places ? plural(m.fontDrift.places, 'place') : 'On brand', tone: m.fontDrift.places ? 'attention' : 'good', note: m.fontDrift.places ? `Fonts not in the brand: ${m.fontDrift.fonts.join(', ')}.` : 'Every font set in the text is a brand font.' }
      : noBrand('font', 'Fonts'),
    brand
      ? { key: 'spacing', label: 'Spacing', value: m.spacing.paragraphs ? plural(m.spacing.paragraphs, 'paragraph') : 'Even', tone: m.spacing.paragraphs ? 'attention' : 'good', note: m.spacing.paragraphs ? 'Paragraphs spaced differently from the brand.' : 'Paragraph spacing matches the brand.' }
      : noBrand('spacing', 'Spacing'),
    {
      key: 'contrast',
      label: 'Contrast',
      value: m.contrast.places ? plural(m.contrast.places, 'place') : unknown.places ? `${unknown.places} unknown` : 'OK',
      tone: m.contrast.places ? 'attention' : unknown.places ? 'neutral' : 'good',
      note: [
        m.contrast.places
          ? `Text under 4.5 to 1, the least accessibility rules allow; the lowest is ${m.contrast.lowest!.toFixed(2)} to 1.`
          : m.contrast.lowest !== null
            ? `All measured text is at least 4.5 to 1; the lowest is ${m.contrast.lowest.toFixed(2)} to 1.`
            : unknown.places
              ? ''
              : 'No text with a color to measure.',
        unknown.places ? `In ${plural(unknown.places, 'place')} the panel can’t tell the color of the text or what is behind it, so look yourself${unknown.places > 1 ? '; the first' : ': it'} starts “${unknown.first}”.` : '',
      ]
        .filter(Boolean)
        .join(' '),
    },
    {
      key: 'altText',
      label: 'Alt text',
      value: m.altText.pictures ? `${m.altText.withAltText + m.altText.decorative} of ${m.altText.pictures}` : 'No pictures',
      tone: m.altText.missing ? 'attention' : m.altText.pictures ? 'good' : 'neutral',
      note: m.altText.missing ? `${plural(m.altText.missing, 'picture')} with no alt text.` : m.altText.pictures ? 'Every picture has alt text or is marked decorative.' : 'The document has no pictures.',
    },
  ];
}

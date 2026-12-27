// What a table's Google Sheet gets beyond its values (panels spec, job 16):
// the brand's look, number formats, a filter, the highest and lowest values
// marked, a chart on its own tab, and a note on where the table comes from.
// Pure: each part is one batchUpdate's requests, sent on its own, so a part
// that fails leaves the sheet as usable as before. Same permission as the
// sheet itself; nothing here costs anything.

import { contrast, rgb as rgbOf } from './contrast.js';

export interface SheetLook {
  /** The brand's first color and font, for the header row. */
  brand?: { color?: string; font?: string };
  /** Where the table comes from, for the About tab. */
  about?: { article: string; caption: string; link?: string; source?: string };
}

export type ColumnType = 'money' | 'percent' | 'date' | 'number' | 'text';

const MONEY = /^-?\s?[$€£¥]\s?-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;
const PERCENT = /^-?\d+(\.\d+)?\s?%$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const US_DATE = /^\d{1,2}\/\d{1,2}\/\d{4}$/;
const NUMBER = /^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;

/** What a column holds, from its values below the header: one type for every filled cell, else text. */
export function columnType(values: string[]): ColumnType {
  const filled = values.map((v) => v.trim()).filter(Boolean);
  if (!filled.length) return 'text';
  const all = (re: RegExp) => filled.every((v) => re.test(v));
  if (all(MONEY)) return 'money';
  if (all(PERCENT)) return 'percent';
  if (filled.every((v) => ISO_DATE.test(v) || US_DATE.test(v))) return 'date';
  if (all(NUMBER)) return 'number';
  return 'text';
}

/** The most digits after the point in any of the values. */
const decimals = (values: string[]) => Math.max(0, ...values.map((v) => /\.(\d+)/.exec(v)?.[1]?.length ?? 0));

/** The number format a column's values call for, as Google Sheets takes it. */
export function numberFormat(values: string[], type: ColumnType): { type: string; pattern: string } | null {
  const filled = values.map((v) => v.trim()).filter(Boolean);
  const places = (n: number) => (n ? `.${'0'.repeat(n)}` : '');
  if (type === 'money') {
    const symbol = /[$€£¥]/.exec(filled[0]!)![0];
    return { type: 'CURRENCY', pattern: `${symbol}#,##0${places(decimals(filled))}` };
  }
  if (type === 'percent') return { type: 'PERCENT', pattern: `0${places(decimals(filled))}%` };
  if (type === 'date') return { type: 'DATE', pattern: filled.every((v) => ISO_DATE.test(v)) ? 'yyyy-mm-dd' : 'm/d/yyyy' };
  if (type === 'number') return { type: 'NUMBER', pattern: `#,##0${places(decimals(filled))}` };
  return null;
}

type Rgb = { red: number; green: number; blue: number };

const rgb = (hex: string): Rgb => {
  const n = Number.parseInt(hex.slice(1), 16);
  return { red: ((n >> 16) & 255) / 255, green: ((n >> 8) & 255) / 255, blue: (n & 255) / 255 };
};

/** A tint of a color toward white, for banded rows. */
const tint = (hex: string, toWhite: number): Rgb => {
  const c = rgb(hex);
  const mix = (v: number) => v + (1 - v) * toWhite;
  return { red: mix(c.red), green: mix(c.green), blue: mix(c.blue) };
};

const DEFAULT_HEADER = '#1f2933';
const HIGHEST: Rgb = { red: 0.85, green: 0.94, blue: 0.86 };
const LOWEST: Rgb = { red: 0.99, green: 0.89, blue: 0.8 };

export interface SheetPart {
  /** What it is, for a warning when it fails. */
  label: string;
  requests: object[];
}

/** A column's letter, A to Z. */
const letter = (c: number) => String.fromCharCode(65 + c);

/**
 * The parts to send after the values, in order. The data tab's id is 0. A
 * chart needs a text column first, to name its bars, and at least one number
 * column; the About tab needs `look.about`.
 */
export function sheetParts(rows: string[][], look: SheetLook = {}): SheetPart[] {
  const columns = Math.max(0, ...rows.map((r) => r.length));
  if (!columns || rows.length < 2) return [];
  const body = rows.slice(1);
  const types = Array.from({ length: columns }, (_, c) => columnType(body.map((r) => r[c] ?? '')));
  const range = { sheetId: 0, startRowIndex: 0, endRowIndex: rows.length, startColumnIndex: 0, endColumnIndex: columns };
  const bodyRange = (c: number) => ({ sheetId: 0, startRowIndex: 1, endRowIndex: rows.length, startColumnIndex: c, endColumnIndex: c + 1 });
  const header = look.brand?.color && /^#[0-9a-f]{6}$/i.test(look.brand.color) ? look.brand.color.toLowerCase() : DEFAULT_HEADER;
  const headerText = contrast(rgbOf(header), rgbOf('#ffffff')) >= contrast(rgbOf(header), rgbOf('#000000')) ? '#ffffff' : '#000000';
  const font = look.brand?.font;
  const parts: SheetPart[] = [];

  parts.push({
    label: 'the brand’s look',
    requests: [
      {
        repeatCell: {
          range: { ...range, endRowIndex: 1 },
          cell: { userEnteredFormat: { backgroundColor: rgb(header), textFormat: { bold: true, foregroundColor: rgb(headerText), ...(font ? { fontFamily: font } : {}) } } },
          fields: 'userEnteredFormat(backgroundColor,textFormat)',
        },
      },
      ...(font ? [{ repeatCell: { range: { ...range, startRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { fontFamily: font } } }, fields: 'userEnteredFormat.textFormat.fontFamily' } }] : []),
      { addBanding: { bandedRange: { range: { ...range, startRowIndex: 1 }, rowProperties: { firstBandColor: { red: 1, green: 1, blue: 1 }, secondBandColor: tint(header, 0.9) } } } },
    ],
  });

  const formats = types.flatMap((t, c) => {
    const f = numberFormat(
      body.map((r) => r[c] ?? ''),
      t,
    );
    return f ? [{ repeatCell: { range: bodyRange(c), cell: { userEnteredFormat: { numberFormat: f } }, fields: 'userEnteredFormat.numberFormat' } }] : [];
  });
  if (formats.length) parts.push({ label: 'number formats', requests: formats });

  parts.push({ label: 'a filter on the header row', requests: [{ setBasicFilter: { filter: { range } } }] });

  const numeric = types.flatMap((t, c) => (t === 'money' || t === 'percent' || t === 'number' ? [c] : []));
  if (numeric.length && body.length > 1) {
    const rule = (c: number, fn: 'MAX' | 'MIN', color: Rgb) => {
      const col = letter(c);
      return {
        addConditionalFormatRule: {
          index: 0,
          rule: {
            ranges: [bodyRange(c)],
            booleanRule: { condition: { type: 'CUSTOM_FORMULA', values: [{ userEnteredValue: `=${col}2=${fn}(${col}$2:${col}$${rows.length})` }] }, format: { backgroundColor: color, textFormat: { bold: true } } },
          },
        },
      };
    };
    parts.push({
      label: 'the highest and lowest values marked',
      requests: numeric.filter((c) => c < 26).flatMap((c) => [rule(c, 'MAX', HIGHEST), rule(c, 'MIN', LOWEST)]),
    });
  }

  if (numeric.length && types[0] === 'text' && body.length > 1) {
    const source = (c: number) => ({ sourceRange: { sources: [{ sheetId: 0, startRowIndex: 0, endRowIndex: rows.length, startColumnIndex: c, endColumnIndex: c + 1 }] } });
    parts.push({
      label: 'a chart on its own tab',
      requests: [
        {
          addChart: {
            chart: {
              spec: {
                title: look.about?.caption ?? rows[0]![numeric[0]!] ?? '',
                basicChart: {
                  chartType: 'COLUMN',
                  legendPosition: numeric.length > 1 ? 'BOTTOM_LEGEND' : 'NO_LEGEND',
                  headerCount: 1,
                  axis: [{ position: 'BOTTOM_AXIS', title: rows[0]![0] ?? '' }],
                  domains: [{ domain: source(0) }],
                  series: numeric.slice(0, 6).map((c) => ({ series: source(c), targetAxis: 'LEFT_AXIS' })),
                },
              },
              position: { newSheet: true },
            },
          },
        },
      ],
    });
  }

  if (look.about) {
    const a = look.about;
    const lines = [
      ['Where this table comes from'],
      ['Article', a.article],
      ['Caption', a.caption],
      ...(a.source ? [['Data from', a.source]] : []),
      ...(a.link ? [['Link', a.link]] : []),
      ['Made with', 'Draftsman'],
    ];
    parts.push({
      label: 'the About tab',
      requests: [
        { addSheet: { properties: { sheetId: 1, title: 'About', index: 1 } } },
        {
          updateCells: {
            start: { sheetId: 1, rowIndex: 0, columnIndex: 0 },
            rows: lines.map((cells) => ({ values: cells.map((v) => ({ userEnteredValue: { stringValue: v } })) })),
            fields: 'userEnteredValue',
          },
        },
      ],
    });
  }
  return parts;
}

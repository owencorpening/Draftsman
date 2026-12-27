// A table's Google Sheet beyond its values (panels spec, job 16): the parts
// sheetParts gives, and createSheet sending each on its own against a
// stand-in for Google, so a part Google refuses leaves the sheet usable.

import { describe, expect, it } from 'vitest';

import { Google } from '../src/google.js';
import type { HttpRequest, HttpResponse } from '../src/http.js';
import { columnType, numberFormat, sheetParts } from '../src/sheet-look.js';

const ROWS = [
  ['Town', 'Budget', 'Staffed', 'Since', 'Operators'],
  ['Buda', '$1,200', '12%', '2024-01-15', '3'],
  ['Kyle', '$950.50', '8.5%', '2023-11-02', '5'],
  ['Wimberley', '$2,400', '20%', '2025-03-30', '2'],
];

describe('the parts', () => {
  it('tells money, percentages, dates and numbers apart, and gives each its format', () => {
    const col = (c: number) => ROWS.slice(1).map((r) => r[c]!);
    expect([0, 1, 2, 3, 4].map((c) => columnType(col(c)))).toEqual(['text', 'money', 'percent', 'date', 'number']);
    expect(numberFormat(col(1), 'money')).toEqual({ type: 'CURRENCY', pattern: '$#,##0.00' });
    expect(numberFormat(['$1,200', '$300'], 'money')).toEqual({ type: 'CURRENCY', pattern: '$#,##0' });
    expect(numberFormat(['12%'], 'percent')).toEqual({ type: 'PERCENT', pattern: '0%' });
    expect(numberFormat(col(2), 'percent')).toEqual({ type: 'PERCENT', pattern: '0.0%' });
    expect(numberFormat(col(3), 'date')).toEqual({ type: 'DATE', pattern: 'yyyy-mm-dd' });
    expect(columnType(['$1,200', 'n/a'])).toBe('text');
  });

  it('gives the brand’s look, formats, a filter, the highest and lowest marked, a chart and the About tab', () => {
    const parts = sheetParts(ROWS, { brand: { color: '#2563eb', font: 'Source Sans 3' }, about: { article: 'post.md', caption: 'Budgets by town', source: 'County reports' } });
    expect(parts.map((p) => p.label)).toEqual(['the brand’s look', 'number formats', 'a filter on the header row', 'the highest and lowest values marked', 'a chart on its own tab', 'the About tab']);
    const all = JSON.stringify(parts);
    expect(all).toContain('"fontFamily":"Source Sans 3"');
    expect(all).toContain('"addBanding"');
    // The header's text is white on a dark brand color.
    expect(all).toContain('"foregroundColor":{"red":1,"green":1,"blue":1}');
    expect(all).toContain('=B2=MAX(B$2:B$4)');
    expect(all).toContain('=E2=MIN(E$2:E$4)');
    expect(all).toContain('"newSheet":true');
    expect(all).toContain('"County reports"');
  });

  it('leaves out a chart with nothing to name its bars, and highlights with one row', () => {
    expect(sheetParts([['A', 'B'], ['1', '2'], ['3', '4']]).map((p) => p.label)).not.toContain('a chart on its own tab');
    expect(sheetParts([['Town', 'Budget'], ['Buda', '$1']]).map((p) => p.label)).toEqual(['the brand’s look', 'number formats', 'a filter on the header row']);
    expect(sheetParts([['Only a header']])).toEqual([]);
  });
});

describe('createSheet with the parts', () => {
  /** A stand-in for Google that answers everything, but refuses the batchUpdate holding `refuse`. */
  function google(refuse?: string) {
    const sent: { method: string; url: string; body: string }[] = [];
    const http = async (url: string, req: HttpRequest): Promise<HttpResponse> => {
      sent.push({ method: req.method, url, body: req.body ?? '' });
      const json = (status: number, body: unknown): HttpResponse => ({ status, contentType: 'application/json', body: Buffer.from(JSON.stringify(body)) });
      if (url.includes('oauth2')) return json(200, { access_token: 't', expires_in: 3600, token_type: 'Bearer' });
      if (url.endsWith('/spreadsheets')) return json(200, { spreadsheetId: 's1', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/s1/edit' });
      if (refuse && (req.body ?? '').includes(refuse)) return json(400, { error: { message: 'Invalid requests' } });
      return json(200, {});
    };
    const keys = async ({ env }: { id: string; env: string }) => (env === 'DRAFTSMAN_GOOGLE_REFRESH_TOKEN' ? { key: 'r', from: 'env' as const } : undefined);
    return { sent, g: new Google({ http, keys, client: { id: '123456789012-test0client.apps.googleusercontent.com', from: 'config' } }) };
  }

  it('sends each part as its own batchUpdate, between the values and the sharing', async () => {
    const { sent, g } = google();
    const made = await g.createSheet('Budgets', ROWS, { about: { article: 'post.md', caption: 'Budgets by town' } });
    expect(made).toEqual({ id: 's1', url: 'https://docs.google.com/spreadsheets/d/s1/edit', shared: true });
    const updates = sent.filter((r) => r.url.endsWith(':batchUpdate'));
    expect(updates).toHaveLength(sheetParts(ROWS, { about: { article: 'post.md', caption: 'Budgets by town' } }).length + 1);
    expect(sent.at(-1)!.url).toContain('/permissions');
  });

  it('a part Google refuses is named, and the sheet is still made and shared', async () => {
    const { g } = google('addChart');
    const made = await g.createSheet('Budgets', ROWS, {});
    expect(made).toMatchObject({ id: 's1', shared: true, extrasFailed: ['a chart on its own tab'] });
  });

  it('with no look asked for, sends none of the parts, as before', async () => {
    const { sent, g } = google();
    await g.createSheet('Budgets', ROWS);
    expect(sent.filter((r) => r.url.endsWith(':batchUpdate'))).toHaveLength(1);
  });
});

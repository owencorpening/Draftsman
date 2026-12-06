import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { adapterFor, analyze, docIdOf, FormatError, gdocViewOf, type GoogleDocument } from '../src/formats/index.js';

const fixtures = path.join(import.meta.dirname, 'fixtures', 'gdoc');
const root = path.join(import.meta.dirname, '..');

const load = async (name: string): Promise<GoogleDocument> => JSON.parse(await readFile(path.join(fixtures, name), 'utf8')) as GoogleDocument;

/** demo/article.md without its opening comment, which a Doc has no place for. */
async function demoBody(): Promise<string> {
  const text = await readFile(path.join(root, 'demo', 'article.md'), 'utf8');
  return text.replace(/^<!--[\s\S]*?-->\n\n/, '');
}

interface Element {
  startIndex?: number;
  endIndex?: number;
  paragraph?: { elements?: { textRun?: { content?: string } }[] };
  table?: unknown;
}

/** The body element whose text starts with `text`. */
function elementStarting(doc: GoogleDocument, text: string): Element {
  const found = (doc.body!.content as Element[]).find((el) => el.paragraph?.elements?.[0]?.textRun?.content?.startsWith(text));
  if (!found) throw new Error(`no paragraph starting ${text}`);
  return found;
}

describe('reading a Google Doc as a markdown view', () => {
  it('reads the demo article as the same markdown, with its quote style named', async () => {
    const doc = await load('demo.json');
    const view = gdocViewOf(doc, { quoteStyles: ['HEADING_6'] });
    expect(view.kind).toBe('gdoc');
    expect(view.target).toBe(doc.documentId);
    expect(view.version).toBe(doc.revisionId);
    expect(view.text).toBe(await demoBody());
  });

  it('gives the finders what they find in the markdown demo', async () => {
    const view = gdocViewOf(await load('demo.json'), { quoteStyles: ['HEADING_6'] });
    const fromDoc = analyze(view.text);
    expect(fromDoc).toEqual(analyze(await demoBody()));
    expect(fromDoc.slots).toHaveLength(3);
    expect(fromDoc.tables[0]!.align).toEqual(['left', 'right', 'right', 'right']);
    expect(fromDoc.blockquotes).toHaveLength(1);
    expect(fromDoc.summary?.points).toHaveLength(4);
  });

  it('finds no blockquotes when no quote style is named, since Docs has none of its own', async () => {
    const view = gdocViewOf(await load('demo.json'));
    expect(analyze(view.text).blockquotes).toEqual([]);
    expect(view.text).toContain('###### The cheapest water system');
  });

  it('turns each kind of Doc content into markdown', async () => {
    const view = gdocViewOf(await load('features.json'), { quoteStyles: ['HEADING_6'] });
    expect(view.text).toBe(await readFile(path.join(fixtures, 'features.md'), 'utf8'));

    const a = analyze(view.text);
    // Typed list markers and hashes are text, not structure.
    expect(a.lists.map((l) => [l.ordered, l.items.map((i) => i.text)])).toEqual([
      [false, ['Top item', 'Back at the top']],
      [true, ['First step', 'Second step']],
    ]);
    expect(a.lists[0]!.items[0]!.children.map((i) => i.text)).toEqual(['Nested item']);
    // A merged cell keeps the columns lined up; a pipe in a cell is escaped.
    expect(a.tables[0]!.align).toEqual(['center', 'right', 'right']);
    expect(a.tables[0]!.rows).toEqual([
      ['North', '10', '12'],
      ['Both | halves', '22', ''],
    ]);
    // A typed caption is a caption the figure finder reads.
    expect(a.figures).toEqual([{ line: expect.any(Number), number: '1' }]);
    // Suggested deletions are gone; suggested insertions are kept. A link to a heading in the Doc is text.
    expect(view.text).toContain('A sentence with a kept word.');
    expect(view.text).not.toContain('deleted');
    expect(view.text).toContain('See the summary below, after a tab.');
    // Pictures point at the Doc's inline objects, linked when the picture has a link.
    expect(view.text).toContain('![a pixel with alt text](gdoc:kix.pixel)');
    expect(view.text).toContain('[![a linked pixel](gdoc:kix.linked)](https://example.com/sheet)');
  });

  it('maps every view line back to the index range of the paragraph or table it came from', async () => {
    const doc = await load('features.json');
    const view = gdocViewOf(doc, { quoteStyles: ['HEADING_6'] });
    const lines = view.text.split('\n').slice(0, -1);
    lines.forEach((line, i) => {
      if (line === '') expect(view.source(i + 1)).toBeUndefined();
      else expect(view.source(i + 1), line).toMatchObject({ kind: 'gdoc', startIndex: expect.any(Number), endIndex: expect.any(Number) });
    });
    const at = (text: string) => view.source(lines.indexOf(text) + 1);

    const first = elementStarting(doc, 'First line');
    expect(at('First line')).toEqual({ kind: 'gdoc', startIndex: first.startIndex, endIndex: first.endIndex, element: 'paragraph' });
    expect(at('second line after a soft break')).toEqual({ kind: 'gdoc', startIndex: first.startIndex, endIndex: first.endIndex, element: 'paragraph', part: 1 });
    // The range is the paragraph's own text, newline included.
    expect(first.endIndex! - first.startIndex!).toBe('First line\u000bsecond line after a soft break\n'.length);

    const table = (doc.body!.content as Element[]).find((el) => el.table)!;
    const header = lines.findIndex((l) => l.startsWith('| Region'));
    expect(view.source(header + 1)).toEqual({ kind: 'gdoc', startIndex: table.startIndex, endIndex: table.endIndex, element: 'table', row: 0 });
    expect(view.source(header + 2)).toEqual({ kind: 'gdoc', startIndex: table.startIndex, endIndex: table.endIndex, element: 'table' });
    expect(view.source(header + 4)).toMatchObject({ element: 'table', row: 2 });
    // The title is the first paragraph, right after the section break at index 0.
    expect(view.source(1)).toMatchObject({ startIndex: 1, element: 'paragraph' });
    expect(view.source(0)).toBeUndefined();
    expect(view.source(lines.length + 1)).toBeUndefined();
  });

  it('reads a merged cell whether Docs keeps the cells it covers or leaves them out', async () => {
    const doc = await load('features.json');
    const table = (doc.body!.content as { table?: { tableRows: { tableCells: unknown[] }[] } }[]).find((el) => el.table)!.table!;
    table.tableRows[2]!.tableCells.pop();
    const view = gdocViewOf(doc, { quoteStyles: ['HEADING_6'] });
    expect(view.text).toContain('| Both \\| halves | 22 | |');
  });

  it('reads the first tab of a Doc fetched with its tabs, or the tab asked for', async () => {
    const flat = await load('features.json');
    const demo = await load('demo.json');
    const tabbed: GoogleDocument = {
      documentId: flat.documentId,
      revisionId: flat.revisionId,
      tabs: [
        { tabProperties: { tabId: 't.0', title: 'Features' }, documentTab: { body: flat.body, lists: flat.lists, inlineObjects: flat.inlineObjects } },
        { tabProperties: { tabId: 't.1', title: 'Parent' }, documentTab: { body: { content: [] } }, childTabs: [{ tabProperties: { tabId: 't.2' }, documentTab: { body: demo.body, lists: demo.lists } }] },
      ],
    };
    const options = { quoteStyles: ['HEADING_6' as const] };
    expect(gdocViewOf(tabbed, options).text).toBe(gdocViewOf(flat, options).text);
    expect(gdocViewOf(tabbed, { ...options, tabId: 't.2' }).text).toBe(await demoBody());
    expect(() => gdocViewOf(tabbed, { tabId: 't.9' })).toThrow(/no tab t\.9/);
    expect(() => gdocViewOf(flat, { tabId: 't.0' })).toThrow(/without its tabs/);
  });

  it("says plainly when the Docs API's answer can't be read", async () => {
    const doc = await load('features.json');
    expect(() => gdocViewOf({ ...doc, documentId: undefined })).toThrow(FormatError);
    expect(() => gdocViewOf({ ...doc, revisionId: undefined })).toThrow(/no revision ID/);
    expect(() => gdocViewOf({ documentId: 'x', revisionId: 'y' })).toThrow(/no document body/);
  });

  it('takes a Doc link or ID, and still keeps Docs out of the tools until the door opens', () => {
    const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdef';
    expect(docIdOf(`https://docs.google.com/document/d/${id}/edit?tab=t.0`)).toBe(id);
    expect(docIdOf(`https://docs.google.com/document/u/1/d/${id}/edit`)).toBe(id);
    expect(docIdOf(id)).toBe(id);
    expect(() => docIdOf('https://docs.google.com/spreadsheets/d/abc/edit')).toThrow(FormatError);
    expect(() => adapterFor(`https://docs.google.com/document/d/${id}/edit`)).toThrow(/looks like a Google Doc, and Google Docs can't be opened here/);
  });
});

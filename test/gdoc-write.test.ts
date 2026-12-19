import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { analyze, FormatError, gdocViewOf, planGdocEdit, StaleViewError, writeGdoc, type GdocWriteOptions, type GoogleDocument } from '../src/formats/index.js';
import { FakeDocs } from './fake-docs.js';

const fixtures = path.join(import.meta.dirname, 'fixtures', 'gdoc');
const load = async (name: string): Promise<GoogleDocument> => JSON.parse(await readFile(path.join(fixtures, name), 'utf8')) as GoogleDocument;

const options: GdocWriteOptions = { quoteStyles: ['HEADING_6'], imageUri: async (src) => `https://example.com/uploaded/${src}` };

/** A picture written to a Doc reads back with no alt text: the Docs API can't set one. */
const NEW_PICTURE = /!\[\]\(gdoc:kix\.made\d+\)/g;
const pictures = (text: string) => text.replace(NEW_PICTURE, 'PICTURE').replace(/!\[[^\]]*\]\(pic\.png\)/g, 'PICTURE');

/** The same edits the Word writer's tests make: a picture with its credit, a table swapped for its image and caption, list and text changes. */
function jobEdits(text: string): string {
  let t = text.replace(
    '![a small-town water tower at sunrise](draftsman:pending)',
    '![a small-town water tower at sunrise](pic.png)\n\n*Photo: A. Photographer, [Pixabay license](https://pixabay.com/service/license-summary/)*',
  );
  t = t.replace(/\| Cost \|[\s\S]*?\| Saving for replacement \| 8% \|\n/, '[![Where the money goes](pic.png)](https://docs.google.com/spreadsheets/d/abc)\n\n*Figure 1. Where the money goes.*\n');
  t = t.replace('- Pairing a trainee', '- A new point.\n- Pairing a trainee');
  t = t.replace('Towns that get through', 'Towns that **get through**');
  return `${t}\n1. One\n1. Two\n    1. Nested under two\n`;
}

type Json = Record<string, unknown>;
const content = (doc: GoogleDocument) => doc.body!.content as unknown as Json[];
/** An element without its indices, which move whenever anything before it changes. */
function unplaced(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(unplaced);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => (k === 'startIndex' || k === 'endIndex' ? [] : [[k, unplaced(x)]])));
  return v;
}
const text = (el: Json) => ((el.paragraph as { elements?: { textRun?: { content?: string } }[] } | undefined)?.elements ?? []).map((e) => e.textRun?.content ?? '').join('');

async function setup(name = 'demo.json') {
  const doc = await load(name);
  const docs = new FakeDocs(doc);
  return { doc, docs, view: gdocViewOf(doc, options) };
}

describe('the Docs stand-in the writer is tested against', () => {
  it('holds the fixtures exactly as the Docs API gives them', async () => {
    for (const name of ['demo.json', 'features.json']) {
      const doc = await load(name);
      expect(new FakeDocs(doc).document(), name).toEqual(doc);
    }
  });
});

describe('writing a job’s edit into a Google Doc', () => {
  it('makes the Doc read back as the new text, in one batch sent with the revision it was read at', async () => {
    const { doc, docs, view } = await setup();
    const wanted = jobEdits(view.text);
    const result = await writeGdoc(view, wanted, docs, options);
    expect(pictures(result.view.text)).toBe(pictures(wanted));
    expect(docs.batches).toHaveLength(1);
    expect(docs.batches[0]!.writeControl).toEqual({ requiredRevisionId: doc.revisionId });
    expect(result.view.version).not.toBe(doc.revisionId);

    const a = analyze(result.view.text);
    expect(a.slots).toHaveLength(2);
    expect(a.tables).toHaveLength(1);
    expect(a.figures).toEqual([{ line: expect.any(Number), number: '1' }]);
    expect(a.summary?.points.map((p) => p.markdown)).toContain('A new point.');
    // The table image links to its sheet; the picture is the uploaded file.
    expect(result.view.text).toMatch(/\[!\[\]\(gdoc:kix\.made\d+\)\]\(https:\/\/docs\.google\.com\/spreadsheets\/d\/abc\)/);
    const objects = Object.values((await docs.get(doc.documentId!)).inlineObjects!);
    expect(objects.map((o) => o.inlineObjectProperties?.embeddedObject?.imageProperties?.contentUri)).toEqual(['https://example.com/uploaded/pic.png', 'https://example.com/uploaded/pic.png']);
  });

  it('builds every kind of block from markdown so it reads back the same', async () => {
    const { docs, view } = await setup();
    const markdown = (await readFile(path.join(fixtures, 'features.md'), 'utf8')).replace(/\(gdoc:kix\.\w+\)/g, '(pic.png)');
    const result = await writeGdoc(view, markdown, docs, options);
    expect(pictures(result.view.text)).toBe(pictures(markdown));
    const a = analyze(result.view.text);
    expect(a.tables[0]!.align).toEqual(['center', 'right', 'right']);
    expect(a.lists[0]!.items[0]!.children.map((i) => i.text)).toEqual(['Nested item']);
    expect(a.blockquotes).toHaveLength(1);
    // A table's first row is its header row in Docs too.
    const table = content(await docs.get(view.target)).find((el) => el.table)!.table as { tableRows: Json[] };
    expect(table.tableRows[0]!.tableRowStyle).toMatchObject({ tableHeader: true });
  });

  it('leaves every block it didn’t change as it was', async () => {
    const { doc, docs, view } = await setup();
    const result = await writeGdoc(view, view.text.replace('The numbers show how thin the bench is:', 'The numbers show how thin the bench really is:'), docs, options);
    expect(result.view.text).toContain('how thin the bench really is:');
    const before = content(doc).map(unplaced);
    const after = content(await docs.get(view.target)).map(unplaced);
    expect(after).toHaveLength(before.length);
    const changed = after.flatMap((el, i) => (JSON.stringify(el) === JSON.stringify(before[i]) ? [] : [i]));
    expect(changed).toEqual([content(doc).findIndex((el) => text(el).startsWith('The numbers show'))]);
  });

  it('gives a rewritten paragraph the look of the one it replaces', async () => {
    const doc = await load('demo.json');
    const el = content(doc).find((e) => text(e).startsWith('Small systems')) as { paragraph: { paragraphStyle: Json; elements: { textRun: { textStyle: Json } }[] } };
    el.paragraph.paragraphStyle.alignment = 'CENTER';
    el.paragraph.elements[0]!.textRun.textStyle = { weightedFontFamily: { fontFamily: 'Lora', weight: 400 }, fontSize: { magnitude: 13, unit: 'PT' } };
    const docs = new FakeDocs(doc);
    const view = gdocViewOf(doc, options);
    await writeGdoc(view, view.text.replace("Small systems don't fail", "Small systems don't **really** fail"), docs, options);
    const now = content(await docs.get(view.target)).find((e) => text(e).startsWith('Small systems')) as { paragraph: { paragraphStyle: Json; elements: { textRun: { content: string; textStyle: Json } }[] } };
    expect(now.paragraph.paragraphStyle.alignment).toBe('CENTER');
    expect(now.paragraph.elements.map((e) => [e.textRun.content.replace('\n', ''), e.textRun.textStyle])).toEqual([
      ["Small systems don't ", { weightedFontFamily: { fontFamily: 'Lora', weight: 400 }, fontSize: { magnitude: 13, unit: 'PT' } }],
      ['really', { weightedFontFamily: { fontFamily: 'Lora', weight: 400 }, fontSize: { magnitude: 13, unit: 'PT' }, bold: true }],
      [' fail because the pipes are old. They fail because nobody is left who knows which valve sticks.', { weightedFontFamily: { fontFamily: 'Lora', weight: 400 }, fontSize: { magnitude: 13, unit: 'PT' } }],
    ]);
  });

  it('puts a block it took out back as it was, for undo', async () => {
    const doc = await load('demo.json');
    const el = content(doc).find((e) => text(e).startsWith('At eight cents')) as { paragraph: { paragraphStyle: Json; elements: { textRun: { textStyle: Json } }[] } };
    el.paragraph.paragraphStyle.spaceAbove = { magnitude: 12, unit: 'PT' };
    el.paragraph.elements[0]!.textRun.textStyle = { foregroundColor: { color: { rgbColor: { red: 0.4 } } } };
    const original = unplaced(el);
    const docs = new FakeDocs(doc);
    const view = gdocViewOf(doc, options);
    const line = view.text.split('\n').find((l) => l.startsWith('At eight cents'))!;
    const removed = await writeGdoc(view, view.text.replace(`${line}\n\n`, ''), docs, options);
    expect(removed.saved.map((s) => s.lines)).toEqual([[line]]);
    const back = await writeGdoc(removed.view, view.text, docs, { ...options, restore: removed.saved });
    expect(back.view.text).toBe(view.text);
    expect(unplaced(content(await docs.get(view.target)).find((e) => text(e).startsWith('At eight cents')))).toEqual(original);
  });

  it('puts a table taken out back with its own look, not a new table’s padding', async () => {
    const doc = await load('demo.json');
    type Cell = { tableCellStyle: Json; content: Json[] };
    type T = { tableStyle: Json; tableRows: { tableRowStyle: Json; tableCells: Cell[] }[] };
    const tableOf = (d: GoogleDocument) => (content(d).filter((e) => e.table)[1] as { table: T }).table;
    const t = tableOf(doc);
    // The second table as a Word file brings it in, given a look of its own: a shaded header, a row height, a fixed column.
    t.tableRows[0]!.tableCells.forEach((c) => (c.tableCellStyle.backgroundColor = { color: { rgbColor: { red: 0.9, green: 0.9, blue: 0.9 } } }));
    t.tableRows[1]!.tableRowStyle.minRowHeight = { magnitude: 20, unit: 'PT' };
    t.tableStyle.tableColumnProperties = t.tableRows[0]!.tableCells.map((_, i) => (i === 0 ? { widthType: 'FIXED_WIDTH', width: { magnitude: 200, unit: 'PT' } } : { widthType: 'EVENLY_DISTRIBUTED' }));
    const docs = new FakeDocs(doc);
    const view = gdocViewOf(doc, options);
    const lines = view.text.split('\n');
    const start = lines.findIndex((l) => l.startsWith('| Cost'));
    let end = start;
    while (lines[end + 1]?.startsWith('|')) end++;
    const tableText = lines.slice(start, end + 1).join('\n');
    const removed = await writeGdoc(view, view.text.replace(tableText, '![Where the money goes](pic.png)'), docs, options);
    const back = await writeGdoc(removed.view, view.text, docs, { ...options, restore: removed.saved });
    expect(back.view.text).toBe(view.text);

    const restored = tableOf(await docs.get(view.target));
    const cells = restored.tableRows.flatMap((r) => r.tableCells.map((c) => c.tableCellStyle));
    // No padding where the original gave none; a new Docs table would have 5 points on every side.
    for (const c of cells) for (const f of ['paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight']) expect(c[f]).toEqual({ magnitude: 0, unit: 'PT' });
    expect(cells.map((c) => c.contentAlignment)).toEqual(t.tableRows.flatMap((r) => r.tableCells.map((c) => c.tableCellStyle.contentAlignment)));
    expect(restored.tableRows[0]!.tableCells.map((c) => c.tableCellStyle.backgroundColor)).toEqual(t.tableRows[0]!.tableCells.map((c) => c.tableCellStyle.backgroundColor));
    expect(restored.tableRows[1]!.tableRowStyle.minRowHeight).toEqual({ magnitude: 20, unit: 'PT' });
    expect((restored.tableStyle.tableColumnProperties as Json[])[0]).toEqual({ widthType: 'FIXED_WIDTH', width: { magnitude: 200, unit: 'PT' } });
    const alignments = (tt: T) => tt.tableRows.flatMap((r) => r.tableCells.map((c) => ((c.content[0] as { paragraph: { paragraphStyle: Json } }).paragraph.paragraphStyle.alignment ?? 'START')));
    expect(alignments(restored)).toEqual(alignments(t));
  });

  it('rewrites a whole list as one list when any item of it changes', async () => {
    const { docs, view } = await setup();
    const result = await writeGdoc(view, view.text.replace('Nearly half of operators', 'Almost half of operators'), docs, options);
    expect(result.view.text).toContain('- Almost half of operators');
    const items = content(await docs.get(view.target)).filter((el) => (el.paragraph as { bullet?: unknown } | undefined)?.bullet);
    const ids = new Set(items.map((el) => (el.paragraph as { bullet: { listId: string } }).bullet.listId));
    expect(items).toHaveLength(4);
    expect(ids.size).toBe(1);
    expect([...ids][0]).not.toBe('kix.summary');
  });

  it('keeps to the rules Docs has about the body’s last newline and the newline before a table', async () => {
    const { docs, view } = await setup();
    let t = view.text.replace('The numbers show how thin the bench is:\n\n', '');
    t = t.replace(/- Pairing a trainee.*\n$/, '');
    t = t.replace("The budget is just as thin. A small system spends most of what it collects keeping the lights on, and very little on what's under the street.\n\n", '');
    t = t.replace('| Cost |', 'A new paragraph right before the table.\n\n| Cost |');
    t += '\nA paragraph at the very end.\n';
    const result = await writeGdoc(view, t, docs, options);
    expect(result.view.text).toBe(t);
  });

  it('adds a table where none was, and takes one out', async () => {
    const { docs, view } = await setup('features.json');
    const t = view.text.replace(/\| Region[\s\S]*?\| 22 \| \|\n\n/, '').replace('Between the lists.', 'Between the lists.\n\n| A | B |\n| --- | ---: |\n| 1 | 2 |');
    const result = await writeGdoc(view, t, docs, options);
    expect(pictures(result.view.text)).toBe(pictures(t.replace('| --- | ---: |', '| :--- | ---: |')));
  });

  it('refuses what it can’t write, and sends nothing', async () => {
    const { doc, docs, view } = await setup();
    const plain = gdocViewOf(doc);
    await expect(writeGdoc(plain, `${plain.text}\n> A quote with no quote style named.\n`, docs, { imageUri: options.imageUri })).rejects.toThrow(/no quote style is named/);
    await expect(writeGdoc(view, view.text.replace('(draftsman:pending)', '(pic.png)'), docs, { quoteStyles: ['HEADING_6'] })).rejects.toThrow(/no uploader/);
    await expect(writeGdoc({ ...view, kind: 'markdown' }, 'x', docs, options)).rejects.toBeInstanceOf(FormatError);
    expect(docs.batches).toHaveLength(0);
    expect(await docs.get(doc.documentId!)).toEqual(doc);
  });

  it('refuses a stale view, and the revision check stops a batch made on an old reading', async () => {
    const { doc, docs, view } = await setup();
    await writeGdoc(view, view.text.replace('What helps', 'What helps most'), docs, options);
    await expect(writeGdoc(view, view.text.replace('Summary', 'In short'), docs, options)).rejects.toBeInstanceOf(StaleViewError);
    // A batch planned on the old reading is refused by Google's own check.
    const late = await planGdocEdit(view, doc, view.text.replace('Summary', 'In short'), options);
    await expect(docs.batchUpdate(doc.documentId!, late)).rejects.toThrow(/revision/);
    expect((await docs.get(doc.documentId!)).body).toEqual((await docs.get(doc.documentId!)).body);
  });

  it('puts a new picture in at the size it is given, and leaves the size to Google when there is none', async () => {
    const { doc, view } = await setup();
    const wanted = jobEdits(view.text);
    const sizes = (edit: { requests: Record<string, unknown>[] }) =>
      edit.requests.flatMap((r) => ('insertInlineImage' in r ? [(r.insertInlineImage as { objectSize?: unknown }).objectSize] : []));
    const sized = await planGdocEdit(view, doc, wanted, { ...options, pictureSize: async () => ({ width: 333.3, height: 133.3 }) });
    expect(sizes(sized)).toEqual([
      { width: { magnitude: 333.3, unit: 'PT' }, height: { magnitude: 133.3, unit: 'PT' } },
      { width: { magnitude: 333.3, unit: 'PT' }, height: { magnitude: 133.3, unit: 'PT' } },
    ]);
    expect(sizes(await planGdocEdit(view, doc, wanted, options))).toEqual([undefined, undefined]);
  });

  it('moves a picture already in the Doc by its own address and size, and sends nothing for no change', async () => {
    const { docs, view } = await setup('features.json');
    const pixel = '![a pixel with alt text](gdoc:kix.pixel)';
    const result = await writeGdoc(view, view.text.replace(`${pixel}\n\n`, '').replace('Between the lists.', `Between the lists.\n\n${pixel}`), docs, options);
    expect(result.view.text).toMatch(/Between the lists\.\n\n!\[\]\(gdoc:kix\.made1\)/);
    const doc = await docs.get(view.target);
    expect(doc.inlineObjects!['kix.made1']!.inlineObjectProperties!.embeddedObject!.imageProperties!.contentUri).toBe('https://lh7-rt.googleusercontent.com/docsz/example');
    const insert = docs.batches[0]!.requests.find((r) => 'insertInlineImage' in r)!.insertInlineImage as { objectSize?: unknown };
    expect(insert.objectSize).toEqual({ width: { magnitude: 4, unit: 'PT' }, height: { magnitude: 3, unit: 'PT' } });

    const same = await writeGdoc(result.view, result.view.text, docs, options);
    expect(same.splices).toEqual([]);
    expect(docs.batches).toHaveLength(1);
  });
});

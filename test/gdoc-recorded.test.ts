// The Docs stand-in and the writer, held to what Google did in the Google
// spike (scripts/spike-gdoc.ts). Each recorded batch is replayed on FakeDocs
// from the Doc Google started from, and must leave the Doc Google gave back.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { gdocViewOf, planGdocEdit, StaleViewError, writeGdoc, type DocsBatch, type DocsClient, type GoogleDocument } from '../src/formats/index.js';
import { FakeDocs } from './fake-docs.js';

const recorded = path.join(import.meta.dirname, 'fixtures', 'gdoc', 'recorded');
const load = async <T = GoogleDocument>(name: string): Promise<T> => JSON.parse(await readFile(path.join(recorded, `${name}.json`), 'utf8')) as T;

const options = { quoteStyles: ['HEADING_6' as const] };

/**
 * The parts a writer reads, with the IDs Google makes up (lists, pictures,
 * headings) renumbered in the order they appear, so a Doc from Google and
 * one from the stand-in can be compared.
 */
function comparable(doc: GoogleDocument): unknown {
  const ids = new Map<string, string>();
  const text = JSON.stringify({ body: doc.body, lists: doc.lists, inlineObjects: doc.inlineObjects }).replace(/"((?:kix|h)\.[A-Za-z0-9]+)"/g, (_m, id: string) => {
    if (!ids.has(id)) ids.set(id, `${id.split('.')[0]}.${ids.size + 1}`);
    return `"${ids.get(id)}"`;
  });
  return JSON.parse(text);
}

const BATCHES = ['c1-fill', 'c2-paragraph', 'c2-list-item', 'c2-before-table', 'c2-add-table', 'c2-undo'];

describe('the Docs stand-in, against what Google did', () => {
  for (const name of BATCHES) {
    it(`${name}: the recorded batch leaves the Doc Google gave back`, async () => {
      const before = await load(`${name}-before`);
      const batch = await load<DocsBatch>(`${name}-batch`);
      const docs = new FakeDocs(before);
      await docs.batchUpdate(before.documentId!, batch);
      expect(comparable(docs.document())).toEqual(comparable(await load(`${name}-after`)));
    });
  }

  // #50: a Doc made from a Word file, its first table taken out and put back by the writer.
  it('w1, w2: a Doc made from a Word file, a table taken out and put back, leaves the Docs Google gave back', async () => {
    const steps: [string, string][] = [['w1-remove-before', 'w1-remove'], ['w1-remove-after', 'w2-restore']];
    for (const [from, name] of steps) {
      const before = await load(from);
      const docs = new FakeDocs(before);
      await docs.batchUpdate(before.documentId!, await load<DocsBatch>(`${name}-batch`));
      expect(comparable(docs.document()), name).toEqual(comparable(await load(`${name}-after`)));
    }
  });

  it('refuses each batch Google refused, with Google’s message', async () => {
    for (const name of ['c1-fill', 'c2-add-table']) {
      const before = await load(`${name}-before`);
      const { refusals } = await load<{ refusals: { answer: { error: { message: string } }; batch: DocsBatch }[] }>(`${name}-refused`);
      expect(refusals.length, name).toBeGreaterThan(0);
      for (const r of refusals) {
        await expect(new FakeDocs(before).batchUpdate(before.documentId!, r.batch), name).rejects.toThrow(r.answer.error.message);
      }
    }
  });

  it('refuses a stale revision in Google’s words', async () => {
    const doc = await load('c2-paragraph-before');
    const google = (await load<{ answer: { error: { message: string } } }>('d-stale-revision')).answer.error.message;
    const shape = new RegExp(`^${google.replace(/'[^']*'/, "'[^']*'").replace(/[.]/g, '\\.')}$`);
    const docs = new FakeDocs(doc);
    await expect(docs.batchUpdate(doc.documentId!, { requests: [], writeControl: { requiredRevisionId: 'an-old-revision' } })).rejects.toThrow(shape);
  });
});

describe('the writer, on the Docs Google gave', () => {
  it('fills a new, empty Doc without leaving an empty paragraph at the top, and sends nothing Google refuses', async () => {
    const empty = (await load<{ document: GoogleDocument }>('b-get')).document;
    const article = (await readFile(path.join(import.meta.dirname, '..', 'demo', 'article.md'), 'utf8')).replace(/^<!--[\s\S]*?-->\n+/, '');
    const docs = new FakeDocs(empty);
    const result = await writeGdoc(gdocViewOf(empty, options), article, docs, options);
    expect(result.view.text).toBe(article);
    const content = docs.document().body!.content!;
    expect(content[0]!.sectionBreak).toBeDefined();
    expect(content[1]!.paragraph?.elements?.[0]?.textRun?.content).toBe('Who Keeps the Water Running in a Town of 800\n');
    // Table cells never get pageBreakBefore, which Google refuses there.
    expect(docs.batches).toHaveLength(1);
  });

  it('adds a table at the end of a Doc Google wrote, with nothing Google refuses', async () => {
    const before = await load('c2-add-table-before');
    const docs = new FakeDocs(before);
    const view = gdocViewOf(before, options);
    const wanted = `${view.text}\n| Spike | Value |\n| :--- | ---: |\n| Rows | 2 |\n`;
    expect((await writeGdoc(view, wanted, docs, options)).view.text).toBe(wanted);
  });

  it('takes a Word table out and puts it back with the batches recorded on Google (#50)', async () => {
    const before = await load('w1-remove-before');
    const view = gdocViewOf(before, options);
    const lines = view.text.split('\n');
    const start = lines.findIndex((l) => l.startsWith('|'));
    let end = start;
    while (lines[end + 1]?.startsWith('|')) end++;
    const removedText = [...lines.slice(0, start), 'The table was here.', ...lines.slice(end + 1)].join('\n');
    const remove = await planGdocEdit(view, before, removedText, options);
    expect({ requests: remove.requests, writeControl: remove.writeControl }).toEqual(await load<DocsBatch>('w1-remove-batch'));
    expect(remove.saved).toEqual(await load('w1-remove-saved'));

    const removed = await load('w1-remove-after');
    const restore = await planGdocEdit(gdocViewOf(removed, options), removed, view.text, { ...options, restore: remove.saved });
    expect({ requests: restore.requests, writeControl: restore.writeControl }).toEqual(await load<DocsBatch>('w2-restore-batch'));
  });

  it('puts the Word table back as Google showed it: Word’s cell margins, tight lines, no pinned header, no empty line above', async () => {
    const after = await load('w2-restore-after');
    const content = after.body!.content!;
    const t = content.find((e) => e.table)!;
    const prior = content[content.indexOf(t) - 1]!;
    expect(prior.paragraph?.elements?.map((e) => e.textRun?.content).join('')).toBe('The numbers show how thin the bench is:\n');
    const rows = (t.table as unknown as { tableRows: { tableRowStyle: Record<string, unknown>; tableCells: { tableCellStyle: Record<string, unknown>; content: { paragraph: { paragraphStyle: Record<string, unknown> } }[] }[] }[] }).tableRows;
    expect(rows[0]!.tableRowStyle.tableHeader).toBeUndefined();
    for (const c of rows.flatMap((r) => r.tableCells)) {
      // Google gives a 0 as a unit with no magnitude.
      expect(c.tableCellStyle).toMatchObject({ paddingLeft: { magnitude: 5.4, unit: 'PT' }, paddingRight: { magnitude: 5.4, unit: 'PT' }, paddingTop: { unit: 'PT' }, paddingBottom: { unit: 'PT' } });
      expect((c.tableCellStyle.paddingTop as { magnitude?: number }).magnitude ?? 0).toBe(0);
      expect(c.content[0]!.paragraph.paragraphStyle).toMatchObject({ lineSpacing: 100 });
      for (const f of ['spaceAbove', 'spaceBelow']) expect((c.content[0]!.paragraph.paragraphStyle[f] as { magnitude?: number }).magnitude ?? 0).toBe(0);
    }
    expect(gdocViewOf(after, options).text).toBe(gdocViewOf(await load('w1-remove-before'), options).text);
  });

  it('turns Google’s stale-revision refusal into a stale view, so the job reads the Doc again', async () => {
    const doc = await load('c2-paragraph-before');
    const message = (await load<{ answer: { error: { message: string } } }>('d-stale-revision')).answer.error.message;
    const client: DocsClient = {
      get: async () => doc,
      batchUpdate: async () => {
        throw new Error(`Google answered 400: ${message}`);
      },
    };
    const view = gdocViewOf(doc, options);
    await expect(writeGdoc(view, view.text.replace('Most people', 'Few people'), client, options)).rejects.toBeInstanceOf(StaleViewError);
  });
});

// What stands beside an edit in a Google Doc: tables, lists, links, pictures,
// emoji, section breaks and the Doc's very end. Each test builds a small Doc,
// changes one thing through the writer, and looks for words lost, moved or
// restyled. The last one does the same with random Docs and edits.

import { describe, expect, it } from 'vitest';

import { FormatError, gdocViewOf, planGdocEdit, StaleViewError, writeGdoc, type GdocWriteOptions, type GoogleDocument } from '../src/formats/index.js';
import { FakeDocs } from './fake-docs.js';

const options: GdocWriteOptions = { quoteStyles: ['HEADING_6'], imageUri: async (src) => `https://example.com/${src}` };

type Json = Record<string, unknown>;
type Style = Json | undefined;
const NORMAL = { namedStyleType: 'NORMAL_TEXT', direction: 'LEFT_TO_RIGHT' };
const run = (content: string, textStyle: Style = {}) => ({ textRun: { content, textStyle } });
const pic = (id: string, textStyle: Style = {}) => ({ inlineObjectElement: { inlineObjectId: `kix.${id}`, textStyle } });
/** A paragraph of these parts; its newline is added. */
const p = (...parts: (string | object)[]) => ({ paragraph: { elements: [...parts.map((x) => (typeof x === 'string' ? run(x) : x)), run('\n')], paragraphStyle: { ...NORMAL } } });
const styled = (namedStyleType: string, text: string) => ({ paragraph: { ...p(text).paragraph, paragraphStyle: { ...NORMAL, namedStyleType } } });
const item = (list: 'dots' | 'numbers', level: number, ...parts: (string | object)[]) => ({ paragraph: { ...p(...parts).paragraph, bullet: { listId: `kix.${list}`, ...(level ? { nestingLevel: level } : {}) } } });
const cellOf = (content: object) => ({ content: [content], tableCellStyle: { rowSpan: 1, columnSpan: 1, contentAlignment: 'TOP' } });
const table = (...rows: string[][]) => ({
  table: { rows: rows.length, columns: rows[0]!.length, tableStyle: { tableColumnProperties: rows[0]!.map(() => ({})) }, tableRows: rows.map((r) => ({ tableCells: r.map((t) => cellOf(t ? p(t) : p())), tableRowStyle: {} })) },
});
const BREAK = { sectionBreak: { sectionStyle: { sectionType: 'NEXT_PAGE' } } };

/** A Doc of these elements, with the indices Google would give them. */
function docOf(...content: object[]): GoogleDocument {
  const level = (look: Json) => ({ listProperties: { nestingLevels: Array.from({ length: 9 }, () => look) } });
  const objects = [...new Set([...JSON.stringify(content).matchAll(/"inlineObjectId":"(kix\.\w+)"/g)].map((m) => m[1]!))];
  return new FakeDocs({
    documentId: 'doc',
    revisionId: 'r1',
    body: { content: [{ sectionBreak: {} }, ...content] },
    lists: { 'kix.dots': level({ glyphSymbol: '●' }), 'kix.numbers': level({ glyphType: 'DECIMAL' }) },
    inlineObjects: Object.fromEntries(objects.map((id) => [id, { inlineObjectProperties: { embeddedObject: { imageProperties: { contentUri: `https://lh7-rt.googleusercontent.com/${id}` } } } }])),
  } as unknown as GoogleDocument).document();
}

/** Each element of the Doc as text: runs with a look as [text, look], a section break as "---", an empty paragraph as "". */
function read(doc: GoogleDocument): unknown[] {
  const paragraph = (el: Json) =>
    (el.paragraph as { elements: { textRun?: { content: string; textStyle: Json }; inlineObjectElement?: unknown }[] }).elements.flatMap((e) => {
      if (!e.textRun) return ['PICTURE'];
      const text = e.textRun.content.replace(/\n$/, '');
      return text ? [Object.keys(e.textRun.textStyle).length ? [text, e.textRun.textStyle] : text] : [];
    });
  return (doc.body!.content as unknown as Json[]).slice(1).map((el) => {
    if (el.sectionBreak) return '---';
    if (el.table) return (el.table as { tableRows: { tableCells: { content: Json[] }[] }[] }).tableRows.map((r) => r.tableCells.map((c) => c.content.flatMap(paragraph)));
    const parts = paragraph(el);
    return parts.length === 0 ? '' : parts.length === 1 && typeof parts[0] === 'string' ? parts[0] : parts;
  });
}

async function edit(doc: GoogleDocument, change: (text: string) => string, more: GdocWriteOptions = {}) {
  const docs = new FakeDocs(doc);
  const view = gdocViewOf(doc, options);
  const wanted = change(view.text);
  const result = await writeGdoc(view, wanted, docs, { ...options, ...more });
  return { docs, view, wanted, result, now: read(docs.document()) };
}

const undo = async ({ docs, view, result }: Awaited<ReturnType<typeof edit>>, more: GdocWriteOptions = {}) => {
  const back = await writeGdoc(result.view, view.text, docs, { ...options, ...more, restore: result.saved });
  return { back, now: read(docs.document()) };
};

const link = { link: { url: 'https://example.org/a' } };

describe('what stands beside an edit in a Google Doc', () => {
  it('leaves a table, a list, a link, a picture and emoji on either side as they were', async () => {
    const doc = docOf(
      p('Before 🚰 the table ', run('with a link', link), '.'),
      table(['👩‍🚀 crew', 'Cost'], ['𝒜', '']),
      p('Change this one.'),
      item('dots', 0, 'First 🎈'),
      item('dots', 1, run('nested', { bold: true })),
      p(pic('map'), ' beside words'),
      p('The end.'),
    );
    const before = read(doc);
    const { now, result, wanted } = await edit(doc, (t) => t.replace('Change this one.', 'Changed 🎉 **twice 👍** over.'));
    expect(result.view.text).toBe(wanted);
    before[2] = ['Changed 🎉 ', ['twice 👍', { bold: true }], ' over.'];
    expect(now).toEqual(before);
  });

  it('puts bold, links and a picture on the right words after characters that count as two or more', async () => {
    const { now } = await edit(docOf(p('Old.')), (t) => t.replace('Old.', '👩‍🚀👍🏽 a **b 🚰** c ![](new.png) [d 𝒜](https://example.org/a) e'));
    expect(now).toEqual([['👩‍🚀👍🏽 a ', ['b 🚰', { bold: true }], ' c ', 'PICTURE', ' ', ['d 𝒜', link], ' e']]);
  });

  it('writes at the very end, after a paragraph, a list or a table, and changes the last line', async () => {
    const add = (t: string) => `${t}\nAdded 🎉 last.\n`;
    expect((await edit(docOf(p('One.')), add)).now).toEqual(['One.', 'Added 🎉 last.']);
    const list = await edit(docOf(item('dots', 0, 'a point')), add);
    expect(list.result.view.text).toBe('- a point\n\nAdded 🎉 last.\n');
    expect((await edit(docOf(p('One.'), table(['a', 'b']), p()), add)).now).toEqual(['One.', [[['a'], ['b']]], 'Added 🎉 last.']);
    expect((await edit(docOf(p('One.'), p('Two 🎈.')), (t) => t.replace('Two 🎈.', 'Two and a half 🎈.'))).now).toEqual(['One.', 'Two and a half 🎈.']);
    expect((await edit(docOf(p('One.'), p('Two 🎈.')), (t) => t.replace('\nTwo 🎈.\n', ''))).now).toEqual(['One.', '']);
  });

  it('changes nothing when someone else changes the Doc between the reading and the batch', async () => {
    const doc = docOf(p('Mine.'), p('Theirs.'));
    const docs = new FakeDocs(doc);
    const view = gdocViewOf(doc, options);
    const client = {
      get: (id: string) => docs.get(id),
      batchUpdate: async (id: string, batch: Parameters<FakeDocs['batchUpdate']>[1]) => {
        await docs.batchUpdate(id, { requests: [{ insertText: { location: { index: 1 }, text: 'New first line.\n' } }], writeControl: { requiredRevisionId: 'r1' } });
        return docs.batchUpdate(id, batch);
      },
    };
    await expect(writeGdoc(view, view.text.replace('Theirs.', 'Mine now.'), client, options)).rejects.toBeInstanceOf(StaleViewError);
    expect(read(docs.document())).toEqual(['New first line.', 'Mine.', 'Theirs.']);
  });

  it('rewrites none of a paragraph that stays while the ones around it come and go', async () => {
    // Its bold space can't be shown in markdown, so a rewrite would show; in a real Doc its comments would go too.
    const stays = p(run('Stays ', { bold: true }), 'here.');
    const { now, result } = await edit(docOf(p('Goes.'), stays, p('End.')), (t) => t.replace('Goes.\n\n', '').replace('End.', '- one\n- two\n\nEnd.'));
    expect(now[0]).toEqual([['Stays ', { bold: true }], 'here.']);
    expect(result.saved.map((s) => s.lines)).toEqual([['Goes.']]);
  });

  it('puts a linked picture and a cell’s borders back, for undo', async () => {
    const edge = { color: { color: { rgbColor: { red: 1 } } }, width: { magnitude: 1, unit: 'PT' }, dashStyle: 'SOLID' };
    const t = table(['a', 'b']);
    Object.assign(t.table.tableRows[0]!.tableCells[0]!.tableCellStyle, { borderTop: edge });
    const first = await edit(docOf(p('Top.'), p(pic('map', link)), t, p('End.')), () => 'Top.\n\nEnd.\n');
    expect(first.now).toEqual(['Top.', 'End.']);
    await undo(first, { pictureSource: () => 'map.png' });
    const content = first.docs.document().body!.content as unknown as { paragraph?: { elements: object[] }; table?: { tableRows: { tableCells: { tableCellStyle: object }[] }[] } }[];
    expect(content.find((el) => JSON.stringify(el).includes('inlineObjectElement'))!.paragraph!.elements[0]).toMatchObject({ inlineObjectElement: { textStyle: link } });
    const cells = content.find((el) => el.table)!.table!.tableRows[0]!.tableCells;
    expect(cells[0]!.tableCellStyle).toMatchObject({ borderTop: edge });
    expect(cells[1]!.tableCellStyle).not.toHaveProperty('borderTop');
  });
});

describe('section breaks and tables of contents, which the view doesn’t show', () => {
  const sections = () => docOf(p('One.'), p('Two.'), BREAK, p('Three.'), p('Four.'));

  it('changes, takes out and adds a paragraph right before a break', async () => {
    expect((await edit(sections(), (t) => t.replace('Two.', 'Two 🎈 now.'))).now).toEqual(['One.', 'Two 🎈 now.', '---', 'Three.', 'Four.']);
    expect((await edit(sections(), (t) => t.replace('Two.\n\n', ''))).now).toEqual(['One.', '', '---', 'Three.', 'Four.']);
    expect((await edit(sections(), (t) => t.replace('Two.', 'Two.\n\n| a | b |\n| --- | --- |\n| 1 | 2 |'))).result.view.text).toContain('Two.\n\n| a | b |');
  });

  it('puts a paragraph back on its own side of the break', async () => {
    for (const gone of ['Two.\n\n', 'Three.\n\n']) {
      const { now } = await undo(await edit(sections(), (t) => t.replace(gone, '')));
      expect(now.filter((x) => x !== ''), gone).toEqual(['One.', 'Two.', '---', 'Three.', 'Four.']);
    }
    const swapped = await undo(await edit(sections(), (t) => t.replace('Two.\n\n', '').replace('Three.', 'New.\n\nThree.')));
    expect(swapped.now.filter((x) => x !== '')).toEqual(['One.', 'Two.', '---', 'Three.', 'Four.']);
  });

  it('refuses to delete across a break', async () => {
    await expect(edit(sections(), () => 'One.\n\nFour.\n')).rejects.toThrow(/a section break/);
  });

  it('leaves the newline before a table of contents, which Google won’t delete', async () => {
    const doc = docOf(p('Title.'), BREAK, p('After.'));
    const contents = doc.body!.content!.find((el) => el.sectionBreak && el.startIndex)!;
    delete contents.sectionBreak;
    contents.tableOfContents = { content: [] };
    const view = gdocViewOf(doc, options);
    const { requests } = await planGdocEdit(view, doc, view.text.replace('Title.', 'Heading.'), options);
    expect(requests[0]).toEqual({ deleteContentRange: { range: { startIndex: 1, endIndex: contents.startIndex! - 1 } } });
  });
});

describe('characters Google drops from text it is sent', () => {
  const arrow = '\uf0e0'; // Wingdings' arrow, as Word pastes it

  it('refuses to rewrite or take out words with a symbol-font character, and leaves them alone beside an edit', async () => {
    const doc = docOf(p(`Valve A ${arrow} valve B.`), p('Other.'));
    await expect(edit(doc, (t) => t.replace('valve B', 'valve C'))).rejects.toThrow(/a character from a symbol font/);
    await expect(edit(doc, (t) => t.replace(/^.*\n\n/, ''))).rejects.toThrow(/a character from a symbol font/);
    expect((await edit(doc, (t) => t.replace('Other.', 'Another.'))).now).toEqual([`Valve A ${arrow} valve B.`, 'Another.']);
    await expect(edit(doc, (t) => t.replace('Other.', `Now ${arrow} here.`))).rejects.toBeInstanceOf(FormatError);
  });

  it('keeps bold on its words after a control character', async () => {
    expect((await edit(docOf(p('Old.')), (t) => t.replace('Old.', 'a\u0002b **bold** c'))).now).toEqual([['ab ', ['bold', { bold: true }], ' c']]);
  });
});

it('random edits to random Docs: they read back as asked, and undo gives back every block with its look', async () => {
  let seed = 0;
  const int = (n: number) => Math.floor(((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x80000000) * n);
  const one = <T>(from: T[]): T => from[int(from.length)]!;
  const words = () => Array.from({ length: 1 + int(4) }, () => one(['alpha', 'beta', '🚰 pipe', '👩‍🚀 crew', '数字', 'x*y', 'a_b_c', '1. not', '[b]', 'c|d', '𝒜lg', '# no', '- dash', '<b>'])).join(' ');
  const parts = () =>
    Array.from({ length: 1 + int(3) }, (_, i) => [run((i ? ' ' : '') + words(), one([{}, {}, { bold: true }, { italic: true }, link])), ...(int(8) ? [] : ['\u000b']), ...(int(7) ? [] : [pic(`p${int(1e6)}`)])]).flat();
  const element = (): object[] => {
    const k = int(10);
    if (k < 4) return [p(...parts())];
    if (k < 5) return [styled(one(['HEADING_1', 'HEADING_2', 'HEADING_6']), words())];
    if (k < 6) return [p()];
    if (k < 8) return [item(one(['dots', 'numbers']), 0, ...parts()), p(words())];
    return [p(), table(...Array.from({ length: 1 + int(3) }, () => [words(), int(4) ? words() : '']))];
  };
  const NEW = ['A new line 🎉 here.', '## New 👍 heading', '![](new.png)', '- one 🎈\n- two', '1. first\n1. second', '| H 🚰 | I |\n| :--- | :--- |\n| 1 | **b** |', '> a quote', 'See ![](new.png) and [link](https://example.org/x) 🎉 *end*'];
  // The view joins quotes and lists that stand together and names each new picture itself, and a table written again says its cells are set left.
  const same = (t: string) => t.replace(/!\[\]\([^)]*\)/g, 'PICTURE').replace(/\n>\n(?=> )/g, '\n\n').replace(/:---(?= )/g, '---').replace(/^((?:- |1\. ).*)\n\n(?=- |1\. )/gm, '$1\n');

  for (let n = 1; n <= 400; n++) {
    seed = n * 7919;
    const doc = docOf(...Array.from({ length: 1 + int(7) }, element).flat(), int(2) ? p() : p(words()));
    const done = await edit(doc, (text) => {
      const blocks = text === '' ? [] : text.replace(/\n$/, '').split('\n\n');
      for (let k = 1 + int(3); k > 0; k--) {
        const at = int(blocks.length + 1);
        const what = int(4);
        if (what === 0) blocks.splice(at, 1);
        else if (what === 1 && blocks[at]) blocks[at] = blocks[at].replace(/alpha|beta|pipe|crew/, 'changed 🎯');
        else blocks.splice(at, 0, one(NEW));
      }
      return blocks.length ? `${blocks.join('\n\n')}\n` : '';
    });
    expect(same(done.result.view.text), `edit ${n}`).toBe(same(done.wanted));
    const { back, now } = await undo(done, { pictureSource: () => 'again.png' });
    expect(same(back.view.text), `undo ${n}`).toBe(same(done.view.text));
    expect(now.filter((x) => x !== ''), `looks after undo ${n}`).toEqual(read(doc).filter((x) => x !== ''));
  }
});

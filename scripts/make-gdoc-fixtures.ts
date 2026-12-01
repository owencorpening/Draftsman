// Makes the Google Docs fixtures in test/fixtures/gdoc/: documents.get answers
// written by hand in the Docs API's shape, with the indices Google would give.
//
//   npx tsx scripts/make-gdoc-fixtures.ts
//
// demo.json is demo/article.md as a Doc would hold it: a title, real headings,
// lists and tables, the image placeholders typed as text, and the quote in the
// style the test names as its quote style (Heading 6). features.json has one
// of each thing the reader has to turn into markdown; features.md is what the
// reader should make of it. These stand in until recorded answers from a real
// Doc replace them. Run it again only when a fixture should change, and commit
// the result.

import { writeFile } from 'node:fs/promises';
import path from 'node:path';

type Run = string | { t: string; b?: boolean; i?: boolean; url?: string; heading?: string; ins?: boolean; del?: boolean } | { img: string; url?: string };
interface P {
  runs: Run[];
  style?: string;
  align?: string;
  list?: [string, number];
}
interface Cell {
  runs: Run[];
  align?: string;
  span?: number;
}
type Block = { p: P } | { table: Cell[][] } | { other: string };

const OUT = path.join(import.meta.dirname, '..', 'test', 'fixtures', 'gdoc');

const p = (runs: Run[] | string, opts: Omit<P, 'runs'> = {}): Block => ({ p: { runs: typeof runs === 'string' ? [runs] : runs, ...opts } });

/** Builds documents.get JSON, counting indices as Google does: one per UTF-16 unit, one per picture, one for each table, row and cell start, one after a table. */
function doc(id: string, title: string, blocks: Block[], lists: Record<string, 'bullet' | 'number'>, objects: Record<string, { description?: string; title?: string }>) {
  let at = 1;
  const content: unknown[] = [{ endIndex: 1, sectionBreak: { sectionStyle: { columnSeparatorStyle: 'NONE', contentDirection: 'LEFT_TO_RIGHT', sectionType: 'CONTINUOUS' } } }];

  const paragraph = (para: P) => {
    const start = at;
    const elements: unknown[] = [];
    para.runs.forEach((run, n) => {
      const last = n === para.runs.length - 1;
      if (typeof run !== 'string' && 'img' in run) {
        elements.push({ startIndex: at, endIndex: at + 1, inlineObjectElement: { inlineObjectId: run.img, textStyle: run.url ? { link: { url: run.url } } : {} } });
        at += 1;
        if (last) {
          elements.push({ startIndex: at, endIndex: at + 1, textRun: { content: '\n', textStyle: {} } });
          at += 1;
        }
        return;
      }
      const r = typeof run === 'string' ? { t: run } : run;
      const text = r.t + (last ? '\n' : '');
      const style: Record<string, unknown> = {};
      if (r.b) style.bold = true;
      if (r.i) style.italic = true;
      if (r.url) style.link = { url: r.url };
      if (r.heading) style.link = { headingId: r.heading };
      const textRun: Record<string, unknown> = { content: text, textStyle: style };
      if (r.ins) textRun.suggestedInsertionIds = ['suggest.ins1'];
      if (r.del) textRun.suggestedDeletionIds = ['suggest.del1'];
      elements.push({ startIndex: at, endIndex: at + text.length, textRun });
      at += text.length;
    });
    const paragraphStyle: Record<string, unknown> = { namedStyleType: para.style ?? 'NORMAL_TEXT', direction: 'LEFT_TO_RIGHT' };
    if (para.align) paragraphStyle.alignment = para.align;
    const out: Record<string, unknown> = { elements, paragraphStyle };
    if (para.list) out.bullet = { listId: para.list[0], ...(para.list[1] ? { nestingLevel: para.list[1] } : {}), textStyle: {} };
    return { startIndex: start, endIndex: at, paragraph: out };
  };

  for (const block of blocks) {
    if ('p' in block) content.push(paragraph(block.p));
    else if ('other' in block) {
      // A page break or horizontal rule sits in a paragraph of its own.
      content.push({ startIndex: at, endIndex: at + 2, paragraph: { elements: [{ startIndex: at, endIndex: at + 1, [block.other]: {} }, { startIndex: at + 1, endIndex: at + 2, textRun: { content: '\n', textStyle: {} } }], paragraphStyle: { namedStyleType: 'NORMAL_TEXT' } } });
      at += 2;
    } else {
      const start = at;
      at += 1;
      const columns = block.table[0]!.length;
      const tableRows = block.table.map((cells) => {
        const rowStart = at;
        at += 1;
        const tableCells = cells.map((cell) => {
          const cellStart = at;
          at += 1;
          const inner = paragraph({ runs: cell.runs, ...(cell.align ? { align: cell.align } : {}) });
          return { startIndex: cellStart, endIndex: at, content: [inner], tableCellStyle: { rowSpan: 1, columnSpan: cell.span ?? 1, contentAlignment: 'TOP' } };
        });
        return { startIndex: rowStart, endIndex: at, tableCells, tableRowStyle: { minRowHeight: { unit: 'PT' } } };
      });
      at += 1;
      content.push({ startIndex: start, endIndex: at, table: { rows: tableRows.length, columns, tableRows, tableStyle: {} } });
      // Docs always keeps a paragraph after a table.
      content.push(paragraph({ runs: [''] }));
    }
  }

  const glyphs = (kind: 'bullet' | 'number') =>
    Array.from({ length: 9 }, (_, level) =>
      kind === 'number'
        ? { bulletAlignment: 'START', glyphType: 'DECIMAL', glyphFormat: `%${level}.`, indentFirstLine: { magnitude: 18 + 36 * level, unit: 'PT' }, startNumber: 1 }
        : { bulletAlignment: 'START', glyphSymbol: ['●', '○', '■'][level % 3], glyphFormat: `%${level}`, indentFirstLine: { magnitude: 18 + 36 * level, unit: 'PT' } },
    );

  return {
    title,
    body: { content },
    documentId: id,
    revisionId: `ALBJ4LtR${id.slice(0, 12)}`,
    suggestionsViewMode: 'SUGGESTIONS_INLINE',
    // Google leaves out lists and inlineObjects when there are none.
    ...(Object.keys(lists).length ? { lists: Object.fromEntries(Object.entries(lists).map(([listId, kind]) => [listId, { listProperties: { nestingLevels: glyphs(kind) } }])) } : {}),
    ...(Object.keys(objects).length
      ? {
          inlineObjects: Object.fromEntries(
            Object.entries(objects).map(([objectId, o]) => [objectId, { objectId, inlineObjectProperties: { embeddedObject: { ...o, imageProperties: { contentUri: 'https://lh7-rt.googleusercontent.com/docsz/example' }, size: { height: { magnitude: 3, unit: 'PT' }, width: { magnitude: 4, unit: 'PT' } } } } }]),
          ),
        }
      : {}),
  };
}

const left = 'START';
const right = 'END';
const cells = (aligns: (string | undefined)[], ...texts: string[]): Cell[] => texts.map((t, i) => ({ runs: [t], ...(aligns[i] ? { align: aligns[i] } : {}) }));

const demo = doc(
  '1DemoArticleDocId00000000000000000000000000',
  'Who Keeps the Water Running',
  [
    p('Who Keeps the Water Running in a Town of 800', { style: 'TITLE' }),
    p('Most people never think about where their tap water comes from until it stops. In a small town, the answer is often one person with a truck, a pager and a binder of notes nobody else has read.'),
    p('![a small-town water tower at sunrise](draftsman:pending)'),
    p('The job nobody applies for', { style: 'HEADING_2' }),
    p("A town of 800 can't afford a utility department. It has an operator, sometimes part time, who tests the water, fixes the leaks, reads the meters and files the state reports. When that person retires, the town learns how much of the system lived in one head."),
    p('The numbers show how thin the bench is:'),
    {
      table: [
        cells([left, right, right, right], 'Town size', 'Operators on staff', 'Average years in the job', 'Share retiring within 10 years'),
        cells([], 'Under 1,000', '1', '19', '48%'),
        cells([], '1,000 to 3,300', '2', '15', '39%'),
        cells([], '3,300 to 10,000', '4', '12', '31%'),
      ],
    },
    p("Small systems don't fail because the pipes are old. They fail because nobody is left who knows which valve sticks."),
    p('![an operator checking a pump station gauge](draftsman:pending)'),
    p('Where the money goes', { style: 'HEADING_2' }),
    p("The budget is just as thin. A small system spends most of what it collects keeping the lights on, and very little on what's under the street."),
    {
      table: [
        cells([left, right], 'Cost', "Share of a small system's budget"),
        cells([], 'Staff', '41%'),
        cells([], 'Power for pumps', '22%'),
        cells([], 'Chemicals and testing', '14%'),
        cells([], 'Repairs', '15%'),
        cells([], 'Saving for replacement', '8%'),
      ],
    },
    p('At eight cents of every dollar, a pipe that should last 75 years gets replaced on a schedule closer to 200.'),
    p('The cheapest water system is the one where someone wrote down how it works.', { style: 'HEADING_6' }),
    p('— A retired operator, after 31 years', { style: 'HEADING_6' }),
    p("![a hand-drawn map of a town's water lines](draftsman:pending)"),
    p('What helps', { style: 'HEADING_2' }),
    p("Towns that get through a retirement well do three things early: they pair the operator with a trainee for a year, they put the binder's contents somewhere others can find them, and they share an operator with the next town over before they're forced to."),
    p('Summary', { style: 'HEADING_2' }),
    p('Small water systems often depend on one operator who carries the system in their head.', { list: ['kix.summary', 0] }),
    p('Nearly half of operators in towns under 1,000 retire within ten years.', { list: ['kix.summary', 0] }),
    p("Most of a small system's budget goes to running it, little to replacing it.", { list: ['kix.summary', 0] }),
    p('Pairing a trainee, writing things down and sharing operators help most.', { list: ['kix.summary', 0] }),
  ],
  { 'kix.summary': 'bullet' },
  {},
);

const features = doc(
  '1FeaturesDocId0000000000000000000000000000',
  'Features',
  [
    p('Features', { style: 'HEADING_1' }),
    p(['Plain, ', { t: 'bold', b: true }, ', ', { t: 'italic', i: true }, ' and a ', { t: 'link', url: 'https://example.com/source' }, '. Stars * and [brackets] stay text.']),
    p('First line\u000bsecond line after a soft break'),
    p("1. This starts with a number but isn't a list."),
    p('# Not a heading either'),
    p(['See ', { t: 'the summary', heading: 'h.summary' }, ' below,\tafter a tab.']),
    { other: 'pageBreak' },
    p('A subtitle reads as a paragraph.', { style: 'SUBTITLE' }),
    p([{ img: 'kix.pixel' }]),
    p([{ img: 'kix.linked', url: 'https://example.com/sheet' }]),
    p([{ t: 'Figure 1. A caption typed in the Doc.', i: true }]),
    p('Top item', { list: ['kix.bullets', 0] }),
    p('Nested item', { list: ['kix.bullets', 1] }),
    p('Back at the top', { list: ['kix.bullets', 0] }),
    p('Between the lists.'),
    p('First step', { list: ['kix.steps', 0] }),
    p('Second step', { list: ['kix.steps', 0] }),
    p(['A sentence with a ', { t: 'deleted ', del: true }, { t: 'kept ', ins: true }, 'word.']),
    { other: 'horizontalRule' },
    {
      table: [
        [
          { runs: ['Region'], align: 'CENTER' },
          { runs: ['Q1'], align: 'END' },
          { runs: ['Q2'], align: 'END' },
        ],
        cells([], 'North', '10', '12'),
        [{ runs: ['Both | halves'] }, { runs: ['22'], span: 2 }, { runs: [''] }],
      ],
    },
    p('A quote that runs on.\u000bIts second line.', { style: 'HEADING_6' }),
  ],
  { 'kix.bullets': 'bullet', 'kix.steps': 'number' },
  { 'kix.pixel': { description: 'a pixel with alt text' }, 'kix.linked': { title: 'a linked pixel' } },
);

const featuresMd = `# Features

Plain, **bold**, *italic* and a [link](https://example.com/source). Stars \\* and \\[brackets\\] stay text.

First line
second line after a soft break

1\\. This starts with a number but isn't a list.

\\# Not a heading either

See the summary below, after a tab.

A subtitle reads as a paragraph.

![a pixel with alt text](gdoc:kix.pixel)

[![a linked pixel](gdoc:kix.linked)](https://example.com/sheet)

*Figure 1. A caption typed in the Doc.*

- Top item
    - Nested item
- Back at the top

Between the lists.

1. First step
1. Second step

A sentence with a kept word.

| Region | Q1 | Q2 |
| :---: | ---: | ---: |
| North | 10 | 12 |
| Both \\| halves | 22 | |

> A quote that runs on.
> Its second line.
`;

await writeFile(path.join(OUT, 'demo.json'), JSON.stringify(demo, null, 2) + '\n');
await writeFile(path.join(OUT, 'features.json'), JSON.stringify(features, null, 2) + '\n');
await writeFile(path.join(OUT, 'features.md'), featuresMd);
console.log(`Wrote demo.json, features.json and features.md in ${OUT}`);

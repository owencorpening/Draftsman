// demo/before-after/: the drafts have what each demo needs, and every file
// their READMEs name is there. The after/ files are Draftsman's own work, so
// this checks that their links work, not what they say, except for the numbers
// of the table that was typed from a screenshot.

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { Articles } from '../src/articles.js';
import { findLists } from '../src/lists.js';
import { findRefs } from '../src/review.js';
import { findSlots } from '../src/slots.js';
import { findTables } from '../src/tables.js';

const root = path.resolve('demo/before-after');
const read = async (file: string) => (await new Articles(root).open(file)).text;

describe.each(['before.md', 'before.docx'])('the drafts, %s', (file) => {
  it('one-prompt has two lists and a picture with no credit, and no image spot marked', async () => {
    const text = await read(`one-prompt/${file}`);
    expect(findLists(text)).toHaveLength(2);
    expect(findRefs(text).images).toHaveLength(1);
    expect(findSlots(text)).toHaveLength(0);
    expect(text).not.toMatch(/credit|license|photo by/i);
  });

  it('tables has one table, and a picture of it with no alt text', async () => {
    const text = await read(`tables/${file}`);
    expect(findTables(text)).toHaveLength(1);
    expect(findRefs(text).images).toHaveLength(1);
    expect(text).toMatch(/^!\[\]\(/m);
  });
});

describe.each(['one-prompt', 'tables'])('the %s README', (demo) => {
  const readme = readFileSync(path.join(root, demo, 'README.md'), 'utf8');

  it('gives the exact prompt and says the numbers are made up', () => {
    expect(readme).toContain('> Using Draftsman, make this document as publish-ready as you can\n');
    expect(readme).toMatch(/numbers are made up/);
  });

  it('names only files that are there', () => {
    for (const format of ['markdown', 'word']) {
      const section = readme.split(`**[${format}/](after/${format}/)**`)[1]!.split(/\n(?:\*\*\[|## )/)[0]!;
      const named = [...section.matchAll(/^\| `([^`]+)`/gm)].map((m) => m[1]!);
      expect(named.length).toBeGreaterThan(3);
      expect(named.filter((f) => !existsSync(path.join(root, demo, 'after', format, f)))).toEqual([]);
    }
  });

  it('has a finished article whose pictures and data file are there', () => {
    const dir = path.join(root, demo, 'after/markdown');
    const text = readFileSync(path.join(dir, 'article.md'), 'utf8');
    const local = [...text.matchAll(/\]\((?!https?:)([^)]+)\)/g)].map((m) => decodeURI(m[1]!));
    expect(local.length).toBeGreaterThan(1); // at least a picture and a data file, or two pictures
    expect(local.filter((f) => !existsSync(path.join(dir, f)))).toEqual([]);
  });
});

describe.each(['markdown/article.md', 'word/article.docx'])('the finished one-prompt article, %s', (file) => {
  const dir = path.join(root, 'one-prompt/after', path.dirname(file), 'images');
  const records = readdirSync(dir).filter((f) => f.includes('-wikimedia-') && f.endsWith('.provenance.json'));

  it('has two photos, each with its file, a record of a license that allows the use, and its credit in the text', async () => {
    const text = await read(`one-prompt/after/${file}`);
    expect(records).toHaveLength(2);
    for (const name of records) {
      const r = JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as { image: { file: string; sha256: string }; license: { pass: boolean; id: string }; credit: string };
      expect(r.license).toMatchObject({ pass: true, id: 'cc-by-sa' });
      expect(createHash('sha256').update(readFileSync(path.join(dir, r.image.file))).digest('hex')).toBe(r.image.sha256);
      expect(text).toContain(`*${r.credit}*`);
    }
    expect(findRefs(text).images).toHaveLength(3);
    expect(text).toContain('*Plan by the author*');
  });

  it('still has every word of the draft', async () => {
    const words = (t: string) => t.split('\n').filter((l) => l.trim() && !/^(!\[|\*.*\*$)/.test(l));
    expect(words(await read(`one-prompt/after/${file}`))).toEqual(words(await read(`one-prompt/before${path.extname(file)}`)));
  });
});

describe('the table typed from the screenshot', () => {
  const tables = path.join(root, 'tables');
  // Read off mulch-screenshot.png by a person. The hash ties them to that picture.
  const PICTURE = 'fed43f68d8f974892a12875bfb40ec5c886e3bdc8ab99ee7df9c03a7a8ce535e';
  const HEADER = ['Cover', 'Depth', 'Moisture, day 1', 'Moisture, day 3', 'Days until dry'];
  const ROWS = [
    ['None', '0 cm', '38%', '14%', '2'],
    ['Grass clippings', '3 cm', '41%', '22%', '3'],
    ['Wood chips', '5 cm', '40%', '27%', '4'],
    ['Straw', '8 cm', '42%', '31%', '5'],
  ];

  it('is checked against the picture these numbers were read from', () => {
    expect(createHash('sha256').update(readFileSync(path.join(tables, 'mulch-screenshot.png'))).digest('hex')).toBe(PICTURE);
  });

  it.each(['markdown/article.md', 'word/article.docx'])('%s has its numbers as a real table, in the picture’s place', async (file) => {
    const text = await read(`tables/after/${file}`);
    const found = findTables(text);
    expect(found).toHaveLength(1);
    expect([found[0]!.header, found[0]!.rows]).toEqual([HEADER, ROWS]);
    const at = text.split('\n').slice(0, found[0]!.startLine).filter((l) => l.startsWith('## ')).at(-1);
    expect(at).toBe('## The same numbers, straight from the spreadsheet');
    // The one picture left is the other table's figure, with its caption and source line.
    expect(findRefs(text).images).toHaveLength(1);
    expect(text).not.toContain('mulch-screenshot.png');
    expect(text).toMatch(/Figure 1\. Soil moisture[^\n]*\n+[^\n]*Source: the garden members/);
  });

  it.each(['markdown', 'word'])('the %s figure and its CSV have the same numbers, and no Google Sheet', (format) => {
    const dir = path.join(tables, 'after', format);
    const json = readdirSync(path.join(dir, 'images')).find((f) => f.endsWith('-table.provenance.json'))!;
    const made = JSON.parse(readFileSync(path.join(dir, 'images', json), 'utf8')) as { table: { header: string[]; rows: string[][] }; sheet: unknown };
    expect([made.table.header, made.table.rows, made.sheet]).toEqual([HEADER, ROWS, null]);
    const csv = readFileSync(path.join(dir, readdirSync(dir).find((f) => f.endsWith('.csv'))!), 'utf8');
    const cell = (c: string) => (c.includes(',') ? `"${c}"` : c);
    expect(csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/)).toEqual([HEADER, ...ROWS].map((r) => r.map(cell).join(',')));
  });
});

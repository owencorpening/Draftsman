// demo/before-after/: the drafts have what each demo needs, and every file
// their READMEs name is there. The after/ files are Draftsman's own work, so
// this checks that their links work, not what they say.

import { existsSync, readFileSync } from 'node:fs';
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
    expect(local.length).toBeGreaterThan(2);
    expect(local.filter((f) => !existsSync(path.join(dir, f)))).toEqual([]);
  });
});

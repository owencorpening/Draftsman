import { describe, expect, it } from 'vitest';

import { addWhere, plainLine, where } from '../src/where.js';

const DOC = [
  '# Water for small towns',
  '',
  'Most people never think about where their tap water comes from until it stops.',
  '',
  '![a small-town water tower at sunrise](draftsman:pending)',
  '',
  '## Where the money goes',
  '',
  '| Cost | Share |',
  '| --- | ---: |',
  '| **Salaries** | 41% |',
  '',
  '## Summary',
  '',
  '- Nearly half of operators will retire within ten years.',
].join('\n');

describe('where a line is, for a Google Doc', () => {
  it('names the nearest heading and a few words of the text there', () => {
    expect(where(DOC, 3)).toBe('under "Water for small towns", at "Most people never think about where their tap…"');
    expect(where(DOC, 5)).toBe('under "Water for small towns", at the image placeholder "a small-town water tower at sunrise"');
    expect(where('# A\n\n![the dam](images/dam.jpg)', 3)).toBe('under "A", at "[picture: the dam]"');
    expect(where(DOC, 9)).toBe('under "Where the money goes", at "Cost · Share"');
    expect(where(DOC, 11)).toBe('under "Where the money goes", at "Salaries · 41%"');
    expect(where(DOC, 15)).toBe('under "Summary", at "Nearly half of operators will retire within ten…"');
  });

  it('calls a heading by its words, and a blank line by the text after it, without any markdown', () => {
    expect(where(DOC, 13)).toBe('the heading "Summary"');
    expect(where(DOC, 4)).toBe('under "Water for small towns", at the image placeholder "a small-town water tower at sunrise"');
    expect(where('Just text.\n\nMore.', 2)).toBe('before the first heading, at "More."');
    expect(plainLine('> A **bold** [link](https://example.com) and `code`')).toBe('A bold link and code');
  });

  it('is added beside each line of a result about a Doc, and nothing is added for a file', () => {
    const textOf = (p: string) => (p.startsWith('https://docs.google.com/') ? DOC : undefined);
    const doc = 'https://docs.google.com/document/d/abc/edit';
    expect(addWhere({ path: doc, slots: [{ line: 5, description: 'x' }] }, textOf, doc)).toEqual({
      path: doc,
      slots: [{ line: 5, description: 'x', where: 'under "Water for small towns", at the image placeholder "a small-town water tower at sunrise"' }],
    });
    expect(addWhere({ path: 'post.md', slots: [{ line: 5 }] }, textOf, 'post.md')).toEqual({ path: 'post.md', slots: [{ line: 5 }] });
    // In a batch summary, each entry's own path decides.
    const summary = { articles: [{ path: doc, changes: [{ startLine: 13 }] }, { path: 'post.md', changes: [{ startLine: 13 }] }] };
    expect(addWhere(summary, textOf, '')).toEqual({
      articles: [
        { path: doc, changes: [{ startLine: 13, where: 'the heading "Summary"' }] },
        { path: 'post.md', changes: [{ startLine: 13 }] },
      ],
    });
  });
});

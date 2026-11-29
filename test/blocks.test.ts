import { describe, expect, it } from 'vitest';

import { parseBlocks, parseInline } from '../src/formats/index.js';

describe('reading a view’s markdown back as blocks', () => {
  it('reads inline markdown as runs', () => {
    expect(parseInline('Plain, **bold**, *italic* and ***both***.')).toEqual([
      { type: 'text', text: 'Plain, ', bold: false, italic: false },
      { type: 'text', text: 'bold', bold: true, italic: false },
      { type: 'text', text: ', ', bold: false, italic: false },
      { type: 'text', text: 'italic', bold: false, italic: true },
      { type: 'text', text: ' and ', bold: false, italic: false },
      { type: 'text', text: 'both', bold: true, italic: true },
      { type: 'text', text: '.', bold: false, italic: false },
    ]);
    expect(parseInline('*Photo: [license](https://example.com/l)*')).toEqual([
      { type: 'text', text: 'Photo: ', bold: false, italic: true },
      { type: 'text', text: 'license', bold: false, italic: true, link: 'https://example.com/l' },
    ]);
    expect(parseInline('[![A table](t.png)](https://example.com/s)')).toEqual([{ type: 'image', alt: 'A table', src: 't.png', link: 'https://example.com/s' }]);
    expect(parseInline('![a \\[bracketed\\] alt](a.png)')).toEqual([{ type: 'image', alt: 'a [bracketed] alt', src: 'a.png' }]);
  });

  it('keeps escapes, placeholders and stray markers as text', () => {
    const text = (s: string) => parseInline(s).map((r) => (r.type === 'text' ? r.text : '?')).join('');
    expect(text('Stars \\* and \\[brackets\\]')).toBe('Stars * and [brackets]');
    expect(text('A placeholder ![a tower](draftsman:pending) stays.')).toBe('A placeholder ![a tower](draftsman:pending) stays.');
    expect(text('snake_case_name and 2 * 3 * 4')).toBe('snake_case_name and 2 * 3 * 4');
    expect(text('Some `**code**` here')).toBe('Some **code** here');
    expect(parseInline('a <https://example.com> link')[1]).toMatchObject({ text: 'https://example.com', link: 'https://example.com' });
  });

  it('splits markdown into the blocks a writer builds', () => {
    const blocks = parseBlocks(
      ['# Title', 'One line', 'and its soft break.', '', '- Top', '    1. Nested', '- Back', '', '> First.', '>', '> Second.', '', '| A | B |', '| :--- | ---: |', '| 1 | 2 \\| 3 |', '', '1\\. Not a list.'],
    );
    expect(blocks.map((b) => [b.kind, b.lines.length])).toEqual([
      ['heading', 1],
      ['paragraph', 2],
      ['list', 1],
      ['list', 1],
      ['list', 1],
      ['quote', 1],
      ['quote', 1],
      ['table', 3],
      ['paragraph', 1],
    ]);
    expect(blocks.slice(2, 5).map((b) => (b.kind === 'list' ? [b.ordered, b.level] : null))).toEqual([
      [false, 0],
      [true, 1],
      [false, 0],
    ]);
    const table = blocks[7]!;
    expect(table.kind === 'table' && [table.align, table.rows[0]!.map((c) => c.map((r) => (r.type === 'text' ? r.text : '')).join(''))]).toEqual([
      ['left', 'right'],
      ['1', '2 | 3'],
    ]);
    expect(blocks[1]!.kind === 'paragraph' && blocks[1]!.inline.some((r) => r.type === 'break')).toBe(true);
  });
});

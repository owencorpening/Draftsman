import { expect, it } from 'vitest';

import { fillFromResult } from '../../src/imagelib/fields.js';
import { stripHtml } from '../../src/imagelib/index.js';

it('credits a photographer by name when the source codes its letters', () => {
  expect(stripHtml('<a href="/x">Jos&#233; &amp; Zo&#xEB; O&#39;Neil</a>')).toBe("José & Zoë O'Neil");
});

it('a template leaves out an optional part whose value is missing, and is missing itself without a required one', () => {
  const fill = (item: unknown) => fillFromResult('[?{how} ?]{who}', item);
  expect(fill({ how: 'studio of', who: 'Rembrandt' })).toBe('studio of Rembrandt');
  expect(fill({ how: null, who: 'Rembrandt' })).toBe('Rembrandt');
  expect(fill({ how: 'studio of' })).toBeUndefined();
  // A value is text, never a template of its own.
  expect(fill({ how: '{who}', who: '[?x?]' })).toBe('{who} [?x?]');
});

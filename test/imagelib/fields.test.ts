import { expect, it } from 'vitest';

import { stripHtml } from '../../src/imagelib/index.js';

it('credits a photographer by name when the source codes its letters', () => {
  expect(stripHtml('<a href="/x">Jos&#233; &amp; Zo&#xEB; O&#39;Neil</a>')).toBe("José & Zoë O'Neil");
});

it('leaves no space before the punctuation after a link', () => {
  expect(stripHtml('<a href="/x"><b>Reginald H. Thomson</b></a>, city engineer')).toBe('Reginald H. Thomson, city engineer');
  expect(stripHtml('<p>Ann</p><p>Ben</p>')).toBe('Ann Ben');
});

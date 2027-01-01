// The image library used through its index alone, with no article, no Draftsman
// config and no server. It is kept apart in the code only: it is part of
// Draftsman, under the same license (SPEC.md Decision 11).

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  checkLicense,
  creditFor,
  parseDefinition,
  PRESETS_DIR,
  provenanceRecord,
  resultsOf,
  toCandidate,
  type ApiSourceDefinition,
} from '../../src/imagelib/index.js';
import { loadRecording } from '../recordings.js';

const file = path.join(PRESETS_DIR, 'pixabay.json');
const pixabay = parseDefinition(file, readFileSync(file, 'utf8')) as ApiSourceDefinition;

describe('the image library on its own', () => {
  it('searches, checks, credits and records an image with no Draftsman around it', () => {
    const body = loadRecording('pixabay', 'search-lighthouse').response.body;
    const candidate = toCandidate(pixabay, resultsOf(pixabay, body)[0])!;
    const verdict = { ...checkLicense(candidate.license), checkedAt: '2027-01-12T09:00:00.000Z' };
    expect(verdict.pass).toBe(true);

    const credit = creditFor(pixabay, candidate, verdict);
    expect(credit).toContain('Pixabay');

    const record = provenanceRecord({
      def: pixabay,
      candidate,
      verdict,
      image: { file: 'lighthouse.jpg', sha256: 'abc', bytes: 3, contentType: 'image/jpeg' },
      alt: 'A lighthouse',
      credit,
      query: 'lighthouse',
    });
    expect(Object.keys(record)).toEqual(['image', 'source', 'original', 'license', 'credit', 'search', 'onPick']);
    expect(record.image).toEqual({ file: 'lighthouse.jpg', sha256: 'abc', bytes: 3, contentType: 'image/jpeg', alt: 'A lighthouse' });
    expect(record.source).toMatchObject({ id: 'pixabay', name: 'Pixabay', use: 'download' });
    expect(record.original).toMatchObject({ id: candidate.id, pageUrl: candidate.pageUrl, imageUrl: candidate.imageUrl });
    expect(record.license).toMatchObject({ pass: true, checkedAt: '2027-01-12T09:00:00.000Z' });
    expect(record.license).not.toHaveProperty('unknown');
    expect(record.search).toEqual({ query: 'lighthouse' });
    expect(record.onPick).toBeNull();
  });

  it('records an unknown license placed on the user\'s say-so, with when', () => {
    const body = loadRecording('pixabay', 'search-lighthouse').response.body;
    const candidate = toCandidate(pixabay, resultsOf(pixabay, body)[0])!;
    const verdict = { ...checkLicense(candidate.license), checkedAt: '2027-01-12T09:00:00.000Z' };
    const record = provenanceRecord({
      def: pixabay,
      candidate,
      verdict,
      image: { hotlink: 'https://example.org/a.jpg' },
      alt: 'x',
      credit: 'c',
      unknownPlacedAt: '2027-01-12T09:01:00.000Z',
    });
    expect(record.image).toEqual({ hotlink: 'https://example.org/a.jpg', alt: 'x' });
    expect(record.license.unknown).toEqual({ note: "license unknown, placed on user's say-so", placedAt: '2027-01-12T09:01:00.000Z' });
    expect(record.search).toEqual({ query: null });
  });
});

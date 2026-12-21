import { describe, expect, it } from 'vitest';

import { rankByTitle, searchQueries, titleScore } from '../../src/imagelib/index.js';

describe('searchQueries', () => {
  it('searches the subject first, without style or time-of-day words, then shorter phrases', () => {
    expect(searchQueries('a small-town water tower at sunrise')).toEqual(['small-town water tower', 'small-town tower', 'water tower']);
    expect(searchQueries('an operator checking a pump station gauge')).toEqual([
      'operator pump station gauge',
      'pump station gauge',
      'pump gauge',
      'station gauge',
      'operator',
    ]);
    expect(searchQueries("a hand-drawn map of a town's water lines")).toEqual(['town water lines map', 'town water lines', 'town lines', 'water lines', 'map']);
  });

  it('keeps a short query as it is, and drops settings and words about the picture', () => {
    expect(searchQueries('water tower')).toEqual(['water tower']);
    expect(searchQueries('A photo of a red barn in winter')).toEqual(['red barn']);
    expect(searchQueries('lighthouse on a foggy morning')).toEqual(['lighthouse']);
    expect(searchQueries('a hand drawn sketch')).toEqual([]);
  });
});

describe('ranking results by title', () => {
  it('scores a phrase above scattered words, and a missing word as no match', () => {
    expect(titleScore('kansas, town, water tower', 'water tower')).toBe(2);
    expect(titleScore('bellevue, water-tower, church', 'water tower')).toBe(2);
    expect(titleScore('watertower, city', 'water tower')).toBe(2);
    expect(titleScore('paris, eiffel-tower, fountain, water', 'water tower')).toBe(1);
    expect(titleScore('lighthouse, tower, sunrise', 'water tower')).toBe(0);
    expect(titleScore(undefined, 'water tower')).toBe(0);
  });

  it('puts matching results first and keeps the source’s order otherwise', () => {
    const results = [{ title: 'lighthouse, tower' }, { title: 'eiffel-tower, water' }, { title: 'water-tower, iowa' }, {}];
    const { ranked, matching } = rankByTitle(results, 'water tower');
    expect(ranked.map((r) => r.title)).toEqual(['water-tower, iowa', 'eiffel-tower, water', 'lighthouse, tower', undefined]);
    expect(matching).toBe(2);
  });
});

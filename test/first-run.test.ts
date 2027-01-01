// The first-run steps a stranger follows, in the README and the guides, must
// match what Draftsman's skills do. Photos and table figures go in only when
// asked for (#106), so a request that leaves them out doesn't give what the
// steps promise.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(path.resolve(f), 'utf8');
const GUIDES = ['vscode', 'word', 'google-docs'].map((g) => `docs/getting-started/${g}.md`);

describe('the first run', () => {
  it.each([['README.md', 1], ...GUIDES.map((g) => [g, 2] as const)] as [string, number][])('%s asks for photos and table figures every time it asks for a finished article', (file, times) => {
    const asks = [...read(file).matchAll(/\*\*(Use Draftsman to get [^*]+)\*\*/g)].map((m) => m[1]!);
    expect(asks).toHaveLength(times);
    for (const ask of asks) expect(ask).toMatch(/ready to publish\. Add photos and turn the tables into figures\.$/);
  });

  it('uses the words the skills take as asking', () => {
    expect(read('skills/images/SKILL.md')).toContain('"add photos"');
    expect(read('skills/tables/SKILL.md')).toContain('"turn the tables into figures"');
  });

  it('is in the README, which says what you need before how to install, and links a demo article that is there', () => {
    const readme = read('README.md');
    const at = (s: string) => {
      expect(readme, s).toContain(s);
      return readme.indexOf(s);
    };
    expect(at('You need [Node](https://nodejs.org) 22.12 or later')).toBeLessThan(at('Install Plugin from Source'));
    expect(at('Install Plugin from Source')).toBeLessThan(at('### Your first run'));
    expect(readme).toContain('](demo/article.md)');
    expect(existsSync('demo/article.md')).toBe(true);
  });
});

it('docs/works-with.md gives the number of tools docs/tools.md lists', () => {
  const listed = /gives your AI app (\d+) tools/.exec(read('docs/tools.md'))![1];
  expect(/Draftsman has (\d+)\./.exec(read('docs/works-with.md'))![1]).toBe(listed);
});

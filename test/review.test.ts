// review_article: one case per finding kind, each with a hit and a clean
// article. Link checks replay recorded responses only, never the network.

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';

import type { Http } from '../src/http.js';
import { LINK_CONCURRENCY, LINK_TIMEOUT_MS, Review, type FindingKind } from '../src/review.js';
import { createServer } from '../src/server.js';
import { workspace } from './helpers.js';
import { replayHttp, type Recording } from './recordings.js';

const PNG = 'png-bytes';

/** A recorded answer to a link check. Made for these tests: the addresses are on reserved test domains. */
const answer = (method: 'HEAD' | 'GET', url: string, status: number): Recording => ({
  recordedAt: '2026-11-28',
  note: 'Made for the review tests, not a live response: a link check answered with this status.',
  request: { method, url },
  response: { status, contentType: 'text/html', body: '' },
});
const failure = (url: string, kind: 'dns' | 'timeout' | 'other', message: string): Recording => ({
  recordedAt: '2026-11-28',
  note: 'Made for the review tests, not a live response: a link check that got no answer.',
  request: { method: 'HEAD', url },
  response: { status: 0, contentType: '' },
  error: { kind, message },
});

const provenance = (o: object) => JSON.stringify(o, null, 2);

async function review(article: string, o: { files?: Record<string, string>; recordings?: Recording[]; checkLinks?: boolean; http?: Http } = {}) {
  const ws = await workspace({ article, ...(o.files ? { files: o.files } : {}) });
  const replay = replayHttp([], o.recordings ?? []);
  const r = await new Review({ cwd: ws.dir, imagesFolder: 'images', http: o.http ?? replay.http }).review({ path: 'post.md', checkLinks: o.checkLinks ?? true });
  return { ...r, requests: replay.requests, ws };
}

const kinds = (r: { findings: { kind: FindingKind }[] }) => r.findings.map((f) => f.kind);

describe('review_article', () => {
  it('changes nothing and reports nothing on a clean article', async () => {
    const text = '# Title\n\nA paragraph with nothing left to do.\n';
    const r = await review(text);
    expect(r.findings).toEqual([]);
    expect(createHash('sha256').update(await readFile(r.ws.article, 'utf8')).digest('hex')).toBe(createHash('sha256').update(text).digest('hex'));
  });

  describe('image placeholders', () => {
    it('reports one still at draftsman:pending, fixed by place_image', async () => {
      const r = await review('# T\n\n![a lighthouse](draftsman:pending)\n');
      expect(r.findings).toEqual([{ line: 3, kind: 'placeholder', message: expect.stringContaining('a lighthouse'), fix: 'place_image' }]);
    });
    it('ignores one in code', async () => {
      expect(kinds(await review('# T\n\n```\n![x](draftsman:pending)\n```\n\n`![y](draftsman:pending)`\n'))).toEqual([]);
    });
  });

  describe('placed images', () => {
    const placed = '# T\n\n![a lighthouse](images/a-lighthouse-pixabay-1.jpg)\n\n*Image by Ann from [Pixabay](https://pixabay.example.test/p/1)*\n';
    const prov = provenance({ image: { file: 'a-lighthouse-pixabay-1.jpg', alt: 'a lighthouse' }, credit: 'Image by Ann from [Pixabay](https://pixabay.example.test/p/1)', source: { name: 'Pixabay' } });
    const files = { 'images/a-lighthouse-pixabay-1.jpg': PNG, 'images/a-lighthouse-pixabay-1.provenance.json': prov };

    it('a placed image with its file, provenance, alt text and credit is clean', async () => {
      expect(kinds(await review(placed, { files, checkLinks: false }))).toEqual([]);
    });
    it('doesn’t link-check the credit it wrote (image sites refuse bots), but checks every other link', async () => {
      // The credit's link would answer 403, as Pixabay does; it is never asked.
      const other = 'https://pixabay.example.test/elsewhere';
      const recordings = [answer('HEAD', 'https://pixabay.example.test/p/1', 403), answer('HEAD', other, 403)];
      const r = await review(placed, { files, recordings });
      expect(r.findings).toEqual([]);
      expect(r.creditLinksSkipped).toBe(1);
      expect(r.linksChecked).toBe(0);
      expect(r.requests).toEqual([]);

      // The same host outside the credit is still checked.
      const withOther = await review(`${placed}\nSee [more](${other}).\n`, { files, recordings });
      expect(withOther.findings.map((f) => [f.line, f.kind])).toEqual([[7, 'link-unchecked']]);
      expect(withOther.creditLinksSkipped).toBe(1);
      expect(withOther.requests.map((q) => q.url)).toEqual([other]);
    });
    it('checks the links of a credit that no longer matches the provenance', async () => {
      // An edited credit isn't Draftsman's any more: it's reported missing, and its link is checked like any other.
      const edited = placed.replace('Image by Ann', 'Photo by Ann');
      const r = await review(edited, { files, recordings: [answer('HEAD', 'https://pixabay.example.test/p/1', 404)] });
      expect(kinds(r)).toEqual(['credit-missing', 'link-dead']);
      expect(r.creditLinksSkipped).toBe(0);
    });
    it('reports a missing image file, fixed by placing it again', async () => {
      const r = await review(placed, { files: { 'images/a-lighthouse-pixabay-1.provenance.json': prov }, checkLinks: false });
      expect(r.findings).toEqual([{ line: 3, kind: 'image-missing', message: expect.stringContaining('a-lighthouse-pixabay-1.jpg'), fix: 'place_image' }]);
    });
    it('reports a missing provenance file', async () => {
      const r = await review(placed, { files: { 'images/a-lighthouse-pixabay-1.jpg': PNG }, checkLinks: false });
      expect(kinds(r)).toEqual(['provenance-missing']);
    });
    it('reports empty alt text, on any image', async () => {
      const r = await review(placed.replace('![a lighthouse]', '![ ]') + '\n![](elsewhere.png)\n', { files: { ...files, 'elsewhere.png': PNG }, checkLinks: false });
      expect(r.findings.filter((f) => f.kind === 'alt-missing').map((f) => [f.line, f.fix])).toEqual([
        [3, 'apply_change'],
        [7, 'apply_change'],
      ]);
    });
    it('reports a credit the source requires that is no longer in the article, quoting it', async () => {
      const r = await review(placed.replace(/\*Image by[^\n]*\n/, ''), { files, checkLinks: false });
      expect(r.findings).toEqual([{ line: 3, kind: 'credit-missing', message: expect.stringMatching(/Pixabay requires is missing: "Image by Ann/), fix: 'apply_change' }]);
    });
    it('reports a credit left behind when its picture was taken out, without checking its links (#31)', async () => {
      const r = await review(placed.replace(/!\[a lighthouse\][^\n]*\n\n/, ''), { files, recordings: [answer('HEAD', 'https://pixabay.example.test/p/1', 403)] });
      expect(r.findings).toEqual([{ line: 3, kind: 'credit-orphaned', message: expect.stringMatching(/no picture any more: "Image by Ann/), fix: 'apply_change' }]);
      expect(r.requests).toEqual([]);
    });
    it('a credit shared by two pictures is left over only when one of them is gone', async () => {
      const two = placed + '\n![a second lighthouse](images/a-lighthouse-pixabay-2.jpg)\n\n*Image by Ann from [Pixabay](https://pixabay.example.test/p/1)*\n';
      const both = { ...files, 'images/a-lighthouse-pixabay-2.jpg': PNG, 'images/a-lighthouse-pixabay-2.provenance.json': prov.replace('pixabay-1.jpg', 'pixabay-2.jpg') };
      expect(kinds(await review(two, { files: both, checkLinks: false }))).toEqual([]);
      // The first picture taken out: its credit (line 3, now with nothing above it) is the one left over.
      const r = await review(two.replace(/!\[a lighthouse\][^\n]*\n\n/, ''), { files: both, checkLinks: false });
      expect(r.findings.map((f) => [f.line, f.kind])).toEqual([[3, 'credit-orphaned']]);
    });
    it('leaves alone a credit placed in another article that shares the images folder', async () => {
      const other = provenance({ image: { file: 'b.jpg' }, credit: 'Image by Cy from [Pixabay](https://pixabay.example.test/p/2)', article: { file: '../other.md' } });
      const text = `${placed}\nQuoting the other post: *Image by Cy from [Pixabay](https://pixabay.example.test/p/2)*\n`;
      expect(kinds(await review(text, { files: { ...files, 'images/b.provenance.json': other }, checkLinks: false }))).toEqual([]);
      const mine = other.replace('../other.md', '../post.md');
      expect(kinds(await review(text, { files: { ...files, 'images/b.provenance.json': mine }, checkLinks: false }))).toEqual(['credit-orphaned']);
    });
    it('checks a hotlinked image’s credit through its provenance', async () => {
      const hot = provenance({ image: { hotlink: 'https://img.example.test/a.jpg', alt: 'a' }, credit: 'Photo by Bo, CC BY 4.0', source: { name: 'Openverse' } });
      const text = '# T\n\n![a](https://img.example.test/a.jpg)\n';
      expect(kinds(await review(text, { files: { 'images/a-openverse-1.provenance.json': hot }, checkLinks: false }))).toEqual(['credit-missing']);
      expect(kinds(await review(text + '\n*Photo by Bo, CC BY 4.0*\n', { files: { 'images/a-openverse-1.provenance.json': hot }, checkLinks: false }))).toEqual([]);
    });
    it('a missing local image outside the images folder is a hand edit, and needs no provenance', async () => {
      const r = await review('# T\n\n![diagram](diagrams/flow.png)\n');
      expect(r.findings).toEqual([{ line: 3, kind: 'image-missing', message: expect.any(String), fix: 'apply_change' }]);
    });
  });

  describe('pictures with no credit and no record (#103)', () => {
    const picture = (below = '', name = 'plan.png') => `# T\n\n![Plan of the garden](${name})\n${below ? `\n${below}\n` : ''}\nThe garden is small.\n`;
    const files = { 'plan.png': PNG };
    const found = async (article: string, more: Record<string, string> = {}) => (await review(article, { files: { ...files, ...more }, checkLinks: false })).findings;

    it('says which picture, what is missing and what to do', async () => {
      expect(await found(picture())).toEqual([{ line: 3, kind: 'source-unknown', message: expect.any(String), fix: 'apply_change' }]);
      const [f] = await found(picture());
      expect(f!.message).toMatch(/^The picture "Plan of the garden" has no credit, and there is no record of where it came from\./);
      expect(f!.message).toContain('"Photo by the author"');
      expect(f!.message).toContain('{"license": "own"} as plan.json beside it');
      expect(f!.message).toContain('replace it');
    });

    it.each([
      '*Photo by the author*', 'Photo by the author', '_Drawing by Kim Lee_', 'Photo: Kim Lee', 'Source: [City archive](https://example.test/a)', 'Courtesy of the town museum',
      '© 2024 Kim Lee', '*Plan of the garden. Drawn by Kim.*', '*Figure 1. The garden. Source: town plan.*', 'Figure 1. The garden\n\n*Photo: Kim*',
      '*[Garden](https://example.test/p) by [Kim](https://example.test/k), [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/)*',
    ])('a visible credit settles it: %s', async (credit) => {
      expect(await found(picture(credit))).toEqual([]);
    });

    it('a credit in the line below or beside the picture counts too', async () => {
      expect(await found('# T\n\n![Plan](plan.png)\n*Photo by Kim*\n')).toEqual([]);
      expect(await found('# T\n\n![Plan](plan.png) *Photo by Kim*\n')).toEqual([]);
    });

    it.each([
      'The photo by the shed shows four barrels.', '*Plan of the garden, with the barrels marked*', 'Figure 1. The garden in May.', '## Photo tips', 'Images from the day show how dry it was.',
      'The garden is small.\n\nIt has a shed.\n\n*Photo by Kim*',
    ])('other words do not: %s', async (words) => {
      expect(kinds({ findings: await found(picture(words)) })).toEqual(['source-unknown']);
    });

    it('a credit under the next picture is not this one’s', async () => {
      const r = await found('# T\n\n![Plan](plan.png)\n\n![Shed](shed.png)\n\n*Photo by Kim*\n', { 'shed.png': PNG });
      expect(r.map((f) => [f.line, f.kind])).toEqual([[3, 'source-unknown']]);
    });

    it('its sidecar can say it is the user’s own; any other license there does not', async () => {
      expect(await found(picture(), { 'plan.json': '{ "license": "own" }' })).toEqual([]);
      for (const said of ['{ "license": "unknown" }', '{ "license": "cc-by" }', '{}', 'null', 'not json']) {
        expect(kinds({ findings: await found(picture(), { 'plan.json': said }) }), said).toEqual(['source-unknown']);
      }
    });

    it('in the images folder: the user’s own is left alone, and one nobody accounts for is one finding', async () => {
      const mine = { 'images/plan.png': PNG };
      expect(kinds({ findings: await found(picture('', 'images/plan.png'), mine) })).toEqual(['source-unknown']);
      expect(await found(picture('*Photo by the author*', 'images/plan.png'), mine)).toEqual([]);
      expect(await found(picture('', 'images/plan.png'), { ...mine, 'images/plan.json': '{ "license": "own" }' })).toEqual([]);
    });

    it('a picture from the web is reported, a missing file only as missing, and one in code not at all', async () => {
      expect(kinds({ findings: await found(picture('', 'https://img.example.test/a.png')) })).toEqual(['source-unknown']);
      expect(kinds({ findings: await found(picture('', 'gone.png')) })).toEqual(['image-missing']);
      expect(await found('# T\n\n```\n![Plan](plan.png)\n```\n')).toEqual([]);
    });

    it('a file changed since its record was made is not the one recorded', async () => {
      const sha256 = createHash('sha256').update(PNG).digest('hex');
      const record = (sha: string) => ({ 'images/plan.png': PNG, 'images/plan.provenance.json': provenance({ image: { file: 'plan.png', sha256: sha } }) });
      expect(await found(picture('', 'images/plan.png'), record(sha256))).toEqual([]);
      const [f] = await found(picture('', 'images/plan.png'), record('0'.repeat(64)));
      expect(f).toMatchObject({ kind: 'source-unknown', message: expect.stringMatching(/isn't the file its record describes/) });
    });

    it.each(['before.md', 'before.docx'])('the demo draft %s has one, for the plan of the garden', async (name) => {
      const cwd = path.resolve('demo/before-after/one-prompt');
      const r = await new Review({ cwd, imagesFolder: 'images', http: replayHttp([], []).http }).review({ path: name, checkLinks: false });
      expect(r.findings).toEqual([{ line: 5, kind: 'source-unknown', message: expect.stringContaining('"Plan of the garden with the four barrels marked"'), fix: 'apply_change' }]);
    });

    it('the recorded markdown run reviews clean', async () => {
      const r = await new Review({ cwd: path.resolve('demo/runs/markdown'), imagesFolder: 'images', http: replayHttp([], []).http }).review({ path: 'post.md', checkLinks: false });
      expect(r.findings).toEqual([]);
    });

    it('Draftsman’s own pictures in a Word file whose images folder is gone are left alone', async () => {
      const r = await new Review({ cwd: path.resolve('demo/runs/word'), imagesFolder: 'images', http: replayHttp([], []).http }).review({ path: 'article.docx', checkLinks: false });
      // Its three photos have no number and its tables do; the pull quote on line 35 needs none.
      expect(r.findings.map((f) => [f.line, f.kind])).toEqual([5, 21, 37].map((line) => [line, 'figure-caption-missing']));
    });

    it('a Google Doc: one with no credit is reported, and a line below it settles it', async () => {
      const doc = (below: string) => ({
        kind: 'gdoc', path: 'https://docs.google.com/document/d/x/edit', dir: path.resolve('demo/before-after'), text: `# T\n\n![Plan of the garden](gdoc:kix.abc)\n\n${below}\n`,
      });
      const run = async (below: string) =>
        (await new Review({ cwd: '.', imagesFolder: 'images', http: replayHttp([], []).http, articles: { open: async () => doc(below) } as never }).review({ path: 'x', checkLinks: false })).findings;
      const [f] = await run('The garden is small.');
      expect(f).toMatchObject({ line: 3, kind: 'source-unknown', fix: 'apply_change' });
      expect(f!.message).not.toContain('.json');
      expect(await run('*Photo by the author*')).toEqual([]);
    });
  });

  describe('tables', () => {
    it('reports a markdown table not yet a figure, fixed by render_table', async () => {
      const r = await review('# T\n\n| a | b |\n|---|---|\n| 1 | 2 |\n');
      expect(r.findings).toEqual([{ line: 3, kind: 'table-not-figure', message: expect.stringContaining('2 columns, 1 rows'), fix: 'render_table' }]);
    });
    it('ignores a table in code', async () => {
      expect(kinds(await review('# T\n\n```\n| a | b |\n|---|---|\n| 1 | 2 |\n```\n'))).toEqual([]);
    });

    const figure = '# T\n\n![Numbers](images/numbers-table.png)\n\n*Figure 1. Numbers.*\n';
    const tableFiles = { 'images/numbers-table.png': PNG, 'images/numbers-table.provenance.json': provenance({ kind: 'table', image: { file: 'numbers-table.png', alt: 'Numbers' } }) };
    it('a table figure with its caption is clean', async () => {
      expect(kinds(await review(figure, { files: tableFiles }))).toEqual([]);
    });
    it('reports a table figure with no caption below it', async () => {
      const r = await review(figure.replace('*Figure 1. Numbers.*\n', 'Just prose.\n'), { files: tableFiles });
      expect(r.findings).toEqual([{ line: 3, kind: 'figure-caption-missing', message: expect.any(String), fix: 'apply_change' }]);
    });
    it('a table figure whose image is gone is remade with render_table', async () => {
      const r = await review(figure, { files: { 'images/numbers-table.provenance.json': tableFiles['images/numbers-table.provenance.json'] } });
      expect(r.findings).toEqual([{ line: 3, kind: 'image-missing', message: expect.any(String), fix: 'render_table' }]);
    });
  });

  describe('figure numbers, read by renumber_figures', () => {
    const doc = (captions: string[], extra = '') => `# T\n\n${captions.map((c) => `*${c}*`).join('\n\n')}\n${extra}`;
    it('captions in order are clean, and a reference to an existing figure is fine', async () => {
      expect(kinds(await review(doc(['Figure 1. A.', 'Figure 2. B.'], '\nAs Figure 2 shows.\n')))).toEqual([]);
    });
    it('reports captions out of order', async () => {
      const r = await review(doc(['Figure 2. A.', 'Figure 1. B.']));
      expect(r.findings.map((f) => [f.line, f.kind, f.fix])).toEqual([
        [3, 'figure-order', 'renumber_figures'],
        [5, 'figure-order', 'renumber_figures'],
      ]);
      expect(r.findings[0]!.message).toBe('Figure 2 is figure 1 in order.');
    });
    it('reports duplicated numbers', async () => {
      expect(kinds(await review(doc(['Figure 1. A.', 'Figure 1. B.'])))).toEqual(['figure-duplicate', 'figure-duplicate']);
    });
    it('reports a caption still numbered "?"', async () => {
      const r = await review(doc(['Figure 1. A.', 'Figure ?. B.']));
      expect(r.findings).toEqual([{ line: 5, kind: 'figure-unnumbered', message: 'This caption is still "Figure ?"; it should be Figure 2.', fix: 'renumber_figures' }]);
    });
    it('reports a reference to a figure that doesn’t exist', async () => {
      const r = await review(doc(['Figure 1. A.'], '\nSee Figure 4.\n'));
      expect(r.findings).toEqual([{ line: 5, kind: 'figure-reference', message: expect.stringContaining("there's no figure 4"), fix: 'apply_change' }]);
    });
  });

  describe('pull quotes, by render_pullquote’s matching rules', () => {
    const quote = 'Small systems fail because nobody is left who knows which valve sticks.';
    const files = {
      'images/small-systems-pullquote.png': PNG,
      'images/small-systems-pullquote.provenance.json': provenance({ kind: 'pullquote', image: { file: 'small-systems-pullquote.png', alt: quote }, quote }),
    };
    const article = (para: string) => `# T\n\n${para}\n\n![${quote}](images/small-systems-pullquote.png)\n`;
    it('a quote still word for word is clean, with inline markdown ignored', async () => {
      expect(kinds(await review(article('They **fail** because nobody is left who knows which valve sticks.').replace('They **fail**', 'Small systems **fail**'), { files }))).toEqual([]);
    });
    it('reports a quote whose words changed, saying where it stops matching', async () => {
      const r = await review(article('Small systems fail because nobody is left who knows which pipe sticks.'), { files });
      expect(r.findings).toEqual([{ line: 5, kind: 'pullquote-changed', message: expect.stringMatching(/no longer word for word.*"pipe sticks\."/), fix: 'render_pullquote' }]);
    });
    it('leaves a styled blockquote alone: its text was replaced by the image', async () => {
      const bq = { 'images/q-pullquote.png': PNG, 'images/q-pullquote.provenance.json': provenance({ kind: 'blockquote', image: { file: 'q-pullquote.png', alt: 'Gone' }, quote: 'Text no longer in the article.' }) };
      expect(kinds(await review('# T\n\n![Gone](images/q-pullquote.png)\n', { files: bq }))).toEqual([]);
    });
  });

  describe('relative links', () => {
    it('reports a link to a file that doesn’t exist', async () => {
      const r = await review('# T\n\nSee [the notes](notes/plan.md#top).\n');
      expect(r.findings).toEqual([{ line: 3, kind: 'link-missing-file', message: expect.stringContaining('notes/plan.md'), fix: 'apply_change' }]);
    });
    it('a link to a file that exists is clean; fragments, root-relative, mailto and code are skipped', async () => {
      const text = '# T\n\nSee [the notes](notes/plan%20a.md?x=1), [above](#t), [home](/about), [mail](mailto:a@example.test) and `[x](gone.md)`.\n\n[ref]: notes/plan%20a.md\n';
      expect(kinds(await review(text, { files: { 'notes/plan a.md': 'x' } }))).toEqual([]);
    });
  });

  describe('http(s) links, from recorded responses', () => {
    const urls = {
      ok: 'https://ok.example.test/page',
      gone: 'https://gone.example.test/page',
      removed: 'https://removed.example.test/page',
      nohost: 'https://nohost.invalid/page',
      headless: 'https://headless.example.test/page',
      headlessGone: 'https://headless-gone.example.test/page',
      slow: 'https://slow.example.test/page',
      down: 'https://down.example.test/page',
      refused: 'https://refused.example.test/page',
    };
    const recordings = [
      answer('HEAD', urls.ok, 200),
      answer('HEAD', urls.gone, 404),
      answer('HEAD', urls.removed, 410),
      failure(urls.nohost, 'dns', "the host doesn't resolve (ENOTFOUND)"),
      answer('HEAD', urls.headless, 405),
      answer('GET', urls.headless, 200),
      answer('HEAD', urls.headlessGone, 405),
      answer('GET', urls.headlessGone, 404),
      failure(urls.slow, 'timeout', 'timed out'),
      answer('HEAD', urls.down, 503),
      failure(urls.refused, 'other', 'fetch failed (ECONNREFUSED)'),
    ];
    const line = (name: keyof typeof urls) => `[${name}](${urls[name]})`;

    it('a live link is clean, and so is one that only answers GET', async () => {
      const r = await review(`# T\n\n${line('ok')} ${line('headless')}\n`, { recordings });
      expect(r.findings).toEqual([]);
      expect(r.linksChecked).toBe(2);
      expect(r.requests.map((q) => `${q.request.method} ${q.url}`)).toEqual([`HEAD ${urls.ok}`, `HEAD ${urls.headless}`, `GET ${urls.headless}`]);
    });

    it('404, 410, a host that doesn’t resolve, and 405 then 404 are dead', async () => {
      const r = await review(`# T\n\n${line('gone')}\n${line('removed')}\n<${urls.nohost}>\n${line('headlessGone')}\n`, { recordings });
      expect(r.findings.map((f) => [f.line, f.kind, f.fix])).toEqual([
        [3, 'link-dead', 'apply_change'],
        [4, 'link-dead', 'apply_change'],
        [5, 'link-dead', 'apply_change'],
        [6, 'link-dead', 'apply_change'],
      ]);
      expect(r.findings.map((f) => f.message)).toEqual([
        expect.stringMatching(/answers 404/),
        expect.stringMatching(/answers 410/),
        expect.stringMatching(/doesn't resolve/),
        expect.stringMatching(/answers 404/),
      ]);
    });

    it('with no connection, where no host resolves, no link is called dead', async () => {
      const nowhere = ['a', 'b'].map((h) => `https://${h}.example.test/`);
      const r = await review(`# T\n\n<${nowhere[0]}>\n<${nowhere[1]}>\n`, { recordings: nowhere.map((u) => failure(u, 'dns', "the host doesn't resolve (ENOTFOUND)")) });
      expect(r.findings.map((f) => [f.kind, f.fix])).toEqual([
        ['link-unchecked', null],
        ['link-unchecked', null],
      ]);
      expect(r.findings[0]!.message).toMatch(/Couldn't check .*doesn't resolve.*may be no internet connection/);
    });

    it('a timeout, a 5xx and a refused connection are "couldn’t check", not dead, with no fix', async () => {
      const r = await review(`# T\n\n${line('slow')}\n${line('down')}\n${line('refused')}\n`, { recordings });
      expect(r.findings.map((f) => [f.kind, f.fix])).toEqual([
        ['link-unchecked', null],
        ['link-unchecked', null],
        ['link-unchecked', null],
      ]);
      expect(r.findings[1]!.message).toMatch(/Couldn't check .*answers 503/);
    });

    it('checks each address once per run, with the short timeout', async () => {
      const r = await review(`# T\n\n${line('gone')} and again ${line('gone')}\n\n${line('gone')}\n`, { recordings });
      expect(r.findings.map((f) => f.line)).toEqual([3, 3, 5]);
      expect(r.requests).toHaveLength(1);
      expect(r.requests[0]!.request.timeoutMs).toBe(LINK_TIMEOUT_MS);
    });

    it(`checks at most ${LINK_CONCURRENCY} at a time`, async () => {
      const many = Array.from({ length: LINK_CONCURRENCY + 5 }, (_, i) => `https://ok${i}.example.test/`);
      const replay = replayHttp([], many.map((u) => answer('HEAD', u, 200)));
      let inFlight = 0;
      let peak = 0;
      const http: Http = async (url, req) => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 5));
        try {
          return await replay.http(url, req);
        } finally {
          inFlight--;
        }
      };
      const r = await review(`# T\n\n${many.map((u, i) => `[${i}](${u})`).join(' ')}\n`, { http });
      expect(r.findings).toEqual([]);
      expect(r.linksChecked).toBe(many.length);
      expect(peak).toBe(LINK_CONCURRENCY);
    });

    it('skips links in code, and makes no requests with checkLinks off', async () => {
      const inCode = await review(`# T\n\n\`${urls.gone}\` and \`[x](${urls.gone})\`\n\n\`\`\`\n[x](${urls.gone})\n\`\`\`\n`, { recordings });
      expect(inCode.findings).toEqual([]);
      expect(inCode.requests).toEqual([]);
      const off = await review(`# T\n\n${line('gone')}\n`, { recordings, checkLinks: false });
      expect(off.findings).toEqual([]);
      expect(off.requests).toEqual([]);
      expect(off.linksChecked).toBe(0);
    });
  });

  it('is a read-only tool on the server, and its result matches its schema', async () => {
    const ws = await workspace({ article: '# T\n\n![x](draftsman:pending)\n\n| a | b |\n|---|---|\n| 1 | 2 |\n' });
    const server = createServer({ cwd: ws.dir, cacheDir: ws.cacheDir, http: replayHttp().http });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(a);
    const { tools } = await client.listTools();
    expect(tools.find((t) => t.name === 'review_article')!.annotations).toMatchObject({ readOnlyHint: true });
    const r = await client.callTool({ name: 'review_article', arguments: { path: 'post.md' } });
    await client.close();
    expect(r.isError).toBeFalsy();
    expect((r.structuredContent as { counts: object }).counts).toEqual({ placeholder: 1, 'table-not-figure': 1 });
  });
});

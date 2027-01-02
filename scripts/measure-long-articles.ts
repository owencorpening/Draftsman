// How long the tools take on a long article: npm run measure-long-articles
//
// Makes reports of 5,000, 30,000 and 120,000 words as markdown and as Word
// files (test/long-article.ts), and calls each tool that reads or edits an
// article as an AI app does, through the server. For each it gives the time
// and the length of the answer, and for each article the most memory used.
// Nothing leaves this computer: a stand-in answers each link after 200 ms.
//
// --json prints the numbers as JSON. --sizes 5000,30000 picks the sizes. With
// MEASURE_SAY set, each tool is named as it finishes.

import { fork } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { cpus, tmpdir, totalmem } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';

import type { Http } from '../src/http.js';
import { createServer } from '../src/server.js';
import { longDocx, longMarkdown, noisePng } from '../test/long-article.js';
import { testBrowserPath } from '../test/test-browser.js';

const SIZES = [5_000, 30_000, 120_000];
const KINDS = ['markdown', 'word'] as const;
type Kind = (typeof KINDS)[number];

interface Row {
  tool: string;
  ms: number;
  /** The characters in the longest answer, as the AI app gets it. */
  chars: number;
  /** How many calls it took to get everything; for a Word file only the first is made. */
  calls: number;
  error?: string;
}
interface Measured {
  words: number;
  kind: Kind;
  rows: Row[];
  megabytes: number;
  /** The tool that used the most memory. */
  most: string;
}

type Answer = { content: { type: string; text?: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };

async function measure(words: number, kind: Kind): Promise<Measured> {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-long-'));
  const http: Http = async () => {
    await new Promise((done) => setTimeout(done, 200));
    return { status: 200, contentType: 'text/html', body: Buffer.alloc(0) };
  };
  try {
    await mkdir(path.join(dir, '.draftsman'));
    await mkdir(path.join(dir, 'pictures'));
    await mkdir(path.join(dir, 'mine'));
    await writeFile(path.join(dir, '.draftsman', 'config.json'), JSON.stringify({ sources: { pixabay: false, wikimedia: false, local: { folder: 'mine' } } }));
    await writeFile(path.join(dir, 'mine', 'street.png'), noisePng(1, 800, 500));
    await writeFile(path.join(dir, 'mine', 'street.json'), JSON.stringify({ license: 'own' }));
    const file = kind === 'word' ? 'report.docx' : 'report.md';
    if (kind === 'word') await writeFile(path.join(dir, file), await longDocx(words));
    else {
      const { text, pictures } = longMarkdown(words);
      await writeFile(path.join(dir, file), text);
      for (const [name, bytes] of Object.entries(pictures)) await writeFile(path.join(dir, name), bytes);
    }

    const server = createServer({ cwd: dir, env: {}, http, keys: async () => undefined, cacheDir: path.join(dir, '.cache'), builtinGoogleClient: null, renderOptions: { executablePath: testBrowserPath(), noSandbox: true }, log: () => undefined });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'measure', version: '0' });
    await Promise.all([server.connect(b), client.connect(a)]);

    const rows: Row[] = [];
    let most = '';
    let peak = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const call = async (tool: string, args: Record<string, unknown>, label = tool): Promise<Record<string, any>> => {
      const start = performance.now();
      const row: Row = { tool: label, ms: 0, chars: 0, calls: 0 };
      let first: Record<string, unknown> | undefined;
      let next: unknown;
      do {
        const r = (await client.callTool({ name: tool, arguments: { ...args, ...(next ? { startLine: next } : {}) } }, { timeout: 600_000 })) as Answer;
        if (!row.calls) row.ms = Math.round(performance.now() - start);
        row.calls++;
        row.chars = Math.max(row.chars, r.content.reduce((n, c) => n + (c.text?.length ?? 0), 0));
        if (r.isError) row.error = r.content[0]?.text?.slice(0, 150);
        first ??= r.structuredContent ?? {};
        // The parts of a Word file's answers are as long as markdown's, and each takes as long as the first.
        next = kind === 'markdown' && r.structuredContent?.nextLine;
      } while (next);
      rows.push(row);
      if (process.env.MEASURE_SAY) console.error(words, kind, label, row.ms, row.chars, row.calls, row.error ?? '');
      const used = process.resourceUsage().maxRSS / 1024;
      if (used > peak * 1.02) most = label;
      peak = Math.max(peak, used);
      return first!;
    };
    const has = { path: file };
    await call('read_article', has);
    const spots = await call('find_slots', has);
    const tables = await call('find_tables', has);
    await call('find_lists', has);
    await call('find_blockquotes', has);
    await call('view_picture', { ...has, line: tables.pictures[0].line });
    await call('review_article', { ...has, checkLinks: false }, 'review_article, no links');
    // The links are checked the same way whatever the file.
    if (kind === 'markdown') await call('review_article', has);
    await call('export_article', has);
    const plan = await call('plan_batch', { target: file });
    const spot = spots.slots[0].line as number;
    const old = `![${spots.slots[0].description}](draftsman:pending)`;
    await call('apply_change', { ...has, startLine: spot, endLine: spot, original: old, replacement: 'A sentence in place of the picture.' });
    await call('undo_change', has);
    await call('search_images', { query: 'street' });
    await call('check_license', { ref: 'local:street.png' });
    // The first figure of the article, so every later number and reference changes.
    await call('place_image', { ...has, line: spot, ref: 'local:street.png', caption: 'The main street' });
    const figure = await call('render_table', { ...has, line: tables.tables[0].startLine, caption: 'Towns and their valves' });
    await call('set_table_source', { ...has, line: figure.line ?? tables.tables[0].startLine, source: 'the town’s own count' });
    const now = (await client.callTool({ name: 'find_blockquotes', arguments: has })).structuredContent as { blockquotes: { startLine: number }[] };
    await call('render_pullquote', { ...has, line: now.blockquotes[0]!.startLine });
    await call('render_cover', { ...has, place: true });
    await call('renumber_figures', has);
    const left = (await client.callTool({ name: 'find_tables', arguments: has })).structuredContent as { tables: { startLine: number }[] };
    await call('save_table', { ...has, line: left.tables[0]!.startLine, format: 'xlsx' });
    await call('build_carousel', has);
    await call('mark_slot', { ...has, line: 2, description: 'the town from the hill' });
    if (kind === 'word') await call('sync_panel', has);
    await call('summarize_batch', { batch: plan.batch });
    await client.close();
    return { words, kind, rows, megabytes: Math.round(peak), most };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

if (process.send) {
  // Each article in a process of its own, so its memory is its own.
  process.once('message', (m: { words: number; kind: Kind }) => {
    void measure(m.words, m.kind).then((out) => process.send!(out, () => process.exit(0)));
  });
} else {
  const at = process.argv.indexOf('--sizes');
  const sizes = at < 0 ? SIZES : process.argv[at + 1]!.split(',').map(Number);
  const all: Measured[] = [];
  for (const words of sizes) {
    for (const kind of KINDS) {
      all.push(
        await new Promise<Measured>((done, fail) => {
          const child = fork(import.meta.filename);
          child.once('message', (m) => done(m as Measured));
          child.once('exit', (code) => code && fail(new Error(`${kind}, ${words} words: stopped with code ${code}`)));
          child.send({ words, kind });
        }),
      );
    }
  }
  if (process.argv.includes('--json')) console.log(JSON.stringify(all, null, 1));
  else {
    console.log(`${cpus()[0]!.model.trim()}, ${Math.round(totalmem() / 2 ** 30)} GB, ${process.platform}, Node ${process.version}`);
    const columns = all.map((m) => `${m.words / 1000}k ${m.kind}`);
    const tools = [...new Set(all.flatMap((m) => m.rows.map((r) => r.tool)))];
    const table = (cell: (r: Row) => string | number) => Object.fromEntries(tools.map((t) => [t, Object.fromEntries(all.map((m, i) => [columns[i], m.rows.filter((r) => r.tool === t).map(cell)[0] ?? '']))]));
    console.log('\nTime to the first answer, in ms');
    console.table(table((r) => (r.error ? 'error' : r.ms)));
    console.log('\nLongest answer, in characters, and for markdown the calls it took to get it all');
    console.table(table((r) => (r.error ? 'error' : r.calls > 1 ? `${r.chars} (${r.calls})` : r.chars)));
    console.log('\nMost memory');
    console.table(Object.fromEntries(all.map((m, i) => [columns[i], { MB: m.megabytes, in: m.most }])));
    for (const m of all) for (const r of m.rows) if (r.error) console.log(`${m.words} ${m.kind} ${r.tool}: ${r.error}`);
  }
}

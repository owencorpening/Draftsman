// docs/tools.md, proved: the page is what the tool definitions and
// scripts/tools-page.ts give; every example runs on the demo article and comes
// back as the page says; and each tool changes, and reaches over the network,
// what the page says and nothing more.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { ENTRIES, fingerprint, listTools, problems, TOOLS_PAGE, toolsPage, type Entry } from '../scripts/tools-page.js';
import { Articles } from '../src/articles.js';
import { gdocViewOf } from '../src/formats/index.js';
import { DOC_LINK, sandbox, type Kind, type Result, type Sandbox } from './tools-sandbox.js';

const tools = await listTools(true);
const everywhere = (await listTools(false)).map((t) => t.name);
const readOnly = tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name);
const names = Object.keys(ENTRIES);
/** The kind of article a tool's example runs on: a Word file for a Word-only tool. */
const home = (tool: string): Kind => (ENTRIES[tool]!.wordOnly ? 'word' : 'markdown');

const open: Sandbox[] = [];
async function start(...args: Parameters<typeof sandbox>): Promise<Sandbox> {
  const s = await sandbox(...args);
  open.push(s);
  return s;
}
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.close()));
});

// ---------------------------------------------------------------------------
// The page

describe('docs/tools.md', () => {
  it('is up to date (if not: npm run tools-page)', () => {
    expect(problems(tools)).toEqual([]);
    expect(readFileSync(TOOLS_PAGE, 'utf8')).toBe(toolsPage(tools, everywhere));
  });

  it('has every tool the server offers and no other', () => {
    const page = readFileSync(TOOLS_PAGE, 'utf8');
    expect([...page.matchAll(/^### (\S+)$/gm)].map((m) => m[1]).sort()).toEqual(tools.map((t) => t.name).sort());
    // The git destination is off until version 2: no tool reaches it, and the page doesn't offer it.
    expect(page).not.toMatch(/git destination|own git repo|version 2/i);
  });

  it('can’t stay as it was when a tool changes', () => {
    const [first, ...rest] = tools;
    const says = (t: typeof first) => problems([t!, ...rest]).join('\n');
    expect(says({ ...first!, description: `${first!.description} And more.` })).toMatch(`${first!.name} has changed`);
    expect(says({ ...first!, annotations: { ...first!.annotations, readOnlyHint: !first!.annotations?.readOnlyHint } })).toMatch(/its entry says the opposite/);
    expect(says({ ...first!, inputSchema: { properties: { extra: { type: 'string' } } } })).toMatch(/its optional inputs are extra/);
    expect(says({ ...first!, name: 'brand_new' })).toMatch(/brand_new has no entry[\s\S]*there is no such tool/);
    expect(fingerprint(first!)).toMatch(/^[0-9a-f]{8}$/);
  });
});

// ---------------------------------------------------------------------------
// The calls

const quoted = (s: unknown) => `“${String(s)}”`;
const unlinked = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const spots = async (s: Sandbox) => (await s.call('find_slots', { path: s.article })).slots as { line: number; description: string }[];
const tablesIn = async (s: Sandbox) => (await s.call('find_tables', { path: s.article })).tables as { startLine: number }[];

/** What has to have happened before a tool's example makes sense, on any kind of article. */
const BEFORE: Record<string, (s: Sandbox) => Promise<unknown>> = {
  check_license: (s) => s.call('search_images', { query: 'water tower' }),
  show_image_grid: async (s) => {
    await BEFORE['check_license']!(s);
    await s.call('check_license', { ref: 'local:water-tower.png' });
  },
  place_image: (s) => BEFORE['show_image_grid']!(s),
  find_original: (s) => s.call('search_images', { query: 'pump station', sources: ['local'] }),
  view_picture: async (s) => {
    const args = await ready('place_image', s);
    await s.call('place_image', args);
  },
  renumber_figures: async (s) => {
    for (const caption of ['Operators by town size', 'Where the budget goes']) await s.call('render_table', { path: s.article, line: (await tablesIn(s))[0]!.startLine, caption });
    const lines = (await seen(s)).split('\n');
    const caption = lines.findIndex((l) => l.includes('Figure 1. Operators by town size')) + 1;
    await s.call('apply_change', { path: s.article, startLine: caption, endLine: caption, original: lines[caption - 1], replacement: 'The table was here.' });
  },
  set_table_source: async (s) => s.call('render_table', { path: s.article, line: (await tablesIn(s))[0]!.startLine, caption: 'Operators by town size' }),
  // The demo has no picture of a table, so one of its image spots becomes one. A Doc is refused before it is looked for.
  picture_to_table: async (s) => {
    if (s.article === DOC_LINK) return;
    if (s.article !== 'article.md') {
      // A Word file holds its pictures, so this one has to be a real file.
      const { line } = (await spots(s))[0]!;
      await s.call('apply_change', { path: s.article, startLine: line, endLine: line, original: (await seen(s)).split('\n')[line - 1], replacement: '![](pictures/pump-station.png)' });
      return;
    }
    const { line, picture } = ENTRIES['picture_to_table']!.example.args as { line: number; picture: string };
    await s.call('apply_change', { path: s.article, startLine: line, endLine: line, original: (await s.text()).split('\n')[line - 1], replacement: picture });
  },
  undo_change: async (s) => s.call('render_table', { path: s.article, line: (await tablesIn(s))[0]!.startLine, caption: 'Operators by town size' }),
  summarize_batch: async (s) => {
    const { batch } = await s.call('plan_batch', { target: s.article });
    batches.set(s, batch as string);
    await s.call('render_pullquote', { ...ENTRIES['render_pullquote']!.example.args, path: s.article });
  },
};
const batches = new WeakMap<Sandbox, string>();

/** The article as the tools show it, whatever kind it is. */
async function seen(s: Sandbox): Promise<string> {
  return s.article === DOC_LINK ? gdocViewOf(s.docs.document()).text : (await new Articles(s.dir).open(s.article)).text;
}

/** A tool's example input, fitted to this article: its path, and the lines a Word file or a Doc has (it has no comment on top). */
async function argsFor(tool: string, s: Sandbox): Promise<Result> {
  const args = { ...ENTRIES[tool]!.example.args };
  if ('path' in args) args['path'] = s.article;
  if ('target' in args) args['target'] = s.article;
  if ('batch' in args) args['batch'] = batches.get(s);
  if (s.article === 'article.md') return args;
  if (tool === 'view_picture') return { ...args, line: ((await s.call('read_article', { path: s.article }))['pictures'] as { line: number }[])[0]!.line };
  if (tool === 'picture_to_table' && s.article !== DOC_LINK) {
    const { line, markdown } = ((await s.call('find_tables', { path: s.article }))['pictures'] as { line: number; markdown: string }[])[0]!;
    return { ...args, line, picture: markdown };
  }
  const shift = 7 - (await spots(s))[0]!.line;
  for (const k of ['line', 'startLine', 'endLine']) if (typeof args[k] === 'number') args[k] = (args[k] as number) - shift;
  return args;
}

/** Runs what comes before a tool's example, then nothing but the example. */
async function ready(tool: string, s: Sandbox): Promise<Result> {
  await BEFORE[tool]?.(s);
  return argsFor(tool, s);
}

// ---------------------------------------------------------------------------
// The examples

/** The page's "what comes back", made from what really came back. */
const SAID: Record<string, (r: Result, s: Sandbox) => string | Promise<string>> = {
  list_setup: (r) => {
    const all = r['sources'] as { name: string; status: string }[];
    const which = (status: string) => all.filter((x) => x.status === status).map((x) => x.name).join(', ').replace(/, ([^,]+)$/, ' and $1');
    const { styles, google } = r as { styles: { active: { name: string } }; google: { status: string } };
    return `Ready: ${which('ready')}. Off: ${which('off')}. Style: ${styles.active.name}. Google: ${google.status}.`;
  },
  set_image_folder: async (r, s) => {
    const set = JSON.parse(readFileSync(path.join(s.dir, '.draftsman', 'config.json'), 'utf8')) as { sources: { local: { folder: string } } };
    return `The image folder is ${r['enabled'] ? 'on' : 'off'}, and set to ${quoted(set.sources.local.folder)}.`;
  },
  pick_google_doc: (r) => {
    expect(r).toMatchObject({ status: 'picked', link: DOC_LINK });
    return `Your browser opens and you pick the Doc. The AI gets its link and its title, ${quoted(r['title'])}.`;
  },
  read_article: (r) => {
    const heading = (r['text'] as string).split('\n').find((l) => /^\d+: # /.test(l))!;
    expect(r['nextLine']).toBeUndefined();
    return `All ${String(r['lines'])} lines, each with its number. The title, ${quoted(heading.replace(/^\d+: # /, ''))}, is on line ${heading.split(':')[0]!}. There are ${(r['pictures'] as unknown[]).length || 'no'} pictures yet.`;
  },
  view_picture: (r) => {
    expect(r['shown']).toBe(true);
    return `The AI sees the picture, ${String(r['width'])} by ${String(r['height'])}, and that its alt text is ${quoted(r['alt'])}.`;
  },
  find_slots: (r) => {
    const [a, b, c, ...more] = (r['slots'] as { line: number; description: string }[]).map((x) => `${quoted(x.description)} (line ${x.line})`);
    expect(more).toEqual([]);
    return `Three: ${a}, ${b} and ${c}.`;
  },
  mark_slot: (r) => {
    const slot = r['slot'] as { line: number; description: string; after: string };
    expect(slot.after).toBe('## Where the money goes');
    return `A new image spot, ${quoted(slot.description)}, on line ${slot.line}.`;
  },
  search_images: (r) => {
    const [a, ...more] = r['results'] as { title: string; creator: string; sourceName: string; license: string }[];
    expect(more).toEqual([]);
    return `One picture: ${quoted(a!.title)} by ${a!.creator}, from ${a!.sourceName}, license ${a!.license}.`;
  },
  check_license: (r) => {
    const license = r['license'] as { name: string; attribution: boolean };
    return `${r['pass'] ? 'Yes' : 'No'}: ${license.name}, which asks for ${license.attribution ? 'a' : 'no'} credit.`;
  },
  show_image_grid: (r) => {
    const shown = r['shown'] as { title: string; license: string }[];
    expect(shown).toHaveLength(1);
    return `A grid with one picture: ${quoted(shown[0]!.title)}, ${shown[0]!.license}.`;
  },
  place_image: async (r, s) => {
    expect((await s.text()).split('\n')[(r['line'] as number) - 1]).toBe(r['markdown']);
    expect(await s.text()).toContain(r['credit']);
    return `The picture is on line ${String(r['line'])}, with the credit ${quoted(unlinked(r['credit'] as string))}.`;
  },
  find_original: (r) => {
    const [f, ...more] = r['found'] as { source: string; creator: string; license: string }[];
    expect(more).toEqual([]);
    const [lead] = r['leads'] as { kind: string }[];
    return `The same picture is on ${f!.source}, by ${f!.creator}, under the ${f!.license}. The page it was saved from also links to ${lead!.kind}.`;
  },
  find_tables: (r) => {
    const all = r['tables'] as { startLine: number; header: string[]; rows: string[][] }[];
    expect(all).toHaveLength(2);
    const [a, b] = all.map((t) => `${quoted(t.header[0])} with ${t.header.length} columns and ${t.rows.length} rows (line ${t.startLine})`);
    return `Two: ${a}, and ${b}.`;
  },
  picture_to_table: async (r, s) => {
    expect((await s.text()).split('\n')[(r['startLine'] as number) - 1]).toBe('| Pump | Hours |');
    return `The picture on line ${String(r['startLine'])} is now a table with ${String(r['columns'])} columns and ${String(r['rows'])} rows.`;
  },
  render_table: async (r, s) => {
    expect(await s.files()).toHaveProperty([`images/${path.basename(r['image'] as string)}`]);
    const caption = /^\*(Figure .*)\*$/m.exec(await s.text())![1]!;
    expect((r['warnings'] as string[]).join()).toMatch(/Not signed in/i);
    return `The table is now an image with the caption ${quoted(caption)} There is ${r['sheet'] ? 'a' : 'no'} Google Sheet, because you aren’t signed in.`;
  },
  set_table_source: async (r, s) => {
    const lines = (await s.text()).split('\n');
    expect(lines[(r['line'] as number) - 3]).toMatch(/^\*Figure 1\. /);
    return `Under the caption it now says ${quoted(lines[(r['line'] as number) - 1]!.replace(/^\*|\*$/g, ''))}.`;
  },
  save_table: async (r, s) => {
    const name = path.basename(r['file'] as string);
    const lines = Buffer.from((await s.files())[name]!, 'base64').toString('utf8').trim().split('\r\n');
    return `A new file, ${name}, with ${lines.length - 1} rows and ${lines[1]!.split(',').length} columns.`;
  },
  renumber_figures: (r) => {
    const [f, ...more] = r['figures'] as { from: string; to: number }[];
    expect(more).toEqual([]);
    return `Figure ${f!.from} is now Figure ${f!.to}.`;
  },
  find_blockquotes: (r) => {
    const [q, ...more] = r['blockquotes'] as { startLine: number; text: string; attribution: string }[];
    expect(more).toEqual([]);
    return `One, on line ${q!.startLine}: ${quoted(q!.text)} (${q!.attribution})`;
  },
  get_criteria: (r) => `${(r['source'] as string).split('.')[0]}. They start: ${quoted(/^- (.+?\.)/m.exec(r['text'] as string)![1])}`,
  render_pullquote: async (r, s) => {
    const lines = (await s.text()).split('\n').filter(Boolean);
    const at = lines.findIndex((l) => l.startsWith('![') && l.includes(path.basename(r['image'] as string)));
    expect(lines[at - 1]).toContain(r['quote']);
    return `An image of ${quoted(r['quote'])} right after its paragraph.`;
  },
  render_cover: async (r, s) => {
    const { width, height } = r['size'] as { width: number; height: number };
    const same = (await s.text()) === readFileSync('demo/article.md', 'utf8');
    return `A cover image, ${width} by ${height}, titled ${quoted(r['title'])}. The article is ${same ? 'as it was' : 'changed'}.`;
  },
  find_lists: (r) => {
    const [l, ...more] = r['lists'] as { startLine: number; ordered: boolean; items: unknown[]; before: string }[];
    expect(more).toEqual([]);
    return `One ${l!.ordered ? 'numbered' : 'bullet'} list of ${l!.items.length} items, under ${quoted(l!.before.replace(/^#+ /, ''))} (line ${l!.startLine}).`;
  },
  apply_change: async (r, s) => `Line ${String(r['startLine'])} now says ${quoted((await s.text()).split('\n')[(r['startLine'] as number) - 1]!.replace(/^- /, ''))}`,
  undo_change: async (r, s) => {
    expect(await s.text()).toBe(readFileSync('demo/article.md', 'utf8'));
    expect(Object.keys(await s.files()).filter((f) => f.startsWith('images/') && f.endsWith('.png'))).toHaveLength(1);
    return `The town size table is back, on lines ${String(r['startLine'])} to ${String(r['endLine'])}. Its image is still in the images folder.`;
  },
  review_article: (r) => {
    const counts = r['counts'] as Record<string, number>;
    expect(Object.keys(counts).sort()).toEqual(['placeholder', 'table-not-figure']);
    expect(r['findings']).toHaveLength(5);
    return `Not yet, five things are left: ${counts['placeholder']} image spots are empty and ${counts['table-not-figure']} tables aren’t figures.`;
  },
  set_brand: (r) => {
    const questions = r['questions'] as { question: string }[];
    expect(r['saved']).toBe(false);
    return `Nothing is set yet. ${questions.length} questions are open, starting with: ${questions[0]!.question}`;
  },
  sync_panel: (r) => {
    const { findings, metrics, part } = r as { findings: { total: number }; metrics: { blockiness: { score: number } }; part: string };
    expect(part).toMatch(/^customXml\/item\d+\.xml$/);
    return `The panel’s list is ready, with ${count(findings.total, 'finding')}: no low contrast and no picture without alt text. Its blockiness score is ${metrics.blockiness.score}, where higher is blockier.`;
  },
  export_article: async (r, s) => {
    const made = Object.keys(await s.files()).filter((f) => f.startsWith('article-export/')).map((f) => f.slice('article-export/'.length));
    expect(made).toEqual(['.draftsman-export.json', 'article.html', 'article.md', 'image-list.txt']);
    const missing = (r['images'] as { status: string }[]).filter((i) => i.status === 'not chosen yet').length;
    expect([r['ready'], (r['warnings'] as string[]).length]).toEqual([false, missing]);
    return `A folder, article-export, with article.html, article.md and image-list.txt. It isn’t ready to publish: ${missing} images are missing, and the review still finds ${(r['findings'] as unknown[]).length} things.`;
  },
  build_carousel: (r) => `${path.basename(r['deck'] as string)} and ${path.basename(r['pdf'] as string)}, with ${String(r['slides'])} slides.`,
  plan_batch: (r) => {
    const [a] = r['articles'] as { work: { imageSpots: number; tables: number; lists: number; blockquotes: number; summaryBlock: boolean } }[];
    const w = a!.work;
    return `${count(w.imageSpots, 'image spot')}, ${count(w.tables, 'table')}, ${count(w.lists, 'list')} and ${count(w.blockquotes, 'quote')} set apart, and it has ${w.summaryBlock ? 'a' : 'no'} summary. Nothing is changed until you say go.`;
  },
  summarize_batch: (r) => {
    const [a] = r['articles'] as { path: string; summary: string; findings: number }[];
    return `${path.basename(a!.path)}: ${a!.summary}. The review still finds ${a!.findings} things.`;
  },
};

describe('every example on the page', () => {
  it.each(names)('%s comes back as the page says', { timeout: 60_000 }, async (tool) => {
    // The two examples about setting up start from a folder that isn't.
    const s = await start({ kind: home(tool), folderSet: tool !== 'set_image_folder' });
    const args = await ready(tool, s);
    expect(await SAID[tool]!(await s.call(tool, args), s)).toBe(ENTRIES[tool]!.example.back);
  });
});

// ---------------------------------------------------------------------------
// What each tool changes

/** What a call did, as the page's table has it. */
async function changes(s: Sandbox, run: () => Promise<unknown>) {
  const [files, batchesSent, doc] = [await s.files(true), s.docs.batches.length, JSON.stringify(s.docs.document())];
  const [asked, cached] = [s.asked.length, await s.cached()];
  await run();
  const after = await s.files(true);
  const touched = [...new Set([...Object.keys(files), ...Object.keys(after)])].filter((f) => files[f] !== after[f]);
  const requests = s.asked.slice(asked);
  const text = (x?: string) => x?.split(' ')[0];
  return {
    article: text(files[s.article]) !== text(after[s.article]),
    doc: s.docs.batches.length > batchesSent || JSON.stringify(s.docs.document()) !== doc,
    /** Written to at all, even with the same content. */
    touched,
    files: touched.filter((f) => f !== s.article),
    sheet: requests.some((r) => r === 'POST sheets.googleapis.com'),
    hosts: [...new Set(requests.map((r) => r.split(' ')[1]!))].sort(),
    cached: (await s.cached()).filter((f) => !cached.includes(f)),
  };
}

/** The same tool asked for the thing it does only if asked, after what it needs. */
const ASKED: Record<string, (s: Sandbox) => Promise<Result>> = {
  find_original: async (s) => {
    const args = await ready('find_original', s);
    await s.call('find_original', args);
    return { ...args, accept: 'pixabay:77' };
  },
  save_table: async (s) => {
    const line = (await tablesIn(s))[0]!.startLine;
    await s.call('render_table', { path: s.article, line, caption: 'Operators by town size' });
    return { path: s.article, line, link: true };
  },
  render_cover: async (s) => ({ path: s.article, place: true }),
  set_brand: async () => ({ palette: ['#1f2933'], quiz: { tone: 'Plain and practical' } }),
};

describe('a tool that only reads', () => {
  const kinds: Kind[] = ['markdown', 'word', 'doc'];
  it.each(readOnly.flatMap((tool) => kinds.map((kind) => ({ tool, kind }))))('$tool leaves everything as it was ($kind)', async ({ tool, kind }) => {
    const s = await start({ kind });
    const args = await ready(tool, s);
    const did = await changes(s, () => s.call(tool, args));
    expect(did.touched).toEqual([]);
    expect(did.doc).toBe(false);
    expect(did.sheet).toBe(false);
    if (tool === 'review_article') expect((await changes(s, () => s.call(tool, { ...args, checkLinks: false }))).touched).toEqual([]);
    if (tool === 'get_criteria') expect((await changes(s, () => s.call(tool, { job: 'lists' }))).touched).toEqual([]);
  });

  it('keeps something in the cache only where the page says so', async () => {
    const kept: string[] = [];
    for (const tool of readOnly) {
      const s = await start();
      const args = await ready(tool, s);
      // An online search, for the one that keeps what sources answered.
      const did = await changes(s, () => s.call(tool, tool === 'search_images' ? { query: 'pump' } : args));
      if (did.cached.length) kept.push(tool);
    }
    expect(kept.sort()).toEqual(names.filter((n) => ENTRIES[n]!.cache).sort());
  });
});

describe('a tool that can change things', () => {
  const writers = names.filter((n) => !readOnly.includes(n));
  const kinds: Kind[] = ['markdown', 'word', 'doc'];
  /** How the page's word reads when nothing extra is asked for, and when it is. */
  const claim = (w: 'yes' | 'asked' | 'no' | undefined, asked: boolean) => w === 'yes' || (asked && w === 'asked');

  it.each(writers.flatMap((tool) => kinds.map((kind) => ({ tool, kind }))))('$tool changes what the page says, and nothing else ($kind)', { timeout: 60_000 }, async ({ tool, kind }) => {
    const e: Entry = ENTRIES[tool]!;
    for (const asked of [false, true]) {
      if (asked && !ASKED[tool]) continue;
      // Signed in, so render_table makes its Sheet.
      const s = await start({ kind, signedIn: true, folderSet: tool !== 'set_image_folder' });
      const args = asked ? await ASKED[tool]!(s) : await ready(tool, s);
      if (e.markdownOnly && kind !== 'markdown') {
        const did = await changes(s, () => expect(s.call(tool, args)).rejects.toThrow(/markdown articles only/));
        expect(did).toMatchObject({ doc: false, touched: [], hosts: [] });
        continue;
      }
      if (e.filesOnly && kind === 'doc') {
        const did = await changes(s, () => expect(s.call(tool, args)).rejects.toThrow(/markdown and Word files only/));
        expect(did).toMatchObject({ doc: false, touched: [], hosts: [] });
        continue;
      }
      if (e.wordOnly && kind !== 'word') {
        const did = await changes(s, () => expect(s.call(tool, args)).rejects.toThrow(/works on Word files/));
        expect(did).toMatchObject({ doc: false, touched: [], hosts: [] });
        continue;
      }
      if (asked && kind === 'doc' && e.article && e.article.doc === 'no') {
        const did = await changes(s, () => expect(s.call(tool, args)).rejects.toThrow());
        expect(did.doc).toBe(false);
        continue;
      }
      const did = await changes(s, () => s.call(tool, args));
      expect(did.article, 'the article file').toBe(kind !== 'doc' && claim(e.article?.file, asked));
      expect(did.doc, 'the Google Doc').toBe(kind === 'doc' && claim(e.article?.doc, asked));
      expect(did.files.length > 0, `other files: ${did.files.join(', ')}`).toBe(claim(e.files?.when, asked));
      expect(did.sheet, 'a Google Sheet').toBe(!!e.sheet);
      if (e.article && (did.article || did.doc)) {
        const undo = s.call('undo_change', { path: s.article });
        if (tool === 'undo_change') await expect(undo).rejects.toThrow(/no change to undo/);
        else if (typeof e.article.undo === 'object') await expect(undo).rejects.toThrow(/no change to undo/);
        else expect((await undo)['tool']).toBe(tool);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// The network

describe('the network', () => {
  /** The same tool with something online to do: a picture from a source, a link to check. */
  const ONLINE: Record<string, (s: Sandbox) => Promise<Result>> = {
    search_images: async () => ({ query: 'pump' }),
    show_image_grid: async (s) => {
      await s.call('search_images', { query: 'pump' });
      await s.call('check_license', { ref: 'pixabay:77' });
      return { refs: ['pixabay:77'] };
    },
    place_image: async (s) => {
      await ONLINE['show_image_grid']!(s);
      return { path: s.article, line: 7, ref: 'pixabay:77' };
    },
  };

  it.each(names)('%s uses the services the page names, and no other', { timeout: 60_000 }, async (tool) => {
    const { network } = ENTRIES[tool]!;
    const article = tool === 'review_article' ? 'See [the report](https://example.org/report).\n' : undefined;
    const s = await start({ kind: home(tool), signedIn: true, folderSet: tool !== 'set_image_folder', ...(article ? { article } : {}) });
    const args = ONLINE[tool] ? await ONLINE[tool](s) : await ready(tool, s);
    const did = await changes(s, () => s.call(tool, args));
    expect(did.hosts).toEqual([...(network?.hosts ?? [])].sort());
  });

  it.each(['search_images', 'show_image_grid', 'place_image'])('%s uses none with your own pictures', async (tool) => {
    const s = await start();
    const args = await ready(tool, s);
    expect((await changes(s, () => s.call(tool, args))).hosts).toEqual([]);
  });

  it('render_table uses none when you aren’t signed in, and review_article none with checkLinks off', async () => {
    const s = await start();
    expect((await changes(s, async () => s.call('render_table', await argsFor('render_table', s)))).hosts).toEqual([]);
    const linked = await start({ article: 'See [the report](https://example.org/report).\n' });
    expect((await changes(linked, () => linked.call('review_article', { path: 'article.md', checkLinks: false }))).hosts).toEqual([]);
  });

  it.each(names.filter((n) => !ENTRIES[n]!.markdownOnly && !ENTRIES[n]!.filesOnly && !ENTRIES[n]!.wordOnly).filter((n) => 'path' in ENTRIES[n]!.example.args || 'target' in ENTRIES[n]!.example.args))('with a Google Doc, %s goes through Google and nowhere else', { timeout: 60_000 }, async (tool) => {
    const s = await start({ kind: 'doc' });
    const args = await ready(tool, s);
    const { hosts } = await changes(s, () => s.call(tool, args));
    expect(hosts.length).toBeGreaterThan(0);
    expect(hosts.filter((h) => !h.endsWith('.googleapis.com'))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The defaults

describe('an input left out', () => {
  const given = names.flatMap((tool) => {
    const values = Object.entries(ENTRIES[tool]!.defaults ?? {}).flatMap(([k, d]) => ('value' in d ? [[k, d.value] as const] : []));
    return values.length ? [{ tool, values: Object.fromEntries(values) }] : [];
  });

  it.each(given)('$tool does the same as with $values', { timeout: 60_000 }, async ({ tool, values }) => {
    const run = async (extra: Result) => {
      const s = await start({ folderSet: tool !== 'set_image_folder' });
      // An online search for search_images: a folder's few pictures would hide a wrong count.
      const args = tool === 'search_images' ? { query: 'pump' } : await ready(tool, s);
      const asked = s.urls.length;
      // The two folders have different names, and a PDF has the time in it.
      const nameless = (text: string) => text.replaceAll(JSON.stringify(s.dir).slice(1, -1), '').replaceAll(pathToFileURL(s.dir).href, '');
      const result = nameless(JSON.stringify(await s.call(tool, { ...args, ...extra })));
      const files = Object.entries(await s.files()).map(([f, c]) => [f, f.endsWith('.pdf') ? 'a PDF' : nameless(Buffer.from(c, 'base64').toString('latin1'))]);
      return { result, files, asked: s.urls.slice(asked) };
    };
    expect(await run(values)).toEqual(await run({}));
  });
});

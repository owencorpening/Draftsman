// How to get each tool to its example, on any kind of article: what has to come
// before it, its input, and the input that makes it do what it does only when
// asked or online. For test/tools-page.test.ts and test/network.test.ts.

import { ENTRIES } from '../scripts/tools-page.js';
import { Articles } from '../src/articles.js';
import { gdocViewOf } from '../src/formats/index.js';
import { DOC_LINK, type Kind, type Result, type Sandbox } from './tools-sandbox.js';

/** The kind of article a tool's example runs on: a Word file for a Word-only tool. */
export const home = (tool: string): Kind => (ENTRIES[tool]!.wordOnly ? 'word' : 'markdown');

export const spots = async (s: Sandbox) => (await s.call('find_slots', { path: s.article })).slots as { line: number; description: string }[];
export const tablesIn = async (s: Sandbox) => (await s.call('find_tables', { path: s.article })).tables as { startLine: number }[];

/** What has to have happened before a tool's example makes sense, on any kind of article. */
export const BEFORE: Record<string, (s: Sandbox) => Promise<unknown>> = {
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
  // The demo has no picture of a table, so one of its image spots becomes one.
  picture_to_table: async (s) => {
    if (s.article !== 'article.md') {
      // A Word file or a Doc holds its pictures, so this one has to be a real file. A Doc's are found from its own folder.
      const file = `${s.article === DOC_LINK ? '../../../' : ''}pictures/pump-station.png`;
      const { line } = (await spots(s))[0]!;
      await s.call('apply_change', { path: s.article, startLine: line, endLine: line, original: (await seen(s)).split('\n')[line - 1], replacement: `![](${file})` });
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
export const batches = new WeakMap<Sandbox, string>();

/** The article as the tools show it, whatever kind it is. */
export async function seen(s: Sandbox): Promise<string> {
  return s.article === DOC_LINK ? gdocViewOf(s.docs.document()).text : (await new Articles(s.dir).open(s.article)).text;
}

/** A tool's example input, fitted to this article: its path, and the lines a Word file or a Doc has (it has no comment on top). */
export async function argsFor(tool: string, s: Sandbox): Promise<Result> {
  const args = { ...ENTRIES[tool]!.example.args };
  if ('path' in args) args['path'] = s.article;
  if ('target' in args) args['target'] = s.article;
  if ('batch' in args) args['batch'] = batches.get(s);
  if (s.article === 'article.md') return args;
  if (tool === 'view_picture') return { ...args, line: ((await s.call('read_article', { path: s.article }))['pictures'] as { line: number }[])[0]!.line };
  if (tool === 'picture_to_table') {
    const { line, markdown } = ((await s.call('find_tables', { path: s.article }))['pictures'] as { line: number; markdown: string }[])[0]!;
    return { ...args, line, picture: markdown };
  }
  const shift = 7 - (await spots(s))[0]!.line;
  for (const k of ['line', 'startLine', 'endLine']) if (typeof args[k] === 'number') args[k] = (args[k] as number) - shift;
  return args;
}

/** Runs what comes before a tool's example, then nothing but the example. */
export async function ready(tool: string, s: Sandbox): Promise<Result> {
  await BEFORE[tool]?.(s);
  return argsFor(tool, s);
}

/** The same tool asked for the thing it does only if asked, after what it needs. */
export const ASKED: Record<string, (s: Sandbox) => Promise<Result>> = {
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

/** The same tool with something online to do: a picture from a source, a link to check. */
export const ONLINE: Record<string, (s: Sandbox) => Promise<Result>> = {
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

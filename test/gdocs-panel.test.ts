// The Google Docs side panel skeleton (panels spec, job 8): a Doc read through
// a stand-in of Apps Script's DocumentApp into the checks' model, the strip,
// and the Apps Script project the build writes, run in a sandbox with
// stand-ins for DocumentApp and HtmlService.

import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import { describe, expect, it } from 'vitest';

import { buildGdocsPanel } from '../scripts/build-gdocs-panel.js';
import { checkDocument } from '../src/document-checks.js';
import { docsModel, type DocsContainer, type DocsElement } from '../src/panels/gdocs/model.js';
import { panelState } from '../src/panels/gdocs/server.js';

// --- a stand-in Doc ---

type Look = { font?: string; size?: number; color?: string; background?: string };
const el = (type: string, rest: object) => ({ getType: () => type, ...rest }) as DocsElement;
const container = (type: string, children: DocsElement[], rest: object = {}) => el(type, { getNumChildren: () => children.length, getChild: (i: number) => children[i]!, ...rest });
/** A text element: pieces of text, each in one look. */
function text(...pieces: [string, Look?][]) {
  const all = pieces.map(([t]) => t).join('');
  const starts: number[] = [];
  let at = 0;
  for (const [t] of pieces) {
    starts.push(at);
    at += t.length;
  }
  const look = (offset: number) => pieces[starts.filter((s) => s <= offset).length - 1]![1] ?? {};
  return el('TEXT', {
    getText: () => all,
    getTextAttributeIndices: () => starts,
    getFontFamily: (o: number) => look(o).font ?? null,
    getFontSize: (o: number) => look(o).size ?? null,
    getForegroundColor: (o: number) => look(o).color ?? null,
    getBackgroundColor: (o: number) => look(o).background ?? null,
  });
}
const para = (children: DocsElement[], o: { heading?: string; list?: boolean; before?: number; after?: number } = {}) =>
  container(o.list ? 'LIST_ITEM' : 'PARAGRAPH', children, { getHeading: () => o.heading ?? 'NORMAL', getSpacingBefore: () => o.before ?? null, getSpacingAfter: () => o.after ?? null });
const image = (alt?: string) => el('INLINE_IMAGE', { getAltDescription: () => alt ?? null, getAltTitle: () => null });
const table = (rows: DocsElement[][][], shade?: string) =>
  el('TABLE', {
    getNumRows: () => rows.length,
    getRow: (r: number) => ({ getNumCells: () => rows[r]!.length, getCell: (c: number) => ({ ...(container('TABLE_CELL', rows[r]![c]!) as object), getBackgroundColor: () => shade ?? null }) }),
  });

const doc = () =>
  container('BODY_SECTION', [
    para([text(['Water systems'])], { heading: 'HEADING1' }),
    para([text(['Most towns ', {}], ['run thin', { color: '#BBBBBB', font: 'Comic Sans MS' }], [' on staff.'])], { after: 6 }),
    para([image(), text([' '])]),
    para([image('A pump station at dawn')]),
    para([text(['Hire more'])], { list: true }),
    table([[[para([text(['Town', { color: '#ffffff' }])])], [para([text(['Staff'])])]]], '#1F2933'),
    para([el('HORIZONTAL_RULE', {})]),
  ]) as DocsContainer;

describe('a Google Doc as the checks’ model', () => {
  it('reads headings, list items, runs’ own looks, pictures and tables', () => {
    const model = docsModel(doc());
    const kinds = model.blocks.map((b) => (b.type === 'table' ? 'table' : b.kind));
    expect(kinds).toEqual(['heading', 'text', 'text', 'text', 'list-item', 'table', 'rule']);
    expect(JSON.stringify(model)).toContain('{"type":"text","text":"run thin","font":"Comic Sans MS","color":"#bbbbbb"}');
    expect(JSON.stringify(model)).toContain('"spaceAfter":6');
    // Apps Script gives inline images no id: they are numbered in order.
    expect(JSON.stringify(model)).toContain('{"type":"picture","id":"image-1"}');
    expect(JSON.stringify(model)).toContain('{"type":"picture","id":"image-2","altText":"A pump station at dawn"}');
    // White text on a dark cell is measured against the cell.
    expect(JSON.stringify(model)).toContain('{"type":"text","text":"Town","color":"#ffffff","highlight":"#1f2933"}');
  });

  it('gives the same findings the checks give the model', () => {
    const state = panelState(doc());
    const { findings } = checkDocument(docsModel(doc()), { palette: [], fonts: [], spacing: {} });
    expect(state.findings).toBe(findings.length);
    expect(findings.map((f) => f.kind).sort()).toEqual(['alt-missing', 'contrast']);
    expect(state.strip.map((i) => [i.key, i.value])).toEqual([
      ['blockiness', state.strip[0]!.value],
      ['color', 'No brand yet'],
      ['font', 'No brand yet'],
      ['spacing', 'No brand yet'],
      ['contrast', '1 place'],
      ['altText', '1 of 2'],
    ]);
    expect(panelState(doc(), { palette: ['#1f2933'], fonts: [], spacing: {} }).strip.find((i) => i.key === 'color')!.value).toBe('2 places');
  });
});

describe('the Apps Script project', () => {
  it('asks Google for this Doc only, and its sidebar', async () => {
    const out = await mkdtemp(path.join(tmpdir(), 'draftsman-gdocs-panel-'));
    const { files } = await buildGdocsPanel({ out });
    expect(files).toEqual(['Code.js', 'Panel.js', 'Sidebar.html', 'appsscript.json']);
    const manifest = JSON.parse(await readFile(path.join(out, 'appsscript.json'), 'utf8')) as { oauthScopes: string[]; runtimeVersion: string };
    expect(manifest.runtimeVersion).toBe('V8');
    expect(manifest.oauthScopes.sort()).toEqual(['https://www.googleapis.com/auth/documents.currentonly', 'https://www.googleapis.com/auth/script.container.ui']);
    expect(await readFile(path.join(out, 'Code.js'), 'utf8')).toContain('@OnlyCurrentDoc');
  });

  it('runs as Apps Script runs it: a menu, a sidebar, and the strip for the open Doc', async () => {
    const out = await mkdtemp(path.join(tmpdir(), 'draftsman-gdocs-panel-'));
    await buildGdocsPanel({ out });
    const menu: string[] = [];
    let sidebar = '';
    const ui = {
      createAddonMenu: () => ({ addItem: (label: string, fn: string) => (menu.push(`${label} -> ${fn}`), { addToUi: () => undefined }) }),
      showSidebar: (html: { title: string; file: string }) => (sidebar = `${html.file} (${html.title})`),
    };
    const sandbox = {
      DocumentApp: { getUi: () => ui, getActiveDocument: () => ({ getBody: () => doc() }) },
      HtmlService: { createHtmlOutputFromFile: (file: string) => ({ setTitle: (title: string) => ({ file, title }) }) },
    };
    const context = vm.createContext(sandbox);
    // Apps Script loads every file of the project into one global scope.
    for (const f of ['Panel.js', 'Code.js']) vm.runInContext(await readFile(path.join(out, f), 'utf8'), context, { filename: f });
    vm.runInContext('onOpen(); showSidebar();', context);
    expect(menu).toEqual(['Check document -> showSidebar']);
    expect(sidebar).toBe('Sidebar (Draftsman)');
    const state = vm.runInContext('panelState()', context) as ReturnType<typeof panelState>;
    expect(JSON.parse(JSON.stringify(state))).toEqual(JSON.parse(JSON.stringify(panelState(doc()))));
  });

  it('draws the strip as text only, and calls only panelState', async () => {
    const html = await readFile(path.join(import.meta.dirname, '..', 'panels', 'gdocs', 'Sidebar.html'), 'utf8');
    expect(html).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write/);
    expect([...html.matchAll(/google\.script\.run[\s\S]*?\.(\w+)\(\);/g)].map((m) => m[1])).toEqual(['panelState']);
  });
});

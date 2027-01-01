// A stand-in for the Docs API, for the Google Docs writer's tests.
//
// It holds a Doc the way the Docs API counts it: one index per UTF-16 unit of
// text, one per picture, and one for each table start, row start, cell start
// and table end. It applies the requests the writer sends, refusing the ones
// Google documents as invalid (text outside a paragraph, a table's start,
// the body's last newline, the newline before a table, half a table), and
// gives the Doc back as documents.get JSON, with the defaults Google fills
// in (paragraph direction, heading IDs, table cell padding, list indents).
// A Doc given with its tabs keeps each tab apart. A request goes to the tab its
// location or range names, or to the first when it names none, and one naming a
// tab the Doc doesn't have is refused
// (https://developers.google.com/workspace/docs/api/reference/rest/v1/documents/request, read 2027-01-01).
// test/gdoc-recorded.test.ts replays every batch the Google spike sent and
// checks the result against what Google gave back.

import type { DocsBatch, DocsClient, DocsRequest, GoogleDocument } from '../src/formats/index.js';

type Style = Record<string, unknown>;
type Char =
  | { t: 'sb'; el: Record<string, unknown> }
  | { t: 'text'; c: string; style: Style; extra?: Style }
  | { t: 'obj'; id: string; style: Style }
  | { t: 'nl'; style: Style; para: Style }
  | { t: 'other'; el: Record<string, unknown> }
  | { t: 'ts'; extra: Style }
  | { t: 'rs'; extra: Style }
  | { t: 'cs'; extra: Style }
  | { t: 'te' };

/** Text as the Docs API counts it: an emoji is two or more units, not one. */
const units = (s: string): string[] => s.split('');
/** Text as Google inserts it: control characters and the Private Use Area are dropped without a word (InsertTextRequest.text in the API's reference). */
// eslint-disable-next-line no-control-regex
const inserted = (s: string): string => s.replace(/[\u0000-\u0008\u000c-\u001f\ue000-\uf8ff]/g, '');
const clone = <T>(v: T): T => structuredClone(v);
/** A size as Google stores it: a 0 is given as the unit alone, with no magnitude (seen in w2-restore-after, #50). */
const stored = <T>(v: T): T => {
  const out = clone(v) as unknown;
  if (out && typeof out === 'object' && 'unit' in out && (out as { magnitude?: number }).magnitude === 0) delete (out as { magnitude?: number }).magnitude;
  return out as T;
};

/** A new table cell's style, as Google gives it. */
const CELL_STYLE = {
  rowSpan: 1,
  columnSpan: 1,
  backgroundColor: {},
  paddingLeft: { magnitude: 5, unit: 'PT' },
  paddingRight: { magnitude: 5, unit: 'PT' },
  paddingTop: { magnitude: 5, unit: 'PT' },
  paddingBottom: { magnitude: 5, unit: 'PT' },
  contentAlignment: 'TOP',
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What the Docs API gives of one tab, or of a Doc fetched without its tabs. */
type TabContent = Pick<GoogleDocument, 'body' | 'lists' | 'inlineObjects'>;
type Tab = NonNullable<GoogleDocument['tabs']>[number];
/** A tab as the stand-in holds it. `id` is missing for a Doc given without its tabs. */
interface TabState {
  id?: string;
  base: TabContent;
  chars: Char[];
  lists: Record<string, unknown>;
  objects: Record<string, unknown>;
}

export class FakeDocs implements DocsClient {
  private tabs: TabState[] = [];
  /** The tab being read or changed. */
  private tab!: TabState;
  private revision = 0;
  private made = 0;
  readonly batches: DocsBatch[] = [];

  constructor(private readonly base: GoogleDocument) {
    const add = (content: TabContent, id?: string) => {
      this.tab = { ...(id ? { id } : {}), base: content, chars: [], lists: clone(content.lists ?? {}), objects: clone(content.inlineObjects ?? {}) };
      this.tabs.push(this.tab);
      for (const el of content.body?.content ?? []) this.load(el as Record<string, unknown>);
    };
    const walk = (t: Tab) => {
      add(t.documentTab ?? {}, t.tabProperties?.tabId);
      (t.childTabs ?? []).forEach(walk);
    };
    if (base.tabs?.length) base.tabs.forEach(walk);
    else add(base);
  }

  private get chars() {
    return this.tab.chars;
  }
  private get lists() {
    return this.tab.lists;
  }
  private get objects() {
    return this.tab.objects;
  }

  /** Turns to the tab a request names, or to the first. */
  private turnTo(n: number, body: Record<string, unknown>): void {
    type Place = { tabId?: string; tableCellLocation?: { tableStartLocation?: Place } } | undefined;
    const place = [body.location, body.range, body.tableStartLocation, (body.tableRange as Place)?.tableCellLocation?.tableStartLocation].find(Boolean) as Place;
    const found = place?.tabId === undefined ? this.tabs[0] : this.tabs.find((t) => t.id === place.tabId);
    if (!found) this.fail(n, `The tab ${place?.tabId} was not found.`);
    this.tab = found;
  }

  private load(el: Record<string, unknown>): void {
    if (el.sectionBreak) this.chars.push({ t: 'sb', el: { sectionBreak: el.sectionBreak } });
    else if (el.paragraph) {
      const p = el.paragraph as { elements: Record<string, unknown>[] } & Style;
      const { elements, ...para } = p;
      for (const e of elements) {
        if (e.textRun) {
          const { content, textStyle, ...extra } = e.textRun as { content: string; textStyle?: Style } & Style;
          for (const c of units(content)) {
            if (c === '\n') this.chars.push({ t: 'nl', style: clone(textStyle ?? {}), para: clone(para) });
            else this.chars.push({ t: 'text', c, style: clone(textStyle ?? {}), ...(Object.keys(extra).length ? { extra: clone(extra) } : {}) });
          }
        } else if (e.inlineObjectElement) {
          const o = e.inlineObjectElement as { inlineObjectId: string; textStyle?: Style };
          this.chars.push({ t: 'obj', id: o.inlineObjectId, style: clone(o.textStyle ?? {}) });
        } else {
          const { startIndex: _s, endIndex: _e, ...rest } = e;
          this.chars.push({ t: 'other', el: clone(rest) });
        }
      }
    } else if (el.table) {
      const { tableRows, rows: _r, columns: _c, ...tableExtra } = el.table as { tableRows: Record<string, unknown>[] } & Style;
      this.chars.push({ t: 'ts', extra: clone(tableExtra) });
      for (const row of tableRows) {
        const { tableCells, startIndex: _s, endIndex: _e, ...rowExtra } = row as { tableCells: Record<string, unknown>[] } & Style;
        this.chars.push({ t: 'rs', extra: clone(rowExtra) });
        for (const cell of tableCells) {
          const { content, startIndex: _cs, endIndex: _ce, ...cellExtra } = cell as { content: Record<string, unknown>[] } & Style;
          this.chars.push({ t: 'cs', extra: clone(cellExtra) });
          for (const inner of content) this.load(inner);
        }
      }
      this.chars.push({ t: 'te' });
    }
  }

  // -- the Doc as JSON --------------------------------------------------------

  document(): GoogleDocument {
    const { lists: _l, inlineObjects: _o, ...rest } = clone(this.base);
    const revisionId = this.revision ? `${this.base.revisionId}-${this.revision}` : this.base.revisionId;
    if (!this.base.tabs?.length) return { ...rest, ...this.content(this.tabs[0]!), revisionId } as GoogleDocument;
    const fill = (t: Tab): Tab => {
      const state = this.tabs.find((s) => s.id === t.tabProperties?.tabId)!;
      const { lists: _tl, inlineObjects: _to, ...other } = t.documentTab ?? {};
      return { ...t, documentTab: { ...other, ...this.content(state) }, ...(t.childTabs ? { childTabs: t.childTabs.map(fill) } : {}) };
    };
    return { ...rest, tabs: rest.tabs!.map(fill), revisionId } as GoogleDocument;
  }

  /** A tab's body, lists and pictures. */
  private content(tab: TabState): TabContent {
    this.tab = tab;
    let i = 0;
    const body: Record<string, unknown>[] = [];
    while (i < this.chars.length) {
      const [el, next] = this.elementAt(i);
      body.push(el);
      i = next;
    }
    // Only the pictures still in the body, as Google does: seen in the recorded demo run
    // (demo/runs/claude-code-gdocs.md, "Checks outside the session").
    const inBody = new Set(this.chars.flatMap((c) => (c.t === 'obj' ? [c.id] : [])));
    const objects = Object.fromEntries(Object.entries(this.objects).filter(([id]) => inBody.has(id)));
    // Google leaves out lists and inlineObjects when there are none.
    return {
      body: { content: body as never },
      ...(Object.keys(this.lists).length ? { lists: clone(this.lists) as never } : {}),
      ...(Object.keys(objects).length ? { inlineObjects: clone(objects) as never } : {}),
    };
  }

  /** The structural element starting at char i, and where the next one starts. */
  private elementAt(i: number): [Record<string, unknown>, number] {
    const c = this.chars[i]!;
    if (c.t === 'sb') return [{ ...(i ? { startIndex: i } : {}), endIndex: i + 1, ...clone(c.el) }, i + 1];
    if (c.t === 'ts') {
      const start = i;
      i++;
      const tableRows: Record<string, unknown>[] = [];
      while (this.chars[i]!.t === 'rs') {
        const rowStart = i;
        const rowExtra = (this.chars[i] as { extra: Style }).extra;
        i++;
        const tableCells: Record<string, unknown>[] = [];
        while (this.chars[i]!.t === 'cs') {
          const cellStart = i;
          const cellExtra = (this.chars[i] as { extra: Style }).extra;
          i++;
          const inner: Record<string, unknown>[] = [];
          while (!['cs', 'rs', 'te'].includes(this.chars[i]!.t)) {
            const [el, next] = this.elementAt(i);
            inner.push(el);
            i = next;
          }
          tableCells.push({ startIndex: cellStart, endIndex: i, content: inner, ...clone(cellExtra) });
        }
        tableRows.push({ startIndex: rowStart, endIndex: i, tableCells, ...clone(rowExtra) });
      }
      if (this.chars[i]!.t !== 'te') throw new Error(`table at ${start} has no end`);
      i++;
      const extra = (c as { extra: Style }).extra;
      return [{ startIndex: start, endIndex: i, table: { rows: tableRows.length, columns: (tableRows[0]?.tableCells as unknown[] | undefined)?.length ?? 0, tableRows, ...clone(extra) } }, i];
    }
    // A paragraph: up to and including its newline.
    const start = i;
    const elements: Record<string, unknown>[] = [];
    let run: { start: number; text: string; style: Style; extra?: Style } | undefined;
    const flush = () => {
      if (run) elements.push({ startIndex: run.start, endIndex: run.start + run.text.length, textRun: { content: run.text, textStyle: run.style, ...(run.extra ?? {}) } });
      run = undefined;
    };
    for (;;) {
      const ch = this.chars[i];
      if (!ch) throw new Error(`paragraph at ${start} has no newline`);
      if (ch.t === 'text' || ch.t === 'nl') {
        const text = ch.t === 'text' ? ch.c : '\n';
        const extra = ch.t === 'text' ? ch.extra : undefined;
        if (run && same(run.style, ch.style) && same(run.extra, extra)) run.text += text;
        else {
          flush();
          run = { start: i, text, style: clone(ch.style), ...(extra ? { extra: clone(extra) } : {}) };
        }
        i++;
        if (ch.t === 'nl') {
          flush();
          return [{ startIndex: start, endIndex: i, paragraph: { elements, ...clone(ch.para) } }, i];
        }
      } else if (ch.t === 'obj') {
        flush();
        elements.push({ startIndex: i, endIndex: i + 1, inlineObjectElement: { inlineObjectId: ch.id, textStyle: clone(ch.style) } });
        i++;
      } else if (ch.t === 'other') {
        flush();
        elements.push({ startIndex: i, endIndex: i + 1, ...clone(ch.el) });
        i++;
      } else throw new Error(`a ${ch.t} inside the paragraph at ${start}`);
    }
  }

  // -- DocsClient ---------------------------------------------------------------

  async get(documentId: string): Promise<GoogleDocument> {
    if (documentId !== this.base.documentId) throw new Error(`no Doc ${documentId}`);
    return this.document();
  }

  async batchUpdate(documentId: string, batch: DocsBatch): Promise<unknown> {
    if (documentId !== this.base.documentId) throw new Error(`no Doc ${documentId}`);
    const current = this.document().revisionId;
    // Google's words for a stale revision (a 400 INVALID_ARGUMENT).
    if (batch.writeControl.requiredRevisionId !== current) throw new Error(`The required revision ID '${batch.writeControl.requiredRevisionId}' does not match the latest revision.`);
    // Google applies a batch whole or not at all.
    const before = clone({ tabs: this.tabs, made: this.made });
    let replies: Record<string, unknown>[];
    try {
      replies = batch.requests.map((r, n) => this.apply(r, n) ?? {});
    } catch (e) {
      Object.assign(this, before);
      throw e;
    }
    this.revision++;
    this.batches.push(clone(batch));
    // Google's answer: one reply per request, with the new picture's ID for an insertInlineImage
    // (as recorded in test/fixtures/gdoc/recorded/e3-insert.json).
    return { replies, writeControl: { requiredRevisionId: this.document().revisionId }, documentId: this.base.documentId };
  }

  // -- requests -----------------------------------------------------------------

  /** The request being applied, for Google's wording of a refusal. */
  private current = '';

  private fail(n: number, why: string): never {
    throw new Error(`Invalid requests[${n}].${this.current}: ${why}`);
  }

  /** The paragraph (first index and newline index) holding index i, or undefined if i isn't inside one. */
  private paragraphAt(i: number): { start: number; nl: number } | undefined {
    const c = this.chars[i];
    if (!c || !['text', 'obj', 'nl', 'other'].includes(c.t)) return undefined;
    let start = i;
    while (start > 0 && ['text', 'obj', 'other'].includes(this.chars[start - 1]!.t)) start--;
    let nl = i;
    while (this.chars[nl]!.t !== 'nl') nl++;
    return { start, nl };
  }

  /** Every paragraph touching [start, end). */
  private paragraphsIn(start: number, end: number): { start: number; nl: number }[] {
    const out: { start: number; nl: number }[] = [];
    for (let i = start; i < Math.max(end, start + 1) && i < this.chars.length; i++) {
      const p = this.paragraphAt(i);
      if (p && !out.some((o) => o.nl === p.nl)) out.push(p);
    }
    return out;
  }

  /** Whether index i is inside a table. */
  private inTable(i: number): boolean {
    let depth = 0;
    for (let k = 0; k < i; k++) {
      const t = this.chars[k]!.t;
      if (t === 'ts') depth++;
      else if (t === 'te') depth--;
    }
    return depth > 0;
  }

  private insertAt(n: number, index: number, chars: Char[]): void {
    if (index < 1 || index >= this.chars.length) this.fail(n, `index ${index} is outside the body`);
    if (!this.paragraphAt(index)) this.fail(n, `index ${index} isn't inside a paragraph`);
    this.chars.splice(index, 0, ...chars);
  }

  /** The table starting at `index`: its style marker, and each row's style marker and cells. */
  private tableAt(n: number, index: number) {
    const ts = this.chars[index];
    if (ts?.t !== 'ts') this.fail(n, `no table starts at ${index}`);
    const rows: { style: { extra: Style }; cells: { extra: Style }[] }[] = [];
    for (let i = index + 1; this.chars[i] && this.chars[i]!.t !== 'te'; i++) {
      const c = this.chars[i]!;
      if (c.t === 'rs') rows.push({ style: c as { extra: Style }, cells: [] });
      else if (c.t === 'cs') rows.at(-1)!.cells.push(c as { extra: Style });
    }
    return { ts: ts as { extra: Style }, rows };
  }

  private textStyleNear(index: number): Style {
    const before = this.chars[index - 1];
    if (before && (before.t === 'text' || before.t === 'obj')) return clone(before.style);
    const at = this.chars[index];
    return at && 'style' in at ? clone(at.style) : {};
  }

  private apply(r: DocsRequest, n: number): Record<string, unknown> | void {
    const [name, body] = Object.entries(r)[0] as [string, Record<string, unknown>];
    this.current = name;
    this.turnTo(n, body);
    const rng = body.range as { startIndex: number; endIndex: number } | undefined;
    switch (name) {
      case 'insertText': {
        const index = (body.location as { index: number }).index;
        const text = inserted(body.text as string);
        const p = this.paragraphAt(index);
        if (!p) this.fail(n, `index ${index} isn't inside a paragraph`);
        const para = (this.chars[p.nl] as { para: Style }).para;
        const style = this.textStyleNear(index);
        this.insertAt(n, index, units(text).map((c) => (c === '\n' ? { t: 'nl', style: clone(style), para: clone(para) } : { t: 'text', c, style: clone(style) })));
        return;
      }
      case 'insertInlineImage': {
        const index = (body.location as { index: number }).index;
        const id = `kix.made${++this.made}`;
        this.insertAt(n, index, [{ t: 'obj', id, style: this.textStyleNear(index) }]);
        // The API takes no alt text, so a new picture has none.
        // Google keeps its own copy of a picture from Drive, at an address of its own.
        const contentUri = String(body.uri).startsWith('https://drive.google.com/') ? `https://lh7-rt.googleusercontent.com/docsz/${id}` : body.uri;
        const { objectSize: size } = body as { objectSize?: unknown };
        this.objects[id] = { objectId: id, inlineObjectProperties: { embeddedObject: { imageProperties: { contentUri, sourceUri: body.uri }, ...(size ? { size: clone(size) } : {}) } } };
        return { insertInlineImage: { objectId: id } };
      }
      case 'insertTable': {
        const index = (body.location as { index: number }).index;
        const p = this.paragraphAt(index);
        if (!p) this.fail(n, `a table can't go at ${index}`);
        const para = (this.chars[p.nl] as { para: Style }).para;
        const columns = body.columns as number;
        const chars: Char[] = [{ t: 'nl', style: {}, para: clone(para) }, { t: 'ts', extra: { tableStyle: { tableColumnProperties: Array.from({ length: columns }, () => ({ widthType: 'EVENLY_DISTRIBUTED' })) } } }];
        for (let row = 0; row < (body.rows as number); row++) {
          chars.push({ t: 'rs', extra: { tableRowStyle: { minRowHeight: { unit: 'PT' } } } });
          for (let col = 0; col < columns; col++) chars.push({ t: 'cs', extra: { tableCellStyle: clone(CELL_STYLE) } }, { t: 'nl', style: {}, para: { paragraphStyle: { namedStyleType: 'NORMAL_TEXT', direction: 'LEFT_TO_RIGHT' } } });
        }
        chars.push({ t: 'te' });
        this.insertAt(n, index, chars);
        return;
      }
      case 'deleteContentRange': {
        const { startIndex: s, endIndex: e } = rng!;
        if (s < 1 || e > this.chars.length || s >= e) this.fail(n, `range ${s}-${e} is empty or outside the body`);
        if (e === this.chars.length) this.fail(n, "the range can't include the body's last newline");
        const doomed = this.chars.slice(s, e);
        const depth = doomed.reduce((d, c) => (d < 0 ? d : c.t === 'ts' ? d + 1 : c.t === 'te' ? d - 1 : d), 0);
        if (depth !== 0 || (doomed.some((c) => c.t === 'rs' || c.t === 'cs') && !doomed.some((c) => c.t === 'ts'))) this.fail(n, `range ${s}-${e} cuts through a table`);
        if (['ts', 'sb'].includes(this.chars[e]?.t ?? '') && doomed.at(-1)?.t === 'nl') this.fail(n, "the newline before a table or section break can't be deleted");
        const half = (i: number) => {
          const [a, b] = [this.chars[i - 1], this.chars[i]];
          return a?.t === 'text' && b?.t === 'text' && /[\ud800-\udbff]/.test(a.c) && /[\udc00-\udfff]/.test(b.c);
        };
        if (half(s) || half(e)) this.fail(n, `range ${s}-${e} cuts a character in two`);
        if (!this.paragraphAt(s) && this.chars[s]!.t !== 'ts') this.fail(n, `range ${s}-${e} starts inside a table's structure`);
        // Deleting from inside a paragraph through a newline joins what's left: the joined paragraph keeps
        // the first one's look, as Google does (checked on a real Doc, #48).
        const prev = this.chars[s - 1];
        const midParagraph = s > 1 && !!prev && prev.t !== 'nl' && prev.t !== 'sb' && prev.t !== 'ts' && prev.t !== 'te' && prev.t !== 'rs' && prev.t !== 'cs';
        const firstNl = doomed.find((c) => c.t === 'nl') as { para: Style } | undefined;
        this.chars.splice(s, e - s);
        if (midParagraph && firstNl) {
          let nl = s;
          while (nl < this.chars.length && this.chars[nl]!.t !== 'nl') nl++;
          const kept = this.chars[nl] as { t: string; para: Style } | undefined;
          if (kept?.t === 'nl') kept.para = clone(firstNl.para);
        }
        return;
      }
      case 'updateTextStyle': {
        const fields = (body.fields as string).split(',');
        const style = body.textStyle as Style;
        for (let i = rng!.startIndex; i < rng!.endIndex; i++) {
          const c = this.chars[i]!;
          if (!('style' in c)) continue;
          for (const f of fields) {
            if (style[f] === undefined) delete c.style[f];
            else c.style[f] = clone(style[f]);
          }
        }
        return;
      }
      case 'updateParagraphStyle': {
        const fields = (body.fields as string).split(',');
        const style = body.paragraphStyle as Style;
        const paragraphs = this.paragraphsIn(rng!.startIndex, rng!.endIndex);
        if (fields.includes('pageBreakBefore') && paragraphs.some((p) => this.inTable(p.start))) this.fail(n, 'Cannot update page-break-before when the range contains paragraphs in a table.');
        for (const p of paragraphs) {
          const nl = this.chars[p.nl] as { para: { paragraphStyle?: Style } };
          const ps = (nl.para.paragraphStyle ??= {});
          for (const f of fields) {
            // A cleared field goes back to Google's default; direction's shows.
            if (style[f] === undefined) {
              if (f === 'direction') ps[f] = 'LEFT_TO_RIGHT';
              else delete ps[f];
            } else ps[f] = stored(style[f]);
          }
          // Google gives every heading an ID for links to it, and takes it away when the paragraph stops being one.
          const heading = /^HEADING_[1-6]$/.test(String(ps['namedStyleType']));
          if (heading && !ps['headingId']) ps['headingId'] = `h.made${++this.made}`;
          else if (!heading) delete ps['headingId'];
        }
        return;
      }
      case 'deleteParagraphBullets': {
        // Google takes the list's indents off the paragraph with its bullet.
        for (const p of this.paragraphsIn(rng!.startIndex, rng!.endIndex)) {
          const para = (this.chars[p.nl] as { para: { bullet?: Style; paragraphStyle?: Style } }).para;
          if (!para.bullet) continue;
          delete para.bullet;
          delete para.paragraphStyle?.['indentFirstLine'];
          delete para.paragraphStyle?.['indentStart'];
        }
        return;
      }
      case 'createParagraphBullets': {
        const listId = `kix.list${++this.made}`;
        const ordered = (body.bulletPreset as string).startsWith('NUMBERED');
        const glyphs = ['DECIMAL', 'ALPHA', 'ROMAN'];
        const paragraphs = this.paragraphsIn(rng!.startIndex, rng!.endIndex);
        const tabsOf = (p: { start: number }) => {
          let tabs = 0;
          while (this.chars[p.start + tabs]?.t === 'text' && (this.chars[p.start + tabs] as { c: string }).c === '\t') tabs++;
          return tabs;
        };
        // Google counts nesting from the least-indented paragraph; tabs every paragraph shares move the whole list in instead.
        const shift = Math.min(...paragraphs.map(tabsOf));
        const indent = (l: number) => ({ indentFirstLine: { magnitude: 36 * (l + shift) + 18, unit: 'PT' }, indentStart: { magnitude: 36 * (l + shift + 1), unit: 'PT' } });
        this.lists[listId] = {
          listProperties: {
            nestingLevels: Array.from({ length: 9 }, (_, l) => ({
              bulletAlignment: 'START',
              ...(ordered ? { glyphType: glyphs[l % 3], glyphFormat: `%${l}.` } : { glyphSymbol: ['●', '○', '■'][l % 3], glyphFormat: `%${l}` }),
              ...indent(l),
              textStyle: { underline: false },
              startNumber: 1,
            })),
          },
        };
        // From the last paragraph back, so taking out a paragraph's leading tabs doesn't move the ones before it.
        for (const p of paragraphs.reverse()) {
          const tabs = tabsOf(p);
          this.chars.splice(p.start, tabs);
          const nl = this.chars[p.nl - tabs] as { para: { paragraphStyle?: Style; bullet?: Style } };
          const level = tabs - shift;
          nl.para.bullet = { listId, ...(level ? { nestingLevel: level } : {}), textStyle: { underline: false } };
          nl.para.paragraphStyle = { ...nl.para.paragraphStyle, ...indent(level) };
        }
        return;
      }
      case 'pinTableHeaderRows': {
        const index = (body.tableStartLocation as { index: number }).index;
        if (this.chars[index]?.t !== 'ts') this.fail(n, `no table starts at ${index}`);
        let rows = body.pinnedHeaderRowsCount as number;
        for (let i = index + 1; rows > 0 && this.chars[i]?.t !== 'te'; i++) {
          const c = this.chars[i]!;
          if (c.t === 'rs') {
            c.extra = { ...c.extra, tableRowStyle: { ...(c.extra.tableRowStyle as Style), tableHeader: true } };
            rows--;
          }
        }
        return;
      }
      case 'updateTableCellStyle': {
        const range = body.tableRange as { tableCellLocation: { tableStartLocation: { index: number }; rowIndex: number; columnIndex: number }; rowSpan: number; columnSpan: number };
        const { rows } = this.tableAt(n, range.tableCellLocation.tableStartLocation.index);
        const { rowIndex: r0, columnIndex: c0 } = range.tableCellLocation;
        const fields = (body.fields as string).split(',');
        const style = body.tableCellStyle as Style;
        for (let r = r0; r < r0 + range.rowSpan; r++) {
          for (let c = c0; c < c0 + range.columnSpan; c++) {
            const cell = rows[r]?.cells[c];
            if (!cell) this.fail(n, `the table has no cell at row ${r}, column ${c}`);
            const cs = cell.extra.tableCellStyle as Style;
            // Google refuses a border without all of its parts.
            for (const f of fields) {
              const v = style[f] as Style | undefined;
              if (f.startsWith('border') && v && !(v['color'] && v['width'] && v['dashStyle'])) this.fail(n, `${f} needs a color, width and dash style`);
              if (f === 'rowSpan' || f === 'columnSpan') this.fail(n, `${f} can't be set`);
              if (v === undefined) delete cs[f];
              else cs[f] = stored(v);
            }
          }
        }
        return;
      }
      case 'updateTableRowStyle': {
        const { rows } = this.tableAt(n, (body.tableStartLocation as { index: number }).index);
        const style = body.tableRowStyle as Style;
        for (const r of body.rowIndices as number[]) {
          const row = rows[r];
          if (!row) this.fail(n, `the table has no row ${r}`);
          const rs = row.style.extra.tableRowStyle as Style;
          for (const f of (body.fields as string).split(',')) rs[f] = stored(style[f]);
        }
        return;
      }
      case 'updateTableColumnProperties': {
        const { ts } = this.tableAt(n, (body.tableStartLocation as { index: number }).index);
        const columns = (ts.extra.tableStyle as { tableColumnProperties: Style[] }).tableColumnProperties;
        const props = body.tableColumnProperties as Style;
        if (props['widthType'] === 'FIXED_WIDTH' && !props['width']) this.fail(n, 'a fixed-width column needs a width');
        for (const c of body.columnIndices as number[]) {
          if (!columns[c]) this.fail(n, `the table has no column ${c}`);
          for (const f of (body.fields as string).split(',')) columns[c]![f] = clone(props[f]);
        }
        return;
      }
      default:
        this.fail(n, `${name} isn't a request this stand-in knows`);
    }
  }
}

/** Every tab of a Doc, in the order Docs shows them. */
const flat = (tabs: Tab[]): Tab[] => tabs.flatMap((t) => [t, ...flat(t.childTabs ?? [])]);

/** One tab of a Doc, as documents.get gives it with includeTabsContent. */
export const tabOf = (tabId: string, title: string, content: GoogleDocument, childTabs: Tab[] = []): Tab => {
  const { body, lists, inlineObjects, documentStyle } = clone(content);
  return { tabProperties: { tabId, title }, documentTab: { ...(body ? { body } : {}), ...(lists ? { lists } : {}), ...(inlineObjects ? { inlineObjects } : {}), ...(documentStyle ? { documentStyle } : {}) }, ...(childTabs.length ? { childTabs } : {}) };
};

/** A Doc as documents.get gives it with includeTabsContent: its text is in its tabs, and nowhere else. */
export const inTabs = (doc: GoogleDocument, tabs: Tab[] = [tabOf('t.0', 'Tab 1', doc)]): GoogleDocument => {
  const { body: _b, lists: _l, inlineObjects: _o, documentStyle: _s, ...rest } = clone(doc);
  return { ...rest, tabs };
};

/** What one tab holds now. */
export const contentOf = (doc: GoogleDocument, tabId: string) => flat(doc.tabs ?? []).find((t) => t.tabProperties?.tabId === tabId)!.documentTab!;

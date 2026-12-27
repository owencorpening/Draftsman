// A markdown article as the document model of src/document-checks.ts, so that
// the blockiness score can be compared with the oat-tools report's, which
// reads markdown. For tests only: it keeps text, not its look.

import MarkdownIt from 'markdown-it';

import type { Block, DocumentModel, Paragraph, ParagraphKind, Picture, Run, Table } from '../src/document-checks.js';

export function markdownModel(markdown: string): DocumentModel {
  const tokens = new MarkdownIt({ html: true }).parse(markdown, {});
  const blocks: Block[] = [];
  let [lists, quotes, pictures] = [0, 0, 0];
  let table: Table | null = null;
  let end = 0;
  const paragraph = (kind: ParagraphKind, content: Paragraph['content'] = []): Paragraph => ({ type: 'paragraph', kind, content });
  const text = (t: string): Run => ({ type: 'text', text: t });

  tokens.forEach((token, i) => {
    // An empty line in the markdown is an empty paragraph.
    if (token.level === 0 && token.map && token.nesting >= 0) {
      if (blocks.length && token.map[0] > end) blocks.push(paragraph('text'));
      const lines = markdown.split('\n').slice(...token.map);
      end = token.map[1] - (lines.length - lines.join('\n').trimEnd().split('\n').length);
    }
    if (token.type === 'table_open') blocks.push((table = { type: 'table', header: true, rows: [] }));
    else if (token.type === 'table_close') table = null;
    else if (token.type === 'tr_open') table!.rows.push([]);
    else if (/^(bullet|ordered)_list_/.test(token.type)) lists += token.nesting;
    else if (/^blockquote_/.test(token.type)) quotes += token.nesting;
    else if (token.type === 'hr') blocks.push(paragraph('rule'));
    else if (token.type === 'fence' || token.type === 'code_block') blocks.push(paragraph('code', [text(token.content)]));
    else if (token.type === 'html_block' && /^<(figure|img)[\s>]/i.test(token.content)) {
      blocks.push(paragraph('text', [{ type: 'picture', id: `picture-${++pictures}` }]));
    } else if (token.type === 'inline') {
      const content = token.children!.flatMap((c): (Run | Picture)[] => {
        if (c.type === 'image' || (c.type === 'html_inline' && /^<img\s/i.test(c.content))) return [{ type: 'picture', id: `picture-${++pictures}`, altText: c.type === 'image' ? c.content : '' }];
        if (c.type === 'softbreak' || c.type === 'hardbreak') return [text('\n')];
        return c.content && c.type !== 'html_inline' ? [text(c.content)] : [];
      });
      const p = paragraph(tokens[i - 1]?.type === 'heading_open' ? 'heading' : quotes ? 'quote' : lists ? 'list-item' : 'text', content);
      if (table) table.rows.at(-1)!.push([p]);
      else blocks.push(p);
    }
  });
  return { blocks };
}

import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import { adapterFor, analyze, FormatError, readDocx } from '../src/formats/index.js';

const fixtures = path.join(import.meta.dirname, 'fixtures', 'docx');
const root = path.join(import.meta.dirname, '..');

/** demo/article.md without its opening comment, which a Word file has no place for. */
async function demoBody(): Promise<string> {
  const text = await readFile(path.join(root, 'demo', 'article.md'), 'utf8');
  return text.replace(/^<!--[\s\S]*?-->\n\n/, '');
}

describe('reading a Word file as a markdown view', () => {
  it('reads the demo article as the same markdown, from Word and from LibreOffice', async () => {
    const body = await demoBody();
    for (const name of ['demo.docx', 'demo-libreoffice.docx']) {
      const { view } = await readDocx(name, fixtures);
      expect(view.kind).toBe('docx');
      expect(view.target).toBe(path.join(fixtures, name));
      expect(view.text, name).toBe(body);
    }
  });

  it('gives the finders what they find in the markdown demo', async () => {
    const { view } = await readDocx('demo.docx', fixtures);
    const fromWord = analyze(view.text);
    const fromMarkdown = analyze(await demoBody());
    expect(fromWord).toEqual(fromMarkdown);
    expect(fromWord.slots.map((s) => s.description)).toEqual([
      'a small-town water tower at sunrise',
      'an operator checking a pump station gauge',
      "a hand-drawn map of a town's water lines",
    ]);
    expect(fromWord.tables).toHaveLength(2);
    expect(fromWord.tables[0]!.align).toEqual(['left', 'right', 'right', 'right']);
    expect(fromWord.blockquotes).toHaveLength(1);
    expect(fromWord.summary?.points).toHaveLength(4);
  });

  it('turns each kind of Word content into markdown', async () => {
    const { view } = await readDocx('features.docx', fixtures);
    expect(view.text).toBe(await readFile(path.join(fixtures, 'features.md'), 'utf8'));

    const a = analyze(view.text);
    // Typed list markers and hashes are text, not structure.
    expect(a.lists.map((l) => [l.ordered, l.items.map((i) => i.text)])).toEqual([
      [false, ['Top item', 'Back at the top']],
      [true, ['First step', 'Second step']],
    ]);
    expect(a.lists[0]!.items[0]!.children.map((i) => i.text)).toEqual(['Nested item']);
    expect(view.text).not.toMatch(/^# Not a heading/m);
    // A merged cell keeps the columns lined up; a pipe in a cell is escaped.
    expect(a.tables[0]!.align).toEqual(['center', 'right', 'right']);
    expect(a.tables[0]!.rows).toEqual([
      ['North', '10', '12'],
      ['Both | halves', '22', ''],
    ]);
    // Word's caption tool gives a caption the figure finder reads.
    expect(a.figures).toEqual([{ line: 16, number: '1' }]);
    // Tracked deletions are gone; insertions are kept.
    expect(view.text).toContain('A sentence with a kept word.');
    expect(view.text).not.toContain('deleted');
    // Pictures point into the file, linked when the picture has a link.
    expect(view.text).toContain('![a pixel with alt text](docx:word/media/image1.png)');
    expect(view.text).toContain('[![a linked pixel](docx:word/media/image1.png)](https://example.com/sheet)');
  });

  it('maps every view line back to the paragraph or table it came from', async () => {
    const { view } = await readDocx('features.docx', fixtures);
    const lines = view.text.split('\n').slice(0, -1);
    lines.forEach((line, i) => {
      if (line === '') expect(view.source(i + 1)).toBeUndefined();
      else expect(view.source(i + 1), line).toMatchObject({ kind: 'docx' });
    });
    const at = (text: string) => view.source(lines.indexOf(text) + 1);
    expect(at('First line')).toEqual({ kind: 'docx', block: 2, element: 'paragraph' });
    expect(at('second line after a soft break')).toEqual({ kind: 'docx', block: 2, element: 'paragraph', part: 1 });
    const table = lines.findIndex((l) => l.startsWith('| Region'));
    expect(view.source(table + 1)).toMatchObject({ element: 'table', row: 0 });
    expect(view.source(table + 2)).toEqual({ kind: 'docx', block: expect.any(Number), element: 'table' });
    expect(view.source(table + 4)).toMatchObject({ element: 'table', row: 2 });
    expect(view.source(0)).toBeUndefined();
    expect(view.source(lines.length + 1)).toBeUndefined();
  });

  it("versions a view by the body's XML, so a later write can tell the file changed", async () => {
    const bytes = await readFile(path.join(fixtures, 'features.docx'));
    const xml = await (await JSZip.loadAsync(bytes)).file('word/document.xml')!.async('string');
    const { view } = await readDocx('features.docx', fixtures);
    expect(view.version).toBe(createHash('sha256').update(xml).digest('hex'));
  });

  it('reads content controls, fields and runs Word splits a word across', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-docx-'));
    const zip = await JSZip.loadAsync(await readFile(path.join(fixtures, 'demo.docx')));
    const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${w}><w:body>` +
        '<w:sdt><w:sdtContent><w:p><w:r><w:t>In a </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>con</w:t></w:r><w:r><w:rPr><w:b w:val="true"/></w:rPr><w:t>trol</w:t></w:r></w:p></w:sdtContent></w:sdt>' +
        '<w:p><w:r><w:t>Page </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>3</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:rPr><w:b w:val="0"/></w:rPr><w:t xml:space="preserve"> of the</w:t></w:r><w:r><w:tab/><w:t>report</w:t></w:r></w:p>' +
        '<w:p/><w:sectPr/></w:body></w:document>',
    );
    const file = path.join(dir, 'made.docx');
    await writeFile(file, await zip.generateAsync({ type: 'nodebuffer' }));
    const { view } = await readDocx(file, dir);
    expect(view.text).toBe('In a **control**\n\nPage 3 of the report\n');
  });

  it("says plainly when a file can't be read", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-docx-'));
    await expect(readDocx('missing.docx', dir)).rejects.toThrow(/does not exist/);
    await expect(readDocx('notes.md', dir)).rejects.toThrow(/not a Word file/);

    await writeFile(path.join(dir, 'text.docx'), 'just text');
    await expect(readDocx('text.docx', dir)).rejects.toThrow(/isn't a valid \.docx zip/);

    const empty = new JSZip();
    empty.file('hello.txt', 'hi');
    await writeFile(path.join(dir, 'empty.docx'), await empty.generateAsync({ type: 'nodebuffer' }));
    await expect(readDocx('empty.docx', dir)).rejects.toThrow(/no word\/document\.xml/);

    const broken = new JSZip();
    broken.file('word/document.xml', '<w:document><unclosed>');
    await writeFile(path.join(dir, 'broken.docx'), await broken.generateAsync({ type: 'nodebuffer' }));
    await expect(readDocx('broken.docx', dir)).rejects.toBeInstanceOf(FormatError);
  });

  it('still keeps Word files out of the tools until Word writing is built', () => {
    expect(() => adapterFor('features.docx')).toThrow(/Word files aren't supported yet/);
  });
});

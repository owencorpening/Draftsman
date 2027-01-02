// Long made-up articles, as markdown and as Word files, for the tests of long
// articles and for scripts/measure-long-articles.ts. About every thousand
// words there is a section with what a long report has: links, a table, two
// pictures with figure captions, references to them, a list, a quotation and a
// spot still waiting for a picture. The same number of words gives the same
// article each time.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

import JSZip from 'jszip';

const WORDS = 'water the town board keeps a small system running with two people who know where every valve is and nobody wrote it down before they left for good'.split(' ');

type Block =
  | { kind: 'heading'; level: 1 | 2; text: string }
  | { kind: 'text'; text: string; link?: { text: string; url: string }; end: string }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'picture'; number: number; alt: string }
  | { kind: 'caption'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'spot'; text: string }
  | { kind: 'list'; items: string[] };

/** A third of the links go to one site, as a report's do to the site it is published on; the rest are spread over 40. */
const linkFor = (n: number) => (n % 3 === 0 ? `https://reports.example/page/${n}` : `https://site${n % 40}.example/page/${n}`);

function blocks(words: number): Block[] {
  let n = 0;
  const say = (count: number) => Array.from({ length: count }, () => WORDS[(n = (n * 31 + 17) % 9973) % WORDS.length]).join(' ');
  const out: Block[] = [
    { kind: 'heading', level: 1, text: 'A long report on small water systems' },
    { kind: 'heading', level: 2, text: 'Summary' },
    { kind: 'list', items: ['Small systems lose people before they lose pipes.', 'Most of what matters was never written down.', 'A day of writing now saves a year later.'] },
  ];
  let links = 0;
  let pictures = 0;
  for (let section = 1; section <= Math.max(1, Math.round(words / 1000)); section++) {
    out.push({ kind: 'heading', level: 2, text: `Part ${section}: ${say(4)}` });
    const text = () => {
      links++;
      out.push({ kind: 'text', text: `Paragraph ${links} says ${say(40)} as`, link: { text: `source ${links}`, url: linkFor(links) }, end: `has it, and ${say(35)}.` });
    };
    for (let i = 0; i < 4; i++) text();
    out.push({ kind: 'table', rows: [['Town', 'People', 'Valves', 'Written down'], ...Array.from({ length: 10 }, (_, i) => [`Town ${section}-${i + 1}`, String(1000 + i * section), String(40 + i), i % 2 ? 'yes' : 'no'])] });
    text();
    for (let i = 0; i < 2; i++) {
      pictures++;
      out.push({ kind: 'picture', number: pictures, alt: `The pump house of town ${pictures}` }, { kind: 'caption', text: `Figure ${pictures}. The pump house of town ${pictures}.` });
      out.push({ kind: 'text', text: `As Figure ${pictures} shows, ${say(60)}`, end: '.' });
    }
    out.push({ kind: 'list', items: Array.from({ length: 5 }, (_, i) => `Step ${i + 1}: ${say(12)}`) });
    text();
    out.push({ kind: 'quote', text: `Nobody in town ${section} knew ${say(20)}.` });
    text();
    out.push({ kind: 'spot', text: `the main street of town ${section}` });
    for (let i = 0; i < 2; i++) text();
  }
  return out;
}

const pictureCount = (all: Block[]) => all.filter((b) => b.kind === 'picture').length;

/** A PNG of colored noise, which doesn't shrink, as a photo doesn't. */
export function noisePng(seed: number, width = 400, height = 250): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 3));
  let x = seed * 7919 + 1;
  for (let i = 0; i < raw.length; i++) raw[i] = i % (1 + width * 3) === 0 ? 0 : (x = (x * 48271) % 2147483647) & 255;
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const size = Buffer.alloc(13);
  size.writeUInt32BE(width, 0);
  size.writeUInt32BE(height, 4);
  size.set([8, 2], 8);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', size), chunk('IDAT', deflateSync(raw, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}

export interface LongArticle {
  text: string;
  /** Its picture files, by their names in the article. */
  pictures: Record<string, Buffer>;
}

export function longMarkdown(words: number, o: { pictures?: boolean } = {}): LongArticle {
  const all = blocks(words);
  const text = all.map((b) => {
    if (b.kind === 'heading') return `${'#'.repeat(b.level)} ${b.text}`;
    if (b.kind === 'text') return b.link ? `${b.text} [${b.link.text}](${b.link.url}) ${b.end}` : `${b.text}${b.end}`;
    if (b.kind === 'table') return [b.rows[0]!, b.rows[0]!.map(() => '---'), ...b.rows.slice(1)].map((r) => `| ${r.join(' | ')} |`).join('\n');
    if (b.kind === 'picture') return `![${b.alt}](pictures/town-${b.number}.png)`;
    if (b.kind === 'caption') return `*${b.text}*`;
    if (b.kind === 'quote') return `> ${b.text}`;
    if (b.kind === 'spot') return `![${b.text}](draftsman:pending)`;
    return b.items.map((i) => `- ${i}`).join('\n');
  });
  const pictures: Record<string, Buffer> = {};
  if (o.pictures !== false) for (let i = 1; i <= pictureCount(all); i++) pictures[`pictures/town-${i}.png`] = noisePng(i);
  return { text: `${text.join('\n\n')}\n`, pictures };
}

const run = (text: string, look = '') => `<w:r><w:rPr>${look}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
const paragraph = (runs: string, style = '') => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${runs}</w:p>`;

/** The same article as a Word file. */
export async function longDocx(words: number): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await readFile(path.join(import.meta.dirname, 'fixtures', 'docx', 'features.docx')));
  const rels: string[] = [];
  const body = blocks(words).map((b) => {
    if (b.kind === 'heading') return paragraph(run(b.text), `Heading${b.level}`);
    if (b.kind === 'text') {
      if (!b.link) return paragraph(run(b.text + b.end));
      const id = `rLink${rels.length}`;
      rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${b.link.url}" TargetMode="External"/>`);
      return paragraph(`${run(`${b.text} `)}<w:hyperlink xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${id}">${run(b.link.text)}</w:hyperlink>${run(` ${b.end}`)}`);
    }
    if (b.kind === 'table') return `<w:tbl><w:tblPr><w:tblW w:w="9200" w:type="dxa"/></w:tblPr>${b.rows.map((r) => `<w:tr>${r.map((c) => `<w:tc><w:tcPr><w:tcW w:w="2300" w:type="dxa"/></w:tcPr>${paragraph(run(c))}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>`;
    if (b.kind === 'picture') {
      zip.file(`word/media/town${b.number}.png`, noisePng(b.number), { compression: 'STORE' });
      rels.push(`<Relationship Id="rTown${b.number}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/town${b.number}.png"/>`);
      return paragraph(
        `<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="3810000" cy="2381250"/><wp:docPr id="${10_000 + b.number}" name="Picture ${b.number}" descr="${b.alt}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="p"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rTown${b.number}"/></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`,
      );
    }
    if (b.kind === 'caption') return paragraph(run(b.text, '<w:i/>'), 'Caption');
    if (b.kind === 'quote') return paragraph(run(b.text), 'Quote');
    if (b.kind === 'spot') return paragraph(run(`![${b.text}](draftsman:pending)`));
    return b.items.map((i) => paragraph(run(i), 'ListBullet')).join('');
  });
  const document = await zip.file('word/document.xml')!.async('string');
  const end = document.indexOf('<w:sectPr', document.lastIndexOf('</w:p>'));
  zip.file('word/document.xml', `${document.slice(0, document.indexOf('<w:body>') + 8)}${body.join('')}${document.slice(end < 0 ? document.indexOf('</w:body>') : end)}`);
  const relsFile = 'word/_rels/document.xml.rels';
  zip.file(relsFile, (await zip.file(relsFile)!.async('string')).replace('</Relationships>', `${rels.join('')}</Relationships>`));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

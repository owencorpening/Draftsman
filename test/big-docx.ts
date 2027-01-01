// A long Word report for the side panel's tests and for
// scripts/measure-word-panel.ts: on each page five paragraphs in several runs,
// as Word splits them, with a table or a picture on every page.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import JSZip from 'jszip';

const WORDS = 'water the town board keeps a small system running with two people who know where every valve is and nobody wrote it down before they left for good'.split(' ');

/** Bytes that don't compress, as a photo's don't, and the same each time. */
function noise(size: number): Buffer {
  const out = Buffer.alloc(size);
  let x = 1;
  for (let i = 0; i < size; i++) out[i] = (x = (x * 48271) % 2147483647) & 255;
  return out;
}

const run = (text: string, look = '') => `<w:r w:rsidRPr="00A4${(text.length * 7919) % 9999}"><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>${look}<w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
const paragraph = (runs: string, style = '') => `<w:p w:rsidR="00C31A5E" w:rsidRDefault="00C31A5E"><w:pPr>${style}<w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr>${runs}</w:p>`;

/** `pictureBytes` is the size of each picture's file. */
export async function bigDocx(pages: number, pictureBytes = 200_000): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await readFile(path.join(import.meta.dirname, 'fixtures', 'docx', 'features.docx')));
  const rels: string[] = [];
  const body: string[] = [];
  let n = 0;
  const words = (count: number) => Array.from({ length: count }, () => WORDS[(n = (n * 31 + 17) % 9973) % WORDS.length]).join(' ');
  for (let page = 1; page <= pages; page++) {
    if (page % 3 === 1) body.push(paragraph(run(`Part ${page}: ${words(4)}`), '<w:pStyle w:val="Heading1"/>'));
    for (let p = 0; p < 5; p++) {
      const runs = Array.from({ length: 6 }, (_, i) => `${i ? '<w:proofErr w:type="spellStart"/>' : ''}${run(`${words(13)} `)}`);
      // One place a page that the checks find: pale gray text, which no other place has word for word.
      if (p === 2) runs.push(run(`Pale note ${page}.`, '<w:color w:val="999999"/>'));
      body.push(paragraph(runs.join('')));
    }
    if (page % 2) {
      const row = () => `<w:tr>${Array.from({ length: 4 }, () => `<w:tc><w:tcPr><w:tcW w:w="2300" w:type="dxa"/></w:tcPr>${paragraph(run(words(3)))}</w:tc>`).join('')}</w:tr>`;
      body.push(`<w:tbl><w:tblPr><w:tblW w:w="9200" w:type="dxa"/></w:tblPr>${Array.from({ length: 6 }, row).join('')}</w:tbl>`);
    } else {
      zip.file(`word/media/big${page}.png`, noise(pictureBytes), { compression: 'STORE' });
      rels.push(`<Relationship Id="rBig${page}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/big${page}.png"/>`);
      body.push(
        paragraph(
          `<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="952500" cy="952500"/><wp:docPr id="${10_000 + page}" name="Picture ${page}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="p"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rBig${page}"/></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`,
        ),
      );
    }
  }
  const document = await zip.file('word/document.xml')!.async('string');
  const end = document.indexOf('<w:sectPr', document.lastIndexOf('</w:p>'));
  zip.file('word/document.xml', `${document.slice(0, document.indexOf('<w:body>') + 8)}${body.join('')}${document.slice(end < 0 ? document.indexOf('</w:body>') : end)}`);
  const relsFile = 'word/_rels/document.xml.rels';
  zip.file(relsFile, (await zip.file(relsFile)!.async('string')).replace('</Relationships>', `${rels.join('')}</Relationships>`));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// What the contrast and alt text checks get right and wrong in real Word
// markup, one small document at a time. `truth` is what WCAG 2.2 says
// (1.4.3, with 3:1 for large text, and 1.1.1); `gap` is a known difference,
// listed in docs/accessibility-coverage.md. Closing a gap fails its test:
// take `gap` off here and the line out of the page.

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import { checkDocument, type Metrics } from '../src/document-checks.js';
import { docxModel } from '../src/formats/docx-model.js';
import { openDocx } from '../src/formats/docx.js';

const NS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
].join(' ');

const text = (words: string, look = '') => `<w:r><w:rPr>${look}</w:rPr><w:t xml:space="preserve">${words}</w:t></w:r>`;
const para = (content: string, props = '') => `<w:p><w:pPr>${props}</w:pPr>${content}</w:p>`;
const color = (hex: string, more = '') => `<w:color w:val="${hex}"${more}/>`;
const size = (points: number) => `<w:sz w:val="${points * 2}"/>`;
const shade = (fill: string, more = ' w:val="clear" w:color="auto"') => `<w:shd${more} w:fill="${fill}"/>`;
const cell = (content: string, props = '') => `<w:tc><w:tcPr>${props}</w:tcPr>${content}</w:tc>`;
const table = (cells: string, props = '') => `<w:tbl><w:tblPr>${props}</w:tblPr><w:tr>${cells}</w:tr></w:tbl>`;
const DECORATIVE = '<a:extLst><a:ext uri="{C183D7F6-B498-43B3-948B-1728B52AA6E4}"><adec:decorative xmlns:adec="http://schemas.microsoft.com/office/drawing/2017/decorative" val="1"/></a:ext></a:extLst>';
const drawing = (id: number, alt = '', inside = '', frame = 'inline') => `<w:drawing><wp:${frame}><wp:docPr id="${id}" name="Picture ${id}"${alt && ` descr="${alt}"`}>${inside}</wp:docPr><a:graphic/></wp:${frame}></w:drawing>`;
const picture = (...a: Parameters<typeof drawing>) => `<w:r>${drawing(...a)}</w:r>`;

async function docx(d: { body: string; styles?: string; header?: string }): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document ${NS}><w:body>${d.body}<w:sectPr>${d.header ? '<w:headerReference w:type="default" r:id="rId1"/>' : ''}</w:sectPr></w:body></w:document>`);
  zip.file('word/styles.xml', `<w:styles ${NS}>${d.styles ?? ''}</w:styles>`);
  if (d.header) {
    zip.file('word/header1.xml', `<w:hdr ${NS}>${d.header}</w:hdr>`);
    zip.file('word/_rels/document.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>');
  }
  return zip.generateAsync({ type: 'nodebuffer' });
}

interface Case {
  name: string;
  doc: Parameters<typeof docx>[0];
  /** How many places have too little contrast, and how many pictures have no usable alt text. */
  truth: { contrast: number; alt: number };
  /** What the checks count instead, where that is known to differ. */
  gap?: { contrast?: number; alt?: number };
}

const CONTRAST: Case[] = [
  { name: 'body text just under and just over the line', doc: { body: para(text('Pale', color('777777'))) + para(text('Fine', color('767676'))) }, truth: { contrast: 1, alt: 0 } },
  { name: 'text with no color of its own', doc: { body: para(text('Automatic')) + para(text('Also automatic', color('auto'))) }, truth: { contrast: 0, alt: 0 } },
  { name: 'large text at 3.5:1, which WCAG allows', doc: { body: para(text('A big title', size(24) + color('888888'))) }, truth: { contrast: 0, alt: 0 }, gap: { contrast: 1 } },
  { name: 'large bold text at 3.5:1, which WCAG allows from 14 pt', doc: { body: para(text('A bold title', `<w:b/>${size(14)}${color('888888')}`)) }, truth: { contrast: 0, alt: 0 }, gap: { contrast: 1 } },
  { name: 'large text under 3:1', doc: { body: para(text('A faint title', size(24) + color('AAAAAA'))) }, truth: { contrast: 1, alt: 0 } },
  { name: 'theme colors, with the color Word saves beside them', doc: { body: para(text('Accent', color('FFC000', ' w:themeColor="accent4"'))) + para(text('Dark', color('1F4E79', ' w:themeColor="accent1" w:themeShade="80"'))) }, truth: { contrast: 1, alt: 0 } },
  { name: 'white text in a dark shaded cell', doc: { body: table(cell(para(text('Head', color('FFFFFF'))), shade('1F4E79', ' w:val="clear" w:color="auto" w:themeFill="accent1"'))) }, truth: { contrast: 0, alt: 0 } },
  { name: 'dark text in a dark shaded cell', doc: { body: table(cell(para(text('Head', color('333333'))), shade('1F4E79'))) }, truth: { contrast: 1, alt: 0 } },
  { name: 'white text in a dark shaded paragraph', doc: { body: para(text('A banner', color('FFFFFF')), shade('1F4E79')) }, truth: { contrast: 0, alt: 0 } },
  { name: 'dark text in a dark shaded paragraph', doc: { body: para(text('A banner', color('333333')), shade('1F4E79')) }, truth: { contrast: 1, alt: 0 } },
  { name: 'a pale paragraph in a dark cell, with dark text', doc: { body: table(cell(para(text('Note', color('1F2933')), shade('F2F2F2')), shade('1F4E79'))) }, truth: { contrast: 0, alt: 0 } },
  { name: 'a table in a dark cell, with white text', doc: { body: table(cell(table(cell(para(text('Inner', color('FFFFFF'))))) + para(''), shade('1F4E79'))) }, truth: { contrast: 0, alt: 0 } },
  { name: 'solid shading, where the pattern’s color is what shows', doc: { body: table(cell(para(text('Head', color('FFFFFF'))), shade('auto', ' w:val="solid" w:color="1F4E79"'))) }, truth: { contrast: 0, alt: 0 } },
  { name: 'yellow text on a black highlight, and on white', doc: { body: para(text('Lit', `${color('FFFF00')}<w:highlight w:val="black"/>`) + text(' and not', color('FFFF00'))) }, truth: { contrast: 1, alt: 0 } },
  { name: 'hidden text, which nobody sees', doc: { body: para(text('Shown') + text('secret', `<w:vanish/>${color('FFFFFF')}`)) }, truth: { contrast: 0, alt: 0 } },
  { name: 'a pale color that comes from a style', doc: { body: para(text('Quiet words'), '<w:pStyle w:val="Quiet"/>'), styles: `<w:style w:type="paragraph" w:styleId="Quiet"><w:name w:val="Quiet"/><w:rPr>${color('BBBBBB')}</w:rPr></w:style>` }, truth: { contrast: 1, alt: 0 }, gap: { contrast: 0 } },
  { name: 'white text on a dark row that comes from a table style', doc: { body: table(cell(para(text('Head', color('FFFFFF')))), '<w:tblStyle w:val="Dark"/><w:tblLook w:firstRow="1"/>'), styles: `<w:style w:type="table" w:styleId="Dark"><w:name w:val="Dark"/><w:tblStylePr w:type="firstRow"><w:tcPr>${shade('1F4E79')}</w:tcPr></w:tblStylePr></w:style>` }, truth: { contrast: 0, alt: 0 }, gap: { contrast: 1 } },
  { name: 'pale text in the header', doc: { body: para(text('Words')), header: para(text('Draft', color('CCCCCC'))) }, truth: { contrast: 1, alt: 0 }, gap: { contrast: 0 } },
];

const ALT: Case[] = [
  { name: 'a picture with alt text, one without and one with only spaces', doc: { body: para(picture(1, 'A dam at dusk')) + para(picture(2)) + para(picture(3, '  ')) }, truth: { contrast: 0, alt: 2 } },
  { name: 'a decorative picture', doc: { body: para(picture(1, '', DECORATIVE)) }, truth: { contrast: 0, alt: 0 } },
  { name: 'pictures in a table and in a table in it', doc: { body: table(cell(para(picture(1)) + table(cell(para(picture(2)))) + para(''))) }, truth: { contrast: 0, alt: 2 } },
  { name: 'a picture that floats beside the text', doc: { body: para(picture(1, '', '', 'anchor') + text('Words')) }, truth: { contrast: 0, alt: 1 } },
  { name: 'pictures in a link and in a content control', doc: { body: para(`<w:hyperlink r:id="rId9">${picture(1)}</w:hyperlink>`) + `<w:sdt><w:sdtContent>${para(picture(2))}</w:sdtContent></w:sdt>` }, truth: { contrast: 0, alt: 2 } },
  { name: 'alt text that is only a file name', doc: { body: para(picture(1, 'IMG_2041.jpeg')) + para(picture(2, 'dam at dusk.PNG')) + para(picture(3, 'The logo.png file as it looks on a phone')) + para(picture(4, 'The Save window, about to save dam.png')) }, truth: { contrast: 0, alt: 2 } },
  { name: 'a picture in the header', doc: { body: para(text('Words')), header: para(picture(1)) }, truth: { contrast: 0, alt: 1 }, gap: { alt: 0 } },
  { name: 'pictures grouped together', doc: { body: para(`<w:r><mc:AlternateContent><mc:Choice Requires="wpg">${drawing(1)}</mc:Choice><mc:Fallback><w:pict/></mc:Fallback></mc:AlternateContent></w:r>`) }, truth: { contrast: 0, alt: 1 }, gap: { alt: 0 } },
  { name: 'a picture from an old Word file (VML)', doc: { body: para('<w:r><w:pict><v:shape id="_x0000_i1025"><v:imagedata r:id="rId5"/></v:shape></w:pict></w:r>') }, truth: { contrast: 0, alt: 1 }, gap: { alt: 0 } },
];

const counts = (m: Metrics) => ({ contrast: m.contrast.places, alt: m.altText.missing });
const read = async (c: Case) => checkDocument(docxModel(await openDocx(await docx(c.doc))), { palette: [], fonts: [], spacing: {} });

describe('contrast and alt text in Word files', () => {
  it.each([...CONTRAST, ...ALT])('$name', async (c) => {
    expect(counts((await read(c)).metrics)).toEqual({ ...c.truth, ...c.gap });
  });

  it('says so when the alt text is a file name', async () => {
    const { findings } = await read(ALT.find((c) => c.name.includes('file name'))!);
    expect(findings.map((f) => f.message)).toEqual(['This picture’s alt text is only a file name: IMG_2041.jpeg.', 'This picture’s alt text is only a file name: dam at dusk.PNG.']);
  });
});

describe('docs/accessibility-coverage.md', () => {
  it('gives the counts of these documents', async () => {
    const page = await readFile(path.join(import.meta.dirname, '..', 'docs', 'accessibility-coverage.md'), 'utf8');
    let [missed, wrong] = [0, 0];
    const all = [...CONTRAST, ...ALT];
    for (const { truth, gap } of all) {
      for (const k of ['contrast', 'alt'] as const) {
        const off = (gap?.[k] ?? truth[k]) - truth[k];
        if (off < 0) missed -= off;
        else wrong += off;
      }
    }
    const problems = all.reduce((n, { truth }) => n + truth.contrast + truth.alt, 0);
    expect(page).toContain(`${all.length} small Word documents with ${problems} known problems`);
    expect(page).toContain(`miss ${missed} of them and flag ${wrong} places that are fine`);
  });
});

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
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"',
  'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  'xmlns:o="urn:schemas-microsoft-com:office:office"',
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

/** A drawing of something other than one picture, as Word saves it: in the new form, and in the old one (VML) for older versions. */
const twice = (id: number, what: string, old: string, alt = '', inside = '') =>
  `<w:r><mc:AlternateContent><mc:Choice Requires="wpg">${drawing(id, alt, inside).replace('<a:graphic/>', `<a:graphic><a:graphicData uri="${what.startsWith('<w14:') ? 'http://schemas.microsoft.com/office/word/2010/wordprocessingInk' : 'x'}">${what}</a:graphicData></a:graphic>`)}</mc:Choice><mc:Fallback>${old}</mc:Fallback></mc:AlternateContent></w:r>`;
const alt = (words: string) => words && ` descr="${words}"`;
const grouped = (...inside: string[]) => `<wpg:wgp><wpg:cNvGrpSpPr/>${inside.join('')}</wpg:wgp>`;
const inGroup = (words = '', mark = '') => `<pic:pic><pic:nvPicPr><pic:cNvPr id="9" name="Picture 9"${alt(words)}>${mark}</pic:cNvPr></pic:nvPicPr></pic:pic>`;
const shape = (words = '') => `<wps:wsp><wps:cNvPr id="8" name="Arrow 8"/>${words && `<wps:txbx><w:txbxContent>${para(text(words))}</w:txbxContent></wps:txbx>`}</wps:wsp>`;
const INK = '<w14:contentPart r:id="rId7"><w14:nvContentPartPr><w14:cNvPr id="7" name="Ink 7"/></w14:nvContentPartPr></w14:contentPart>';
const old = (shapes: string, tag = 'pict') => `<w:${tag}>${shapes}</w:${tag}>`;
const oldPicture = (id: number, more = '') => `<v:shape id="_x0000_i${id}"${more}><v:imagedata r:id="rId5"/></v:shape>`;
const oldGroup = (...inside: string[]) => old(`<v:group id="_x0000_s1030">${inside.join('')}</v:group>`);

/** A style with a look, based on another or not. */
const style = (type: string, id: string, look: string, basedOn = '', more = '') => `<w:style w:type="${type}"${more} w:styleId="${id}"><w:name w:val="${id}"/>${basedOn && `<w:basedOn w:val="${basedOn}"/>`}${look}</w:style>`;
const colored = (hex: string, more = '') => `<w:rPr>${color(hex, more)}</w:rPr>`;
const styled = (id: string) => `<w:pStyle w:val="${id}"/>`;
const charStyled = (id: string) => `<w:rStyle w:val="${id}"/>`;
/** A table in the style "Look", with one word in each cell. */
const grid = (rows: string[][], look = '<w:tblLook w:firstRow="1" w:noVBand="1"/>') =>
  `<w:tbl><w:tblPr><w:tblStyle w:val="Look"/>${look}</w:tblPr>${rows.map((r) => `<w:tr>${r.map((c) => cell(c)).join('')}</w:tr>`).join('')}</w:tbl>`;
const part = (type: string, look: string) => `<w:tblStylePr w:type="${type}">${look}</w:tblStylePr>`;
const filled = (hex: string) => `<w:tcPr>${shade(hex)}</w:tcPr>`;
const THEME = Object.entries({ dk1: '000000', lt1: 'FFFFFF', dk2: '1F497D', lt2: 'EEECE1', accent1: '4F81BD', accent6: 'F79646' });

/** The text outside the main one: what is in each part, by its kind. */
const OTHERS = { header: 'hdr', footer: 'ftr', footnotes: 'footnotes', endnotes: 'endnotes', comments: 'comments' } as const;
type Others = Partial<Record<keyof typeof OTHERS, string>>;
/** A text box as Word saves it: once for now and once for old versions. */
const box = (content: string, fill = '<a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>', old = '') =>
  `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><wp:docPr id="90" name="Box"/><a:graphic><a:graphicData><wps:wsp><wps:spPr>${fill}</wps:spPr><wps:txbx><w:txbxContent>${content}</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback>${oldBox(content, old)}</mc:Fallback></mc:AlternateContent></w:r>`;
const oldBox = (content: string, look = '') => `<w:pict><v:shape id="s1"${look}><v:textbox><w:txbxContent>${content}</w:txbxContent></v:textbox></v:shape></w:pict>`;
const noted = (kind: 'footnote' | 'endnote') => `<w:r><w:${kind}Reference w:id="2"/></w:r>`;
const note = (kind: 'footnote' | 'endnote', content: string) => `<w:${kind} w:type="separator" w:id="-1"><w:p/></w:${kind}><w:${kind} w:id="2">${content}</w:${kind}>`;

async function docx(d: { body: string; styles?: string; others?: Others; theme?: boolean; settings?: string; background?: string }): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('word/document.xml', `<w:document ${NS}>${d.background ?? ''}<w:body>${d.body}<w:sectPr>${(['header', 'footer'] as const).map((k) => (d.others?.[k] ? `<w:${k}Reference w:type="default" r:id="${k}"/>` : '')).join('')}</w:sectPr></w:body></w:document>`);
  zip.file('word/styles.xml', `<w:styles ${NS}>${d.styles ?? ''}</w:styles>`);
  if (d.theme) zip.file('word/theme/theme1.xml', `<a:theme ${NS}><a:themeElements><a:clrScheme name="Office">${THEME.map(([name, hex]) => `<a:${name}><a:srgbClr val="${hex}"/></a:${name}>`).join('')}</a:clrScheme></a:themeElements></a:theme>`);
  if (d.settings) zip.file('word/settings.xml', `<w:settings ${NS}>${d.settings}</w:settings>`);
  const others = Object.entries(d.others ?? {}) as [keyof typeof OTHERS, string][];
  for (const [kind, xml] of others) zip.file(`word/${kind}.xml`, `<w:${OTHERS[kind]} ${NS}>${xml}</w:${OTHERS[kind]}>`);
  zip.file('word/_rels/document.xml.rels', `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${others.map(([kind]) => `<Relationship Id="${kind}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}" Target="${kind}.xml"/>`).join('')}</Relationships>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

interface Case {
  name: string;
  doc: Parameters<typeof docx>[0];
  /** How many places have too little contrast, and how many pictures have no usable alt text. */
  truth: { contrast: number; alt: number };
  /** What the checks count instead, where that is known to differ. */
  gap?: { contrast?: number; alt?: number };
  /** How many places the contrast check says it can't tell. */
  unknown?: number;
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
  { name: 'a pale color that comes from a style', doc: { body: para(text('Quiet words'), '<w:pStyle w:val="Quiet"/>'), styles: `<w:style w:type="paragraph" w:styleId="Quiet"><w:name w:val="Quiet"/><w:rPr>${color('BBBBBB')}</w:rPr></w:style>` }, truth: { contrast: 1, alt: 0 } },
  { name: 'white text on a dark row that comes from a table style', doc: { body: table(cell(para(text('Head', color('FFFFFF')))), '<w:tblStyle w:val="Dark"/><w:tblLook w:firstRow="1"/>'), styles: `<w:style w:type="table" w:styleId="Dark"><w:name w:val="Dark"/><w:tblStylePr w:type="firstRow"><w:tcPr>${shade('1F4E79')}</w:tcPr></w:tblStylePr></w:style>` }, truth: { contrast: 0, alt: 0 } },
  { name: 'a pale color from the style a style is based on', doc: { body: para(text('Quiet words'), styled('Aside')), styles: style('paragraph', 'Quiet', colored('BBBBBB')) + style('paragraph', 'Aside', `<w:rPr>${size(11)}</w:rPr>`, 'Quiet') }, truth: { contrast: 1, alt: 0 } },
  { name: 'a character style wins from a paragraph style, and the text’s own color from both', doc: { body: para(text('Dark', charStyled('Strong')) + text(' own', charStyled('Strong') + color('BBBBBB')) + text(' automatic', color('auto')), styled('Quiet')), styles: style('paragraph', 'Quiet', colored('CCCCCC')) + style('character', 'Strong', colored('333333')) }, truth: { contrast: 1, alt: 0 } },
  { name: 'a pale color from the document’s defaults, and a style that sets it dark', doc: { body: para(text('Faint')) + para(text('Dark'), styled('Dark')), styles: `<w:docDefaults><w:rPrDefault>${colored('BBBBBB')}</w:rPrDefault></w:docDefaults>${style('paragraph', 'Dark', colored('222222'))}` }, truth: { contrast: 1, alt: 0 } },
  { name: 'theme colors by name only, lighter and darker', doc: { theme: true, body: para(text('Half gray', '<w:color w:themeColor="text1" w:themeTint="80"/>')) + para(text('Dark blue', '<w:color w:themeColor="accent1" w:themeShade="80"/>')) + para(text('Orange'), styled('Warm')), styles: style('paragraph', 'Warm', '<w:rPr><w:color w:themeColor="accent6"/></w:rPr>') }, truth: { contrast: 2, alt: 0 } },
  { name: 'a theme color that settings map to another', doc: { theme: true, settings: '<w:clrSchemeMapping w:bg1="dark1" w:t1="light1"/>', body: para(text('White', '<w:color w:themeColor="text1"/>')) }, truth: { contrast: 1, alt: 0 } },
  { name: 'a theme color in a document with no theme', doc: { body: para(text('Which blue?', '<w:color w:themeColor="accent1"/>')) }, truth: { contrast: 0, alt: 0 }, unknown: 1 },
  { name: 'a table style’s banded rows, with white text on the pale ones', doc: { body: grid([[para(text('Head'))], [para(text('One', color('FFFFFF')))], [para(text('Two', color('FFFFFF')))]]), styles: style('table', 'Look', part('firstRow', `${colored('FFFFFF')}${filled('1F4E79')}`) + part('band1Horz', filled('DDDDDD')) + part('band2Horz', filled('1F4E79'))) }, truth: { contrast: 1, alt: 0 } },
  { name: 'bands where the file leaves open which is first', doc: { body: grid([[para(text('One', color('FFFFFF')))], [para(text('Two', color('FFFFFF')))]]), styles: style('table', 'Look', part('band1Horz', filled('1F4E79'))) }, truth: { contrast: 0, alt: 0 }, unknown: 2 },
  { name: 'a first row and a first column that disagree', doc: { body: grid([[para(text('Corner', color('FFFFFF'))), para(text('Head', color('FFFFFF')))]], '<w:tblLook w:val="06A0"/>'), styles: style('table', 'Look', part('firstRow', filled('1F4E79')) + part('firstCol', filled('EEEEEE'))) }, truth: { contrast: 0, alt: 0 }, unknown: 1 },
  { name: 'a cell with its table style’s shading taken off', doc: { body: `<w:tbl><w:tblPr><w:tblStyle w:val="Look"/></w:tblPr><w:tr>${cell(para(text('Ghost', color('FFFFFF'))), shade('auto'))}</w:tr></w:tbl>`, styles: style('table', 'Look', filled('1F4E79')) }, truth: { contrast: 1, alt: 0 } },
  { name: 'a table style’s text color against the default style’s', doc: { body: grid([[para(text('Head'))]]), styles: style('paragraph', 'Normal', colored('333333'), '', ' w:default="1"') + style('table', 'Look', part('firstRow', `${colored('FFFFFF')}${filled('1F4E79')}`)) }, truth: { contrast: 0, alt: 0 }, unknown: 1 },
  { name: 'white text in a paragraph shaded by its style', doc: { body: para(text('Banner', color('FFFFFF')), styled('Banner')), styles: style('paragraph', 'Banner', `<w:pPr>${shade('1F4E79')}</w:pPr>`) }, truth: { contrast: 0, alt: 0 } },
  { name: 'text hidden by its style', doc: { body: para(text('Secret', charStyled('Hidden'))), styles: style('character', 'Hidden', `<w:rPr><w:vanish/>${color('FFFFFF')}</w:rPr>`) }, truth: { contrast: 0, alt: 0 } },
  { name: 'a page with a background color that Word shows', doc: { background: '<w:background w:color="1F4E79"/>', settings: '<w:displayBackgroundShape/>', body: para(text('White', color('FFFFFF')) + text(' and dark', color('333333'))) }, truth: { contrast: 1, alt: 0 } },
  { name: 'a page with a background color that settings don’t say to show', doc: { background: '<w:background w:color="F2F2F2"/>', body: para(text('Black', color('000000'))) }, truth: { contrast: 0, alt: 0 }, unknown: 1 },
  { name: 'pale text in the header', doc: { body: para(text('Words')), others: { header: para(text('Draft', color('CCCCCC'))) } }, truth: { contrast: 1, alt: 0 } },
  { name: 'pale text in the footer, a footnote, an endnote and a comment', doc: { body: para(text('Words') + noted('footnote') + noted('endnote')), others: { footer: para(text('Draft', color('CCCCCC'))), footnotes: note('footnote', para(text('See', color('CCCCCC')))), endnotes: note('endnote', para(text('Also', color('CCCCCC')))), comments: `<w:comment w:id="0" w:author="Ann">${para(text('Hm', color('CCCCCC')))}</w:comment>` } }, truth: { contrast: 4, alt: 0 } },
  { name: 'pale and dark text in a text box', doc: { body: para(box(para(text('Pale', color('CCCCCC'))) + para(text('Dark', color('333333'))))) }, truth: { contrast: 1, alt: 0 } },
  { name: 'white text in a text box filled dark, by a color and by the theme', doc: { theme: true, body: para(box(para(text('White', color('FFFFFF'))), '<a:solidFill><a:srgbClr val="1F4E79"/></a:solidFill>')) + para(box(para(text('White', color('FFFFFF'))), '<a:solidFill><a:schemeClr val="tx2"/></a:solidFill>')) }, truth: { contrast: 0, alt: 0 } },
  { name: 'a text box with no fill, over whatever is there', doc: { body: para(box(para(text('White', color('FFFFFF'))), '<a:noFill/>')) }, truth: { contrast: 0, alt: 0 }, unknown: 1 },
  { name: 'text boxes from an old Word file, white and dark', doc: { body: para(`<w:r>${oldBox(para(text('Pale', color('CCCCCC'))))}</w:r>`) + para(`<w:r>${oldBox(para(text('White', color('FFFFFF'))), ' fillcolor="#1f4e79 [3204]"')}</w:r>`) }, truth: { contrast: 1, alt: 0 } },
];

const ALT: Case[] = [
  { name: 'a picture with alt text, one without and one with only spaces', doc: { body: para(picture(1, 'A dam at dusk')) + para(picture(2)) + para(picture(3, '  ')) }, truth: { contrast: 0, alt: 2 } },
  { name: 'a decorative picture', doc: { body: para(picture(1, '', DECORATIVE)) }, truth: { contrast: 0, alt: 0 } },
  { name: 'pictures in a table and in a table in it', doc: { body: table(cell(para(picture(1)) + table(cell(para(picture(2)))) + para(''))) }, truth: { contrast: 0, alt: 2 } },
  { name: 'a picture that floats beside the text', doc: { body: para(picture(1, '', '', 'anchor') + text('Words')) }, truth: { contrast: 0, alt: 1 } },
  { name: 'pictures in a link and in a content control', doc: { body: para(`<w:hyperlink r:id="rId9">${picture(1)}</w:hyperlink>`) + `<w:sdt><w:sdtContent>${para(picture(2))}</w:sdtContent></w:sdt>` }, truth: { contrast: 0, alt: 2 } },
  { name: 'alt text that is only a file name', doc: { body: para(picture(1, 'IMG_2041.jpeg')) + para(picture(2, 'dam at dusk.PNG')) + para(picture(3, 'The logo.png file as it looks on a phone')) + para(picture(4, 'The Save window, about to save dam.png')) }, truth: { contrast: 0, alt: 2 } },
  { name: 'a picture in the header', doc: { body: para(text('Words')), others: { header: para(picture(1)) } }, truth: { contrast: 0, alt: 1 } },
  { name: 'pictures in the footer, a footnote and a text box', doc: { body: para(text('Words') + noted('footnote')) + para(box(para(picture(3)))), others: { footer: para(picture(1)), footnotes: note('footnote', para(picture(2)) + para(picture(3, 'A dam'))) } }, truth: { contrast: 0, alt: 3 } },
  { name: 'pictures grouped together, saved in the new form and the old', doc: { body: para(twice(1, grouped(inGroup(), inGroup()), oldGroup(oldPicture(1), oldPicture(2)))) }, truth: { contrast: 0, alt: 1 } },
  { name: 'a group with alt text of its own, one marked decorative, and one whose pictures each have alt text', doc: { body: para(twice(1, grouped(inGroup()), oldGroup(oldPicture(1)), 'A dam')) + para(twice(2, grouped(inGroup()), oldGroup(oldPicture(2)), '', DECORATIVE)) + para(twice(3, grouped(inGroup('A dam'), inGroup('', DECORATIVE), inGroup('A lake')), oldGroup(oldPicture(3)))) }, truth: { contrast: 0, alt: 0 } },
  { name: 'a group where one picture has no alt text, and one where it is a file name', doc: { body: para(twice(1, grouped(inGroup('A dam'), inGroup()), oldGroup())) + para(twice(2, grouped(inGroup('A dam'), inGroup('IMG_2.png')), oldGroup())) }, truth: { contrast: 0, alt: 2 } },
  { name: 'a drawn shape, and text boxes, whose words are read', doc: { body: para(twice(1, shape(), old('<v:rect id="_x0000_s1031"/>'))) + para(twice(2, shape('Words'), old('<v:shape id="_x0000_s1032"/>'))) + para(twice(3, grouped(shape('Words')), oldGroup())) }, truth: { contrast: 0, alt: 1 } },
  { name: 'ink, with its picture for older versions', doc: { body: para(twice(1, INK, drawing(1))) }, truth: { contrast: 0, alt: 1 } },
  { name: 'pictures from an old Word file (VML), with alt text and without', doc: { body: para(`<w:r>${old(oldPicture(1025))}</w:r>`) + para(`<w:r>${old(oldPicture(1026, ' alt="A dam"'))}</w:r>`) + para(`<w:r>${oldGroup(oldPicture(1027), oldPicture(1028))}</w:r>`) }, truth: { contrast: 0, alt: 2 } },
  { name: 'an embedded object, and a horizontal line, which is a shape in the file', doc: { body: para(`<w:r>${old(oldPicture(1025), 'object')}</w:r>`) + para(`<w:r>${old('<v:rect id="_x0000_i1026" o:hr="t"/>')}</w:r>`) }, truth: { contrast: 0, alt: 1 } },
];

const counts = (m: Metrics) => ({ contrast: m.contrast.places, alt: m.altText.missing });
const read = async (c: Case) => checkDocument(docxModel(await openDocx(await docx(c.doc), c.name, { others: true })), { palette: [], fonts: [], spacing: {} });

describe('contrast and alt text in Word files', () => {
  it.each([...CONTRAST, ...ALT])('$name', async (c) => {
    const { metrics } = await read(c);
    expect(counts(metrics)).toEqual({ ...c.truth, ...c.gap });
    expect(metrics.contrast.unknown.places).toBe(c.unknown ?? 0);
  });

  it('says what each kind is, and to add the alt text in Word', async () => {
    const kinds = ALT.filter((c) => /grouped together|drawn shape|^ink|VML/.test(c.name));
    const findings = (await Promise.all(kinds.map(read))).flatMap((r) => r.findings);
    expect(findings.map((f) => f.message)).toEqual([
      'This group of pictures or shapes has no alt text. The panel can’t add it: in Word, right-click the edge of the group and choose View Alt Text.',
      'This drawn shape has no alt text. The panel can’t add it: in Word, right-click the shape and choose View Alt Text.',
      'This ink drawing has no alt text. The panel can’t add it: in Word, right-click the drawing and choose View Alt Text.',
      'This picture, saved in an old Word format, has no alt text. The panel can’t add it: in Word, right-click the picture and choose View Alt Text.',
      'This group of pictures or shapes has no alt text. The panel can’t add it: in Word, right-click the edge of the group and choose View Alt Text.',
    ]);
    expect(findings.map((f) => f.location.type === 'picture' && f.location.picture)).toEqual(['1', '1', '1', '_x0000_i1025', '_x0000_s1030']);
  });

  it('says so when the alt text is a file name', async () => {
    const { findings } = await read(ALT.find((c) => c.name.includes('file name'))!);
    expect(findings.map((f) => f.message)).toEqual(['The alt text of this picture is only a file name: IMG_2041.jpeg.', 'The alt text of this picture is only a file name: dam at dusk.PNG.']);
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

// One short article as .docx files built the way other programs build them.
// LibreOffice's are real, saved by it (fixtures/docx/other, made by
// scripts/make-other-docx.sh). Google Docs' and pandoc's are made here by hand
// with the habits we know of their files; neither program was run.

import { readFileSync } from 'node:fs';
import path from 'node:path';

import JSZip from 'jszip';

const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const ROOT = `xmlns:w="${WORD}" xmlns:r="${OFFICE}" xmlns:wp="${WP}" xmlns:a="${A}" xmlns:pic="${PIC}"`;
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export const PICTURE = readFileSync(path.join(import.meta.dirname, 'fixtures', 'carousel-default.png'));

export interface Habits {
  /** Around each run's text. */
  rPr?: string;
  /** In each paragraph's properties, after its style. */
  pPr?: string;
  /** Style ids by what they are for; a missing one is left out. */
  body?: string;
  quote?: string;
  caption?: string;
  item?: string;
  /** Names of those styles, by id. */
  names: Record<string, string>;
  /** Table properties. */
  tblPr?: string;
  /** Put in the body between blocks. */
  between?: string;
  /** Wraps a block of the body. */
  block?: (xml: string, index: number) => string;
  /** Wraps a paragraph's runs. */
  wrap?: (runs: string) => string;
  /** The parts' names and how relationships name them. */
  document?: string;
  styles?: string;
  numbering?: string;
  target?: (part: string) => string;
  /** The last change to every XML part's text. */
  xml?: (text: string, part: string) => string;
  numId?: number;
  mainType?: string;
}

/** The article, with one of everything the jobs work on. */
export async function made(h: Habits): Promise<Buffer> {
  const document = h.document ?? 'word/document.xml';
  const styles = h.styles ?? 'word/styles.xml';
  const numbering = h.numbering ?? 'word/numbering.xml';
  const target = h.target ?? ((part: string) => part.replace(/^word\//, ''));
  const rPr = (more = '') => (h.rPr || more ? `<w:rPr>${more}${h.rPr ?? ''}</w:rPr>` : '');
  const t = (text: string, more = '') => `<w:r>${rPr(more)}<w:t xml:space="preserve">${text}</w:t></w:r>`;
  const p = (runs: string, style?: string, more = '') => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${more}${h.pPr ?? ''}</w:pPr>${h.wrap ? h.wrap(runs) : runs}</w:p>`;
  const num = h.numId ?? 1;
  const item = (text: string, id: number, level = 0) => p(t(text), h.item, `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr>`);
  const row = (...cells: string[]) => `<w:tr>${cells.map((c) => `<w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/></w:tcPr>${p(t(c))}</w:tc>`).join('')}</w:tr>`;
  const image =
    `<w:r>${rPr()}<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="1905000" cy="1905000"/><wp:docPr id="1" name="image1.png" descr="A chart of the costs"/>` +
    `<a:graphic><a:graphicData uri="${PIC}"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="image1.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId9"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1905000" cy="1905000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  const body = [
    p(t('Why towns keep water towers'), 'Heading1'),
    p(`${t('Most people never think about the tower. It holds ')}${t('a day of water', '<w:b/>')}${t(', as ')}<w:hyperlink r:id="rId8">${t('this page')}</w:hyperlink>${t(' says.')}`, h.body),
    p(t('![a water tower at dawn](draftsman:pending)'), h.body),
    p(t('What it costs'), 'Heading2'),
    `<w:tbl><w:tblPr>${h.tblPr ?? ''}<w:tblW w:w="8000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>${row('Cost', 'Share')}${row('Power &amp; pumps', '40%')}${row('Repairs', '25%')}</w:tbl>`,
    p(image, h.body),
    p(t('Figure 7. What it costs.'), h.caption),
    p(t('As Figure 7 shows, power comes first.'), h.body),
    p(t('A tower is a battery made of water.'), h.quote ?? h.body),
    p(t('Summary'), 'Heading2'),
    item('Towers hold a day of water.', num),
    item('They keep pressure steady.', num),
    item('Even at night.', num, 1),
    p(t('Last words, with “quotes” and café.'), h.body),
  ]
    .map((x, i) => (h.block ? h.block(x, i) : x))
    .join(h.between ?? '');
  const levels = [0, 1, 2].map((k) => `<w:lvl w:ilvl="${k}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="●"/><w:lvlJc w:val="left"/></w:lvl>`).join('');
  const names = { Heading1: 'heading 1', Heading2: 'heading 2', ...h.names };
  const rels: [string, string, string, boolean?][] = [
    ['rId1', 'styles', target(styles)],
    ['rId2', 'numbering', target(numbering)],
    ['rId8', 'hyperlink', 'https://example.com/towers', true],
    ['rId9', 'image', target('word/media/image1.png')],
  ];
  const relationship = ([id, type, to, external]: (typeof rels)[number]) => `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${to}"${external ? ' TargetMode="External"' : ''}/>`;
  const wml = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
  const parts: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/${document}" ContentType="${h.mainType ?? `${wml}.document.main+xml`}"/><Override PartName="/${styles}" ContentType="${wml}.styles+xml"/><Override PartName="/${numbering}" ContentType="${wml}.numbering+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${PACKAGE}/relationships">${relationship(['rId1', 'officeDocument', h.target ? `/${document}` : document])}</Relationships>`,
    [document]: `<w:document ${ROOT}><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    [document.replace(/([^/]+)$/, '_rels/$1.rels')]: `<Relationships xmlns="${PACKAGE}/relationships">${rels.map(relationship).join('')}</Relationships>`,
    [styles]: `<w:styles ${ROOT}><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="normal"/></w:style>${Object.entries(names).map(([id, name]) => `<w:style w:type="${/^Table/.test(id) ? 'table' : 'paragraph'}" w:styleId="${id}"><w:name w:val="${name}"/></w:style>`).join('')}</w:styles>`,
    [numbering]: `<w:numbering ${ROOT}><w:abstractNum w:abstractNumId="${num}">${levels}</w:abstractNum><w:num w:numId="${num}"><w:abstractNumId w:val="${num}"/></w:num></w:numbering>`,
  };
  const zip = new JSZip();
  for (const [name, text] of Object.entries(parts)) zip.file(name, h.xml ? h.xml(HEAD + text, name) : HEAD + text);
  zip.file('word/media/image1.png', PICTURE);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

const control = (n: number, what: string) => `<w:sdt><w:sdtPr><w:id w:val="${1000 + n}"/><w:tag w:val="goog_rdk_${n}"/></w:sdtPr><w:sdtContent>${what}</w:sdtContent></w:sdt>`;

/**
 * Every run says it isn't right to left, everything has an rsid of zeros,
 * quotes and captions have no style, and content controls tagged goog_rdk
 * hold runs, paragraphs, tables and rows, one in another. From what other
 * open-source readers of its files say of them; nobody has run a Doc's own
 * export through this yet.
 */
export const GOOGLE: Habits = {
  names: { Table1: 'Table1', Title: 'Title', Subtitle: 'Subtitle' },
  rPr: '<w:rtl w:val="0"/>',
  pPr: '<w:rPr/>',
  tblPr: '<w:tblStyle w:val="Table1"/>',
  wrap: (runs) => control(0, control(1, control(2, runs))),
  block: (xml, i) => (i % 2 || xml.startsWith('<w:tbl>') ? control(10 + i, xml) : xml),
  xml: (text, part) =>
    part === 'word/document.xml'
      ? text
          .replace(/<w:tr>.*?<\/w:tr>/g, (row) => (row.includes('Repairs') ? control(40, row) : row))
          .replaceAll('<w:p>', '<w:p w:rsidR="00000000" w:rsidDel="00000000" w:rsidP="00000000" w:rsidRDefault="00000000" w:rsidRPr="00000000" w14:paraId="00000002">')
          .replaceAll('<w:r>', '<w:r w:rsidDel="00000000" w:rsidR="00000000" w:rsidRPr="00000000">')
          .replace('<w:document ', '<w:document xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" ')
      : text,
};

/** From its own source (Text.Pandoc.Writers.Docx.OpenXML): its style names, "Block Text" for quotes, high list numbers, and bookmarks between the paragraphs. */
export const PANDOC: Habits = {
  names: { BodyText: 'Body Text', BlockText: 'Block Text', ImageCaption: 'Image Caption', Compact: 'Compact', Table: 'Table' },
  body: 'BodyText',
  quote: 'BlockText',
  caption: 'ImageCaption',
  item: 'Compact',
  numId: 1001,
  tblPr: '<w:tblStyle w:val="Table"/>',
  between: '<w:bookmarkStart w:id="20" w:name="part"/><w:bookmarkEnd w:id="20"/>',
};

const PLAIN: Habits = { names: { Quote: 'Quote' }, quote: 'Quote' };

/** Files that are right by the standard, and that nobody thinks of. */
export const ODD: Record<string, Habits> = {
  'parts named from the top of the file': { ...PLAIN, target: (part) => `/${part}` },
  'parts with a number in their names': { ...PLAIN, document: 'word/document2.xml', styles: 'word/styles2.xml', numbering: 'word/numbering2.xml' },
  'a byte order mark before every part': { ...PLAIN, xml: (text) => `\ufeff${text}` },
  'another prefix than w': { ...PLAIN, xml: (text, part) => (part.startsWith('word/') && !part.includes('_rels') ? text.replace(/(<\/?|\s)w:/g, '$1ns0:').replace('xmlns:w=', 'xmlns:ns0=') : text) },
  'drawing names declared only where they are used': {
    ...PLAIN,
    xml: (text, part) => (/document\.xml$/.test(part) ? text.replace(ROOT, `xmlns:w="${WORD}" xmlns:r="${OFFICE}"`).replace('<wp:inline ', `<wp:inline xmlns:wp="${WP}" `).replace('<a:graphic>', `<a:graphic xmlns:a="${A}">`).replace('<pic:pic>', `<pic:pic xmlns:pic="${PIC}">`) : text),
  },
};

const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, 'fixtures', 'docx', 'other', name));

/** Every file that should work, by who makes files like it. */
export const WORKS: [string, () => Promise<Buffer> | Buffer][] = [
  ['LibreOffice, from a web page', () => fixture('libreoffice-html.docx')],
  ['LibreOffice, from a web page, as Office Open XML', () => fixture('libreoffice-html-ooxml.docx')],
  ['LibreOffice, from markdown', () => fixture('libreoffice-markdown.docx')],
  ['LibreOffice, from a rich text file', () => fixture('libreoffice-rtf.docx')],
  ['Google Docs’ habits', () => made(GOOGLE)],
  ['pandoc’s habits', () => made(PANDOC)],
  ...Object.entries(ODD).map(([name, h]): [string, () => Promise<Buffer>] => [name, () => made(h)]),
];

/** The same document in the strict kind of Open XML, whose names are all different. */
export const strict = () =>
  made({
    ...PLAIN,
    xml: (text) =>
      text
        .replaceAll(WORD, 'http://purl.oclc.org/ooxml/wordprocessingml/main')
        .replaceAll(OFFICE, 'http://purl.oclc.org/ooxml/officeDocument/relationships')
        .replaceAll('http://schemas.openxmlformats.org/drawingml/2006/', 'http://purl.oclc.org/ooxml/drawingml/'),
  });
export const macros = () => made({ ...PLAIN, mainType: 'application/vnd.ms-word.document.macroEnabled.main+xml' });

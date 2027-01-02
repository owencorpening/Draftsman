// Paragraphs with the pictures that aren't ordinary ones, whole enough for
// Word and LibreOffice to open: a group, a drawn shape and ink, each saved in
// the new form and the old, and a picture and a group in the old form alone.

const NS = [
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'xmlns:wpi="http://schemas.microsoft.com/office/word/2010/wordprocessingInk"',
  'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  'xmlns:o="urn:schemas-microsoft-com:office:office"',
].join(' ');

const box = (x = 0) => `<a:xfrm><a:off x="${x}" y="0"/><a:ext cx="300000" cy="300000"/></a:xfrm>`;
const pic = (image: string, n: number) =>
  `<pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="Picture ${n}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${image}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr>${box(n * 300000)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`;
const inline = (id: number, uri: string, what: string) =>
  `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="600000" cy="300000"/><wp:docPr id="${id}" name="Drawing ${id}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="${uri}">${what}</a:graphicData></a:graphic></wp:inline></w:drawing>`;
const office = 'http://schemas.microsoft.com/office/word/2010/';
const vml = (image: string, id: string, style = 'width:24pt;height:24pt') => `<v:shape id="${id}" style="${style}"><v:imagedata r:id="${image}" o:title=""/></v:shape>`;
const oldGroup = (image: string, id: string) => `<w:pict><v:group id="${id}" style="width:48pt;height:24pt" coordsize="200,100">${vml(image, `${id}a`, 'position:absolute;width:100;height:100')}${vml(image, `${id}b`, 'position:absolute;left:100;width:100;height:100')}</v:group></w:pict>`;
const both = (requires: string, now: string, old: string) => `<mc:AlternateContent><mc:Choice Requires="${requires}">${now}</mc:Choice><mc:Fallback>${old}</mc:Fallback></mc:AlternateContent>`;

/** One paragraph for each kind, with its name as text. `image` is the relationship id of a picture in the document. */
export function otherPictures(image: string): string {
  const group = `<wpg:wgp><wpg:cNvGrpSpPr/><wpg:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="600000" cy="300000"/><a:chOff x="0" y="0"/><a:chExt cx="600000" cy="300000"/></a:xfrm></wpg:grpSpPr>${pic(image, 0)}${pic(image, 1)}</wpg:wgp>`;
  const shape = `<wps:wsp><wps:cNvSpPr/><wps:spPr>${box()}<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom></wps:spPr><wps:bodyPr/></wps:wsp>`;
  const ink = `<w14:contentPart r:id="${image}"><w14:nvContentPartPr><w14:cNvPr id="0" name="Ink"/><w14:cNvContentPartPr/></w14:nvContentPartPr><w14:xfrm><a:off x="0" y="0"/><a:ext cx="300000" cy="300000"/></w14:xfrm></w14:contentPart>`;
  return Object.entries({
    'The group.': both('wpg', inline(901, `${office}wordprocessingGroup`, group), oldGroup(image, '_x0000_s2001')),
    'The shape.': both('wps', inline(902, `${office}wordprocessingShape`, shape), '<w:pict><v:oval id="_x0000_s2002" style="width:24pt;height:24pt"/></w:pict>'),
    'The ink.': both('wpi', inline(903, `${office}wordprocessingInk`, ink), inline(903, 'http://schemas.openxmlformats.org/drawingml/2006/picture', pic(image, 0))),
    'The old picture.': `<w:pict>${vml(image, '_x0000_i1904')}</w:pict>`,
    'The old group.': oldGroup(image, '_x0000_s1905'),
  })
    .map(([name, drawn]) => `<w:p ${NS}><w:r><w:t xml:space="preserve">${name} </w:t></w:r><w:r>${drawn}</w:r></w:p>`)
    .join('');
}

export const OTHER_IDS = ['901', '902', '903', '_x0000_i1904', '_x0000_s1905'];

/** A document with them at its end, from one that has a picture. */
export function withOtherPictures(xml: string): string {
  const image = /r:embed="([^"]+)"/.exec(xml)![1]!;
  const end = xml.lastIndexOf('<w:sectPr');
  return xml.slice(0, end) + otherPictures(image) + xml.slice(end);
}

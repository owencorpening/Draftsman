// A .docx as Word's add-in API gives it (body.getOoxml): one flat XML
// document, its binary parts as base64.

import JSZip from 'jszip';

/** A .docx as Word's add-in API gives it: one flat XML document, binary parts as base64. */
export async function flat(bytes: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const parts: string[] = [];
  for (const name of Object.keys(zip.files).sort()) {
    if (zip.files[name]!.dir) continue;
    if (/\.(xml|rels)$/.test(name)) {
      const xml = (await zip.file(name)!.async('string')).replace(/^<\?xml[^>]*\?>\s*/, '');
      parts.push(`<pkg:part pkg:name="/${name}" pkg:contentType="application/xml"><pkg:xmlData>${xml}</pkg:xmlData></pkg:part>`);
    } else {
      parts.push(`<pkg:part pkg:name="/${name}" pkg:contentType="image/png" pkg:compression="store"><pkg:binaryData>${await zip.file(name)!.async('base64')}</pkg:binaryData></pkg:part>`);
    }
  }
  return `<?xml version="1.0" standalone="yes"?><?mso-application progid="Word.Document"?><pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage">${parts.join('')}</pkg:package>`;
}


// The Word side panel (panels spec, job 4): the document read through Word's
// add-in API into the same model the checks use, the metrics strip, the
// manifest and the bundled page. Word itself is a stand-in here; the manifest
// goes through Microsoft's validator in CI (the word-panel job).

import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

import { DOMParser, type Element } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';

import { buildWordPanel, checkBase, manifestVersion } from '../scripts/build-word-panel.js';
import { checkDocument } from '../src/document-checks.js';
import { openDocx } from '../src/formats/docx.js';
import { docxModel } from '../src/formats/docx-model.js';
import { flatOpcParts, packageFromFlatOpc } from '../src/formats/flat-opc.js';
import { checkOpenDocument, officeHost, type WordContext } from '../src/panels/word/panel.js';
import { metricsStrip } from '../src/panels/word/strip.js';

const fixtures = path.join(import.meta.dirname, 'fixtures', 'docx');

/** A .docx as Word's add-in API gives it: one flat XML document, binary parts as base64. */
async function flat(bytes: Buffer): Promise<string> {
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

/** features.docx with a picture's alt text taken out and some text in a light gray Comic Sans. */
async function looks(): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await readFile(path.join(fixtures, 'features.docx')));
  const xml = (await zip.file('word/document.xml')!.async('string'))
    .replace('descr="a pixel with alt text"', '')
    .replace('<w:r><w:t xml:space="preserve">Plain, ', '<w:r><w:rPr><w:rFonts w:ascii="Comic Sans MS" w:hAnsi="Comic Sans MS"/><w:color w:val="BBBBBB"/></w:rPr><w:t xml:space="preserve">Plain, ');
  zip.file('word/document.xml', xml);
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('the document as Word gives it', () => {
  it('reads into the same model as the .docx, so the checks agree', async () => {
    for (const bytes of [await looks(), await readFile(path.join(import.meta.dirname, '..', 'demo', 'article.docx'))]) {
      const fromFile = docxModel(await openDocx(bytes));
      const fromWord = docxModel(packageFromFlatOpc(await flat(bytes)));
      expect(fromWord).toEqual(fromFile);
    }
  });

  it('keeps XML parts and leaves out pictures', async () => {
    const parts = flatOpcParts(await flat(await readFile(path.join(fixtures, 'features.docx'))));
    expect(parts.has('word/document.xml')).toBe(true);
    expect(parts.has('word/styles.xml')).toBe(true);
    expect([...parts.keys()].some((k) => k.startsWith('word/media/'))).toBe(false);
  });

  it('refuses what isn’t a flat Word document', () => {
    expect(() => packageFromFlatOpc('<html/>')).toThrow(/isn’t a flat Word document/);
    expect(() => packageFromFlatOpc('not xml at all <')).toThrow(/isn’t a flat Word document/);
    expect(() => packageFromFlatOpc('<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage"/>')).toThrow(/no document part/);
  });
});

describe('the panel with a stand-in Word', () => {
  /** Word.run as Office.js has it: a value is there only after sync. */
  function fakeWord(ooxml: string) {
    const calls: string[] = [];
    return {
      calls,
      run: async <T>(batch: (context: WordContext) => Promise<T>): Promise<T> => {
        const result = { value: undefined as unknown as string };
        const context: WordContext = {
          document: { body: { getOoxml: () => (calls.push('getOoxml'), result) } },
          sync: async () => {
            calls.push('sync');
            result.value = ooxml;
          },
        };
        return batch(context);
      },
    };
  }

  it('reads the body once, after a sync, and checks it', async () => {
    const word = fakeWord(await flat(await looks()));
    const state = await checkOpenDocument(officeHost(word));
    expect(word.calls).toEqual(['getOoxml', 'sync']);
    expect(state.findings.map((f) => f.kind).sort()).toEqual(['alt-missing', 'contrast']);
    expect(state.metrics).toEqual(checkDocument(docxModel(await openDocx(await looks())), { palette: [], fonts: [], spacing: {} }).metrics);
    expect(state.strip.map((i) => [i.key, i.value, i.tone])).toEqual([
      ['blockiness', '8', 'good'],
      ['color', 'No brand yet', 'neutral'],
      ['font', 'No brand yet', 'neutral'],
      ['spacing', 'No brand yet', 'neutral'],
      ['contrast', '1 place', 'attention'],
      ['altText', '1 of 2', 'attention'],
    ]);
  });

  it('compares with a brand profile when it has one', async () => {
    const state = await checkOpenDocument(officeHost(fakeWord(await flat(await looks()))), { palette: ['#1f2933'], fonts: ['Source Sans 3'], spacing: {} });
    expect(state.strip.find((i) => i.key === 'color')).toMatchObject({ value: '1 place', tone: 'attention' });
    expect(state.strip.find((i) => i.key === 'font')!.note).toContain('Comic Sans MS');
  });
});

describe('the metrics strip', () => {
  const base = checkDocument({ blocks: [] }, { palette: [], fonts: [], spacing: {} }).metrics;

  it('says when there is nothing to measure', () => {
    const strip = metricsStrip(base, true);
    expect(strip.map((i) => i.value)).toEqual(['0', 'On brand', 'On brand', 'Even', 'OK', 'No pictures']);
    expect(strip.find((i) => i.key === 'contrast')!.note).toBe('No text with its own color to measure.');
  });

  it('flags a run of text over 300 words', () => {
    const long = { ...base, blockiness: { ...base.blockiness, score: 60, longestRun: { words: 420, paragraphs: 3 } } };
    expect(metricsStrip(long, false)[0]).toMatchObject({ value: '60', tone: 'attention' });
    expect(metricsStrip(long, false)[0]!.note).toContain('420 words, over the 300');
  });
});

describe('the build', () => {
  it('fills every address with the base, and every file the manifest names is there at its size', async () => {
    const out = await mkdtemp(path.join(tmpdir(), 'draftsman-word-panel-'));
    const { files } = await buildWordPanel({ base: 'https://example.test/panel/', out });
    expect(files).toEqual(expect.arrayContaining(['manifest.xml', 'taskpane.html', 'taskpane.js', 'taskpane.css', 'commands.html', 'assets/icon-16.png', 'assets/icon-32.png', 'assets/icon-64.png', 'assets/icon-80.png']));

    const text = await readFile(path.join(out, 'manifest.xml'), 'utf8');
    expect(text).not.toMatch(/\{BASE\}|\{VERSION\}/);
    const doc = new DOMParser().parseFromString(text, 'text/xml');
    const root = doc.documentElement as Element;
    expect(root.localName).toBe('OfficeApp');
    expect(root.getAttribute('xsi:type')).toBe('TaskPaneApp');
    const one = (name: string) => (root.getElementsByTagName(name)[0] as Element | undefined);
    expect(one('Id')!.textContent).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(one('Version')!.textContent).toMatch(/^[1-9]\d*\.\d+\.\d+\.\d+$/);
    expect(one('Host')!.getAttribute('Name')).toBe('Document');
    expect(one('Set')!.getAttribute('Name')).toBe('WordApi');
    expect(one('Permissions')!.textContent).toBe('ReadWriteDocument');

    // Every address is https; every one of ours is under the base and its file was built.
    const urls = [...text.matchAll(/DefaultValue="(https?:[^"]+)"/g)].map((m) => m[1]!);
    expect(urls.every((u) => u.startsWith('https://'))).toBe(true);
    const ours = urls.filter((u) => u.startsWith('https://example.test/panel/')).map((u) => u.slice('https://example.test/panel/'.length));
    expect(new Set(ours)).toEqual(new Set(['assets/icon-32.png', 'assets/icon-64.png', 'assets/icon-16.png', 'assets/icon-80.png', 'commands.html', 'taskpane.html']));
    for (const f of ours) expect(files).toContain(f);
    for (const size of [16, 32, 64, 80]) {
      const png = await readFile(path.join(out, 'assets', `icon-${size}.png`));
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
    }

    // Each resid points at a resource that is defined, and each resource is used.
    const defined = [...text.matchAll(/<bt:(?:Image|Url|String) id="([^"]+)"/g)].map((m) => m[1]!);
    const used = [...text.matchAll(/resid="([^"]+)"/g)].map((m) => m[1]!);
    expect(new Set(used)).toEqual(new Set(defined));
    // Word allows 125 characters for a short string and 250 for a long one.
    for (const m of text.matchAll(/<bt:ShortStrings>([\s\S]*?)<\/bt:ShortStrings>/g)) for (const s of m[1]!.matchAll(/DefaultValue="([^"]*)"/g)) expect(s[1]!.length).toBeLessThanOrEqual(125);
    for (const m of text.matchAll(/<bt:LongStrings>([\s\S]*?)<\/bt:LongStrings>/g)) for (const s of m[1]!.matchAll(/DefaultValue="([^"]*)"/g)) expect(s[1]!.length).toBeLessThanOrEqual(250);
    expect(one('Description')!.getAttribute('DefaultValue')!.length).toBeLessThanOrEqual(250);

    // The page loads Office.js from Microsoft and the bundle beside it.
    const page = await readFile(path.join(out, 'taskpane.html'), 'utf8');
    expect(page).toContain('src="https://appsforoffice.microsoft.com/lib/1/hosted/office.js"');
    expect(page).toContain('src="taskpane.js"');
  });

  it('bundles a script that runs in a browser with no Node, and waits for Office', async () => {
    const out = await mkdtemp(path.join(tmpdir(), 'draftsman-word-panel-'));
    await buildWordPanel({ base: 'https://example.test/panel/', out });
    const script = await readFile(path.join(out, 'taskpane.js'), 'utf8');
    expect(script).not.toMatch(/require\(["']node:|from ?["']node:/);
    let ready = 0;
    vm.runInNewContext(script, { Office: { onReady: () => void ready++ }, document: {}, console });
    expect(ready).toBe(1);
  });

  it('takes only an https base that ends in a slash, and gives Word a four-part version', () => {
    expect(() => checkBase('http://example.test/')).toThrow(/https/);
    expect(() => checkBase('https://example.test/panel')).toThrow(/slash/);
    expect(() => checkBase('panel/')).toThrow(/isn't an address/);
    // Microsoft's validator refuses a version under 1.0.
    expect(manifestVersion('0.0.0')).toBe('1.0.0.0');
    expect(manifestVersion('0.9.1')).toBe('1.0.0.0');
    expect(manifestVersion('1.2.3-beta.1')).toBe('1.2.3.0');
  });
});

# Draftsman's image library

Image search, the license check and the provenance record, in one folder with its own public interface and tests ([SPEC.md](../../SPEC.md), Decision 11). Draftsman uses it like any other caller. It is part of Draftsman and under the same license, all rights reserved ([LICENSE](../../LICENSE)), not a library of its own to reuse.

It knows nothing about articles, Draftsman's config or its tools. It makes no network calls of its own: the caller fetches the search URL it builds, with its own HTTP client and its own keys, and passes the answer back. It reads files only to load a source definition and to search a local folder of images.

## The rules it follows

- **Use it through `index.ts` only.** Nothing outside this folder imports a file inside it except `index.ts`, and nothing in it imports from outside the folder (only Node and `zod`). ESLint enforces both, so CI fails if either is broken.
- **Its tests** are in `test/imagelib/`. They use only `index.ts`, the shipped presets in `sources/` and the recorded searches in `test/fixtures/recordings/`.

## What it offers

Source definitions (one JSON file per image source, described by `sources/source.schema.json`):

| Export | What it does |
| --- | --- |
| `parseDefinition(file, text)` | Reads one definition and checks it against the schema and the rules the schema can't express. Throws `DefinitionError`. |
| `PRESETS_DIR` | The folder of shipped presets: Pixabay, Openverse, Wikimedia Commons, The Cleveland Museum of Art, The Metropolitan Museum of Art, Pexels and a local folder. |
| `SourceDefinition`, `sourceJsonSchema()` | The definition's schema, and its JSON Schema. |

Searching:

| Export | What it does |
| --- | --- |
| `searchQueries(description)` | The queries to try for an image spot's description, best first: the subject before style and time-of-day words, then shorter phrases. |
| `searchUrl(def, query, count, filter?)`, `withKey(def, url, key)` | The URL to fetch for a search, with the shape and smallest size if the source can filter by them (`search.filters` in its definition) and the type (`search.types`), and the same with the caller's key where the source wants it. For a source with `client-credentials` auth (Openverse), the key is the access token the caller got for its user's client ID and secret; without one it is still searched. |
| `errorOf(def, body)` | The error a source reports in a 200 answer, where its definition says one can be (`search.error`), and whether it means the source is busy and worth trying again shortly. Check it before reading results. |
| `lookupUrls(def, body)` | For a source whose search answers with ids only (`search.lookup`, as The Metropolitan Museum of Art's does): the address of each result's record. Fetch those and give each to `toCandidate`. Empty for any other source. |
| `resultsOf(def, body)`, `toCandidate(def, item)` | The results in a source's answer, and one result as a `Candidate`: page, image and thumbnail links, title, creator and the license facts. |
| `searchFolder(def, folder, query, count, { sizes })` | Searches a folder of images on disk, reading each image's sidecar (`<image>.json`, or CreditLine's `<image>.meta.json`), and with `sizes` each image's width and height. |
| `filterBySize(results, filter)` | The results with the shape and smallest size asked for, and how many were left out for each reason, an unknown size among them. Use it after a filtered search: a source may apply only part of the filter. |
| `typeSearch(def, type)` | Whether a source can search for photos, illustrations or vector graphics: `filtered`, `none` (it has no such pictures, so don't search it) or `unknown` (its results may be of any type; say so). |
| `filePixels(file)`, `pixelsOf(bytes)` | The width and height of a PNG, JPEG, GIF or WebP image, as it's shown. |
| `webpTraits(bytes)` | Whether a WebP was saved without loss, whether it moves, and the turn its EXIF asks for, which browsers ignore. |
| `rankByTitle(results, query)`, `titleScore(title, query)` | Puts results whose title has every word searched for first. |

Licenses:

| Export | What it does |
| --- | --- |
| `checkLicense(input)` | Passes only a known license that allows commercial use and changes. Gives the reasons for a failure, and what a pass still asks for (credit, share-alike, the source's prohibited uses). An unknown license fails with `unknown: true`, so the caller can ask its user about that one image. |
| `LICENSES`, `mapLicense(raw, rules)`, `licenseOf(def, item, pageUrl)` | The licenses it knows, and how a source's own wording maps to one of them. |

Credit and provenance:

| Export | What it does |
| --- | --- |
| `creditFor(def, candidate, verdict)` | The credit line, in markdown, in the source's format; "Photo by … on Unsplash" or "on Pexels" for a local image from those sites. |
| `provenanceRecord(input)` | The record of where an image came from: the image file and its hash (or the link it's used from), the source and the terms it was read against, the original, the license as stated and the check it passed, the credit, the search and any on-pick call. The caller adds what only it knows, such as which article and line, and writes the file. |
| `escapeMarkdown`, `markdownUrl`, `fillCredit`, `stripHtml` | Small helpers the credit uses, also used by Draftsman's own markdown. |

## A whole run

```ts
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { checkLicense, creditFor, parseDefinition, PRESETS_DIR, provenanceRecord, resultsOf, searchQueries, searchUrl, toCandidate, withKey } from './index.js';

const file = path.join(PRESETS_DIR, 'pixabay.json');
const pixabay = parseDefinition(file, readFileSync(file, 'utf8'));
if (pixabay.kind !== 'api') throw new Error('not an API source');

const query = searchQueries('a small-town water tower at sunrise')[0]!;
const { url, headers } = withKey(pixabay, searchUrl(pixabay, query, 20), process.env.DRAFTSMAN_PIXABAY_KEY);
const body = await (await fetch(url, { headers })).json();

const candidate = resultsOf(pixabay, body).map((item) => toCandidate(pixabay, item)).find(Boolean)!;
const verdict = { ...checkLicense(candidate.license), checkedAt: new Date().toISOString() };
if (!verdict.pass) throw new Error(verdict.reasons.join('; '));

// Pixabay's rules say to download, not hotlink (pixabay.use.mode is "download").
const res = await fetch(candidate.imageUrl);
const bytes = Buffer.from(await res.arrayBuffer());
writeFileSync('water-tower.jpg', bytes);

const credit = creditFor(pixabay, candidate, verdict);
const image = { file: 'water-tower.jpg', sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, contentType: res.headers.get('content-type') ?? 'image/jpeg' };
const record = provenanceRecord({ def: pixabay, candidate, verdict, image, alt: 'A water tower', credit, query });
writeFileSync('water-tower.provenance.json', JSON.stringify(record, null, 2));
```

## Not yet

It lives inside the Draftsman repo and isn't published on its own. Publishing it as its own npm package can come later without changing its interface.

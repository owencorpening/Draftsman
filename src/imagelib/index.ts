// The image library's public interface: image search, the license check and the provenance record.
// Draftsman uses it like any other caller, through this file only (see README.md here).
// It knows nothing of articles, Draftsman's config or its tools.

export { creditFor } from './credit.js';
export { DefinitionError, parseDefinition, PRESETS_DIR } from './definitions.js';
export { escapeMarkdown, fillCredit, markdownUrl, stripHtml } from './fields.js';
export { filterBySize, IMAGE_TYPES, SHAPES, typeSearch, type ImageType, type LeftOut, type SearchFilter, type Shape, type SizeFilter } from './filter.js';
export { checkLicense, LICENSES, mapLicense, type License, type LicenseInput, type LicenseVerdict } from './licenses.js';
export { filePixels, pixelsOf, webpTraits, type WebpTraits, type Pixels } from './pixels.js';
export { provenanceRecord, type ProvenanceInput, type ProvenanceRecord } from './provenance.js';
export { rankByTitle, searchQueries, titleScore } from './query.js';
export {
  sourceJsonSchema,
  SourceDefinition,
  type ApiSourceDefinition,
  type FieldSpec,
  type FolderSourceDefinition,
  type RegisteredSourceDefinition,
} from './schema.js';
export { licenseOf, errorOf, lookupUrls, resultsOf, searchFolder, searchUrl, toCandidate, withKey, type Candidate } from './search.js';

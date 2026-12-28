// The format of an image source definition. Every preset in sources/ and every
// definition a user adds is checked against this when the server starts.
// sources/source.schema.json is generated from it (npm run schema) so editors
// can check a definition while it's being written.

import * as z from 'zod';

/** A dot path into one search result, like "user" or "imageinfo.0.extmetadata.Artist.value". */
const Path = z.string().min(1).describe('Dot path into one search result, e.g. "user" or "src.large2x"');

/**
 * Where a candidate field comes from: a dot path, or a template whose {path}
 * markers are filled from the result. `html: true` strips tags from the value
 * (Wikimedia's Artist field is HTML).
 */
const Field = z.union([
  Path,
  z.strictObject({ path: Path, html: z.boolean().optional() }),
  z.strictObject({ template: z.string().min(1).describe('Text with {path} markers, e.g. "https://pixabay.com/users/{user}-{user_id}/"; a part in [? ?] is left out when a value in it is missing') }),
]);

const EnvName = z.string().regex(/^[A-Z][A-Z0-9_]*$/, 'an environment variable name in capitals, like DRAFTSMAN_PIXABAY_KEY');

const Auth = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('none') }),
  z.strictObject({
    type: z.enum(['query', 'header']),
    /** Query parameter name (query) or header name (header). */
    name: z.string().min(1),
    /** Text before the key in a header, such as "Bearer ". */
    prefix: z.string().optional(),
    /** Environment variable that may hold the key. */
    env: EnvName,
    /** Where to get a key, shown when none is set. */
    getKeyUrl: z.url(),
  }),
  /**
   * The user's own registration, a client ID and secret traded for a
   * short-lived token (OAuth 2 client credentials), sent as a bearer token.
   * Optional: without one the source is still searched, within a lower limit.
   */
  z.strictObject({
    type: z.literal('client-credentials'),
    tokenUrl: z.string().startsWith('https://').describe('Where the ID and secret are traded for a token'),
    /** Environment variables that may hold the client ID and secret. */
    idEnv: EnvName,
    secretEnv: EnvName,
    registerUrl: z.url().describe('How to register'),
    registerSteps: z.string().min(1).describe('What registering takes, as an instruction: "send a name and email address, …"'),
    without: z.string().min(1).describe('What the source allows with no registration, like "a few searches a day"'),
  }),
]);

const LicenseRule = z.strictObject({
  /** A regular expression tested against the source's license text, without regard to case. */
  match: z.string().min(1),
  /** The Draftsman license it means; see licenses.ts. */
  license: z.string().min(1),
});

const License = z.union([
  z.strictObject({
    /** Every result from this source is under one license, like Pixabay's. */
    fixed: z.string().min(1),
    /**
     * The result's page URL must match this, or the license is treated as
     * unknown: it proves the result really comes from the source.
     */
    pageUrlPattern: z.string().min(1),
    url: z.url().describe('The license text'),
  }),
  z.strictObject({
    field: Path.describe('Where the license name is; for a true or false field, true reads as the field’s own name and false as no license'),
    versionField: Path.optional(),
    urlField: Path.optional(),
    map: z.array(LicenseRule).min(1).describe('First match wins; no match means unknown, which fails the check'),
  }),
]);

const Reject = z.strictObject({
  field: Path,
  /** Fails the check when the field is present and not empty, or equals one of these values. */
  when: z.union([z.literal('present'), z.array(z.string()).min(1)]),
  reason: z.string().min(1),
});

const Terms = z.strictObject({
  read: z.iso.date().describe('When the terms below were read, YYYY-MM-DD'),
  links: z.array(z.strictObject({ url: z.url(), about: z.string().min(1) })).min(1),
  /** What the terms say, briefly, for each rule they set. */
  notes: z.array(z.string().min(1)).min(1),
});

const Use = z.strictObject({
  mode: z.enum(['download', 'hotlink']).describe('download: save the image beside the article. hotlink: link to the source’s copy'),
  cacheSeconds: z.int().min(0).describe('How long a search result may be reused'),
  onPick: z
    .strictObject({
      url: z.string().min(1).describe('Called when an image is placed: a template with {path} markers into the result, e.g. "{links.download_location}"'),
      method: z.enum(['GET', 'POST']),
    })
    .optional(),
  /** What the user must still do or avoid with every image from this source, from its terms. */
  prohibited: z.array(z.string().min(1)).default([]),
});

const Fields = z.strictObject({
  id: Field,
  title: Field.optional(),
  pageUrl: Field,
  imageUrl: Field.describe('The image to place: download or hotlink'),
  thumbnailUrl: Field.optional(),
  width: Field.optional(),
  height: Field.optional(),
  creator: Field.optional(),
  creatorUrl: Field.optional(),
});

const Base = {
  $schema: z.string().optional(),
  id: z.string().regex(/^[a-z][a-z0-9-]*$/, 'lowercase letters, digits and dashes, starting with a letter'),
  name: z.string().min(1),
  enabledByDefault: z.boolean(),
  terms: Terms,
  license: License,
  reject: z.array(Reject).default([]),
  use: Use,
  credit: z
    .string()
    .min(1)
    .describe('Markdown with markers: {title}, {creator}, {creatorLink}, {page}, {licenseName}, {licenseLink}, {sourceName}, {subjectLink} (the title, or “Image”, linked to the page the image came from)'),
};

const FilterRule = z.strictObject({
  param: z.string().min(1).describe('The query parameter of the search URL to set'),
  value: z.string().min(1).describe('Its value; for minWidth and minHeight, {n} is the number of pixels'),
  append: z.boolean().optional().describe('Add the value to the end of what the parameter already holds, for a source that takes filters inside its search text'),
});

/** The shape and size filters the source can apply itself. One it hasn't is applied to its results by their width and height. */
const Filters = z.strictObject({
  read: z.iso.date().describe('When the source’s documentation of these was read, YYYY-MM-DD'),
  docs: z.url().describe('Where they are documented'),
  notes: z.array(z.string().min(1)).min(1).describe('What the documentation says, briefly'),
  landscape: FilterRule.optional(),
  portrait: FilterRule.optional(),
  square: FilterRule.optional(),
  minWidth: FilterRule.optional(),
  minHeight: FilterRule.optional(),
});

const TypeRule = z.array(z.strictObject({
  param: z.string().min(1).describe('A query parameter of the search URL to set'),
  value: z.string().min(1).describe('Its value'),
  replace: z.string().min(1).optional().describe('The part of what the parameter already holds that the value takes the place of, for a source that takes filters inside its search text'),
})).min(1);

/** The types the source can search by. For one it can't, its results may be of any type, and the search result says so. */
const Types = z.strictObject({
  read: z.iso.date().describe('When the source’s documentation of these was read, YYYY-MM-DD'),
  docs: z.url().describe('Where they are documented'),
  notes: z.array(z.string().min(1)).min(1).describe('What the documentation says, briefly'),
  only: z.enum(['photo', 'illustration', 'vector']).optional().describe('For a source that has pictures of this type and no other'),
  photo: TypeRule.optional(),
  illustration: TypeRule.optional(),
  vector: TypeRule.optional(),
});

const ApiSource = z.strictObject({
  ...Base,
  kind: z.literal('api'),
  auth: Auth,
  search: z.strictObject({
    url: z.string().startsWith('https://').describe('Template: {query} and {count} are filled in, URL-encoded'),
    headers: z.record(z.string(), z.string()).default({}),
    results: Path.describe('Where the list of results is in the response'),
    error: z
      .strictObject({
        path: Path.describe('Where the error message is'),
        busy: z.string().min(1).optional().describe('A regular expression for messages that mean "try again shortly"'),
      })
      .optional()
      .describe('For a source that reports errors in a 200 response'),
    maxCount: z.int().min(1),
    lookup: z
      .strictObject({
        url: z.string().startsWith('https://').describe('Where one result’s record is: a template with {id}, filled in URL-encoded'),
        max: z.int().min(1).max(100).describe('The most records to look up for one search'),
      })
      .optional()
      .describe('For a source whose search answers with ids only: the record of each is then looked up, until there are enough results'),
    filters: Filters.optional(),
    types: Types.optional(),
  }),
  fields: Fields,
});

const FolderSource = z.strictObject({
  ...Base,
  kind: z.literal('folder'),
  /**
   * Each image may have a sidecar <image>.json with title, creator, creatorUrl,
   * pageUrl or sourceUrl (the page the image came from) and license. A sidecar
   * with no license counts as license unknown.
   */
  sidecar: z.strictObject({ license: Path, title: Path, creator: Path, creatorUrl: Path, pageUrl: Path, sourceUrl: Path.optional() }),
});

export const SourceDefinition = z.discriminatedUnion('kind', [ApiSource, FolderSource]);

export type SourceDefinition = z.infer<typeof SourceDefinition>;
export type ApiSourceDefinition = z.infer<typeof ApiSource>;
/** An API source that takes the user's own registration. */
export type RegisteredSourceDefinition = ApiSourceDefinition & { auth: Extract<ApiSourceDefinition['auth'], { type: 'client-credentials' }> };
export type FolderSourceDefinition = z.infer<typeof FolderSource>;
export type FieldSpec = z.infer<typeof Field>;

/** The JSON Schema written to sources/source.schema.json. */
export function sourceJsonSchema(): Record<string, unknown> {
  return {
    ...z.toJSONSchema(SourceDefinition, { io: 'input', target: 'draft-2020-12' }),
    title: 'Draftsman image source',
  };
}

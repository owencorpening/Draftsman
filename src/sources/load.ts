// Loads and checks every source definition, and the user's settings, when the
// server starts. A bad definition stops the server with an error that names
// the file, the field and what's wrong.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as z from 'zod';

import { QUOTE_STYLES, quoteStyleOf } from '../formats/gdoc.js';
import { LICENSES } from '../licenses.js';
import { SourceDefinition } from './schema.js';

/** The presets shipped with Draftsman. Works from src/ (tests) and dist/ (built). */
export const PRESETS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../sources');

export class DefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DefinitionError';
  }
}

function issues(file: string, error: z.ZodError): string {
  const lines = error.issues.map((i) => `  ${i.path.length ? i.path.join('.') : '(top level)'}: ${i.message}`);
  return `${file} is not a valid source definition:\n${lines.join('\n')}`;
}

/** Checks one definition: the schema, then the rules the schema can't express. */
export function parseDefinition(file: string, text: string): SourceDefinition {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new DefinitionError(`${file} is not valid JSON: ${(e as Error).message}`);
  }
  const parsed = SourceDefinition.safeParse(json);
  if (!parsed.success) throw new DefinitionError(issues(file, parsed.error));
  const def = parsed.data;

  const problems: string[] = [];
  const regex = (where: string, pattern: string) => {
    try {
      new RegExp(pattern, 'i');
    } catch (e) {
      problems.push(`  ${where}: not a valid regular expression (${(e as Error).message})`);
    }
  };
  if ('fixed' in def.license) {
    if (!LICENSES[def.license.fixed]) problems.push(`  license.fixed: unknown license "${def.license.fixed}"`);
    regex('license.pageUrlPattern', def.license.pageUrlPattern);
  } else {
    def.license.map.forEach((rule, i) => {
      regex(`license.map.${i}.match`, rule.match);
      if (!LICENSES[rule.license]) problems.push(`  license.map.${i}.license: unknown license "${rule.license}"`);
    });
  }
  if (def.kind === 'api') {
    const unknown = [...def.search.url.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((n) => n !== 'query' && n !== 'count');
    if (unknown.length) problems.push(`  search.url: unknown marker(s) ${unknown.map((n) => `{${n}}`).join(', ')}; use {query} and {count}`);
    if (!def.search.url.includes('{query}')) problems.push('  search.url: needs a {query} marker');
  }
  const creditMarkers = [...def.credit.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
  const allowed = ['title', 'creator', 'creatorLink', 'page', 'licenseName', 'licenseLink', 'sourceName', 'subjectLink'];
  const badMarkers = creditMarkers.filter((m) => !allowed.includes(m));
  if (badMarkers.length) problems.push(`  credit: unknown marker(s) ${badMarkers.map((n) => `{${n}}`).join(', ')}; use ${allowed.map((n) => `{${n}}`).join(', ')}`);

  if (problems.length) throw new DefinitionError(`${file} is not a valid source definition:\n${problems.join('\n')}`);
  return def;
}

const SourceSetting = z.union([
  z.boolean(),
  z.strictObject({ enabled: z.boolean().optional(), folder: z.string().optional() }),
]);

export const Config = z.strictObject({
  /** Turn sources on or off, by id: true, false, or { enabled, folder }. */
  sources: z.record(z.string(), SourceSetting).default({}),
  /** More definition files, relative to the config's folder. */
  extraSources: z.array(z.string()).default([]),
  /** Where downloaded images go, relative to the article. */
  imagesFolder: z.string().min(1).default('images'),
  /** The style for rendered images: a shipped style's id, or a path to your own style file. */
  style: z.string().min(1).default('default'),
  /**
   * Google. The client ID isn't secret; DRAFTSMAN_GOOGLE_CLIENT_ID overrides it.
   * quoteStyle is the paragraph style a Doc's quotes are set in, as Docs names it
   * ("Heading 6"): Docs has no blockquote, so without it nothing in a Doc is a quote.
   */
  google: z
    .strictObject({
      clientId: z.string().min(1).optional(),
      quoteStyle: z
        .string()
        .refine((s) => quoteStyleOf(s) !== undefined, { message: `must be one of ${QUOTE_STYLES.map((s) => `"${s}"`).join(', ')}. Normal text can't be the quote style.` })
        .optional(),
    })
    .default({}),
  /** Your own criteria files by job, relative to the project folder. */
  criteria: z.strictObject({ pullquotes: z.string().min(1).optional(), lists: z.string().min(1).optional() }).default({}),
  /** The carousel: your own Marp theme file, and other names for the summary heading. */
  carousel: z
    .strictObject({
      theme: z.string().min(1).optional(),
      summaryHeadings: z.array(z.string().min(1)).optional(),
    })
    .default({}),
  /**
   * Jobs a batch run may do without asking, each off unless set. true turns on
   * pullquotes, figures, lists and images; tables only ever by name, because
   * each one makes a Google Sheet anyone with the link can open.
   */
  autoAccept: z
    .union([
      z.boolean(),
      z.strictObject({
        pullquotes: z.boolean().optional(),
        figures: z.boolean().optional(),
        lists: z.boolean().optional(),
        images: z.boolean().optional(),
        tables: z.boolean().optional(),
      }),
    ])
    .default(false),
});
export type Config = z.infer<typeof Config>;

export const AUTO_ACCEPT_JOBS = ['pullquotes', 'figures', 'lists', 'images', 'tables'] as const;
export type AutoAccept = Record<(typeof AUTO_ACCEPT_JOBS)[number], boolean>;

/** The config's autoAccept, spelled out per job. */
export function autoAcceptSettings(config: Pick<Config, 'autoAccept'>): AutoAccept {
  const a = config.autoAccept;
  if (typeof a === 'boolean') return { pullquotes: a, figures: a, lists: a, images: a, tables: false };
  return {
    pullquotes: a.pullquotes ?? false,
    figures: a.figures ?? false,
    lists: a.lists ?? false,
    images: a.images ?? false,
    tables: a.tables ?? false,
  };
}

/** The user's settings: .draftsman/config.json in the working folder, if there is one. */
export function loadConfig(cwd: string): { config: Config; file?: string } {
  const file = path.join(cwd, '.draftsman', 'config.json');
  if (!existsSync(file)) return { config: Config.parse({}) };
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new DefinitionError(`${file} is not valid JSON: ${(e as Error).message}`);
  }
  const parsed = Config.safeParse(json);
  if (!parsed.success) {
    throw new DefinitionError(`${file} is not a valid Draftsman config:\n${parsed.error.issues.map((i) => `  ${i.path.join('.') || '(top level)'}: ${i.message}`).join('\n')}`);
  }
  return { config: parsed.data, file };
}

export interface LoadedSource {
  def: SourceDefinition;
  file: string;
  enabled: boolean;
  /** For a folder source: the folder, with ~ expanded. */
  folder?: string;
}

/** What the AI should do about a folder source that has no folder: ask the user, then save the answer. */
export function howToSetFolder(id: string): string {
  return (
    'No image folder is set. Ask the user where their image folder is, or whether they have one. If they name a folder, ' +
    'call set_image_folder with it; if they have none, call set_image_folder with none: true so they aren’t asked again. ' +
    `(By hand: "sources": { "${id}": { "folder": "~/Pictures" } } in .draftsman/config.json.)`
  );
}

export class FolderError extends Error {}

const expandHome = (p: string) => p.replace(/^~(?=$|[/\\])/, os.homedir());

/**
 * set_image_folder: writes sources.local in .draftsman/config.json, keeping the
 * rest of the file as it is. With a folder: sets its folder and turns it on;
 * the folder must exist. With none: turns it off, so the user isn't asked again.
 * The loaded source changes too, so the next search uses it.
 */
export async function setImageFolder(
  cwd: string,
  sources: LoadedSource[],
  args: { folder?: string; none?: boolean },
  id = 'local',
  /** The running server's settings, updated too so the answer counts at once. */
  config?: Config,
): Promise<{ file: string; enabled: boolean; folder?: string }> {
  const source = sources.find((s) => s.def.id === id && s.def.kind === 'folder');
  if (!source) throw new FolderError(`There's no folder source "${id}".`);
  const folder = args.folder?.trim();
  if (!args.none && !folder) throw new FolderError('Give the folder, or none: true if the user has no image folder.');
  if (args.none && folder) throw new FolderError('Give either a folder or none: true, not both.');

  let resolved: string | undefined;
  if (folder) {
    resolved = path.resolve(cwd, expandHome(folder));
    const stats = statSync(resolved, { throwIfNoEntry: false });
    if (!stats) throw new FolderError(`The folder ${resolved} doesn't exist. Check the path with the user.`);
    if (!stats.isDirectory()) throw new FolderError(`${resolved} is a file, not a folder.`);
  }

  const file = path.join(cwd, '.draftsman', 'config.json');
  let json: Record<string, unknown> = {};
  if (existsSync(file)) {
    try {
      json = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    } catch (e) {
      throw new FolderError(`${file} is not valid JSON, so it wasn't changed: ${(e as Error).message}`);
    }
  }
  const all = (json.sources && typeof json.sources === 'object' ? json.sources : {}) as Record<string, unknown>;
  const current = all[id];
  const base = current && typeof current === 'object' ? (current as Record<string, unknown>) : {};
  const next = folder ? { ...base, enabled: true, folder } : { ...base, enabled: false };
  const updated = { ...json, sources: { ...all, [id]: next } };
  const parsed = Config.safeParse(updated);
  if (!parsed.success) throw new FolderError(`${file} would no longer be a valid Draftsman config, so it wasn't changed.`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(updated, null, 2) + '\n');

  source.enabled = !!folder;
  if (resolved) source.folder = resolved;
  if (config) config.sources[id] = parsed.data.sources[id]!;
  return { file, enabled: !!folder, ...(resolved ? { folder: resolved } : {}) };
}

/** Loads the presets and any extra definitions, checks them all, and applies the user's on/off settings. */
export function loadSources(cwd: string, presetsDir = PRESETS_DIR): { sources: LoadedSource[]; config: Config } {
  const { config, file: configFile } = loadConfig(cwd);
  const files = readdirSync(presetsDir)
    .filter((f) => f.endsWith('.json') && f !== 'source.schema.json')
    .sort()
    .map((f) => path.join(presetsDir, f));
  const base = configFile ? path.dirname(path.dirname(configFile)) : cwd;
  files.push(...config.extraSources.map((f) => path.resolve(base, f)));

  const errors: string[] = [];
  const sources: LoadedSource[] = [];
  for (const file of files) {
    try {
      if (!existsSync(file)) throw new DefinitionError(`${file}: listed in extraSources but not found`);
      const def = parseDefinition(file, readFileSync(file, 'utf8'));
      if (sources.some((s) => s.def.id === def.id)) throw new DefinitionError(`${file}: another source already has the id "${def.id}"`);
      const setting = config.sources[def.id];
      const enabled = typeof setting === 'boolean' ? setting : (setting?.enabled ?? (setting ? true : def.enabledByDefault));
      const folder = typeof setting === 'object' && setting.folder ? setting.folder.replace(/^~(?=$|[/\\])/, os.homedir()) : undefined;
      sources.push({ def, file, enabled, ...(folder ? { folder: path.resolve(base, folder) } : {}) });
    } catch (e) {
      if (!(e instanceof DefinitionError)) throw e;
      errors.push(e.message);
    }
  }
  const unknownIds = Object.keys(config.sources).filter((id) => !sources.some((s) => s.def.id === id));
  if (unknownIds.length) errors.push(`${configFile}: sources lists unknown source id(s): ${unknownIds.join(', ')}`);
  if (errors.length) throw new DefinitionError(errors.join('\n\n'));
  return { sources, config };
}

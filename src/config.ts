// Loads and checks every source definition, and the user's settings, when the
// server starts. A bad definition stops the server with an error that names
// the file, the field and what's wrong.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import * as z from 'zod';

import { QUOTE_STYLES, quoteStyleOf } from './formats/gdoc.js';
import { DefinitionError, parseDefinition, PRESETS_DIR, type SourceDefinition } from './imagelib/index.js';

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

const FIX_SETTINGS = 'Correct the file, or move it away to go back to the defaults, then restart your AI app.';

/** The user's settings: .draftsman/config.json in the working folder, if there is one. */
export function loadConfig(cwd: string): { config: Config; file?: string } {
  const file = path.join(cwd, '.draftsman', 'config.json');
  if (!existsSync(file)) return { config: Config.parse({}) };
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new DefinitionError(`${file} is not valid JSON: ${(e as Error).message}\n${FIX_SETTINGS}`);
  }
  const parsed = Config.safeParse(json);
  if (!parsed.success) {
    throw new DefinitionError(`${file} is not a valid Draftsman config:\n${parsed.error.issues.map((i) => `  ${i.path.join('.') || '(top level)'}: ${i.message}`).join('\n')}\n${FIX_SETTINGS}`);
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
 * Forgets settings the user left empty in an app that installs the .mcpb package.
 * The app fills "${user_config.pixabay_key}" in from its settings form, and may
 * pass that text on as it stands when the field is empty: it must not count as a key.
 */
export function dropUnfilledSettings(env: NodeJS.ProcessEnv): void {
  for (const [name, value] of Object.entries(env)) {
    if (name.startsWith('DRAFTSMAN_') && /^\$\{user_config\.[^}]*\}$/.test(value?.trim() ?? '')) delete env[name];
  }
}

/**
 * The working folder DRAFTSMAN_FOLDER names, for an app that can't start the
 * server in the user's writing folder (Claude Desktop); undefined when it isn't set.
 */
export function workingFolder(env: NodeJS.ProcessEnv): string | undefined {
  const given = env['DRAFTSMAN_FOLDER']?.trim();
  if (!given) return undefined;
  const folder = path.resolve(expandHome(given));
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    throw new FolderError(`The writing folder ${folder} (from DRAFTSMAN_FOLDER) isn't a folder on this computer. Choose another in Draftsman's settings.`);
  }
  return folder;
}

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
      if (!existsSync(file)) throw new DefinitionError(`${file}: listed in extraSources but not found. Correct its path in .draftsman/config.json, which starts from the folder that holds .draftsman.`);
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
  if (unknownIds.length) errors.push(`${configFile}: sources lists unknown source id(s): ${unknownIds.join(', ')}. Correct it to one of ${sources.map((s) => s.def.id).join(', ')}.`);
  if (errors.length) throw new DefinitionError(errors.join('\n\n'));
  return { sources, config };
}

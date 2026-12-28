// Source definitions: reading and checking one JSON file, and where the shipped presets live.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import * as z from 'zod';

import { IMAGE_TYPES } from './filter.js';
import { LICENSES } from './licenses.js';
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
    if (def.search.error?.busy) regex('search.error.busy', def.search.error.busy);
    for (const name of ['minWidth', 'minHeight'] as const) {
      const rule = def.search.filters?.[name];
      if (rule && !rule.value.includes('{n}')) problems.push(`  search.filters.${name}.value: needs a {n} marker for the number of pixels`);
    }
    for (const name of IMAGE_TYPES) {
      const rule = def.search.types?.[name];
      if (!rule) continue;
      if (def.search.types?.only) problems.push(`  search.types.${name}: not used, since only says every picture is one type; leave out one of them`);
      for (const { param, replace } of rule) {
        if (replace && !new URL(def.search.url).searchParams.get(param)?.includes(replace)) problems.push(`  search.types.${name}: "${replace}" isn't in the ${param} parameter of search.url, so it can't be replaced`);
      }
    }
    if (def.search.lookup && !def.search.lookup.url.includes('{id}')) problems.push('  search.lookup.url: needs an {id} marker');
    if (!def.search.url.includes('{query}')) problems.push('  search.url: needs a {query} marker');
  }
  const creditMarkers = [...def.credit.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
  const allowed = ['title', 'creator', 'creatorLink', 'page', 'licenseName', 'licenseLink', 'sourceName', 'subjectLink'];
  const badMarkers = creditMarkers.filter((m) => !allowed.includes(m));
  if (badMarkers.length) problems.push(`  credit: unknown marker(s) ${badMarkers.map((n) => `{${n}}`).join(', ')}; use ${allowed.map((n) => `{${n}}`).join(', ')}`);

  if (problems.length) throw new DefinitionError(`${file} is not a valid source definition:\n${problems.join('\n')}`);
  return def;
}

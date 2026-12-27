// Filtering results by shape and smallest size. A source that can do part of
// this itself says how in its definition (search.filters); every result is
// still checked here by its width and height, and what's left out is counted.
//
// The type (photo, illustration, vector) can't be checked here: nothing in a
// result proves it. Only a source that can search by it does so (search.types
// in its definition); for the rest, typeSearch says why not.

import type { ApiSourceDefinition, SourceDefinition } from './schema.js';

export const SHAPES = ['landscape', 'portrait', 'square'] as const;
export type Shape = (typeof SHAPES)[number];

export interface SizeFilter {
  shape?: Shape;
  /** Smallest width and height, in pixels. */
  minWidth?: number;
  minHeight?: number;
}

export const IMAGE_TYPES = ['photo', 'illustration', 'vector'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

export interface SearchFilter extends SizeFilter {
  type?: ImageType;
}

/** Results a filter left out, and why. */
export interface LeftOut {
  count: number;
  reason: string;
}

/** How far a square's sides may differ, as a share of the longer one. */
const SQUARE_TOLERANCE = 0.05;

/** Landscape is wider than tall and portrait taller than wide, as the sources count them; square allows a small difference. */
function hasShape(width: number, height: number, shape: Shape): boolean {
  if (shape === 'landscape') return width > height;
  if (shape === 'portrait') return height > width;
  return Math.abs(width - height) <= SQUARE_TOLERANCE * Math.max(width, height);
}

/** The results that fit, and how many didn't for each reason. One whose size isn't known is left out, and counted as that. */
export function filterBySize<T extends { width?: number; height?: number }>(results: T[], filter: SizeFilter): { kept: T[]; leftOut: LeftOut[] } {
  const { shape, minWidth = 0, minHeight = 0 } = filter;
  const kept: T[] = [];
  let unknown = 0;
  let wrongShape = 0;
  let tooSmall = 0;
  for (const r of results) {
    if (!r.width || !r.height || r.width < 0 || r.height < 0) unknown++;
    else if (shape && !hasShape(r.width, r.height, shape)) wrongShape++;
    else if (r.width < minWidth || r.height < minHeight) tooSmall++;
    else kept.push(r);
  }
  const smallest = [minWidth && `${minWidth} pixels wide`, minHeight && `${minHeight} pixels high`].filter(Boolean).join(' and ');
  const leftOut = [
    { count: unknown, reason: 'size not known, so it couldn’t be checked' },
    { count: wrongShape, reason: `not ${shape}` },
    { count: tooSmall, reason: `smaller than ${smallest}` },
  ].filter((x) => x.count > 0);
  return { kept, leftOut };
}

type Rules = NonNullable<ApiSourceDefinition['search']['filters']>;

/** Each part of the filter, with the source's own rule for it if it has one. */
function parts(def: ApiSourceDefinition, filter: SizeFilter): { rule: Rules['minWidth']; n?: number }[] {
  const rules = def.search.filters;
  return [
    ...(filter.shape ? [{ rule: rules?.[filter.shape] }] : []),
    ...(filter.minWidth ? [{ rule: rules?.minWidth, n: filter.minWidth }] : []),
    ...(filter.minHeight ? [{ rule: rules?.minHeight, n: filter.minHeight }] : []),
  ];
}

/** Whether the source can apply the whole filter itself. If not, some of what it sends will be left out here. */
export function sourceFilters(def: ApiSourceDefinition, filter: SizeFilter): boolean {
  return parts(def, filter).every((p) => p.rule);
}

/**
 * What a source can do about a type:
 * - filtered: its results are of that type, by its own word
 * - none: it has no pictures of that type, so there is nothing to search
 * - unknown: it can't tell, so its results may be of any type
 */
export function typeSearch(def: SourceDefinition, type: ImageType): 'filtered' | 'none' | 'unknown' {
  const types = def.kind === 'api' ? def.search.types : undefined;
  if (types?.only) return types.only === type ? 'filtered' : 'none';
  return types?.[type] ? 'filtered' : 'unknown';
}

/** A search URL with the parts of the filter the source can apply itself. */
export function withFilter(def: ApiSourceDefinition, url: string, filter: SearchFilter): string {
  const u = new URL(url);
  for (const { param, value, replace } of (filter.type && def.search.types?.[filter.type]) || []) {
    u.searchParams.set(param, replace ? (u.searchParams.get(param) ?? '').replace(replace, () => value) : value);
  }
  for (const { rule, n } of parts(def, filter)) {
    if (!rule) continue;
    const value = rule.value.replace('{n}', String(n));
    u.searchParams.set(rule.param, rule.append ? `${u.searchParams.get(rule.param) ?? ''}${value}` : value);
  }
  return u.toString();
}

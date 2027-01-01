// The licence texts of other people's code in the packages Draftsman ships:
// the Claude Desktop package (scripts/build-mcpb.ts) and the Word panel
// (scripts/build-word-panel.ts). Both builds stop when a text is missing.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LICENCES = 'THIRD-PARTY-LICENSES.txt';
export const LICENCE_FILE = /^(licen[cs]e|copying|notice)/i;
/** Texts for projects that a dependency carries inside its own files, which npm doesn't list: one file each, its first line "name (licence)". */
const BUNDLED = path.join(ROOT, 'mcpb', 'bundled-licenses');

interface Locked {
  version?: string;
  license?: string;
  dev?: boolean;
  devOptional?: boolean;
  dependencies?: Record<string, string>;
}

export interface Package {
  dir: string;
  name: string;
  version: string;
  license: string;
}

const lockfile = () => (JSON.parse(readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')) as { packages: Record<string, Locked> }).packages;

function installed(dir: string, p: Locked): Package {
  if (!existsSync(path.join(ROOT, dir))) throw new Error(`${dir} isn't installed. Run npm ci first.`);
  return { dir, name: dir.split('node_modules/').pop()!, version: p.version ?? '', license: p.license ?? 'not stated' };
}

/** The installed production dependencies: every package in the lockfile that isn't only for development. */
export function productionPackages(): Package[] {
  return Object.entries(lockfile())
    .filter(([dir, p]) => dir && !p.dev && !p.devOptional)
    .map(([dir, p]) => installed(dir, p));
}

/**
 * The packages in these folders and everything they depend on. JSZip's browser
 * file has its dependencies built in, so the bundler sees only JSZip; taking
 * all it depends on names a few that were left out, and misses none.
 */
export function withDependencies(dirs: string[]): Package[] {
  const locked = lockfile();
  const found = new Set<string>();
  const visit = (dir: string) => {
    if (found.has(dir)) return;
    const p = locked[dir];
    if (!p) throw new Error(`${dir} isn't in package-lock.json.`);
    found.add(dir);
    for (const name of Object.keys(p.dependencies ?? {})) {
      // As Node looks for it: inside this package first, then in each folder above.
      for (let at = dir; ; at = at.slice(0, Math.max(0, at.lastIndexOf('/node_modules/')))) {
        const there = `${at ? `${at}/` : ''}node_modules/${name}`;
        if (locked[there]) {
          visit(there);
          break;
        }
        if (!at) throw new Error(`${name}, which ${dir} needs, isn't in package-lock.json.`);
      }
    }
  };
  dirs.forEach(visit);
  return [...found].sort().map((dir) => installed(dir, locked[dir]!));
}

/** The projects a dependency's own files were built from, by its source maps. One with no source maps can't be looked into this way. */
export function builtIn(dir: string): string[] {
  const names = new Set<string>();
  for (const f of readdirSync(path.join(ROOT, dir), { recursive: true }).map(String)) {
    if (!f.endsWith('.map') || f.split(path.sep).includes('node_modules')) continue;
    const { sources = [] } = JSON.parse(readFileSync(path.join(ROOT, dir, f), 'utf8')) as { sources?: (string | null)[] };
    for (const s of sources) {
      const name = s?.split(/(?:^|\/)node_modules\//).slice(1).pop()?.match(/^(?:@[^/]+\/)?[^/]+/)?.[0];
      if (name) names.add(name);
    }
  }
  return [...names].sort();
}

/** Every package's licence in one readable file, with those of the projects built into them. A package that ships no licence file gets its README's, or the standard text. */
export function licenceNotice(packages: Package[], what: string): string {
  const own = packages.map((p) => {
    const dir = path.join(ROOT, p.dir);
    const texts = readdirSync(dir)
      .filter((f) => LICENCE_FILE.test(f))
      .map((f) => readFileSync(path.join(dir, f), 'utf8').trim());
    return { ...p, texts };
  });
  // The licence itself, without what a project writes before or after it.
  const apache = own.flatMap((p) => p.texts).map((t) => /^ *Apache License\n[\s\S]*?END OF TERMS AND CONDITIONS/m.exec(t.replaceAll('\r\n', '\n'))?.[0]).find(Boolean);
  const parts = own.map((p) => {
    let text = p.texts.join('\n\n');
    if (!text) {
      const readme = readdirSync(path.join(ROOT, p.dir)).find((f) => /^readme/i.test(f));
      const section = readme && /^#+ *licen[cs]e[\s\S]*/im.exec(readFileSync(path.join(ROOT, p.dir, readme), 'utf8'))?.[0];
      if (section && /permission is hereby granted/i.test(section)) text = section.trim();
      else if (p.license === 'Apache-2.0' && apache) text = `This package ships no licence file. The Apache License 2.0:\n\n${apache}`;
      else throw new Error(`${p.dir} (${p.license}) ships no licence text. Add one here before it goes in the package.`);
    }
    return `${p.name} ${p.version} (${p.license})\n\n${text}`;
  });

  const named = new Set(packages.map((p) => p.name));
  const inside = new Map<string, string[]>();
  for (const p of packages) for (const name of builtIn(p.dir)) if (!named.has(name)) inside.set(name, [...(inside.get(name) ?? []), p.name]);
  for (const [name, hosts] of [...inside].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const file = path.join(BUNDLED, `${name.replace('@', '').replace('/', '__')}.txt`);
    const text = existsSync(file) ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : '';
    if (!text.startsWith(`${name} (`)) throw new Error(`${hosts.join(' and ')} has ${name} built in, and its licence text isn't in mcpb/bundled-licenses/. Add ${path.basename(file)}, its first line "${name} (<licence>)".`);
    const [title, ...rest] = text.trim().split('\n');
    parts.push(`${title}, built into ${hosts.join(' and ')}\n${rest.join('\n')}`);
  }
  return `${what} includes these projects, each under its own licence.\n\n${parts.join(`\n\n${'='.repeat(72)}\n\n`)}\n`;
}

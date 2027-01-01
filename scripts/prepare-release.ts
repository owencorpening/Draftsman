// Release-day prep, run by hand:  npm run release:prepare -- 1.0.0
//
// Sets the new version in every manifest, lockfile and MCP config, turns the
// changelog's "Unreleased" heading into the version, and takes out the README
// and docs wording that says Draftsman isn't released yet. That wording goes
// once, with the first release; a later version (1.0.1) needs a new
// "## Unreleased" heading in the changelog and nothing else. It changes files
// only; committing, merging and tagging stay with Owen. docs/release-day.md
// has all the steps.
//
// test/prepare-release.test.ts runs it on a copy of the repo on every change,
// so a line edited out from under it fails CI the day it happens, not on
// release day. If that test fails, update WORDING below to match the new line.

import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** JSON files and where the version sits in each. */
export const VERSION_FILES: { file: string; set: (j: Record<string, unknown>, v: string) => void }[] = [
  { file: 'package.json', set: (j, v) => (j['version'] = v) },
  { file: 'package-lock.json', set: lockVersion },
  { file: 'extension/package.json', set: (j, v) => (j['version'] = v) },
  { file: 'extension/package-lock.json', set: lockVersion },
  { file: 'plugin.json', set: (j, v) => (j['version'] = v) },
  { file: '.claude-plugin/plugin.json', set: (j, v) => (j['version'] = v) },
  {
    file: '.claude-plugin/marketplace.json',
    set: (j, v) => {
      for (const p of j['plugins'] as { version: string }[]) p.version = v;
    },
  },
  { file: 'mcp.json', set: npxPin },
  { file: '.mcp.json', set: npxPin },
];

function lockVersion(j: Record<string, unknown>, v: string): void {
  j['version'] = v;
  const root = (j['packages'] as Record<string, { version?: string }> | undefined)?.[''];
  if (root) root.version = v;
}

function npxPin(j: Record<string, unknown>, v: string): void {
  const args = (j['mcpServers'] as Record<string, { args: string[] }>)['draftsman']!.args;
  const i = args.findIndex((a) => a.startsWith('draftsman@'));
  if (i < 0) throw new Error('no draftsman@<version> in the MCP config');
  args[i] = `draftsman@${v}`;
}

/** The version in package.json until the first release. */
export const UNRELEASED_VERSION = '0.0.0';

/** Pre-release wording, taken out by the first release, and what replaces it. Each `old` must be found exactly `count` times (default 1). */
export const WORDING: { file: string; old: string; new: string; count?: number }[] = [
  { file: 'README.md', old: ' [![status](https://img.shields.io/badge/status-early-lightgrey)](https://github.com/owencorpening/Draftsman)', new: '' },
  { file: 'README.md', old: '**Status: early work, not ready to use.** [SPEC.md](SPEC.md) describes what version 1 will do. Built so far:', new: 'What it does, tool by tool ([SPEC.md](SPEC.md) has the full spec):' },
  { file: 'README.md', old: 'Google Docs come in 1.0 (Jan 12). To work on a Doc, ask', new: 'Every tool takes a Google Doc too. To work on one, ask' },
  { file: 'README.md', old: ' It isn\'t on npm yet, so these steps work from the first release.', new: '' },
  { file: 'CHANGELOG.md', old: ' Running every job on a Doc comes next.', new: '' },
  { file: 'CHANGELOG.md', old: 'Google Docs ship in 1.0 (Jan 12).', new: 'Google Docs ship in 1.0.' },
  { file: 'CHANGELOG.md', old: ' Opening a Doc from Google\'s file picker comes next; until then a Doc link is still refused.', new: '' },
  { file: 'docs/README.md', old: '| In 1.0 (Jan 12) |', new: '| In 1.0 |', count: 4 },
  { file: 'docs/getting-started/vscode.md', old: '> **Status:** Draftsman isn\'t released yet. These steps work from the first release; until then, the install commands below won\'t find it.\n\n', new: '' },
  { file: 'docs/getting-started/word.md', old: '> **Status: in 1.0 (Jan 12).** Word support is built and in version 1.0. Draftsman isn\'t released yet, so the install steps below work from the Jan 12 release.\n\n', new: '' },
  { file: 'docs/getting-started/word-panel.md', old: '> **Status: in 1.0 (Jan 12).** Draftsman isn\'t released yet and the panel isn\'t online yet, so the steps below work from the Jan 12 release.\n\n', new: '' },
  { file: 'docs/getting-started/google-docs.md', old: '> **Status: in 1.0 (Jan 12).** Google Docs support is built and in version 1.0. Every job', new: '> **Status: in 1.0.** Every job' },
  { file: 'docs/getting-started/google-docs.md', old: ' Draftsman isn\'t released yet, so the install steps below work from the Jan 12 release.', new: '' },
  { file: 'docs/works-with.md', old: 'Draftsman isn\'t on npm until its first release. Until then, use', new: 'To run a build of your own instead, use' },
  { file: 'docs/competitors.md', old: 'It loses on readiness and reach: it isn\'t released yet, it needs Node', new: 'It loses on reach: it needs Node' },
  { file: 'docs/competitors.md', old: ' None of it is released yet: Draftsman isn\'t on npm, and you run it from source.', new: '' },
  { file: 'docs/competitors.md', old: '| Draftsman (not released) [1] |', new: '| Draftsman [1] |' },
];

/** Wording that must not be left in README.md or docs/ after the prep. The Claude Desktop package has a release of its own, and the release steps have to name these things. */
export const LEFTOVERS = [/Jan(uary)? 12/, /isn't released yet/, /isn't on npm/, /not ready to use/, /status-early/, /\(not released\)/, /first release/];
const LEFTOVER_SKIP = new Set(['docs/claude-desktop-package.md', 'docs/release-day.md']);

async function markdownFiles(root: string, dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await markdownFiles(root, rel)));
    else if (e.name.endsWith('.md')) out.push(rel);
  }
  return out;
}

/** Applies the prep to the repo at `root`. Throws, writing nothing, if any step can't be applied. */
export async function prepareRelease(root: string, version: string): Promise<string[]> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`"${version}" isn't a version like 1.0.0.`);
  const files = new Map<string, string>();
  const read = async (f: string) => {
    if (!files.has(f)) files.set(f, await readFile(path.join(root, f), 'utf8'));
    return files.get(f)!;
  };
  const problems: string[] = [];
  const firstRelease = (JSON.parse(await read('package.json')) as { version: string }).version === UNRELEASED_VERSION;

  for (const { file, set } of VERSION_FILES) {
    const text = await read(file);
    const json = JSON.parse(text) as Record<string, unknown>;
    if (`${JSON.stringify(json, null, 2)}\n` !== text) {
      problems.push(`${file}: isn't in the usual JSON layout, so it can't be rewritten safely.`);
      continue;
    }
    set(json, version);
    files.set(file, `${JSON.stringify(json, null, 2)}\n`);
  }

  const changelog = await read('CHANGELOG.md');
  if (!changelog.includes('\n## Unreleased\n')) problems.push('CHANGELOG.md: no "## Unreleased" heading. Add one at the top, with what changed.');
  else files.set('CHANGELOG.md', changelog.replace('\n## Unreleased\n', `\n## ${version}\n`));

  for (const w of firstRelease ? WORDING : []) {
    const text = await read(w.file);
    const found = text.split(w.old).length - 1;
    const want = w.count ?? 1;
    if (found !== want) {
      problems.push(`${w.file}: expected ${want} of ${JSON.stringify(w.old.slice(0, 60))}, found ${found}. Update WORDING in scripts/prepare-release.ts.`);
      continue;
    }
    files.set(w.file, text.split(w.old).join(w.new));
  }

  for (const f of ['README.md', ...(await markdownFiles(root, 'docs'))]) {
    if (LEFTOVER_SKIP.has(f)) continue;
    const lines = (await read(f)).split('\n');
    lines.forEach((line, i) => {
      for (const re of LEFTOVERS) if (re.test(line)) problems.push(`${f}:${i + 1}: still says it isn't released (${re.source}). Add it to WORDING in scripts/prepare-release.ts.`);
    });
  }

  if (problems.length) throw new Error(`Release prep stopped, nothing written:\n- ${problems.join('\n- ')}`);
  const changed: string[] = [];
  for (const [f, text] of files) {
    if (text !== (await readFile(path.join(root, f), 'utf8'))) {
      await writeFile(path.join(root, f), text);
      changed.push(f);
    }
  }
  return changed.sort();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const version = process.argv[2] ?? '';
  const changed = await prepareRelease(ROOT, version);
  console.log(`Prepared ${version} in ${changed.length} files:\n  ${changed.join('\n  ')}`);
  if ((await readFile(path.join(ROOT, 'src/pack-license.ts'), 'utf8')).includes('PACK_PUBLIC_KEY: JsonWebKey | null = null;')) {
    console.log('Note: src/pack-license.ts has no public key yet, so no pack key will unlock this release. docs/pack-license.md, step 1.');
  }
  console.log('Next: npm ci && npm run lint && npm run typecheck && npm test, then commit, open a pull request, merge it, and push the tag v' + version + '.');
}

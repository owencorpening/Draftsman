import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { prepareRelease, VERSION_FILES } from '../scripts/prepare-release.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dirs: string[] = [];

async function copyOfRepo(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-release-'));
  dirs.push(dir);
  for (const f of ['README.md', 'CHANGELOG.md', 'docs', ...VERSION_FILES.map((v) => v.file)]) {
    await cp(path.join(ROOT, f), path.join(dir, f), { recursive: true });
  }
  return dir;
}

const json = async (dir: string, f: string) => JSON.parse(await readFile(path.join(dir, f), 'utf8')) as Record<string, unknown>;

afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

describe('release prep (scripts/prepare-release.ts)', () => {
  // If this fails after a docs edit, update WORDING in scripts/prepare-release.ts:
  // it means release day would stop on that line.
  it('still applies cleanly to the repo as it is', async () => {
    const dir = await copyOfRepo();
    const changed = await prepareRelease(dir, '9.8.7');
    expect(changed).toContain('README.md');
    expect(changed).toContain('CHANGELOG.md');
    expect((await json(dir, 'package.json'))['version']).toBe('9.8.7');
    const lock = await json(dir, 'package-lock.json');
    expect(lock['version']).toBe('9.8.7');
    expect((lock['packages'] as Record<string, { version: string }>)['']!.version).toBe('9.8.7');
    expect((await json(dir, 'extension/package.json'))['version']).toBe('9.8.7');
    expect((await json(dir, 'plugin.json'))['version']).toBe('9.8.7');
    expect((await json(dir, '.claude-plugin/plugin.json'))['version']).toBe('9.8.7');
    expect(((await json(dir, '.claude-plugin/marketplace.json'))['plugins'] as { version: string }[])[0]!.version).toBe('9.8.7');
    for (const f of ['mcp.json', '.mcp.json']) expect(JSON.stringify(await json(dir, f))).toContain('draftsman@9.8.7');
    const changelog = await readFile(path.join(dir, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toMatch(/^# Changelog\n\n## 9\.8\.7\n/);
    expect(changelog).not.toContain('## Unreleased');
    expect(await readFile(path.join(dir, 'README.md'), 'utf8')).not.toMatch(/Jan 12|not ready to use|status-early/);
  });

  it('writes nothing when a line it expects has changed', async () => {
    const dir = await copyOfRepo();
    const readme = path.join(dir, 'README.md');
    await writeFile(readme, (await readFile(readme, 'utf8')).replace('not ready to use', 'not ready yet'));
    const before = await readFile(path.join(dir, 'package.json'), 'utf8');
    await expect(prepareRelease(dir, '9.8.7')).rejects.toThrow(/README\.md: expected 1 of .*Update WORDING/);
    expect(await readFile(path.join(dir, 'package.json'), 'utf8')).toBe(before);
  });

  it('stops on new pre-release wording in the docs', async () => {
    const dir = await copyOfRepo();
    await writeFile(path.join(dir, 'docs/new-page.md'), '# New\n\nComing Jan 12.\n');
    await expect(prepareRelease(dir, '9.8.7')).rejects.toThrow(/docs\/new-page\.md:3: still says/);
  });

  it('refuses something that isn\'t a version', async () => {
    const dir = await copyOfRepo();
    await expect(prepareRelease(dir, 'v1.0')).rejects.toThrow(/isn't a version/);
  });
});

import { readFileSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { planRelease, prepareRelease, UNRELEASED_VERSION, VERSION_FILES } from '../scripts/prepare-release.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dirs: string[] = [];

async function copyOfRepo(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-release-'));
  dirs.push(dir);
  for (const f of ['README.md', 'CHANGELOG.md', 'docs', ...VERSION_FILES.map((v) => v.file)]) {
    await cp(path.join(ROOT, f), path.join(dir, f), { recursive: true });
  }
  // Right after a release the changelog has no "Unreleased" heading. These
  // tests run then too: in the release's pull request and in release.yml,
  // before npm publishes.
  const changelog = path.join(dir, 'CHANGELOG.md');
  if (!(await readFile(changelog, 'utf8')).includes('\n## Unreleased\n')) await addUnreleased(changelog);
  return dir;
}

async function addUnreleased(changelog: string): Promise<void> {
  await writeFile(changelog, (await readFile(changelog, 'utf8')).replace('# Changelog\n', '# Changelog\n\n## Unreleased\n\n- A fix.\n'));
}

const released = (JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version: string }).version !== UNRELEASED_VERSION;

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
    if (!released) expect(changed).toContain('README.md');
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

  it('can be asked without writing anything', async () => {
    const dir = await copyOfRepo();
    const before = await readFile(path.join(dir, 'CHANGELOG.md'), 'utf8');
    expect((await planRelease(dir, '9.8.7')).get('CHANGELOG.md')).toContain('## 9.8.7');
    expect(await readFile(path.join(dir, 'CHANGELOG.md'), 'utf8')).toBe(before);
  });

  it('prepares the next version from a released one', async () => {
    const dir = await copyOfRepo();
    await prepareRelease(dir, '9.8.7');
    await expect(prepareRelease(dir, '9.8.8')).rejects.toThrow(/no "## Unreleased" heading/);
    await addUnreleased(path.join(dir, 'CHANGELOG.md'));
    const changed = await prepareRelease(dir, '9.8.8');
    expect(changed).toEqual([...VERSION_FILES.map((v) => v.file), 'CHANGELOG.md'].sort());
    expect(await readFile(path.join(dir, 'CHANGELOG.md'), 'utf8')).toMatch(/^# Changelog\n\n## 9\.8\.8\n\n- A fix\.\n\n## 9\.8\.7\n/);
  });

  it.skipIf(released)('writes nothing when a line it expects has changed', async () => {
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

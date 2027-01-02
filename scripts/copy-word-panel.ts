// Builds the Word panel from a release and copies it to a folder, such as the
// site's. It commits, pushes and publishes nothing.
//
//   npm run word-panel:copy -- v1.0.0 ~/dev/oat-tools/tools/site/static/draftsman/word-panel
//
// The build runs in a throwaway worktree of the tag, with the tag's own
// packages. The folder may be missing, empty, or hold an earlier build of the
// panel, which is replaced. docs/word-panel-hosting.md has the whole plan.

import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { DEFAULT_BASE, PANEL_FILES } from './build-word-panel.js';
import { readManifest } from './check-word-panel.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Microsoft's own check of a manifest. CI runs the same version. */
export const VALIDATOR = 'office-addin-manifest@2.1.6';

/** Runs a program, and gives what it printed in the error when it fails. */
async function run(command: string, args: string[], cwd: string): Promise<string> {
  try {
    // npm and npx are .cmd files on Windows, which only a shell runs.
    const shell = process.platform === 'win32' && command.startsWith('np');
    return (await promisify(execFile)(command, args, { cwd, shell, maxBuffer: 64 * 1024 * 1024 })).stdout;
  } catch (e) {
    const { stdout = '', stderr = '' } = e as { stdout?: string; stderr?: string };
    throw new Error(`${command} ${args.join(' ')} failed:\n${`${stdout}${stderr}`.trim() || (e as Error).message}`, { cause: e });
  }
}

/** The steps that use the network, so a test can stand in for them. */
export interface Steps {
  install(worktree: string): Promise<unknown>;
  validate(manifest: string): Promise<unknown>;
}

const STEPS: Steps = {
  install: (worktree) => run('npm', ['ci', '--no-audit', '--no-fund'], worktree),
  validate: (manifest) => run('npx', ['--yes', VALIDATOR, 'validate', manifest], path.dirname(manifest)),
};

/** Throws unless the folder is missing, empty, or holds a build of the panel and nothing else. */
export async function checkFolder(folder: string): Promise<void> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return [];
    if (e.code === 'ENOTDIR') throw new Error(`${folder} is a file, not a folder.`);
    throw e;
  });
  if (!entries.length) return;
  const name = (e: (typeof entries)[number]) => path.relative(folder, path.join(e.parentPath, e.name)).split(path.sep).join('/');
  const foreign = entries.filter((e) => !(e.isDirectory() ? name(e) === 'assets' : e.isFile() && PANEL_FILES.includes(name(e)))).map(name);
  if (foreign.length) throw new Error(`${folder} holds something that isn't the panel's: ${foreign.slice(0, 5).join(', ')}${foreign.length > 5 ? `, and ${foreign.length - 5} more` : ''}. Nothing was changed.`);
  const manifest = await readFile(path.join(folder, 'manifest.xml'), 'utf8').catch(() => '');
  const ours = /<Id>[^<]+<\/Id>/.exec(await readFile(path.join(ROOT, 'panels', 'word', 'manifest.xml'), 'utf8'))![0];
  if (!manifest.includes(ours)) throw new Error(`${folder} isn't empty, and has no manifest of this panel. Nothing was changed.`);
}

export async function copyWordPanel(o: { tag: string; folder: string; repo?: string; steps?: Partial<Steps>; log?: (line: string) => void }): Promise<{ files: string[]; version: string }> {
  const repo = o.repo ?? ROOT;
  const steps = { ...STEPS, ...o.steps };
  const log = o.log ?? (() => undefined);
  const folder = path.resolve(o.folder);

  const commit = (await run('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${o.tag}^{commit}`], repo).catch(() => '')).trim();
  if (!commit) throw new Error(`There is no tag ${o.tag} here. If it is on GitHub, run git fetch --tags first.`);
  await checkFolder(folder);

  const temp = await mkdtemp(path.join(tmpdir(), 'draftsman-panel-copy-'));
  const worktree = path.join(temp, 'draftsman');
  const built = path.join(temp, 'panel');
  try {
    log(`${o.tag} is ${commit.slice(0, 7)}. Installing its packages…`);
    await run('git', ['worktree', 'add', '--quiet', '--detach', worktree, commit], repo);
    await steps.install(worktree);
    log('Building…');
    await run(process.execPath, [path.join(worktree, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join('scripts', 'build-word-panel.ts'), '--out', built], worktree);

    const manifest = readManifest(await readFile(path.join(built, 'manifest.xml'), 'utf8'));
    const elsewhere = manifest.files.filter((f) => !f.startsWith(DEFAULT_BASE));
    if (elsewhere.length) throw new Error(`The manifest's addresses aren't under ${DEFAULT_BASE}: ${elsewhere[0]}. Is DRAFTSMAN_PANEL_BASE set? Nothing was copied.`);
    log('Asking Microsoft’s validator about the manifest…');
    await steps.validate(path.join(built, 'manifest.xml'));
    if (/PACK_PUBLIC_KEY: JsonWebKey \| null = null;/.test(await readFile(path.join(worktree, 'src', 'pack-license.ts'), 'utf8'))) log('Note: this release has no public pack key, so its panel can’t unlock the pack.');

    // Again, because the build took a while.
    await checkFolder(folder);
    await mkdir(folder, { recursive: true });
    for (const f of await readdir(folder)) await rm(path.join(folder, f), { recursive: true });
    await cp(built, folder, { recursive: true });
    const files = (await readdir(built, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.relative(built, path.join(e.parentPath, e.name)).split(path.sep).join('/'));
    return { files: files.sort(), version: manifest.version };
  } finally {
    await run('git', ['worktree', 'remove', '--force', worktree], repo).catch(() => undefined);
    await rm(temp, { recursive: true, force: true });
    await run('git', ['worktree', 'prune'], repo).catch(() => undefined);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [tag, folder, ...rest] = process.argv.slice(2);
  // Ctrl+C stops the step that is running, and then the worktree is still removed.
  process.on('SIGINT', () => undefined);
  try {
    if (!tag || !folder || rest.length) throw new Error('Give a tag and a folder: npm run word-panel:copy -- v1.0.0 <folder>');
    const { files, version } = await copyWordPanel({ tag, folder, log: console.log });
    console.log(`Copied ${files.length} files of the panel, version ${version}, to ${path.resolve(folder)}. Nothing was committed or published.`);
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  }
}

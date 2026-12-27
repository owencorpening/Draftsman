import { execFileSync, spawnSync } from 'node:child_process';
import { chmod, mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

// Runs the real script against a throwaway git repo. The patterns here are
// made up; the real ones live only in the PRIVATE_NAMES secret.
const script = path.resolve('scripts/check-private-names.sh');

async function repo(files: Record<string, string>, message = 'Initial commit'): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-names-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: dir, stdio: 'pipe' });
  git('init', '-q');
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), text);
  }
  git('add', '-A');
  git('commit', '-q', '-m', message);
  return dir;
}

function check(dir: string, names: string | undefined, locale: Record<string, string> = {}) {
  const env = { ...process.env, ...locale };
  delete env['PRIVATE_NAMES'];
  if (names !== undefined) env['PRIVATE_NAMES'] = names;
  const r = spawnSync('bash', [script], { cwd: dir, env, encoding: 'utf8' });
  return { status: r.status, out: r.stdout + r.stderr };
}

describe.skipIf(process.platform === 'win32')('check-private-names.sh', () => {
  it('passes when nothing matches', async () => {
    const dir = await repo({ 'README.md': 'A public tool.\n' });
    const r = check(dir, 'zebra-unicorn\nsecret-llama\n');
    expect(r.status).toBe(0);
    expect(r.out).toMatch(/checking against 2 pattern\(s\)/);
  });

  it('fails on a match in a file, in any case, and names the file and line but not the text', async () => {
    const dir = await repo({ 'src/a.ts': 'one\nsee Zebra-Unicorn here\n', 'b.md': 'clean\n' });
    const r = check(dir, 'zebra-unicorn');
    expect(r.status).toBe(1);
    expect(r.out).toContain('src/a.ts: line(s) 2');
    expect(r.out).not.toMatch(/zebra/i);
  });

  it('checks untracked files that are not ignored, and skips ignored ones', async () => {
    const dir = await repo({ '.gitignore': 'ignored/\n' });
    await mkdir(path.join(dir, 'ignored'));
    await writeFile(path.join(dir, 'ignored', 'x.txt'), 'zebra-unicorn\n');
    expect(check(dir, 'zebra-unicorn').status).toBe(0);
    await writeFile(path.join(dir, 'new.txt'), 'zebra-unicorn\n');
    expect(check(dir, 'zebra-unicorn').status).toBe(1);
  });

  it('fails on a matching file path without printing the path', async () => {
    const dir = await repo({ 'docs/zebra-unicorn-notes.md': 'clean\n' });
    const r = check(dir, 'zebra-unicorn');
    expect(r.status).toBe(1);
    expect(r.out).toContain('a file path matches');
    expect(r.out).not.toMatch(/zebra/i);
  });

  it('fails on a matching commit message', async () => {
    const dir = await repo({ 'a.txt': 'clean\n' }, 'Port the zebra-unicorn code');
    const r = check(dir, 'zebra-unicorn');
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/commit [0-9a-f]{12}: message/);
    expect(r.out).not.toMatch(/zebra/i);
  });

  it('finds a name at the start of a very long commit message', async () => {
    const dir = await repo({ 'a.txt': 'clean\n' }, 'placeholder');
    const message = path.join(await mkdtemp(path.join(tmpdir(), 'draftsman-names-')), 'message');
    await writeFile(message, 'zebra-unicorn\n' + 'a clean line\n'.repeat(40_000));
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '--amend', '-F', message], { cwd: dir });
    const r = check(dir, 'zebra-unicorn');
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/commit [0-9a-f]{12}: message/);
    expect(r.out).not.toMatch(/zebra/i);
  });

  it('finds a name on a line that is not valid UTF-8, and still finds the others', async () => {
    const dir = await repo({ 'a.txt': 'clean\n' });
    await writeFile(path.join(dir, 'latin1.txt'), Buffer.from('one zebra-unicorn\ncaf\xe9 zebra-unicorn\nclean\n', 'latin1'));
    for (const LC_ALL of ['C.UTF-8', 'en_US.UTF-8', 'C']) {
      const r = check(dir, 'zebra-unicorn', { LC_ALL });
      expect(r.status).toBe(1);
      expect(r.out).toContain('latin1.txt: line(s) 1,2\n');
      expect(r.out).not.toMatch(/zebra/i);
    }
  });

  // On macOS, cut stops at a line that isn't valid UTF-8 (#110). The second run
  // has a stand-in that does the same, so that this fails on Linux as well.
  it('names a match after a line that is not valid UTF-8, also where cut stops at such a line', async () => {
    const dir = await repo({ 'a.txt': 'clean\n' });
    await writeFile(path.join(dir, 'latin1.txt'), Buffer.from('caf\xe9\ncaf\xe9 zebra-unicorn\nclean\nzebra-unicorn\n', 'latin1'));
    const bin = await mkdtemp(path.join(tmpdir(), 'draftsman-names-bin-'));
    const realCut = execFileSync('bash', ['-c', 'command -v cut'], { encoding: 'utf8' }).trim();
    await writeFile(
      path.join(bin, 'cut'),
      `#!/usr/bin/env bash\nif [[ "$LC_ALL" != C ]]; then echo "cut: stdin: Illegal byte sequence" >&2; exit 1; fi\nexec '${realCut}' "$@"\n`,
      { mode: 0o755 },
    );
    for (const PATH of [process.env['PATH'] ?? '', `${bin}${path.delimiter}${process.env['PATH']}`]) {
      const r = check(dir, 'zebra-unicorn', { LC_ALL: 'en_US.UTF-8', PATH });
      expect(r.out).toContain('latin1.txt: line(s) 2,4\n');
      expect(r.status).toBe(1);
      expect(r.out).not.toMatch(/zebra/i);
    }
  });

  it('finds a name in what a symbolic link points to, also when nothing is there', async () => {
    const dir = await repo({ 'a.txt': 'clean\n' });
    await symlink('../zebra-unicorn/notes', path.join(dir, 'link'));
    const r = check(dir, 'zebra-unicorn');
    expect(r.status).toBe(1);
    expect(r.out).toContain('link: where the link points');
    expect(r.out).not.toMatch(/zebra/i);
    await rm(path.join(dir, 'link'));
    await symlink('a.txt', path.join(dir, 'link'));
    expect(check(dir, 'zebra-unicorn').status).toBe(0);
  });

  // Root can read every file.
  it.skipIf(process.getuid?.() === 0)('does not pass when a file could not be read', async () => {
    const dir = await repo({ 'a.txt': 'clean\n', 'b.txt': 'clean\n' });
    await chmod(path.join(dir, 'a.txt'), 0o000);
    const r = check(dir, 'zebra-unicorn');
    expect(r.status).toBe(2);
    expect(r.out).toContain("a.txt: can't be read");
    expect(r.out).not.toContain('no private names found');
    await writeFile(path.join(dir, 'b.txt'), 'zebra-unicorn\n');
    expect(check(dir, 'zebra-unicorn').status).toBe(1); // a match counts first
  });

  it('ignores blank lines, spaces and Windows line endings in the list', async () => {
    const dir = await repo({ 'a.txt': 'secret-llama\n' });
    expect(check(dir, '\r\n  zebra-unicorn  \r\n\r\n secret-llama\r\n').status).toBe(1);
  });

  it('refuses to run with no patterns, so a missing secret fails CI', async () => {
    const dir = await repo({ 'a.txt': 'x\n' });
    expect(check(dir, undefined).status).toBe(2);
    expect(check(dir, ' \n\n ').status).toBe(2);
  });

  it('refuses an invalid pattern without printing it', async () => {
    const dir = await repo({ 'a.txt': 'x\n' });
    const r = check(dir, 'zebra(unicorn');
    expect(r.status).toBe(2);
    expect(r.out).not.toMatch(/zebra/i);
  });
});

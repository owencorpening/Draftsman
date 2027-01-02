// The two scripts that set up the recordings (docs/recording.md and
// docs/agents-demo-video.md), each run twice with a throwaway home folder: a
// step that fails costs a recording session. No app is started: only Node and
// git are on the PATH.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const KITS = [
  { script: 'setup-agents-demo.sh', page: 'docs/agents-demo-video.md', folder: 'agents', named: ['claude.sh', 'gemini.sh'] },
  { script: 'setup-walkthroughs.sh', page: 'docs/recording.md', folder: 'walkthroughs', named: ['open-vscode.sh', 'server.sh', 'plugin', 'upload/article.docx'] },
];

const files = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)))
    .filter((f) => !f.includes('.git/'))
    .sort();

describe.skipIf(process.platform === 'win32').each(KITS)('scripts/$script', ({ script, page, folder, named }) => {
  const box = mkdtempSync(path.join(tmpdir(), 'draftsman-kit-'));
  const [home, tmp, bin, demo] = ['home', 'tmp', 'bin', folder].map((d) => path.join(box, d)) as [string, string, string, string];
  for (const d of [home, tmp, bin]) mkdirSync(d);
  symlinkSync(process.execPath, path.join(bin, 'node'));
  // Answers as Draftsman does, so that no build is needed.
  const server = path.join(box, 'server.js');
  writeFileSync(server, 'console.log(JSON.stringify({ result: { serverInfo: {} }, cache: process.env.DRAFTSMAN_CACHE_DIR }));');
  const run = () => spawnSync('bash', [path.resolve('scripts', script)], { encoding: 'utf8', env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, TMPDIR: tmp, DEMO_DIR: demo, DRAFTSMAN_SERVER: server } });
  const text = readFileSync(page, 'utf8');

  it('runs twice, keeps the first folder, and leaves nothing in the home folder', { timeout: 60_000 }, () => {
    const first = run();
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toMatch(/Draftsman starts +yes/);
    const made = files(demo);
    writeFileSync(path.join(demo, 'mine.txt'), 'mine');
    const second = run();
    expect(second.status, second.stderr).toBe(0);
    expect(files(demo)).toEqual(made);
    const old = readdirSync(box).filter((f) => f.startsWith(`${folder}-old-`));
    expect(old).toHaveLength(1);
    expect(readFileSync(path.join(box, old[0]!, 'mine.txt'), 'utf8')).toBe('mine');
    expect(files(home)).toEqual([]);
    expect(readdirSync(tmp)).toEqual([]);
    for (const f of made.filter((n) => n.endsWith('.sh'))) expect(statSync(path.join(demo, f)).mode & 0o100, f).toBeTruthy();
    for (const f of made.filter((n) => n.endsWith('.json'))) expect(() => JSON.parse(readFileSync(path.join(demo, f), 'utf8')) as unknown, f).not.toThrow();
  });

  it('is what its page says: the folders, the files, and what to keep off screen first', () => {
    expect(readFileSync(path.resolve('scripts', script), 'utf8')).toContain(`/var/tmp/draftsman-demo/${folder}}`);
    for (const words of [`bash scripts/${script}`, `/var/tmp/draftsman-demo/${folder}`, `\`${folder}-old-\``, ...named]) expect(text).toContain(words);
    for (const f of named) expect(existsSync(path.join(demo, f)), f).toBe(true);
    const headings = [...text.matchAll(/^## (.*)$/gm)].map((m) => m[1]);
    expect(headings[0]).toBe('What must never be on screen');
    // Every step says how long it takes, but the cleaning up after.
    for (const [, step] of text.matchAll(/^### (\d+\. .*)$/gm)) if (!/Clean up$/.test(step!)) expect(step).toMatch(/\(\d+ minutes?(, once| a video)?\)$/);
  });
});

it('the render script says what 1.0 does on its cards, and the page shows the same words', () => {
  const script = readFileSync('scripts/render-agents-demo.sh', 'utf8');
  const page = readFileSync('docs/agents-demo-video.md', 'utf8');
  for (const words of ['One article. Two AI apps.', 'Draftsman works in the AI app you use', 'places the demo article', 'places the same article', 'Same tools. Same review.']) {
    expect(script).toContain(words);
    expect(page).toContain(words);
  }
  expect(script + page).not.toContain('1.1');
});

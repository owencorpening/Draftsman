// scripts/render-agents-demo.sh, which cuts the agents demo video
// (docs/agents-demo-video.md), renders two made-up clips and checks the
// result. Skipped where ffmpeg or bash isn't installed.

import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const has = (cmd: string, arg: string) => spawnSync(cmd, [arg], { stdio: 'ignore' }).status === 0;
const canRender = process.platform !== 'win32' && has('bash', '--version') && has('ffmpeg', '-version') && has('ffprobe', '-version');

describe.skipIf(!canRender)('the agents demo render script', () => {
  it('makes both cuts at the right size, frame rate and length, with no sound', { timeout: 300_000 }, () => {
    const out = execFileSync('bash', [path.resolve('scripts/render-agents-demo.sh'), '--self-test'], { encoding: 'utf8' });
    expect(out).toMatch(/self-test passed/);
  });
});

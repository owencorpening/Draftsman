// What `draftsman` says to a person who runs it in a terminal.

import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { commandLine } from '../src/command-line.js';
import { VERSION } from '../src/version.js';

describe('commandLine', () => {
  it('started by an app, says nothing and serves', () => {
    expect(commandLine([], false, '1.2.3')).toEqual({});
  });

  it('started in a terminal, serves and says what it is waiting for', () => {
    const r = commandLine([], true, '1.2.3');
    expect(r.note).toMatch(/1\.2\.3 is running and waiting for an AI app.*Ctrl\+C/);
    expect(r.exit).toBeUndefined();
    expect(r.out).toBeUndefined();
  });

  it('names a mistyped command and stops, but still serves an app', () => {
    const typed = commandLine(['google-signin'], true, '1.2.3');
    expect(typed).toMatchObject({ exit: 1, note: expect.stringMatching(/doesn't know "google-signin"[\s\S]*google-sign-in/) as string });
    const app = commandLine(['--stdio'], false, '1.2.3');
    expect(app.exit).toBeUndefined();
    expect(app.out).toBeUndefined();
    expect(app.note).toMatch(/--stdio.*Starting the server anyway/);
  });
});

describe('the program itself', () => {
  const run = [path.resolve('node_modules/tsx/dist/cli.mjs'), path.resolve('src/server.ts')];

  it('answers --help and --version on stdout and exits', { timeout: 60_000 }, () => {
    expect(execFileSync(process.execPath, [...run, '--version'], { encoding: 'utf8' }).trim()).toBe(VERSION);
    expect(execFileSync(process.execPath, [...run, '--help'], { encoding: 'utf8' })).toMatch(/google-sign-in --pick/);
  });

  it('keeps stdout empty for an app, whatever words it was given', { timeout: 60_000 }, () => {
    const r = spawnSync(process.execPath, [...run, '--stdio'], { encoding: 'utf8', input: '' });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('');
    expect(r.stderr).toMatch(/Starting the server anyway/);
  });
});

// Keys on Windows, kept with Windows' own protection for the signed-in user
// (DPAPI): one encrypted file per key, in the user's AppData\Local. Another
// user of the computer, or the file copied to another computer, can't open it.
//
// Node can't call DPAPI itself, so Windows PowerShell does, which every
// Windows has. Credential Manager would have needed C# compiled at every read,
// or cmdkey, which takes the secret on its command line.
//
// PowerShell gets the secret over stdin and answers over stdout, both as
// base64, so accents and quotes can't be lost on the way. It is never an
// argument, in the script's text (which Windows may log) or in an error.
// PowerShell never sees a file name either: reading and writing is Node's job,
// so a user name with a space or an accent makes no difference.

import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** Runs a script in Windows PowerShell with this on its stdin. What it wrote, or undefined when it failed or can't run. Never throws. */
export type RunScript = (script: string, input: string) => Promise<string | undefined>;

/**
 * By its full path: a bare name would be looked for in the working folder
 * first, and a file put there would be handed the secret.
 */
export function windowsPowerShell(env: NodeJS.ProcessEnv): string {
  return path.win32.join(env['SystemRoot'] || env['windir'] || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

const runIn =
  (env: NodeJS.ProcessEnv): RunScript =>
  (script, input) =>
    new Promise((resolve) => {
      // The first start after the computer does can take many seconds.
      const child = execFile(windowsPowerShell(env), ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 30_000, windowsHide: true }, (error, stdout) => resolve(error ? undefined : stdout.trim() || undefined));
      // A program that ended early closes its stdin; the callback says it failed.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(input);
    });

/**
 * Only .NET calls, no cmdlets: started from PowerShell 7, Windows PowerShell
 * inherits a module path that can keep its own cmdlets from loading.
 */
const script = (method: 'Protect' | 'Unprotect') =>
  [
    "$ErrorActionPreference = 'Stop'",
    "[void][Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a')",
    '$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())',
    `$out = [Security.Cryptography.ProtectedData]::${method}($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)`,
    '[Console]::Out.Write([Convert]::ToBase64String($out))',
  ].join('; ');

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** What a name may look like; it becomes part of a file's name. */
export const KEY_NAME = /^[a-z0-9][a-z0-9-]*$/;

export interface WindowsKeys {
  get(name: string): Promise<string | undefined>;
  /** Saves a key, in place of the one before. `blocked` is when PowerShell can't be used. Throws when the file can't be written. */
  set(name: string, key: string): Promise<'saved' | 'blocked'>;
  /** Whether there was one to remove. */
  remove(name: string): Promise<boolean>;
  /** Tries the protection on random bytes. On some managed computers PowerShell is turned off or cut down. */
  works(): Promise<boolean>;
}

export function windowsKeys(env: NodeJS.ProcessEnv = process.env, run: RunScript = runIn(process.env)): WindowsKeys {
  const local = env['LOCALAPPDATA'] || path.join(env['USERPROFILE'] || os.homedir(), 'AppData', 'Local');
  const folder = path.join(local, 'draftsman-keys');
  const file = (name: string) => {
    if (!KEY_NAME.test(name)) throw new Error(`"${name}" can't be the name of a key.`);
    // A prefix, since Windows has names no file can have, such as con and aux.
    return path.join(folder, `key-${name}.txt`);
  };
  const ask = async (method: 'Protect' | 'Unprotect', input: string) => {
    const out = await run(script(method), input);
    return out && BASE64.test(out) ? out : undefined;
  };
  const base64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
  // Starting PowerShell takes a good part of a second, and a session asks for the same key again and again.
  const opened = new Map<string, string>();

  return {
    async get(name) {
      if (!KEY_NAME.test(name)) return undefined;
      const kept = (await readFile(file(name), 'utf8').catch(() => '')).trim();
      if (!BASE64.test(kept)) return undefined;
      const before = opened.get(kept);
      if (before) return before;
      const out = await ask('Unprotect', kept);
      if (!out) return undefined;
      const key = Buffer.from(out, 'base64').toString('utf8');
      opened.set(kept, key);
      return key;
    },
    async set(name, key) {
      const to = file(name);
      const kept = await ask('Protect', base64(key));
      if (!kept) return 'blocked';
      await mkdir(folder, { recursive: true });
      // Written beside it and renamed, so the key before stays until the new one is whole.
      const temp = `${to}.${randomBytes(4).toString('hex')}.tmp`;
      try {
        await writeFile(temp, kept, { mode: 0o600 });
        await rename(temp, to);
      } catch (e) {
        await rm(temp, { force: true }).catch(() => undefined);
        throw e;
      }
      return 'saved';
    },
    async remove(name) {
      try {
        await rm(file(name));
        return true;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw e;
      }
    },
    async works() {
      const probe = randomBytes(16).toString('base64');
      const kept = await ask('Protect', probe);
      return !!kept && kept !== probe && (await ask('Unprotect', kept)) === probe;
    },
  };
}

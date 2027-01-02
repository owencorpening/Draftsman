// API keys come from an environment variable or the OS keychain, never from a
// file Draftsman writes in plain text. Nothing here logs or returns a key except to the one
// caller that sends it.
//
// Keychain entries are looked up under service "draftsman" and the source's
// id as the account:
//   Linux (libsecret):  secret-tool store --label="Draftsman pixabay" service draftsman account pixabay
//   macOS (Keychain):   security add-generic-password -s draftsman -a pixabay -w
// A source with a registration (Openverse) has two: openverse-client-id and
// openverse-client-secret; see registration.ts.
// Windows: `draftsman save-key pixabay` keeps it encrypted for the signed-in
// user; see windows-keys.ts.

import { execFile } from 'node:child_process';

import { windowsKeys, type WindowsKeys } from './windows-keys.js';

export type RunCommand = (cmd: string, args: string[]) => Promise<string | undefined>;

/** Runs a command and returns its output, or undefined if it fails or isn't installed. Never throws. */
const runCommand: RunCommand = (cmd, args) =>
  new Promise((resolve) => {
    execFile(cmd, args, { timeout: 5000, windowsHide: true }, (error, stdout) => {
      resolve(error ? undefined : stdout.replace(/\r?\n$/, '') || undefined);
    });
  });

export interface KeyLookup {
  (source: { id: string; env: string }): Promise<{ key: string; from: 'env' | 'keychain' } | undefined>;
}

export function keyLookup(
  env: NodeJS.ProcessEnv = process.env,
  run: RunCommand = runCommand,
  platform: NodeJS.Platform = process.platform,
  windows: WindowsKeys = windowsKeys(env),
): KeyLookup {
  return async ({ id, env: name }) => {
    const fromEnv = env[name]?.trim();
    if (fromEnv) return { key: fromEnv, from: 'env' };
    let fromKeychain: string | undefined;
    if (platform === 'linux') fromKeychain = await run('secret-tool', ['lookup', 'service', 'draftsman', 'account', id]);
    else if (platform === 'darwin') fromKeychain = await run('security', ['find-generic-password', '-s', 'draftsman', '-a', id, '-w']);
    else if (platform === 'win32') fromKeychain = await windows.get(id);
    return fromKeychain?.trim() ? { key: fromKeychain.trim(), from: 'keychain' } : undefined;
  };
}

/** Where to keep keys on this system, other than in environment variables. Follows "or". */
export function keepThem(ids: string[], platform: NodeJS.Platform = process.platform): string {
  const them = ids.length > 1 ? 'them' : 'it';
  if (platform === 'win32') return `save ${them} with ${ids.map((id) => `\`npx draftsman save-key ${id}\``).join(' and ')} in a terminal`;
  return `store ${them} in the keychain under service "draftsman", ${ids.length > 1 ? 'accounts' : 'account'} ${ids.map((id) => `"${id}"`).join(' and ')}`;
}

/** How to add a key, for a source that needs one and has none. */
export function howToAddKey(source: { id: string; name: string; env: string; getKeyUrl: string }, platform: NodeJS.Platform = process.platform): string {
  return (
    `${source.name} needs an API key (get one at ${source.getKeyUrl}). ` +
    `Set the ${source.env} environment variable, or ${keepThem([source.id], platform)}.`
  );
}

/** Replaces every known key in text with REDACTED. */
export function scrubKeys(text: string, keys: Iterable<string>): string {
  let out = text;
  for (const key of keys) if (key) out = out.split(key).join('REDACTED');
  return out;
}

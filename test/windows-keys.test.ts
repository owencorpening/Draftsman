// Keys on Windows. The rules are tested everywhere with a stand-in for
// PowerShell; on Windows (CI has it) the real one protects a made-up key,
// which the test removes.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { cannotKeepSignIn, keychainStore } from '../src/google.js';
import { keyCommand, readSecret, type KeyCommandDeps } from '../src/key-command.js';
import { keyLookup } from '../src/keys.js';
import { windowsKeys, windowsPowerShell, type RunScript, type WindowsKeys } from '../src/windows-keys.js';

// Made up. Quotes, accents and signs a shell would change.
const SECRET = `1//made-up "secret" 'é€' %PATH% $env:TEMP & ^ | 日本`;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'draftsman-windows-keys-'));
  return () => rm(dir, { recursive: true, force: true });
});
const onDisk = async (folder = dir) => {
  const files = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
  return Promise.all(files.map(async (f) => ({ name: path.basename(f), text: await readFile(f, 'utf8') })));
};

/** PowerShell, stood in for: "protects" by turning the bytes around, and keeps what it was given. */
function fakePowerShell() {
  const calls: { script: string; input: string }[] = [];
  const run: RunScript = async (script, input) => {
    calls.push({ script, input });
    return Buffer.from(Buffer.from(input, 'base64')).reverse().toString('base64');
  };
  return { run, calls };
}

describe('the rules, with a stand-in for PowerShell', () => {
  it('saves, reads back, replaces and removes, one file per key', async () => {
    const { run, calls } = fakePowerShell();
    const keys = windowsKeys({ LOCALAPPDATA: dir }, run);
    expect(await keys.get('pixabay')).toBeUndefined();
    expect(calls).toEqual([]); // nothing kept, so nothing is started
    expect(await keys.set('pixabay', SECRET)).toBe('saved');
    expect(await keys.set('google', 'another')).toBe('saved');
    expect(await keys.get('pixabay')).toBe(SECRET);
    await keys.set('pixabay', 'newer');
    expect(await keys.get('pixabay')).toBe('newer');
    expect(await keys.get('google')).toBe('another');
    expect((await onDisk()).map((f) => f.name).sort()).toEqual(['key-google.txt', 'key-pixabay.txt']);
    expect([await keys.remove('pixabay'), await keys.remove('pixabay')]).toEqual([true, false]);
    expect(await keys.get('pixabay')).toBeUndefined();
  });

  it('gives PowerShell the secret only on stdin, and asks once for a key that hasn’t changed', async () => {
    const { run, calls } = fakePowerShell();
    const keys = windowsKeys({ LOCALAPPDATA: dir }, run);
    await keys.set('pixabay', SECRET);
    await keys.get('pixabay');
    await keys.get('pixabay');
    expect(calls).toHaveLength(2);
    expect(Buffer.from(calls[0]!.input, 'base64').toString('utf8')).toBe(SECRET);
    for (const c of calls) {
      expect(c.script).not.toContain('made-up');
      expect(c.script).not.toContain(calls[0]!.input);
      // Double quotes would need escaping on a Windows command line.
      expect(c.script).not.toContain('"');
    }
  });

  it('a name can’t lead out of the folder', async () => {
    const keys = windowsKeys({ LOCALAPPDATA: dir }, fakePowerShell().run);
    for (const name of ['../up', '..\\up', 'a/b', 'C:x', '', 'a b', 'é']) {
      await expect(keys.set(name, 'x'), name).rejects.toThrow(/can't be the name/);
      await expect(keys.remove(name), name).rejects.toThrow(/can't be the name/);
      expect(await keys.get(name)).toBeUndefined();
    }
    expect(await onDisk()).toEqual([]);
  });

  it('with PowerShell blocked, saves nothing, keeps the key before, and the sign-in is refused with what to do', async () => {
    const good = windowsKeys({ LOCALAPPDATA: dir }, fakePowerShell().run);
    await good.set('google', 'before');
    for (const answer of [undefined, 'Cannot invoke method. Method invocation is supported only on core types in this language mode.']) {
      const blocked = windowsKeys({ LOCALAPPDATA: dir }, async () => answer);
      expect(await blocked.works()).toBe(false);
      expect(await blocked.set('google', SECRET)).toBe('blocked');
      expect(await blocked.get('google')).toBeUndefined();
      const why = await cannotKeepSignIn('win32', blocked);
      expect(why).toMatch(/missing or blocked.*ask them to allow it.*Word file/);
      await expect(keychainStore(async () => true, 'win32', blocked)(SECRET)).rejects.toThrow(why);
    }
    // An answer that is no protection at all.
    expect(await windowsKeys({ LOCALAPPDATA: dir }, async (_script, input) => input).works()).toBe(false);
    expect(await good.works()).toBe(true);
    expect(await good.get('google')).toBe('before');
  });

  it('a file that can’t be written says where, without the secret', async () => {
    await writeFile(path.join(dir, 'draftsman-keys'), 'a file where the folder goes');
    const error = await keychainStore(async () => true, 'win32', windowsKeys({ LOCALAPPDATA: dir }, fakePowerShell().run))(SECRET).catch((e: Error) => e.message);
    expect(error).toMatch(/^Could not save the Google sign-in: .*draftsman-keys.*then sign in again\.$/);
    expect(error).not.toContain('made-up');
  });

  it('runs Windows PowerShell by its full path, never one from the working folder', () => {
    expect(windowsPowerShell({ SystemRoot: 'D:\\Win' })).toBe('D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(windowsPowerShell({})).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  });
});

describe('save-key and remove-key', () => {
  const run = async (command: 'save-key' | 'remove-key', args: string[], o: Partial<KeyCommandDeps> = {}) => {
    const said: string[] = [];
    const code = await keyCommand(command, args, {
      platform: 'win32',
      keys: windowsKeys({ LOCALAPPDATA: dir }, fakePowerShell().run),
      known: ['pixabay', 'google-client-secret'],
      read: async () => SECRET,
      say: (m) => said.push(m),
      ...o,
    });
    expect(said.join('\n')).not.toContain('made-up');
    return [code, said.join('\n')] as const;
  };

  it('keeps a key where the next lookup finds it, and forgets it', async () => {
    expect(await run('save-key', ['pixabay'])).toEqual([0, expect.stringMatching(/^Saved as "pixabay", encrypted/)]);
    const look = keyLookup({}, async () => undefined, 'win32', windowsKeys({ LOCALAPPDATA: dir }, fakePowerShell().run));
    expect(await look({ id: 'pixabay', env: 'DRAFTSMAN_PIXABAY_KEY' })).toEqual({ key: SECRET, from: 'keychain' });
    expect(await run('remove-key', ['pixabay'])).toEqual([0, 'Removed "pixabay".']);
    expect(await run('remove-key', ['pixabay'])).toEqual([0, 'There was no key saved as "pixabay".']);
  });

  it('refuses a key on the command line without repeating it, a mistyped name, and no key', async () => {
    const [code, said] = await run('save-key', ['pixabay', 'made-up-key']);
    expect([code, said]).toEqual([1, expect.stringMatching(/name and nothing else/)]);
    expect((await run('save-key', ['MADE-UP_KEY']))[1]).not.toContain('MADE-UP_KEY');
    expect(await run('save-key', ['pixaby'])).toEqual([1, expect.stringMatching(/It looks for: pixabay, google-client-secret/)]);
    expect(await run('save-key', ['pixabay'], { read: async () => '' })).toEqual([1, expect.stringMatching(/Nothing was saved/)]);
    expect(await run('save-key', ['pixabay'], { keys: windowsKeys({ LOCALAPPDATA: dir }, async () => undefined) })).toEqual([1, expect.stringMatching(/blocked.*environment variable instead/)]);
    expect(await onDisk()).toEqual([]);
  });

  it('on Linux and macOS saves nothing and gives the system’s own command', async () => {
    const never = { read: () => Promise.reject(new Error('asked')) };
    expect((await run('save-key', ['pixabay'], { ...never, platform: 'linux' }))[1]).toContain('secret-tool store --label="Draftsman pixabay" service draftsman account pixabay');
    expect((await run('remove-key', ['pixabay'], { ...never, platform: 'darwin' }))[1]).toContain('security delete-generic-password -s draftsman -a pixabay');
    expect(await onDisk()).toEqual([]);
  });

  it('doesn’t show the key as it is typed', async () => {
    const input = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => undefined });
    const output = new PassThrough();
    const key = readSecret('Key: ', input as unknown as NodeJS.ReadStream, output as unknown as NodeJS.WriteStream);
    input.write('  typed-key \r');
    expect(await key).toBe('typed-key');
    expect((output.read() as Buffer).toString()).toBe('Key: \n');
    const piped = Object.assign(new PassThrough(), { isTTY: false });
    piped.end('piped-key\r\n');
    expect(await readSecret('Key: ', piped as unknown as NodeJS.ReadStream, output as unknown as NodeJS.WriteStream)).toBe('piped-key');
  });
});

describe.runIf(process.platform === 'win32')('on real Windows', () => {
  let home: string;
  let keys: WindowsKeys;
  beforeAll(async () => {
    // As for a user whose name has a space and an accent.
    home = path.join(await mkdtemp(path.join(tmpdir(), 'draftsman-real-')), 'Zoë Müller');
    await mkdir(home);
    keys = windowsKeys({ ...process.env, LOCALAPPDATA: home });
  });
  afterAll(() => rm(path.dirname(home), { recursive: true, force: true }));

  it('the PowerShell it uses is 5.1', () => {
    expect(execFileSync(windowsPowerShell(process.env), ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'], { encoding: 'utf8' })).toMatch(/^5\.1\./);
  });

  it('the protection works, and a made-up key is saved, read back by a new session, replaced and removed', async () => {
    expect(await keys.works()).toBe(true);
    expect(await cannotKeepSignIn('win32', keys)).toBeUndefined();
    await keychainStore(async () => false, 'win32', keys)(SECRET);
    const session = () => keyLookup({}, async () => undefined, 'win32', windowsKeys({ ...process.env, LOCALAPPDATA: home }))({ id: 'google', env: 'DRAFTSMAN_GOOGLE_REFRESH_TOKEN' });
    expect(await session()).toEqual({ key: SECRET, from: 'keychain' });

    const [file, ...more] = await onDisk(home);
    expect(more).toEqual([]);
    const bytes = Buffer.from(file!.text, 'base64');
    for (const text of [file!.text, bytes.toString('utf8'), bytes.toString('utf16le')]) for (const s of ['made-up', Buffer.from(SECRET).toString('base64')]) expect(text).not.toContain(s);

    await keys.set('google', 'x'.repeat(4000));
    expect(await session()).toEqual({ key: 'x'.repeat(4000), from: 'keychain' });
    // A file that was changed isn't opened, and isn't an error.
    await writeFile(path.join(home, 'draftsman-keys', 'key-google.txt'), Buffer.from('nonsense').toString('base64'));
    expect(await session()).toBeUndefined();
    expect(await keys.remove('google')).toBe(true);
    expect(await session()).toBeUndefined();
    expect(await onDisk(home)).toEqual([]);
  }, 120_000);

  it('the commands work in the program itself, with the key on stdin', () => {
    const program = (args: string[], input = '') =>
      spawnSync(process.execPath, [path.resolve('node_modules/tsx/dist/cli.mjs'), path.resolve('src/server.ts'), ...args], { encoding: 'utf8', input, env: { ...process.env, LOCALAPPDATA: home, TEMP: home, TMP: home } });
    const saved = program(['save-key', 'pixabay'], `${SECRET}\r\n`);
    expect([saved.status, saved.stdout]).toEqual([0, '']);
    expect(saved.stderr).toMatch(/^Saved as "pixabay"/);
    expect(existsSync(path.join(home, 'draftsman-keys', 'key-pixabay.txt'))).toBe(true);
    expect(program(['remove-key', 'pixabay']).stderr).toMatch(/^Removed "pixabay"/);
    expect(existsSync(path.join(home, 'draftsman-keys', 'key-pixabay.txt'))).toBe(false);
  }, 120_000);

  it('a PowerShell that can’t start is a refusal, not a crash', async () => {
    const blocked = windowsKeys({ LOCALAPPDATA: home }, (script, input) => {
      const r = spawnSync(windowsPowerShell(process.env), ['-NoProfile', '-NonInteractive', '-Command', `$ExecutionContext.SessionState.LanguageMode = 'ConstrainedLanguage'; ${script}`], { encoding: 'utf8', input });
      return Promise.resolve(r.status ? undefined : r.stdout.trim());
    });
    expect(await blocked.works()).toBe(false);
    expect(await blocked.set('google', SECRET)).toBe('blocked');
    const missing = spawnSync(windowsPowerShell({ SystemRoot: home }), []);
    expect(missing.error).toBeDefined();
  }, 120_000);
});

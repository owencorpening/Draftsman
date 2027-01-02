import { describe, expect, it } from 'vitest';

import { howToAddKey, keepThem, keyLookup, scrubKeys, type RunCommand } from '../src/keys.js';
import { windowsKeys } from '../src/windows-keys.js';

const source = { id: 'pixabay', env: 'DRAFTSMAN_PIXABAY_KEY' };

function recordingRun(answer: string | undefined) {
  const calls: { cmd: string; args: string[] }[] = [];
  const run: RunCommand = async (cmd, args) => {
    calls.push({ cmd, args });
    return answer;
  };
  return { run, calls };
}

describe('keys', () => {
  it('reads the environment variable first, without touching the keychain', async () => {
    const { run, calls } = recordingRun('from-keychain');
    expect(await keyLookup({ DRAFTSMAN_PIXABAY_KEY: ' from-env ' }, run, 'linux')(source)).toEqual({ key: 'from-env', from: 'env' });
    expect(calls).toEqual([]);
  });

  it('falls back to the Linux keychain (secret-tool) and the macOS keychain (security)', async () => {
    const linux = recordingRun('from-libsecret\n');
    expect(await keyLookup({}, linux.run, 'linux')(source)).toEqual({ key: 'from-libsecret', from: 'keychain' });
    expect(linux.calls).toEqual([{ cmd: 'secret-tool', args: ['lookup', 'service', 'draftsman', 'account', 'pixabay'] }]);

    const mac = recordingRun('from-keychain');
    expect(await keyLookup({}, mac.run, 'darwin')(source)).toEqual({ key: 'from-keychain', from: 'keychain' });
    expect(mac.calls[0]).toEqual({ cmd: 'security', args: ['find-generic-password', '-s', 'draftsman', '-a', 'pixabay', '-w'] });
  });

  it('finds nothing when there is no key, or no keychain tool', async () => {
    expect(await keyLookup({}, recordingRun(undefined).run, 'linux')(source)).toBeUndefined();
    const win = recordingRun('ignored');
    const none = { ...windowsKeys({}), get: async () => undefined };
    expect(await keyLookup({}, win.run, 'win32', none)(source)).toBeUndefined();
    // Windows has its own way (windows-keys.test.ts) and runs no keychain tool.
    expect(await keyLookup({}, win.run, 'win32', { ...none, get: async (name) => `key of ${name}` })(source)).toEqual({ key: 'key of pixabay', from: 'keychain' });
    expect(await keyLookup({ DRAFTSMAN_PIXABAY_KEY: 'from-env' }, win.run, 'win32', { ...none, get: () => Promise.reject(new Error('asked')) })(source)).toEqual({ key: 'from-env', from: 'env' });
    expect(win.calls).toEqual([]);
  });

  it('tells the user how to add a key', () => {
    const pixabay = { ...source, name: 'Pixabay', getKeyUrl: 'https://pixabay.com/api/docs/' };
    expect(howToAddKey(pixabay, 'linux')).toBe(
      'Pixabay needs an API key (get one at https://pixabay.com/api/docs/). Set the DRAFTSMAN_PIXABAY_KEY environment variable, ' +
        'or store it in the keychain under service "draftsman", account "pixabay".',
    );
    expect(howToAddKey(pixabay, 'darwin')).toBe(howToAddKey(pixabay, 'linux'));
    expect(howToAddKey(pixabay, 'win32')).toMatch(/environment variable, or save it with `npx draftsman save-key pixabay` in a terminal\.$/);
    expect(keepThem(['a', 'b'], 'linux')).toBe('store them in the keychain under service "draftsman", accounts "a" and "b"');
    expect(keepThem(['a', 'b'], 'win32')).toBe('save them with `npx draftsman save-key a` and `npx draftsman save-key b` in a terminal');
  });

  it('scrubs every known key out of text', () => {
    expect(scrubKeys('a k1 b k2 k1', ['k1', 'k2', ''])).toBe('a REDACTED b REDACTED REDACTED');
  });
});

// `draftsman save-key <name>` and `draftsman remove-key <name>`: a key kept
// with Windows' own protection (windows-keys.ts). Linux and macOS have
// commands of their own for this, and there these only say which.

import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

import { KEY_NAME, type WindowsKeys } from './windows-keys.js';

export const POWERSHELL_BLOCKED =
  'Windows PowerShell, which Draftsman uses to protect keys with Windows’ own encryption, is missing or blocked on this computer. ' +
  'If someone manages the computer for you, ask them to allow it.';

/** One line from the person, not shown as they type it; or all of stdin when it isn't a terminal. */
export async function readSecret(prompt: string, input: NodeJS.ReadStream = process.stdin, output: NodeJS.WriteStream = process.stderr): Promise<string> {
  if (!input.isTTY) {
    const chunks: Buffer[] = [];
    for await (const c of input) chunks.push(Buffer.from(c as Buffer));
    return Buffer.concat(chunks).toString('utf8').trim();
  }
  output.write(prompt);
  const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
  const lines = createInterface({ input, output: nowhere, terminal: true });
  try {
    return await new Promise<string>((resolve) => {
      lines.once('line', (line) => resolve(line.trim()));
      lines.once('close', () => resolve(''));
    });
  } finally {
    lines.close();
    output.write('\n');
  }
}

export interface KeyCommandDeps {
  platform: NodeJS.Platform;
  keys: WindowsKeys;
  /** The names Draftsman looks for, to notice a mistyped one. */
  known: string[];
  read: (prompt: string) => Promise<string>;
  say: (message: string) => void;
}

/** Runs the command; the answer is the exit code. */
export async function keyCommand(command: 'save-key' | 'remove-key', args: string[], o: KeyCommandDeps): Promise<0 | 1> {
  const [name = '', ...rest] = args;
  // Not repeated: it may be the key itself.
  if (rest.length || !KEY_NAME.test(name)) {
    o.say(`Give the key's name and nothing else, such as: npx draftsman ${command} pixabay${command === 'save-key' ? '\nThe key itself is asked for next, so it never shows on the command line.' : ''}`);
    return 1;
  }
  if (o.platform !== 'win32') {
    const [save, remove] =
      o.platform === 'darwin'
        ? [`security add-generic-password -s draftsman -a ${name} -w`, `security delete-generic-password -s draftsman -a ${name}`]
        : [`secret-tool store --label="Draftsman ${name}" service draftsman account ${name}`, `secret-tool clear service draftsman account ${name}`];
    o.say(`This command is for Windows. Here, use your system's own: ${command === 'save-key' ? save : remove}`);
    return 1;
  }
  if (command === 'remove-key') {
    o.say((await o.keys.remove(name)) ? `Removed "${name}".` : `There was no key saved as "${name}".`);
    return 0;
  }
  if (!o.known.includes(name)) {
    o.say(`Draftsman has no use for a key called "${name}" here. It looks for: ${o.known.join(', ')}.`);
    return 1;
  }
  const key = await o.read(`Paste the key for "${name}" and press Enter (it won't show): `);
  if (!key) {
    o.say('No key was given. Nothing was saved.');
    return 1;
  }
  if ((await o.keys.set(name, key)) === 'blocked') {
    o.say(`${POWERSHELL_BLOCKED} Nothing was saved. You can set the key's environment variable instead.`);
    return 1;
  }
  o.say(`Saved as "${name}", encrypted for your Windows account. Restart your AI app to use it.`);
  return 0;
}

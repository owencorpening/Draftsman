// Writing files so that a stop at any moment (a closed laptop, a full disk, an
// AI app that quits) leaves each one whole: the old one or the new one. And
// one writer at a time, since the same folder can be open in two AI apps, each
// with a Draftsman of its own.

import { randomBytes } from 'node:crypto';
import { access, chmod, constants, mkdir, open, readdir, readFile, realpath, rename, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { FormatError } from './formats/types.js';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const codeOf = (e: unknown) => (e as NodeJS.ErrnoException | undefined)?.code;

/** What the user is told when the system won't write a file, or undefined for any other error. */
export function plainFileError(e: unknown, what?: string): string | undefined {
  const at = (e as NodeJS.ErrnoException | undefined)?.path;
  const name = what ?? (at ? path.basename(at) : 'The file');
  switch (codeOf(e)) {
    case 'ENOSPC':
    case 'EDQUOT':
      return `${name} couldn’t be saved: the disk is full. Free some space and try again.`;
    case 'EROFS':
      return `${name} couldn’t be saved: its disk can only be read. Move the folder somewhere you can write, and try again.`;
    case 'EACCES':
    case 'EPERM':
      return `${name} couldn’t be saved: this computer doesn’t let Draftsman write there. Check that the file and its folder (${at ? path.dirname(at) : 'its folder'}) aren’t read-only and that no other program has the file open, and try again.`;
    case 'EBUSY':
      return `${name} couldn’t be saved: another program is using it. Close it there and try again.`;
    default:
      return undefined;
  }
}

/** The same error in words for the user when it is one they can do something about. */
const inWords = (e: unknown, what: string): unknown => {
  const plain = plainFileError(e, what);
  return plain ? new FormatError(plain, { cause: e }) : e;
};

/** Makes a folder, and those above it. */
export async function makeFolder(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true }).catch((e: unknown) => {
    throw inWords(e, `The folder ${path.basename(dir)}`);
  });
}

/** The file itself, when `file` is a link to it: the link stays a link. */
const itself = (file: string) => realpath(file).catch(() => file);

const tempStart = (file: string) => `.${path.basename(file)}.draftsman-`;

/**
 * Puts `bytes` in `file` in one step: written beside it, then moved over it.
 * When it throws, the file is as it was. `what` names it in a message.
 */
export async function replaceFile(file: string, bytes: string | Uint8Array, what = path.basename(file)): Promise<void> {
  const to = await itself(file);
  const temp = path.join(path.dirname(to), `${tempStart(to)}${process.pid}-${randomBytes(4).toString('hex')}.tmp`);
  try {
    const old = await stat(to).catch(() => undefined);
    // Moving over a read-only file works, but the user made it read-only for a reason.
    if (old) await access(to, constants.W_OK);
    const handle = await open(temp, 'wx');
    try {
      await handle.writeFile(bytes);
      // On the disk before the move, or a power cut can leave the new name on an empty file.
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (old) await chmod(temp, old.mode & 0o777);
    await moveOver(temp, to);
  } catch (e) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw inWords(e, what);
  }
}

/** On Windows a virus scanner or an editor can hold a file for a moment, and the move is refused meanwhile. */
async function moveOver(from: string, to: string): Promise<void> {
  for (let n = 0; ; n++) {
    try {
      return await rename(from, to);
    } catch (e) {
      if (process.platform !== 'win32' || n >= 8 || !['EPERM', 'EACCES', 'EBUSY'].includes(codeOf(e) ?? '')) throw e;
      await pause(25 * (n + 1));
    }
  }
}

/** An error that says in the user's words why a file couldn't be saved, and what to do. */
export const isPlain = (e: unknown): boolean => e instanceof FormatError && plainFileError(e.cause) !== undefined;

/** Files a job saves before it writes the article. If the job fails, putBack leaves the folder as it was. */
export class SavedFiles {
  private readonly before: { file: string; old: Buffer | undefined }[] = [];

  async write(file: string, bytes: string | Uint8Array): Promise<void> {
    await makeFolder(path.dirname(file));
    const old = await readFile(file).catch(() => undefined);
    // The same picture again, perhaps in the article already: nothing to write, and nothing to take away later.
    if (old?.equals(Buffer.from(bytes as Uint8Array))) return;
    await replaceFile(file, bytes);
    this.before.push({ file, old });
  }

  /** Takes new files away and puts replaced ones back. Never throws: the job's own error is the one to show. */
  async putBack(): Promise<void> {
    for (const { file, old } of this.before.splice(0).reverse()) {
      await (old ? replaceFile(file, old) : rm(file, { force: true })).catch(() => undefined);
    }
  }
}

/** A lock whose owner can't be asked about (another computer, or a process number used again) is given up on after this long. */
const LOCK_STALE_MS = 60_000;
/** A lock takes no time to write, so one that is still half written after this long was cut off. */
const LOCK_HALF_MS = 2_000;
const LOCK_WAIT_MS = 15_000;

interface Owner {
  pid: number;
  host: string;
}

async function abandoned(lock: string): Promise<string | undefined> {
  const [text, info] = await Promise.all([readFile(lock, 'utf8').catch(() => undefined), stat(lock).catch(() => undefined)]);
  if (text === undefined || !info) return undefined;
  const age = Date.now() - info.mtimeMs;
  if (age > LOCK_STALE_MS) return text;
  let owner: Owner;
  try {
    owner = JSON.parse(text) as Owner;
  } catch {
    return age > LOCK_HALF_MS ? text : undefined;
  }
  if (owner.host !== os.hostname()) return undefined;
  try {
    process.kill(owner.pid, 0); // asks only whether it runs
    return undefined;
  } catch (e) {
    return codeOf(e) === 'ESRCH' ? text : undefined;
  }
}

/**
 * Takes an abandoned lock away. Only one job at a time may, and it looks again
 * first: by now another may have taken that lock away and made its own, which
 * must not go even for a moment, or a third job could start beside it. Returns
 * false when another job is doing it.
 */
async function takeAway(lock: string, seen: string): Promise<boolean> {
  const turn = lock.replace(/\.draftsman\.lock$/, '.taking.draftsman.lock');
  try {
    await (await open(turn, 'wx')).close();
  } catch {
    // Held for a moment only, so an old one was left by a process that was stopped.
    const info = await stat(turn).catch(() => undefined);
    if (info && Date.now() - info.mtimeMs > LOCK_HALF_MS) await rm(turn, { force: true }).catch(() => undefined);
    return false;
  }
  try {
    if ((await abandoned(lock)) === seen) await rm(lock, { force: true }).catch(() => undefined);
  } finally {
    await rm(turn, { force: true }).catch(() => undefined);
  }
  return true;
}

/**
 * Runs `job` while no other Draftsman, in this process or another, is in a job
 * for the same file. The lock is a small file beside it, taken away after; one
 * left by a process that was stopped is found out and ignored.
 */
export async function withLock<T>(file: string, job: () => Promise<T>, what = path.basename(file)): Promise<T> {
  const to = await itself(file);
  const lock = path.join(path.dirname(to), `.${path.basename(to)}.draftsman.lock`);
  const mine = JSON.stringify({ pid: process.pid, host: os.hostname(), id: randomBytes(4).toString('hex') });
  const until = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      const handle = await open(lock, 'wx');
      try {
        await handle.writeFile(mine);
      } catch (e) {
        await handle.close();
        await rm(lock, { force: true }).catch(() => undefined);
        throw e;
      }
      await handle.close();
      break;
    } catch (e) {
      // Windows says EPERM for a lock that is just being taken away.
      const taken = codeOf(e) === 'EEXIST' || (process.platform === 'win32' && codeOf(e) === 'EPERM' && Date.now() < until - LOCK_WAIT_MS + 2000);
      if (!taken) throw inWords(e, what);
    }
    const seen = await abandoned(lock);
    if (seen !== undefined && (await takeAway(lock, seen)) && Date.now() < until) continue;
    if (Date.now() > until) throw new FormatError(`Another Draftsman is changing ${what}. Nothing was changed. Wait a moment and try again.`);
    await pause(20 + Math.random() * 30);
  }
  try {
    // Only the lock's owner writes here, so what an earlier write left half done is nobody's.
    const left = (await readdir(path.dirname(to)).catch(() => [])).filter((f) => f.startsWith(tempStart(to)) && f.endsWith('.tmp'));
    await Promise.all(left.map((f) => rm(path.join(path.dirname(to), f), { force: true }).catch(() => undefined)));
    return await job();
  } finally {
    await rm(lock, { force: true }).catch(() => undefined);
  }
}

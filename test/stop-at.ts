// Loaded into Draftsman's own process by test/interrupted.test.ts (node
// --import): counts each step that changes the disk, in the folder
// STEPS_FOLDER, and writes its name to STEPS_LOG. At step STOP_AT the process
// is killed, as by a power cut or an app that quits: a write gets half of its
// bytes out first. It counts only once the file STEPS_LOG
// exists, and from the start again when that is emptied. STOP_AT is a file with
// the number, so that it can change. With DISK_FULL, every write from that step on fails as on
// a full disk instead.

import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import fs, { type FileHandle } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';

type Fn = (...args: unknown[]) => Promise<unknown>;

const folder = process.env['STEPS_FOLDER']!;
const log = process.env['STEPS_LOG']!;
const diskFull = !!process.env['DISK_FULL'];
const real = { open: fs.open, writeFile: fs.writeFile };

const inside = (file: unknown): file is string => typeof file === 'string' && path.resolve(file).startsWith(folder + path.sep);

/** One step: `half` does part of a write. */
async function step(name: string, file: string, half?: () => Promise<unknown>): Promise<void> {
  if (!existsSync(log)) return;
  const stopAt = Number(readFileSync(process.env['STOP_AT']!, 'utf8'));
  const steps = readFileSync(log, 'utf8').split('\n').length;
  appendFileSync(log, `${name} ${path.relative(folder, file).split(path.sep).join('/')}\n`);
  if (!stopAt || steps < stopAt) return;
  if (diskFull) {
    if (!half) return;
    await half();
    throw Object.assign(new Error(`ENOSPC: no space left on device, write '${file}'`), { code: 'ENOSPC', syscall: 'write', path: file });
  }
  if (steps > stopAt) return new Promise(() => undefined); // already stopping
  await half?.();
  process.kill(process.pid, 'SIGKILL');
  await new Promise(() => undefined);
}

const bytesOf = (data: unknown) => (typeof data === 'string' ? Buffer.from(data) : Buffer.from(data as Uint8Array));
const firstHalf = (data: unknown) => bytesOf(data).subarray(0, Math.floor(bytesOf(data).length / 2));

const all = fs as unknown as Record<string, Fn>;
for (const name of ['mkdir', 'rename', 'rm', 'chmod', 'copyFile', 'unlink']) {
  const was = all[name]!;
  all[name] = async (...args) => {
    const file = name === 'rename' || name === 'copyFile' ? args[1] : args[0];
    if (inside(file)) await step(name, file);
    return was(...args);
  };
}
all['writeFile'] = async (file, data, ...rest) => {
  if (inside(file)) await step('writeFile', file, () => (real.writeFile as Fn)(file, firstHalf(data), ...rest));
  return (real.writeFile as Fn)(file, data, ...rest);
};
all['open'] = async (...args) => {
  const [file, flags] = args;
  const writes = typeof flags === 'string' && /[wa+]/.test(flags);
  if (writes && inside(file)) await step('open', file);
  const handle = (await (real.open as Fn)(...args)) as FileHandle;
  if (writes && inside(file)) {
    const write = handle.writeFile.bind(handle) as Fn;
    handle.writeFile = (async (data: unknown, ...rest: unknown[]) => {
      await step('write', file, () => write(firstHalf(data), ...rest));
      return write(data, ...rest);
    }) as typeof handle.writeFile;
  }
  return handle;
};
syncBuiltinESMExports();

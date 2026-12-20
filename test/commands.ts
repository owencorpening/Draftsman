// Commands the tests start, in a form every OS can run without a shell.
// node_modules/.bin/tsx and npm are .cmd scripts on Windows, which execFile
// and spawnSync can't start (ENOENT); so run Node itself instead.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const TSX_LOADER = pathToFileURL(path.join(import.meta.dirname, '..', 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;

/** A TypeScript file run with tsx: Node with tsx's loader. Returns [command, args]. */
export function tsx(file: string, ...args: string[]): [string, string[]] {
  return [process.execPath, ['--import', TSX_LOADER, file, ...args]];
}

/** npm: its own script run with this Node (as `npm test` names it), else npm-cli.js beside Node on Windows, else npm. */
export function npm(...args: string[]): [string, string[]] {
  const cli = process.env['npm_execpath'];
  if (cli && /\.c?js$/.test(cli)) return [process.execPath, [cli, ...args]];
  if (process.platform === 'win32') return [process.execPath, [path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'), ...args]];
  return ['npm', args];
}

// Finds an installed Chrome or Edge to render with. Draftsman never downloads
// a browser on its own: the spec says that happens only after asking the
// user, and that flow isn't built yet, so for now a missing browser is an
// error that says what to do.

import { statSync } from 'node:fs';
import path from 'node:path';

const INSTALL = 'Install Google Chrome or Microsoft Edge';

export class BrowserNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BrowserNotFoundError';
  }
}

/** A browser that is there but didn't start, or not in time. */
export class BrowserStartError extends Error {
  constructor(executable: string, cause: unknown) {
    const said = cause instanceof Error ? cause.message : String(cause);
    // puppeteer's message ends with the browser's whole log and a link for developers.
    const lines = said.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && l !== 'stderr:' && !l.startsWith('TROUBLESHOOTING'));
    const why = lines.slice(0, 4).join('\n  ').slice(0, 800);
    super(
      `The browser didn't start, so no picture was made: ${executable}\n  ${why}\n` +
        `Open it once by hand to see if it works, and update or reinstall it if it doesn't. ${INSTALL} if this is another program, ` +
        'or set DRAFTSMAN_BROWSER to the path of a Chrome or Edge executable to use that one instead.',
      { cause },
    );
    this.name = 'BrowserStartError';
  }
}

export type PathKind = 'file' | 'folder' | 'missing';

function kindOf(p: string): PathKind {
  try {
    return statSync(p).isDirectory() ? 'folder' : 'file';
  } catch {
    return 'missing';
  }
}

/** Where Chrome, Edge and (on Linux) Chromium install themselves, most common first. */
export function browserCandidates(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === 'win32') {
    // Apps start Draftsman with a shortened environment, and some leave out
    // PROGRAMFILES(X86), where Edge is, so the usual folders are tried as well.
    const drive = env['SYSTEMDRIVE'] || 'C:';
    const local = env['LOCALAPPDATA'] || (env['USERPROFILE'] && path.win32.join(env['USERPROFILE'], 'AppData', 'Local'));
    const roots = [
      ...new Set([env['PROGRAMFILES'], env['PROGRAMW6432'], `${drive}\\Program Files`, env['PROGRAMFILES(X86)'], `${drive}\\Program Files (x86)`, local]),
    ].filter((r): r is string => !!r);
    return [
      ...roots.map((r) => path.win32.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe')),
      ...roots.map((r) => path.win32.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    ];
  }
  if (platform === 'darwin') {
    const apps = ['/Applications', ...(env['HOME'] ? [path.posix.join(env['HOME'], 'Applications')] : [])];
    return [
      ...apps.map((a) => `${a}/Google Chrome.app/Contents/MacOS/Google Chrome`),
      ...apps.map((a) => `${a}/Microsoft Edge.app/Contents/MacOS/Microsoft Edge`),
    ];
  }
  const flatpak = ['/var/lib/flatpak/exports/bin', ...(env['HOME'] ? [path.posix.join(env['HOME'], '.local/share/flatpak/exports/bin')] : [])];
  return [
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/opt/google/chrome/chrome',
    '/usr/bin/microsoft-edge-stable',
    '/usr/bin/microsoft-edge',
    '/opt/microsoft/msedge/msedge',
    // Snap before /usr/bin: Ubuntu's chromium-browser is only a pointer to the snap.
    '/snap/bin/chromium',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    // Last, because a browser in a Flatpak sandbox is the least like a plain one.
    ...['com.google.Chrome', 'com.microsoft.Edge', 'org.chromium.Chromium'].flatMap((id) => flatpak.map((dir) => `${dir}/${id}`)),
  ];
}

export interface FindBrowserOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** What is at a path; tests pass a made-up file list. */
  kind?: (p: string) => PathKind;
}

/** The browser to render with: DRAFTSMAN_BROWSER if set, else the first installed Chrome or Edge. */
export function findBrowser({ env = process.env, platform = process.platform, kind = kindOf }: FindBrowserOptions = {}): string {
  const chosen = env['DRAFTSMAN_BROWSER'];
  if (chosen) {
    const found = kind(chosen);
    if (found === 'file') return chosen;
    // Never passed over for another browser: the user asked for this one.
    throw new BrowserNotFoundError(
      `DRAFTSMAN_BROWSER is set to ${chosen}, ${found === 'folder' ? 'which is a folder, not a program' : 'and there is no file there'}. ` +
        (platform === 'darwin' && /\.app\/?$/.test(chosen) ? 'The program is inside it, for example Contents/MacOS/Google Chrome. ' : '') +
        `Correct it, or remove it and Draftsman looks for a browser itself. ${INSTALL} if you have neither.`,
    );
  }
  const candidates = browserCandidates(platform, env);
  const found = candidates.find((p) => kind(p) === 'file');
  if (!found) {
    throw new BrowserNotFoundError(
      `No Chrome or Edge found to render images with. ${INSTALL}, or set DRAFTSMAN_BROWSER to the path of a Chrome or Edge executable.\n` +
        `Looked in:\n${candidates.map((p) => `  ${p}`).join('\n')}`,
    );
  }
  return found;
}

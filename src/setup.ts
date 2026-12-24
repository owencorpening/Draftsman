// What list_setup reports: each image source (on or off, whether it needs a
// key and has one, whether its folder exists), each style (the active one,
// every one available, and any that fails to parse), and Google sign-in. Local checks only: no
// network calls, so it is fast and works offline. A key or the Google refresh token
// is looked up only to learn that it exists; its value never leaves this file.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { NOT_SET_UP, REFRESH_TOKEN_KEY } from './google.js';
import { howToAddKey, scrubKeys, type KeyLookup } from './keys.js';
import { findRegistration, howToRegister, takesRegistration } from './registration.js';
import { howToSetFolder, type LoadedSource } from './config.js';
import { parseStyle, type LoadedStyle } from './styles.js';

/** 'limited': it can be searched, but only a little until the user adds their own registration. */
export type SourceStatus = 'ready' | 'limited' | 'off' | 'needs a key' | 'needs a folder' | 'folder not found';

export interface SourceSetup {
  id: string;
  name: string;
  kind: 'api' | 'folder';
  /** Added by the user (extraSources), not shipped with Draftsman. */
  added: boolean;
  enabled: boolean;
  needsKey: boolean;
  /** Whether a key, or the user's registration where the source takes one, was found; null when the source takes neither. */
  keyFound: boolean | null;
  /** Where the key was found: the environment variable or the OS keychain. Never the key itself. */
  keyFrom?: 'env' | 'keychain';
  folder?: string;
  status: SourceStatus;
  /** What to do, for an enabled source that isn't ready, or is limited. */
  fix?: string;
}

export interface StyleSetup {
  /** Null when the file fails to parse. */
  id: string | null;
  name: string | null;
  file: string;
  shipped: boolean;
  active: boolean;
  /** Why the file fails to parse, as it stands on disk now. */
  error?: string;
}

export interface GoogleSetup {
  /** Whether this copy has a Google client (built in, or a client ID set). */
  clientSetUp: boolean;
  /** Whether a refresh token is stored. Judged locally: Google isn't asked whether it still works. */
  signedIn: boolean;
  /** Where the refresh token was found. Never the token itself. */
  tokenFrom?: 'env' | 'keychain';
  status: 'signed in' | 'not signed in' | 'not set up';
  /** What tables do without it, and how to fix it. */
  fix?: string;
}

export const SIGN_IN = 'Run `npx draftsman google-sign-in` in a terminal once.';
const NO_SHEETS = 'Tables will be placed as images with no Google Sheet link.';

export interface Setup {
  sources: SourceSetup[];
  google: GoogleSetup;
  styles: {
    active: { id: string; name: string; file: string };
    available: StyleSetup[];
  };
  summary: string;
}

export interface SetupOptions {
  sources: LoadedSource[];
  keys: KeyLookup;
  presetsDir: string;
  /** The style the server loaded at startup, and the config's choice (an id or a path). */
  style: LoadedStyle;
  styleChoice: string;
  stylesDir: string;
  cwd: string;
  googleClientSetUp: boolean;
  /** Why the client ID set in the environment or config can't be right, if it can't. */
  googleClientProblem?: string;
}

async function sourceSetup(s: LoadedSource, keys: KeyLookup, presetsDir: string, found: string[]): Promise<SourceSetup> {
  const { def } = s;
  const base = { id: def.id, name: def.name, kind: def.kind, added: path.resolve(path.dirname(s.file)) !== path.resolve(presetsDir), enabled: s.enabled };
  if (def.kind === 'folder') {
    const folderFound = !!s.folder && existsSync(s.folder) && statSync(s.folder).isDirectory();
    const status: SourceStatus = !s.enabled ? 'off' : !s.folder ? 'needs a folder' : folderFound ? 'ready' : 'folder not found';
    const fix = status === 'needs a folder' ? howToSetFolder(def.id) : status === 'folder not found' ? `The folder ${s.folder} doesn't exist. ${howToSetFolder(def.id)}` : undefined;
    return { ...base, needsKey: false, keyFound: null, ...(s.folder ? { folder: s.folder } : {}), status, ...(fix ? { fix } : {}) };
  }
  if (takesRegistration(def)) {
    const { id, secret } = await findRegistration(def, keys);
    for (const k of [id, secret]) if (k) found.push(k.key);
    const both = !!id && !!secret;
    const status: SourceStatus = !s.enabled ? 'off' : both ? 'ready' : 'limited';
    return {
      ...base,
      needsKey: false,
      keyFound: both,
      ...(both ? { keyFrom: secret.from } : {}),
      status,
      ...(status === 'limited' ? { fix: `Without a registration, ${def.name} allows ${def.auth.without}. ${howToRegister(def, { id, secret })}` } : {}),
    };
  }
  if (def.auth.type !== 'query' && def.auth.type !== 'header') return { ...base, needsKey: false, keyFound: null, status: s.enabled ? 'ready' : 'off' };
  const key = await keys({ id: def.id, env: def.auth.env });
  if (key) found.push(key.key);
  const status: SourceStatus = !s.enabled ? 'off' : key ? 'ready' : 'needs a key';
  return {
    ...base,
    needsKey: true,
    keyFound: !!key,
    ...(key ? { keyFrom: key.from } : {}),
    status,
    ...(status === 'needs a key' ? { fix: howToAddKey({ id: def.id, name: def.name, env: def.auth.env, getKeyUrl: def.auth.getKeyUrl }) } : {}),
  };
}

/** Reads one style file as it is on disk now; a file that fails to parse is reported, not thrown. */
function styleSetup(file: string, shipped: boolean, activeFile: string): StyleSetup {
  const active = path.resolve(file) === path.resolve(activeFile);
  try {
    const { style } = parseStyle(file, readFileSync(file, 'utf8'));
    return { id: style.id, name: style.name, file, shipped, active };
  } catch (e) {
    return { id: null, name: null, file, shipped, active, error: (e as Error).message };
  }
}

async function googleSetup(clientSetUp: boolean, keys: KeyLookup, found: string[], clientProblem?: string): Promise<GoogleSetup> {
  const token = await keys(REFRESH_TOKEN_KEY);
  if (token) found.push(token.key);
  const signedIn = !!token;
  const base = { clientSetUp, signedIn, ...(token ? { tokenFrom: token.from } : {}) };
  if (!clientSetUp) return { ...base, status: 'not set up', fix: `${NO_SHEETS} ${NOT_SET_UP}` };
  if (clientProblem) return { ...base, clientSetUp: false, status: 'not set up', fix: `${NO_SHEETS} ${clientProblem}` };
  return signedIn ? { ...base, status: 'signed in' } : { ...base, status: 'not signed in', fix: `${NO_SHEETS} ${SIGN_IN}` };
}

function summarize(sources: SourceSetup[], styles: Setup['styles'], google: GoogleSetup): string {
  const lines = ['Image sources:'];
  for (const s of sources) {
    const kind = s.needsKey ? 'key' : 'registration';
    const key = s.keyFound === null ? 'no key needed' : s.keyFound ? `${kind} found (${s.keyFrom === 'env' ? 'environment variable' : 'keychain'})` : `no ${kind}`;
    const what = s.status === 'off' ? `off; ${key}` : s.status === 'ready' ? `on, ${key}, ready` : `on, ${s.status}. ${s.fix}`;
    lines.push(`- ${s.name} (${s.id}${s.added ? ', yours' : ''}): ${what}`);
  }
  if (!sources.some((s) => s.status === 'ready' || s.status === 'limited')) lines.push('No source is ready, so image search will find nothing until one is.');
  lines.push('', `Active style: ${styles.active.name} (${styles.active.id}).`, 'Styles available:');
  for (const s of styles.available) {
    const where = s.shipped ? 'shipped' : `yours, ${s.file}`;
    lines.push(s.error ? `- ${path.basename(s.file)} (${where}): fails to parse. ${s.error}` : `- ${s.name} (${s.id}, ${where})${s.active ? ', active' : ''}`);
  }
  if (styles.available.some((s) => s.active && s.error)) {
    lines.push('The active style file now fails to parse; images use the copy loaded when Draftsman started. Fix the file, then restart Draftsman.');
  }
  lines.push(
    '',
    google.status === 'signed in'
      ? `Google: signed in (token in the ${google.tokenFrom === 'env' ? 'environment variable' : 'keychain'}); tables get a Google Sheet link.`
      : `Google: ${google.status}. ${google.fix}`,
  );
  return lines.join('\n');
}

export async function listSetup(o: SetupOptions): Promise<Setup> {
  const found: string[] = [];
  const sources = await Promise.all(o.sources.map((s) => sourceSetup(s, o.keys, o.presetsDir, found)));

  const shipped = readdirSync(o.stylesDir)
    .filter((f) => f.endsWith('.json') && f !== 'style.schema.json')
    .sort()
    .map((f) => styleSetup(path.join(o.stylesDir, f), true, o.style.file));
  // The user's own style is the one the config names by path (relative to the project folder).
  const own = /[\\/]|\.json$/i.test(o.styleChoice) ? [styleSetup(path.resolve(o.cwd, o.styleChoice), false, o.style.file)] : [];
  const styles = {
    active: { id: o.style.style.id, name: o.style.style.name, file: o.style.file },
    available: [...shipped, ...own.filter((s) => !shipped.some((t) => path.resolve(t.file) === path.resolve(s.file)))],
  };

  // Nothing above copies a key, but a parse error quotes file text; scrub it all the same.
  const google = await googleSetup(o.googleClientSetUp, o.keys, found, o.googleClientProblem);
  const out: Setup = { sources, google, styles, summary: summarize(sources, styles, google) };
  return JSON.parse(scrubKeys(JSON.stringify(out), found)) as Setup;
}

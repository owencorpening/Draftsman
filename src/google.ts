// Google: signing in once from a terminal, making the sheet behind each table
// image, and the Drive and Docs calls a Google Doc needs: reading and editing
// the Doc, and uploading a picture so Docs can fetch it.
//
// Sign-in uses Google's flow for desktop apps: the browser opens Google's
// consent page, Google sends the user back to a one-time address on this
// computer (http://127.0.0.1:<port>), and the code it carries is exchanged for
// tokens. PKCE protects the exchange. Google still requires the client secret
// on the token endpoint for Desktop clients, though it calls them public
// clients that can't keep one. The only permission asked for is drive.file:
// files this app creates, nothing else.
//
// The refresh token is kept in the OS keychain (service "draftsman", account
// "google"; on Windows, encrypted for the user: windows-keys.ts) or DRAFTSMAN_GOOGLE_REFRESH_TOKEN; the client secret in the
// keychain (account "google-client-secret") or DRAFTSMAN_GOOGLE_CLIENT_SECRET.
// Neither is ever written to a file in plain text, logged, or returned in a tool result.
//
// Opening a Google Doc uses the same sign-in with Google's Picker for desktop
// apps switched on (trigger_onepick=true): the consent page lets the user pick
// a Doc, and its ID comes back on the redirect as picked_file_ids beside the
// code. Under drive.file that pick is what lets Draftsman read and edit the
// Doc; a Doc that wasn't picked answers 403 or 404.
//
// The OAuth client comes from DRAFTSMAN_GOOGLE_CLIENT_ID, then the config's
// google.clientId, then the client built into the published package
// (google-client.json at the package root, written by the release workflow from
// repository secrets; git-ignored, so the repo and CI have none).

import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { gdocLink, tabLinks, type DocsBatch, type DocsClient, type GoogleDocument } from './formats/index.js';
import { NetworkError, type Http, type HttpRequest, type HttpResponse } from './http.js';
import type { KeyLookup } from './keys.js';
import { POWERSHELL_BLOCKED } from './key-command.js';
import { sheetParts, type SheetLook } from './sheet-look.js';
import { windowsKeys, type WindowsKeys } from './windows-keys.js';

export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const SHEETS_URL = 'https://sheets.googleapis.com/v4/spreadsheets';
export const DRIVE_URL = 'https://www.googleapis.com/drive/v3/files';
export const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
export const DOCS_URL = 'https://docs.googleapis.com/v1/documents';
/** The only file type the Picker offers: Google Docs. */
export const DOC_TYPE = 'application/vnd.google-apps.document';
/** The Drive folder Draftsman's pictures for Google Docs go in. */
export const IMAGES_FOLDER = 'Draftsman images';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';

export class GoogleError extends Error {
  /** The HTTP status Google answered with, when the error is an API answer. */
  constructor(
    message: string,
    readonly status?: number,
    /** Set when Google sent no full answer, so the call may or may not have taken effect. */
    readonly unanswered?: { call: string; edit: boolean },
  ) {
    super(message);
  }
}

/** What a call to Google was for, in words, and whether it edits a Doc. */
export function googleCall(method: string, url: string): { call: string; edit: boolean } {
  const u = url.split('?')[0]!;
  if (u.startsWith(DOCS_URL) && u.endsWith(':batchUpdate')) return { call: 'the edit to the Doc', edit: true };
  if (u.startsWith(DOCS_URL)) return { call: 'reading the Doc', edit: false };
  if (u.startsWith(DRIVE_UPLOAD_URL)) return { call: 'the picture upload to Drive', edit: false };
  if (u.includes('/permissions')) return { call: method === 'DELETE' ? 'taking a share off in Drive' : 'sharing by link in Drive', edit: false };
  if (u.startsWith(DRIVE_URL)) return { call: 'a Drive call', edit: false };
  if (u.startsWith(SHEETS_URL)) return { call: 'making the data Sheet', edit: false };
  return { call: 'a call to Google', edit: false };
}

/** Draftsman's own OAuth client, as the release workflow writes it into the package. */
export interface BuiltinClient {
  clientId: string;
  clientSecret: string;
}

/** The OAuth client to use, and where it came from. A built-in client carries its own secret. */
export interface GoogleClient {
  id: string;
  from: 'env' | 'config' | 'builtin';
  secret?: string;
}

/** google-client.json at the package root: one level up from both src/ and dist/. */
export const BUILTIN_CLIENT_FILE = new URL('../google-client.json', import.meta.url);

/** Shape of a Google OAuth client ID. */
export const CLIENT_ID_SHAPE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

/**
 * Reads the built-in client. A missing file means there is none (a source
 * checkout, or CI). A file that exists but is malformed is an error, which
 * never quotes the file.
 */
export function builtinClient(file: URL | string = BUILTIN_CLIENT_FILE): BuiltinClient | undefined {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new GoogleError(`Can't read the built-in Google client (google-client.json): ${(e as NodeJS.ErrnoException).code ?? 'unreadable'}.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  const o = parsed as Partial<BuiltinClient> | undefined;
  const id = typeof o?.clientId === 'string' ? o.clientId.trim() : '';
  const secret = typeof o?.clientSecret === 'string' ? o.clientSecret.trim() : '';
  if (!id || !secret) throw new GoogleError('The built-in Google client (google-client.json) is malformed: it needs a clientId and a clientSecret.');
  return { clientId: id, clientSecret: secret };
}

/** The OAuth client: DRAFTSMAN_GOOGLE_CLIENT_ID, else the config's google.clientId, else the built-in client. */
export function googleClient(env: NodeJS.ProcessEnv, configured: string | undefined, builtin: BuiltinClient | undefined): GoogleClient | undefined {
  const fromEnv = env['DRAFTSMAN_GOOGLE_CLIENT_ID']?.trim();
  if (fromEnv) return { id: fromEnv, from: 'env' };
  const fromConfig = configured?.trim();
  if (fromConfig) return { id: fromConfig, from: 'config' };
  if (builtin) return { id: builtin.clientId, from: 'builtin', secret: builtin.clientSecret };
  return undefined;
}

/**
 * Why a client ID from the environment or the config can't be right, or
 * undefined. Checked before any sign-in, so a typo gets this rather than
 * Google's "OAuth client was not found" page. The ID itself isn't repeated,
 * in case something else was pasted there.
 */
export function clientIdProblem(client: GoogleClient | undefined): string | undefined {
  if (!client || client.from === 'builtin' || CLIENT_ID_SHAPE.test(client.id)) return undefined;
  const where = client.from === 'env' ? 'DRAFTSMAN_GOOGLE_CLIENT_ID' : 'google.clientId in .draftsman/config.json';
  return (
    `The Google client ID in ${where} isn't shaped like one (<digits>-<letters and digits>.apps.googleusercontent.com), so Google would refuse it with "OAuth client was not found". ` +
    'Copy the Client ID of a Desktop app client from the Google Cloud console (APIs & Services, Credentials). A Web application client gets "redirect_uri_mismatch".'
  );
}

export const NOT_SET_UP =
  'Google isn’t set up: this copy of Draftsman has no built-in Google client, and no OAuth client ID is set ' +
  '(set DRAFTSMAN_GOOGLE_CLIENT_ID, or google.clientId in .draftsman/config.json).';

/** Where the refresh token is looked up: the environment, then the keychain (service "draftsman", account "google"). */
export const REFRESH_TOKEN_KEY = { id: 'google', env: 'DRAFTSMAN_GOOGLE_REFRESH_TOKEN' };

/** Where the client secret is looked up: the environment, then the keychain. */
export const CLIENT_SECRET_KEY = { id: 'google-client-secret', env: 'DRAFTSMAN_GOOGLE_CLIENT_SECRET' };

const MISSING_SECRET =
  'Google needs this OAuth client’s secret. Set DRAFTSMAN_GOOGLE_CLIENT_SECRET, or store it in the keychain ' +
  '(Linux: secret-tool store --label="Draftsman Google client secret" service draftsman account google-client-secret; ' +
  'macOS: security add-generic-password -s draftsman -a google-client-secret -w; Windows: npx draftsman save-key google-client-secret).';

const SIGN_IN_AGAIN = 'Nothing was saved. Start the sign-in again, and finish it in the browser within 5 minutes.';

const WITHOUT_GOOGLE =
  'Tables still become images, and can be saved as CSV or Excel. For a Google Doc, download it as a Word file (File, Download) and work on that. ' +
  'If you have a refresh token from a sign-in of your own, set DRAFTSMAN_GOOGLE_REFRESH_TOKEN to it.';

/** Said before the browser opens: a sign-in that can't be kept would be for nothing. */
const CANNOT_KEEP = {
  windows: `Google sign-in doesn’t work on this computer, because Draftsman has nowhere safe to keep it. ${POWERSHELL_BLOCKED} ${WITHOUT_GOOGLE}`,
  other: `Google sign-in doesn’t work on this system yet, because Draftsman has nowhere safe to keep it there. ${WITHOUT_GOOGLE}`,
};

/** Why a sign-in on this computer couldn't be kept, or undefined when it can. On Windows this tries the protection, which takes a second or two. */
export async function cannotKeepSignIn(platform: NodeJS.Platform = process.platform, windows: WindowsKeys = windowsKeys()): Promise<string | undefined> {
  if (platform === 'linux' || platform === 'darwin') return undefined;
  if (platform === 'win32') return (await windows.works()) ? undefined : CANNOT_KEEP.windows;
  return CANNOT_KEEP.other;
}

/** The client's secret: the built-in client's own, else DRAFTSMAN_GOOGLE_CLIENT_SECRET or the keychain. */
export async function clientSecret(client: GoogleClient, keys: KeyLookup): Promise<string | undefined> {
  if (client.from === 'builtin') return client.secret;
  return (await keys(CLIENT_SECRET_KEY))?.key;
}

/** The token request's fields, with the client secret when there is one. */
const withSecret = (values: Record<string, string>, secret: string | undefined) => (secret ? { ...values, client_secret: secret } : values);

const base64url =(b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function pkce(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(48));
  return { verifier, challenge: base64url(createHash('sha256').update(verifier).digest()) };
}

/**
 * Google's consent page. With `pick`, it also opens the Picker for desktop
 * apps, offering only Google Docs, and the picked Doc's ID comes back on the
 * redirect. `prompt=consent` is what makes the Picker appear for a user who
 * already signed in.
 */
export function authorizationUrl(o: { clientId: string; redirectUri: string; challenge: string; state: string; pick?: boolean }): string {
  const u = new URL(AUTH_URL);
  u.search = new URLSearchParams({
    client_id: o.clientId,
    redirect_uri: o.redirectUri,
    response_type: 'code',
    scope: SCOPE,
    code_challenge: o.challenge,
    code_challenge_method: 'S256',
    state: o.state,
    // Ask again each time, so Google always returns a refresh token.
    prompt: 'consent',
    access_type: 'offline',
    ...(o.pick ? { trigger_onepick: 'true', mimetypes: DOC_TYPE } : {}),
  }).toString();
  return u.toString();
}

function form(values: Record<string, string>): { body: string; headers: Record<string, string> } {
  return { body: new URLSearchParams(values).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } };
}

async function tokenRequest(http: Http, values: Record<string, string>): Promise<Record<string, unknown>> {
  const f = form(values);
  const res = await http(TOKEN_URL, { method: 'POST', headers: f.headers, body: f.body });
  const json = JSON.parse(res.body.toString('utf8') || '{}') as Record<string, unknown>;
  if (res.status !== 200) {
    if (!values['client_secret'] && /client_secret is missing/i.test(String(json['error_description'] ?? ''))) {
      throw new GoogleError(MISSING_SECRET);
    }
    if (json['error'] === 'invalid_grant') {
      throw new GoogleError('Google sign-in has expired or was revoked. Run `npx draftsman google-sign-in` in a terminal again.');
    }
    throw new GoogleError(`Google sign-in failed: ${String(json['error'] ?? res.status)}${json['error_description'] ? ` (${String(json['error_description'])})` : ''}. ${json['error'] === 'invalid_client' ? 'The client ID and secret don’t belong together: copy both again from the same client in the Google Cloud console.' : SIGN_IN_AGAIN}`);
  }
  return json;
}

/** What Google's redirect brought back: the code, and the IDs of any files picked in the Picker. */
export interface Reply {
  code: string;
  picked: string[];
}

/**
 * Listens on a free port on 127.0.0.1 for Google to send the browser back
 * with a code. Only a reply carrying this sign-in's `state` is accepted.
 */
export async function waitForCode(state: string, timeoutMs = 5 * 60_000): Promise<{ redirectUri: string; code: Promise<Reply>; close: () => void }> {
  let done!: (reply: Reply) => void;
  let fail!: (e: Error) => void;
  const code = new Promise<Reply>((resolve, reject) => {
    done = resolve;
    fail = reject;
  });

  const server: Server = createServer((req, res) => {
    // Read the path literally: a path like "//x" must not be taken for a host.
    let url: URL;
    try {
      url = new URL(`http://127.0.0.1${req.url?.startsWith('/') ? req.url : '/'}`);
    } catch {
      return void res.writeHead(400).end();
    }
    if (url.pathname !== '/') return void res.writeHead(404).end();
    const ok = url.searchParams.get('state') === state && !!url.searchParams.get('code');
    res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(ok ? 'Draftsman is signed in to Google. You can close this tab.' : 'Sign-in did not complete. Go back to the terminal.');
    if (ok) done({ code: url.searchParams.get('code')!, picked: (url.searchParams.get('picked_file_ids') ?? '').split(',').filter(Boolean) });
    else fail(new GoogleError(`Google sign-in was not completed: ${url.searchParams.get('error') ?? 'the reply did not match this sign-in'}. ${url.searchParams.get('error') === 'access_denied' ? 'Draftsman needs a yes on Google’s page. ' : ''}${SIGN_IN_AGAIN}`));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const timer = setTimeout(() => fail(new GoogleError(`Timed out waiting for Google sign-in: nothing came back from the browser in time. ${SIGN_IN_AGAIN}`)), timeoutMs);
  const close = () => {
    clearTimeout(timer);
    server.close();
  };
  code.then(close, close);
  const { port } = server.address() as AddressInfo;
  return { redirectUri: `http://127.0.0.1:${port}`, code, close };
}

export interface SignInDeps {
  http: Http;
  clientId: string;
  /** The client secret, when Google requires one. */
  clientSecret?: string | undefined;
  /** Opens the consent page; by default the system browser. */
  open?: (url: string) => void;
  /** Saves the refresh token; by default the OS keychain. */
  store: (refreshToken: string) => Promise<void>;
  say?: (message: string) => void;
  /** Also open Google's Picker, so the user picks a Google Doc. */
  pick?: boolean;
}

/**
 * The sign-in. Returns once the refresh token is stored, with the IDs of the
 * files picked when `pick` is set (empty otherwise).
 */
export async function signIn(deps: SignInDeps): Promise<{ picked: string[] }> {
  const { verifier, challenge } = pkce();
  const state = base64url(randomBytes(16));
  const wait = await waitForCode(state);
  const url = authorizationUrl({ clientId: deps.clientId, redirectUri: wait.redirectUri, challenge, state, pick: !!deps.pick });
  deps.say?.(`Opening Google ${deps.pick ? 'sign-in and file picker' : 'sign-in'} in your browser. If it doesn't open, visit:\n${url}`);
  (deps.open ?? openBrowser)(url);
  try {
    const { code, picked } = await wait.code;
    const tokens = await tokenRequest(
      deps.http,
      withSecret({ client_id: deps.clientId, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: wait.redirectUri }, deps.clientSecret),
    );
    const refresh = tokens['refresh_token'];
    if (typeof refresh !== 'string' || !refresh) throw new GoogleError(`Google did not return a refresh token. ${SIGN_IN_AGAIN}`);
    const granted = String(tokens['scope'] ?? '');
    if (granted && !granted.split(' ').includes(SCOPE)) throw new GoogleError(`Google granted "${granted}", not the Drive file permission Draftsman asked for. ${SIGN_IN_AGAIN} If Google’s page shows a box beside that permission, tick it.`);
    await deps.store(refresh);
    return { picked: deps.pick ? picked : [] };
  } finally {
    wait.close();
  }
}

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  execFile(cmd as string, args as string[], () => undefined);
}

/** Stores the refresh token in the OS keychain. Throws, saying what to install or set, when there's no keychain tool. */
export function keychainStore(run: (cmd: string, args: string[], input?: string) => Promise<boolean>, platform = process.platform, windows: WindowsKeys = windowsKeys()) {
  return async (token: string) => {
    if (platform === 'win32') {
      const saved = await windows.set(REFRESH_TOKEN_KEY.id, token).catch((e: NodeJS.ErrnoException) => {
        throw new GoogleError(`Could not save the Google sign-in: ${e.code ?? 'the file'} ${e.path ? `at ${e.path}` : 'could not be written'}. Check that your disk isn’t full and that you can write there, then sign in again.`);
      });
      if (saved === 'blocked') throw new GoogleError(CANNOT_KEEP.windows);
      return;
    }
    let ok = false;
    if (platform === 'linux') ok = await run('secret-tool', ['store', '--label=Draftsman Google', 'service', 'draftsman', 'account', 'google'], token);
    // macOS's security tool takes the secret only as an argument, so it is
    // briefly visible to other processes of this user; secret-tool reads stdin.
    else if (platform === 'darwin') ok = await run('security', ['add-generic-password', '-U', '-s', 'draftsman', '-a', 'google', '-w', token]);
    if (!ok) {
      throw new GoogleError(
        platform === 'linux'
          ? 'Could not save to the keychain: install secret-tool (on Ubuntu: sudo apt install libsecret-tools) and sign in again. If it is installed, unlock your keyring first.'
          : platform === 'darwin'
            ? 'Could not save to the keychain. Unlock your login keychain in Keychain Access, then sign in again.'
            : CANNOT_KEEP.other,
      );
    }
  };
}

/** Runs a command, writing `input` to its stdin; true if it succeeded. */
export function runWithInput(cmd: string, args: string[], input?: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = execFile(cmd, args, { timeout: 60_000 }, (error) => resolve(!error));
    child.on('error', () => resolve(false));
    if (input !== undefined) child.stdin?.end(input);
    else child.stdin?.end();
  });
}

/** A Doc picked in Google's Picker. */
export interface PickedDoc {
  documentId: string;
  /** The Doc's link, to pass to the tools as an article's path. */
  link: string;
  title: string;
  /** Each tab with its own link, in a Doc that has more than one. */
  tabs?: { title: string; link: string }[];
}

/** A Doc's link, from its document ID. */
export const docLink = (documentId: string) => gdocLink(documentId);

export interface Sheet {
  id: string;
  url: string;
  shared: boolean;
}

/** Access to Google for one session: a fresh access token from the stored refresh token. */
export class Google {
  private access?: { token: string; expires: number };
  /** Every token seen this session, so anything written or logged can be scrubbed of them. */
  readonly secrets = new Set<string>();

  constructor(
    private readonly o: { http: Http; keys: KeyLookup; client: GoogleClient | undefined; now?: () => number },
  ) {
    if (o.client?.secret) this.secrets.add(o.client.secret);
  }

  /** Why tables can't get a sheet right now, or undefined if they can. */
  async unavailable(): Promise<string | undefined> {
    if (!this.o.client) return NOT_SET_UP;
    const problem = clientIdProblem(this.o.client);
    if (problem) return problem;
    if (!(await this.refreshToken())) return 'Not signed in to Google. Run `npx draftsman google-sign-in` in a terminal once.';
    return undefined;
  }

  private async refreshToken(): Promise<string | undefined> {
    const found = await this.o.keys(REFRESH_TOKEN_KEY);
    if (found) this.secrets.add(found.key);
    return found?.key;
  }

  private async token(): Promise<string> {
    const now = (this.o.now ?? Date.now)();
    if (this.access && this.access.expires > now + 60_000) return this.access.token;
    const refresh = await this.refreshToken();
    const client = this.o.client;
    if (!refresh || !client || clientIdProblem(client)) throw new GoogleError((await this.unavailable()) ?? 'Google is not available.');
    const secret = await clientSecret(client, this.o.keys);
    if (secret) this.secrets.add(secret);
    const json = await tokenRequest(this.o.http, withSecret({ client_id: client.id, refresh_token: refresh, grant_type: 'refresh_token' }, secret));
    const token = String(json['access_token'] ?? '');
    if (!token) throw new GoogleError('Google did not return an access token.');
    this.secrets.add(token);
    this.access = { token, expires: now + Number(json['expires_in'] ?? 3600) * 1000 };
    return token;
  }

  /** One call to a Google API. `body` is sent as JSON, or `raw` as it is (an upload). */
  private async call(method: HttpRequest['method'], url: string, body?: unknown, raw?: { bytes: Uint8Array; contentType: string }): Promise<Record<string, unknown>> {
    const token = await this.token();
    let res: HttpResponse;
    try {
      res = await this.o.http(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(raw ? { 'Content-Type': raw.contentType } : body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(raw ? { bytes: raw.bytes } : body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
      const what = googleCall(method, url);
      throw new GoogleError(`Google sent no full answer to ${what.call}: ${e.message}.`, undefined, what);
    }
    const text = res.body.toString('utf8');
    if (res.status < 200 || res.status > 299) {
      let message = text.slice(0, 300);
      try {
        message = String((JSON.parse(text) as { error?: { message?: string } }).error?.message ?? message);
      } catch {
        // not JSON; keep the text
      }
      throw new GoogleError(`Google answered ${res.status}: ${message}`, res.status);
    }
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  }

  /**
   * Opens Google's Picker in the browser through the loopback sign-in, waits
   * for the user to pick a Doc, stores the new refresh token as a sign-in
   * does, and returns the Doc's link and title. The pick is what lets
   * Draftsman open that Doc under drive.file.
   */
  async pickDoc(o: { store: (refreshToken: string) => Promise<void>; open?: (url: string) => void; say?: (message: string) => void }): Promise<PickedDoc> {
    const client = this.o.client;
    if (!client) throw new GoogleError(NOT_SET_UP);
    const problem = clientIdProblem(client);
    if (problem) throw new GoogleError(problem);
    const secret = await clientSecret(client, this.o.keys);
    if (secret) this.secrets.add(secret);
    const { picked } = await signIn({
      http: this.o.http,
      clientId: client.id,
      clientSecret: secret,
      store: o.store,
      pick: true,
      ...(o.open ? { open: o.open } : {}),
      ...(o.say ? { say: o.say } : {}),
    });
    const id = picked[0];
    if (!id) throw new GoogleError('No Google Doc was picked. Run pick_google_doc again and choose a Doc in the picker.');
    // The next call fetches a fresh access token from the refresh token just stored.
    delete this.access;
    const doc = await this.docs().get(id);
    const tabs = tabLinks({ ...doc, documentId: id });
    // The link names a tab only when the Doc's original first tab is gone, and a link without one would be refused.
    const link = tabs.length < 2 || tabs.some((t) => t.link === docLink(id)) ? docLink(id) : tabs[0]!.link;
    return { documentId: id, link, title: String(doc.title ?? ''), ...(tabs.length > 1 ? { tabs } : {}) };
  }

  /** Reads and edits Google Docs with this sign-in. */
  docs(): DocsClient {
    return {
      // With its tabs: without them Google gives only the first tab's text, and doesn't say that there are others.
      get: async (documentId: string) => (await this.call('GET', `${DOCS_URL}/${encodeURIComponent(documentId)}?includeTabsContent=true`)) as GoogleDocument,
      batchUpdate: (documentId: string, batch: DocsBatch) => this.call('POST', `${DOCS_URL}/${encodeURIComponent(documentId)}:batchUpdate`, batch),
      picture: (uri: string) => this.picture(uri),
    };
  }

  /**
   * The bytes behind the address documents.get gives for a picture. The
   * address is itself the permission, so no token is sent, only Google's own
   * hosts are asked, and no error repeats it.
   */
  private async picture(uri: string): Promise<Buffer> {
    const u = URL.canParse(uri) ? new URL(uri) : undefined;
    if (u?.protocol !== 'https:' || !(u.hostname === 'docs.google.com' || u.hostname.endsWith('.googleusercontent.com'))) {
      throw new GoogleError("the picture's address isn't one of Google's");
    }
    const what = { call: 'the request for the picture', edit: false };
    let res: HttpResponse;
    try {
      res = await this.o.http(uri, { method: 'GET', headers: {} });
    } catch (e) {
      if (!(e instanceof NetworkError)) throw e;
      throw new GoogleError(`Google sent no full answer to ${what.call}: ${e.message}`, undefined, what);
    }
    if (res.status !== 200) throw new GoogleError(`Google answered ${res.status} when asked for the picture`, res.status);
    return res.body;
  }

  private folder?: Promise<string>;

  /**
   * The "Draftsman images" folder in the user's Drive, made the first time.
   * Under drive.file a search sees only files Draftsman made, so it finds
   * Draftsman's own folder or none.
   */
  private imagesFolder(): Promise<string> {
    this.folder ??= (async () => {
      const q = `name = '${IMAGES_FOLDER}' and mimeType = '${FOLDER_TYPE}' and trashed = false`;
      const found = (await this.call('GET', `${DRIVE_URL}?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`))['files'] as { id?: string }[] | undefined;
      if (found?.[0]?.id) return found[0].id;
      const made = await this.call('POST', `${DRIVE_URL}?fields=id`, { name: IMAGES_FOLDER, mimeType: FOLDER_TYPE });
      const id = String(made['id'] ?? '');
      if (!id) throw new GoogleError(`Google did not return the id of the new "${IMAGES_FOLDER}" folder.`);
      return id;
    })();
    // A failed attempt isn't kept, so the next picture tries again.
    this.folder.catch(() => (this.folder = undefined));
    return this.folder;
  }

  /** Uploads a picture to the "Draftsman images" folder, in one multipart request. */
  async uploadImage(name: string, bytes: Uint8Array, mimeType: string): Promise<{ id: string }> {
    const parent = await this.imagesFolder();
    const boundary = `draftsman-${randomBytes(12).toString('hex')}`;
    const multipart = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent] })}\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`),
      Buffer.from(bytes),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const made = await this.call('POST', `${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id`, undefined, { bytes: multipart, contentType: `multipart/related; boundary=${boundary}` });
    const id = String(made['id'] ?? '');
    if (!id) throw new GoogleError('Google did not return the uploaded picture’s id.');
    return { id };
  }

  /** Shares a file with anyone who has the link, as a reader. Returns the permission's id, to take it off again. */
  async shareByLink(fileId: string): Promise<string> {
    const made = await this.call('POST', `${DRIVE_URL}/${encodeURIComponent(fileId)}/permissions?fields=id`, { type: 'anyone', role: 'reader' });
    return String(made['id'] ?? 'anyoneWithLink');
  }

  /** Takes a share off a file. */
  async unshare(fileId: string, permissionId: string): Promise<void> {
    await this.call('DELETE', `${DRIVE_URL}/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}`);
  }

  /**
   * Makes a new sheet holding the rows, then shares it so anyone with the link
   * can view it. If sharing fails the sheet still exists, and `shared` is false.
   */
  async createSheet(title: string, rows: string[][], look?: SheetLook): Promise<Sheet & { shareError?: string; extrasFailed?: string[] }> {
    const created = await this.call('POST', SHEETS_URL, {
      properties: { title },
      sheets: [{ properties: { sheetId: 0, title: 'Data', gridProperties: { frozenRowCount: 1 } } }],
    });
    const id = String(created['spreadsheetId'] ?? '');
    if (!id) throw new GoogleError('Google did not return the new sheet’s id.');
    const url = String(created['spreadsheetUrl'] ?? `https://docs.google.com/spreadsheets/d/${id}/edit`);

    // USER_ENTERED reads values as if typed, so numbers become numbers. A cell
    // starting with "=" would become a formula; a leading apostrophe keeps it text.
    const values = rows.map((r) => r.map((v) => (v.startsWith('=') ? `'${v}` : v)));
    await this.call('PUT', `${SHEETS_URL}/${id}/values/${encodeURIComponent('Data!A1')}?valueInputOption=USER_ENTERED`, {
      range: 'Data!A1',
      majorDimension: 'ROWS',
      values,
    });
    // The brand's look, number formats, a filter, the highest and lowest values, a chart and an About tab
    // (src/sheet-look.ts), each sent on its own: a part that fails leaves the sheet as it was, and is named.
    const extrasFailed: string[] = [];
    if (look) {
      for (const part of sheetParts(rows, look)) {
        await this.call('POST', `${SHEETS_URL}/${id}:batchUpdate`, { requests: part.requests }).catch(() => extrasFailed.push(part.label));
      }
    }
    // Columns as wide as their contents, so no header is cut off. Only looks: if it fails, the sheet stands as it is.
    const columns = Math.max(0, ...rows.map((r) => r.length));
    if (columns) {
      await this.call('POST', `${SHEETS_URL}/${id}:batchUpdate`, {
        requests: [{ autoResizeDimensions: { dimensions: { sheetId: 0, dimension: 'COLUMNS', startIndex: 0, endIndex: columns } } }],
      }).catch(() => undefined);
    }
    const failed = extrasFailed.length ? { extrasFailed } : {};

    try {
      await this.call('POST', `${DRIVE_URL}/${id}/permissions`, { type: 'anyone', role: 'reader' });
      return { id, url, shared: true, ...failed };
    } catch (e) {
      return { id, url, shared: false, shareError: (e as Error).message, ...failed };
    }
  }
}

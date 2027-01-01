import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { authorizationUrl, BUILTIN_CLIENT_FILE, builtinClient, clientIdProblem, Google, GoogleError, googleClient, keychainStore, NOT_SET_UP, pkce, SCOPE, signIn, type GoogleClient } from '../src/google.js';
import { fakeKeys } from './helpers.js';
import { loadRecording, replayHttp, type Recording } from './recordings.js';
import { tsx } from './commands.js';

const CLIENT = '123456789012-test0client.apps.googleusercontent.com';
const CONFIGURED: GoogleClient = { id: CLIENT, from: 'config' };

/** The token endpoint's answer to a code exchange: a refresh token as well as an access token. */
const exchange = (body: object = {}): Recording => ({
  ...loadRecording('google', 'token-refresh'),
  response: {
    status: 200,
    contentType: 'application/json',
    body: { access_token: 'test-access-token', refresh_token: 'test-new-refresh-token', expires_in: 3599, scope: SCOPE, token_type: 'Bearer', ...body },
  },
});

/** Plays the browser: follows the consent page's redirect back to the loopback address. */
function browser(reply: (redirect: string, state: string) => URL) {
  const opened: string[] = [];
  const open = (url: string) => {
    opened.push(url);
    const u = new URL(url);
    void fetch(reply(u.searchParams.get('redirect_uri')!, u.searchParams.get('state')!)).catch(() => undefined);
  };
  return { open, opened };
}

describe('Google sign-in', () => {
  it('asks only for drive.file, with PKCE (S256) and a loopback address', () => {
    const { verifier, challenge } = pkce();
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
    const u = new URL(authorizationUrl({ clientId: CLIENT, redirectUri: 'http://127.0.0.1:5000', challenge, state: 's' }));
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: CLIENT,
      redirect_uri: 'http://127.0.0.1:5000',
      response_type: 'code',
      scope: 'https://www.googleapis.com/auth/drive.file',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 's',
      prompt: 'consent',
      access_type: 'offline',
    });
  });

  it('sends the client secret on the code exchange when there is one', async () => {
    const replay = replayHttp([], [exchange()]);
    const b = browser((redirect, state) => new URL(`/?state=${state}&code=test-code`, redirect));
    await signIn({ http: replay.http, clientId: CLIENT, clientSecret: 'test-client-secret', open: b.open, store: async () => undefined });
    expect(Object.fromEntries(new URLSearchParams(replay.requests[0]!.request.body))).toMatchObject({ client_secret: 'test-client-secret', code_verifier: expect.any(String) });
  });

  it('says where to put the client secret when Google asks for one', async () => {
    const missing: Recording = {
      ...loadRecording('google', 'token-refresh'),
      response: { status: 400, contentType: 'application/json', body: { error: 'invalid_request', error_description: 'client_secret is missing.' } },
    };
    const b = browser((redirect, state) => new URL(`/?state=${state}&code=c`, redirect));
    await expect(signIn({ http: replayHttp([], [missing]).http, clientId: CLIENT, open: b.open, store: async () => undefined })).rejects.toThrow(
      /DRAFTSMAN_GOOGLE_CLIENT_SECRET.*account google-client-secret/,
    );
  });

  it('completes: the code comes back to 127.0.0.1, is exchanged with the PKCE verifier, and the refresh token is stored', async () => {
    const replay = replayHttp([], [exchange()]);
    const stored: string[] = [];
    const b = browser((redirect, state) => new URL(`/?state=${state}&code=test-code`, redirect));
    await signIn({ http: replay.http, clientId: CLIENT, open: b.open, store: async (t) => void stored.push(t) });

    expect(stored).toEqual(['test-new-refresh-token']);
    const sent = Object.fromEntries(new URLSearchParams(replay.requests[0]!.request.body));
    expect(sent).toMatchObject({ client_id: CLIENT, code: 'test-code', grant_type: 'authorization_code' });
    expect(sent['redirect_uri']).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(createHash('sha256').update(sent['code_verifier']!).digest('base64url')).toBe(new URL(b.opened[0]!).searchParams.get('code_challenge'));
    expect(sent).not.toHaveProperty('client_secret');
  });

  it('refuses a reply that doesn’t carry this sign-in’s state, and stores nothing', async () => {
    const stored: string[] = [];
    const b = browser((redirect) => new URL(`/?state=someone-else&code=x`, redirect));
    await expect(signIn({ http: replayHttp([], [exchange()]).http, clientId: CLIENT, open: b.open, store: async (t) => void stored.push(t) })).rejects.toThrow(
      /the reply did not match this sign-in/,
    );
    expect(stored).toEqual([]);
  });

  it('refuses a grant that isn’t the Drive file permission', async () => {
    const b = browser((redirect, state) => new URL(`/?state=${state}&code=c`, redirect));
    await expect(
      signIn({ http: replayHttp([], [exchange({ scope: 'https://www.googleapis.com/auth/drive' })]).http, clientId: CLIENT, open: b.open, store: async () => undefined }),
    ).rejects.toThrow(/not the Drive file permission/);
  });

  it('keeps the refresh token in the Linux keychain through stdin, never on the command line', async () => {
    const calls: { cmd: string; args: string[]; input?: string }[] = [];
    await keychainStore(async (cmd, args, input) => {
      calls.push({ cmd, args, ...(input ? { input } : {}) });
      return true;
    }, 'linux')('test-refresh');
    expect(calls).toEqual([{ cmd: 'secret-tool', args: ['store', '--label=Draftsman Google', 'service', 'draftsman', 'account', 'google'], input: 'test-refresh' }]);
  });

  it('says what to install when there’s no keychain tool', async () => {
    await expect(keychainStore(async () => false, 'linux')('t')).rejects.toThrow(/sudo apt install libsecret-tools/);
  });
});

describe('Google availability', () => {
  it('needs a client ID, then a sign-in', async () => {
    const http = replayHttp().http;
    expect(await new Google({ http, keys: fakeKeys({}), client: undefined }).unavailable()).toMatch(/no OAuth client ID/);
    expect(await new Google({ http, keys: fakeKeys({}), client: CONFIGURED }).unavailable()).toMatch(/Not signed in to Google. Run `npx draftsman google-sign-in`/);
    expect(await new Google({ http, keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 'r' }), client: CONFIGURED }).unavailable()).toBeUndefined();
  });


  it('reuses an access token until it’s close to expiring', async () => {
    let now = 0;
    const replay = replayHttp();
    const google = new Google({ http: replay.http, keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 'r' }), client: CONFIGURED, now: () => now });
    await google.createSheet('a', [['x']]);
    await google.createSheet('b', [['x']]);
    expect(replay.requests.filter((r) => r.url.includes('oauth2')).length).toBe(1);
    now = 3599_000; // within a minute of expiry
    await google.createSheet('c', [['x']]);
    expect(replay.requests.filter((r) => r.url.includes('oauth2')).length).toBe(2);
  });

  it('sends the client secret from the keys on every refresh, and treats it as a secret to scrub', async () => {
    const replay = replayHttp();
    const google = new Google({
      http: replay.http,
      keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 'r', DRAFTSMAN_GOOGLE_CLIENT_SECRET: 'test-client-secret' }),
      client: CONFIGURED,
    });
    await google.createSheet('a', [['x']]);
    const refresh = replay.requests.find((r) => r.url.includes('oauth2'))!;
    expect(Object.fromEntries(new URLSearchParams(refresh.request.body))).toMatchObject({ client_secret: 'test-client-secret', grant_type: 'refresh_token' });
    expect(google.secrets).toContain('test-client-secret');
  });

  it('reports Google’s own error message', async () => {
    const broken = { ...loadRecording('google', 'sheets-create'), response: { status: 429, contentType: 'application/json', body: { error: { message: 'Quota exceeded' } } } };
    const google = new Google({ http: replayHttp([], [broken]).http, keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 'r' }), client: CONFIGURED });
    await expect(google.createSheet('a', [['x']])).rejects.toThrow(new GoogleError('Google answered 429: Quota exceeded', 429));
  });
});

describe('Which Google client (Decision 6)', () => {
  // The secret is shaped like a real one, but assembled, so this file never holds one whole.
  const BUILTIN = { clientId: '123456789012-builtin0test.apps.googleusercontent.com', clientSecret: ['GOCSPX', 'test-builtin-secret-00000000'].join('-') };
  const tmp = () => mkdtempSync(path.join(tmpdir(), 'draftsman-client-'));

  it('takes the environment, then the config, then the built-in client', () => {
    expect(googleClient({ DRAFTSMAN_GOOGLE_CLIENT_ID: ' env-id ' }, 'config-id', BUILTIN)).toEqual({ id: 'env-id', from: 'env' });
    expect(googleClient({}, 'config-id', BUILTIN)).toEqual({ id: 'config-id', from: 'config' });
    expect(googleClient({ DRAFTSMAN_GOOGLE_CLIENT_ID: '  ' }, '  ', BUILTIN)).toEqual({ id: BUILTIN.clientId, from: 'builtin', secret: BUILTIN.clientSecret });
    expect(googleClient({}, undefined, undefined)).toBeUndefined();
  });

  it('with no client anywhere, says Google isn’t set up and names the variable and the config field', async () => {
    const google = new Google({ http: replayHttp().http, keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 'r' }), client: googleClient({}, undefined, undefined) });
    expect(await google.unavailable()).toBe(NOT_SET_UP);
    expect(NOT_SET_UP).toMatch(/isn’t set up.*no built-in Google client.*DRAFTSMAN_GOOGLE_CLIENT_ID.*google\.clientId in \.draftsman\/config\.json/);
    await expect(google.createSheet('a', [['x']])).rejects.toThrow(NOT_SET_UP);
  });

  it('a client ID from the environment or config that isn’t shaped like one is refused before Google is asked, without repeating it (#29)', async () => {
    const typo = '12345678901-abc.apps.googleusercontent.co';
    const env = clientIdProblem(googleClient({ DRAFTSMAN_GOOGLE_CLIENT_ID: typo }, undefined, BUILTIN));
    expect(env).toMatch(/^The Google client ID in DRAFTSMAN_GOOGLE_CLIENT_ID isn't shaped like one .*"OAuth client was not found"\. Copy the Client ID of a Desktop app client .*"redirect_uri_mismatch"\.$/);
    expect(env).not.toContain(typo);
    expect(clientIdProblem(googleClient({}, 'not-a-client-id', BUILTIN))).toMatch(/client ID in google\.clientId in \.draftsman\/config\.json isn't shaped like one/);
    for (const ok of [googleClient({ DRAFTSMAN_GOOGLE_CLIENT_ID: CLIENT }, undefined, undefined), googleClient({}, undefined, BUILTIN), undefined]) expect(clientIdProblem(ok)).toBeUndefined();

    // Every way in stops on it: no browser opens and nothing reaches Google.
    const google = new Google({ http: replayHttp([], []).http, keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 'r' }), client: googleClient({ DRAFTSMAN_GOOGLE_CLIENT_ID: typo }, undefined, undefined) });
    expect(await google.unavailable()).toBe(env);
    let opened = false;
    await expect(google.pickDoc({ store: async () => undefined, open: () => void (opened = true) })).rejects.toThrow(env!);
    expect(opened).toBe(false);
    await expect(google.createSheet('a', [['x']])).rejects.toThrow(env!);
  });

  it('the built-in client sends its own secret, even with DRAFTSMAN_GOOGLE_CLIENT_SECRET set', async () => {
    const replay = replayHttp();
    const google = new Google({
      http: replay.http,
      keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 'r', DRAFTSMAN_GOOGLE_CLIENT_SECRET: 'someone-elses-secret' }),
      client: googleClient({}, undefined, BUILTIN),
    });
    await google.createSheet('a', [['x']]);
    const sent = Object.fromEntries(new URLSearchParams(replay.requests.find((r) => r.url.includes('oauth2'))!.request.body));
    expect(sent).toMatchObject({ client_id: BUILTIN.clientId, client_secret: BUILTIN.clientSecret, grant_type: 'refresh_token' });
  });

  it('a client from the environment or the config still takes its secret from the keys, not the built-in one', async () => {
    const replay = replayHttp();
    const google = new Google({
      http: replay.http,
      keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: 'r', DRAFTSMAN_GOOGLE_CLIENT_SECRET: 'own-secret' }),
      client: googleClient({}, CLIENT, BUILTIN),
    });
    await google.createSheet('a', [['x']]);
    const sent = Object.fromEntries(new URLSearchParams(replay.requests.find((r) => r.url.includes('oauth2'))!.request.body));
    expect(sent).toMatchObject({ client_id: CLIENT, client_secret: 'own-secret' });
  });

  it('counts the built-in secret as one to scrub from the start, before any request', () => {
    const google = new Google({ http: replayHttp().http, keys: fakeKeys({}), client: googleClient({}, undefined, BUILTIN) });
    expect(google.secrets).toContain(BUILTIN.clientSecret);
  });

  it('reads google-client.json from the package root, the folder above src/ and dist/', () => {
    expect(fileURLToPath(BUILTIN_CLIENT_FILE)).toBe(path.resolve('google-client.json'));
  });

  it('a missing file means no built-in client; a malformed one is an error that doesn’t quote the file', () => {
    const dir = tmp();
    expect(builtinClient(path.join(dir, 'none.json'))).toBeUndefined();

    const good = path.join(dir, 'good.json');
    writeFileSync(good, JSON.stringify(BUILTIN));
    expect(builtinClient(good)).toEqual(BUILTIN);

    for (const [name, text] of [
      ['not-json', `{"clientId": "${BUILTIN.clientId}", "clientSecret": "${BUILTIN.clientSecret}"`],
      ['no-secret', JSON.stringify({ clientId: BUILTIN.clientId })],
      ['empty-secret', JSON.stringify({ clientId: BUILTIN.clientId, clientSecret: ' ' })],
      ['no-id', JSON.stringify({ clientSecret: BUILTIN.clientSecret })],
    ] as const) {
      const f = path.join(dir, `${name}.json`);
      writeFileSync(f, text);
      let message = '';
      try {
        builtinClient(f);
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message, name).toMatch(/google-client\.json\) is malformed/);
      expect(message, name).not.toContain(BUILTIN.clientSecret);
      expect(message, name).not.toContain(BUILTIN.clientId);
    }
  });

  describe('scripts/write-google-client.ts', () => {
    const write = (env: Record<string, string>, out: string) => {
      try {
        const stdout = execFileSync(...tsx('scripts/write-google-client.ts', out), {
          encoding: 'utf8',
          env: { PATH: process.env['PATH'] ?? '', ...env },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        return { code: 0, output: stdout };
      } catch (e) {
        const err = e as { status: number; stdout: string; stderr: string };
        return { code: err.status, output: err.stdout + err.stderr };
      }
    };

    it('writes the file the server reads, owner-only, without printing either value', { timeout: 60_000 }, () => {
      const out = path.join(tmp(), 'google-client.json');
      const r = write({ DRAFTSMAN_RELEASE_GOOGLE_CLIENT_ID: BUILTIN.clientId, DRAFTSMAN_RELEASE_GOOGLE_CLIENT_SECRET: BUILTIN.clientSecret }, out);
      expect(r.code).toBe(0);
      expect(r.output).not.toContain(BUILTIN.clientSecret);
      expect(r.output).not.toContain(BUILTIN.clientId);
      expect(builtinClient(out)).toEqual(BUILTIN);
      expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(BUILTIN);
      if (process.platform !== 'win32') expect(statSync(out).mode & 0o077).toBe(0);
    });

    it('refuses an empty value or an ID that isn’t a Google client ID, and prints neither', { timeout: 60_000 }, () => {
      const dir = tmp();
      for (const env of [
        { DRAFTSMAN_RELEASE_GOOGLE_CLIENT_ID: '', DRAFTSMAN_RELEASE_GOOGLE_CLIENT_SECRET: BUILTIN.clientSecret },
        { DRAFTSMAN_RELEASE_GOOGLE_CLIENT_ID: BUILTIN.clientId, DRAFTSMAN_RELEASE_GOOGLE_CLIENT_SECRET: '  ' },
        { DRAFTSMAN_RELEASE_GOOGLE_CLIENT_ID: 'not-a-client-id', DRAFTSMAN_RELEASE_GOOGLE_CLIENT_SECRET: BUILTIN.clientSecret },
      ]) {
        const out = path.join(dir, 'google-client.json');
        const r = write(env, out);
        expect(r.code).toBe(1);
        expect(r.output).toMatch(/^write-google-client: DRAFTSMAN_RELEASE_GOOGLE_CLIENT_(ID|SECRET) /);
        expect(r.output).not.toContain(BUILTIN.clientSecret);
        expect(r.output).not.toContain('not-a-client-id');
        expect(builtinClient(out)).toBeUndefined();
      }
    });
  });
});

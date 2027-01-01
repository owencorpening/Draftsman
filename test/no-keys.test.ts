// Keys never appear in the repo, test recordings, logs, provenance files, the
// search cache or tool results (SPEC.md, Definition of done item 12).

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it } from 'vitest';

import { builtinClient, CLIENT_SECRET_KEY } from '../src/google.js';
import { keyLookup } from '../src/keys.js';
import { registrationKeys, takesRegistration } from '../src/registration.js';
import { createServer } from '../src/server.js';
import { loadSources } from '../src/config.js';
import { fakeKeys, workspace } from './helpers.js';
import { loadRecording, replayHttp, type Recording } from './recordings.js';

// Shaped like real keys, so the repo scan below would catch them too, but
// assembled here so this file never holds one whole.
const PIXABAY_KEY = ['48151623', 'abcdef0123456789abcdef0123456789'].join('-');
const PEXELS_KEY = ['Zq9', 'X'.repeat(50), 'kT7'].join('');
const OPENVERSE_SECRET = ['aB3', 'x'.repeat(122), 'Z9k'].join('');
const GOOGLE_SECRET = ['GOCSPX', 'Ab3_dE6-gH9jK2mN5pQ8sT1vW4yZ'].join('-');

/**
 * Shapes of real keys: Pixabay is digits, a dash and 32 hex; Pexels is 56
 * letters and digits; a Google OAuth client secret is GOCSPX- and 28 more; an
 * Openverse client secret is 128 letters and digits, with a capital somewhere
 * (a SHA-512 in hex is as long, but all lower case).
 */
const KEY_SHAPES = [/\b\d{5,10}-[0-9a-f]{32}\b/, /(?<![A-Za-z0-9+/])[A-Za-z0-9]{56}(?![A-Za-z0-9+/=])/, /GOCSPX-[A-Za-z0-9_-]{24,}/, /(?<![A-Za-z0-9+/])(?=[a-z0-9]*[A-Z])[A-Za-z0-9]{128}(?![A-Za-z0-9+/=])/];

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((f) => path.join(dir, f))
    .filter((f) => statSync(f).isFile());
}

async function connect(ws: { dir: string; cacheDir: string }, extra: Recording[] = []) {
  const logs: string[] = [];
  const replay = replayHttp([PIXABAY_KEY, PEXELS_KEY], extra);
  const server = createServer({
    cwd: ws.dir,
    cacheDir: ws.cacheDir,
    http: replay.http,
    keys: fakeKeys({ DRAFTSMAN_PIXABAY_KEY: PIXABAY_KEY, DRAFTSMAN_PEXELS_KEY: PEXELS_KEY }),
    log: (m) => logs.push(m),
    now: () => new Date('2026-11-25T12:00:00Z'),
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  clients.push(client);
  const results: string[] = [];
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    results.push(JSON.stringify(r));
    return r;
  };
  return { call, logs, results, replay };
}

describe('keys never leak', () => {
  it('the test keys are shaped like real ones', () => {
    expect(PIXABAY_KEY).toMatch(KEY_SHAPES[0]!);
    expect(PEXELS_KEY).toMatch(KEY_SHAPES[1]!);
    expect(GOOGLE_SECRET).toMatch(KEY_SHAPES[2]!);
    expect(OPENVERSE_SECRET).toMatch(KEY_SHAPES[3]!);
  });

  it('a search and a placement with keys leave them nowhere: files, cache, logs or tool results', async () => {
    const ws = await workspace({ config: { sources: { pexels: true, wikimedia: false } } });
    const { call, logs, results, replay } = await connect(ws);

    const found = await call('search_images', { query: 'lighthouse', count: 5 });
    expect(found.isError).toBeFalsy();
    expect((found.structuredContent as { results: unknown[] }).results).toHaveLength(7); // 5 from Pixabay, 2 from Pexels
    // Both keys were really sent: Pixabay in the query string, Pexels in a header.
    expect(replay.requests.some((r) => r.url.includes(`key=${PIXABAY_KEY}`))).toBe(true);
    expect(replay.requests.some((r) => r.request.headers['Authorization'] === PEXELS_KEY)).toBe(true);

    expect((await call('check_license', { ref: 'pixabay:820431' })).isError).toBeFalsy();
    const placed = await call('place_image', { path: 'post.md', line: 5, ref: 'pixabay:820431' });
    expect(placed.isError).toBeFalsy();

    const written = filesUnder(ws.dir);
    expect(written.some((f) => f.endsWith('.provenance.json'))).toBe(true);
    expect(written.some((f) => f.includes(`${path.sep}.cache${path.sep}`))).toBe(true);
    for (const file of written) {
      const text = readFileSync(file).toString('latin1');
      expect(text.includes(PIXABAY_KEY), file).toBe(false);
      expect(text.includes(PEXELS_KEY), file).toBe(false);
    }
    for (const text of [...logs, ...results]) {
      expect(text).not.toContain(PIXABAY_KEY);
      expect(text).not.toContain(PEXELS_KEY);
    }
  });

  it('a source that echoes the key in an error has it scrubbed from the tool result and the log', async () => {
    const echo = {
      ...loadRecording('pixabay', 'search-lighthouse'),
      response: { status: 400, contentType: 'text/plain', body: `[ERROR 400] Invalid API key ${PIXABAY_KEY}` },
    };
    const ws = await workspace();
    const { call, logs, results } = await connect(ws, [echo]);
    const res = await call('search_images', { query: 'lighthouse', count: 5 });
    expect((res.structuredContent as { errors: { message: string }[] }).errors[0]!.message).toBe('Pixabay answered 400: [ERROR 400] Invalid API key REDACTED. If it refused your key, copy the key again from https://pixabay.com/api/docs/ into DRAFTSMAN_PIXABAY_KEY or the keychain, then restart your AI app.');
    expect(logs.join('\n')).toContain('Invalid API key REDACTED. If it refused your key, copy the key again from https://pixabay.com/api/docs/ into DRAFTSMAN_PIXABAY_KEY or the keychain, then restart your AI app.');
    for (const text of [...logs, ...results]) expect(text).not.toContain(PIXABAY_KEY);
  });

  it('an Openverse registration leaves no trace either: its ID, secret and token, in a search, a placement and an error that echoes them', async () => {
    const ID = 'test-openverse-id-' + 'i'.repeat(20);
    const SECRET = OPENVERSE_SECRET;
    const TOKEN = 'test-openverse-token-' + 't'.repeat(20);
    const token: Recording = {
      recordedAt: '2026-12-23',
      note: 'Hand-made from the API description; never tried against the real service.',
      request: { method: 'POST', url: 'https://api.openverse.org/v1/auth_tokens/token/' },
      response: { status: 200, contentType: 'application/json', body: { access_token: TOKEN, scope: 'read write', expires_in: 36000, token_type: 'Bearer' } },
    };
    const echo = {
      ...loadRecording('openverse', 'search-daily-limit'),
      response: { status: 500, contentType: 'text/plain', body: `Bad request from ${ID} ${SECRET} Bearer ${TOKEN}` },
    };
    const ws = await workspace({ config: { sources: { openverse: true, wikimedia: false, pixabay: false } } });
    const logs: string[] = [];
    const replay = replayHttp([], [token, echo]);
    const server = createServer({
      cwd: ws.dir,
      cacheDir: ws.cacheDir,
      env: {},
      http: replay.http,
      keys: fakeKeys({ DRAFTSMAN_OPENVERSE_CLIENT_ID: ID, DRAFTSMAN_OPENVERSE_CLIENT_SECRET: SECRET }),
      log: (m) => logs.push(m),
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(a);
    clients.push(client);
    const results: string[] = [];
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      expect(r.isError, JSON.stringify(r)).toBeFalsy();
      results.push(JSON.stringify(r));
      return r.structuredContent as Record<string, unknown>;
    };

    const found = (await call('search_images', { query: 'lighthouse', count: 5 })) as { results: { ref: string }[] };
    const ref = found.results[0]!.ref;
    await call('check_license', { ref });
    await call('place_image', { path: 'post.md', line: 5, ref });
    const failed = (await call('search_images', { query: 'small-town water tower', count: 5 })) as { errors: { message: string }[] };
    expect(failed.errors[0]!.message).toBe('Openverse answered 500: Bad request from REDACTED REDACTED Bearer REDACTED');
    await call('list_setup', {});

    // They were really sent.
    expect(replay.requests.some((r) => r.request.body?.includes(SECRET))).toBe(true);
    expect(replay.requests.some((r) => r.request.headers['Authorization'] === `Bearer ${TOKEN}`)).toBe(true);
    const written = filesUnder(ws.dir);
    expect(written.some((f) => f.endsWith('.provenance.json'))).toBe(true);
    expect(written.some((f) => f.includes(`${path.sep}.cache${path.sep}`))).toBe(true);
    for (const text of [...results, ...logs, ...written.map((f) => readFileSync(f).toString('latin1'))]) {
      for (const secret of [ID, SECRET, TOKEN]) expect(text).not.toContain(secret);
    }
  });

  it('Google tokens leave no trace either: a table rendered with a sheet, and an error that echoes the token', async () => {
    const REFRESH = 'test-refresh-' + 'r'.repeat(20);
    const ACCESS = 'ya29.test-access-' + 'a'.repeat(20);
    const token = { ...loadRecording('google', 'token-refresh'), response: { status: 200, contentType: 'application/json', body: { access_token: ACCESS, expires_in: 3599, token_type: 'Bearer' } } };
    const echo = {
      ...loadRecording('google', 'permissions-create'),
      response: { status: 401, contentType: 'application/json', body: { error: { message: `Bad credentials: Bearer ${ACCESS}` } } },
    };
    const table = '| a | b |\n|---|---|\n| 1 | 2 |\n';
    const ws = await workspace({ article: table, config: { google: { clientId: '123456789012-test0client.apps.googleusercontent.com' } } });
    const logs: string[] = [];
    const server = createServer({
      cwd: ws.dir,
      cacheDir: ws.cacheDir,
      env: {},
      http: replayHttp([], [token, echo]).http,
      keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: REFRESH }),
      render: async () => Buffer.from('png'),
      log: (m) => logs.push(m),
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b);
    const client = new Client({ name: 'test', version: '0' });
    await client.connect(a);
    clients.push(client);

    const r = await client.callTool({ name: 'render_table', arguments: { path: 'post.md', line: 1, caption: 'Numbers' } });
    expect(r.isError).toBeFalsy();
    const result = JSON.stringify(r);
    expect(result).toContain('Bad credentials: Bearer REDACTED');
    for (const text of [result, ...logs, ...filesUnder(ws.dir).map((f) => readFileSync(f).toString('latin1'))]) {
      expect(text).not.toContain(REFRESH);
      expect(text).not.toContain(ACCESS);
    }
  });

  it('the built-in Google client’s secret leaves no trace: sent to Google, but never in files, provenance, logs or tool results', async () => {
    const REFRESH = 'test-refresh-' + 'r'.repeat(20);
    const ACCESS = 'ya29.test-access-' + 'a'.repeat(20);
    const BUILTIN = { clientId: '123456789012-builtin0test.apps.googleusercontent.com', clientSecret: GOOGLE_SECRET };
    // Google echoes the secret back: once from the token endpoint, once from sharing.
    const refused = {
      ...loadRecording('google', 'token-refresh'),
      response: { status: 400, contentType: 'application/json', body: { error: 'invalid_client', error_description: `Unknown client secret ${GOOGLE_SECRET}` } },
    };
    const token = { ...loadRecording('google', 'token-refresh'), response: { status: 200, contentType: 'application/json', body: { access_token: ACCESS, expires_in: 3599, token_type: 'Bearer' } } };
    const echo = {
      ...loadRecording('google', 'permissions-create'),
      response: { status: 401, contentType: 'application/json', body: { error: { message: `Bad client: ${GOOGLE_SECRET}` } } },
    };

    for (const recordings of [[refused], [token, echo]]) {
      const table = '| a | b |\n|---|---|\n| 1 | 2 |\n';
      const ws = await workspace({ article: table });
      const logs: string[] = [];
      const replay = replayHttp([], recordings);
      const server = createServer({
        cwd: ws.dir,
        cacheDir: ws.cacheDir,
        env: {},
        http: replay.http,
        keys: fakeKeys({ DRAFTSMAN_GOOGLE_REFRESH_TOKEN: REFRESH }),
        builtinGoogleClient: BUILTIN,
        render: async () => Buffer.from('png'),
        log: (m) => logs.push(m),
      });
      const [a, b] = InMemoryTransport.createLinkedPair();
      await server.connect(b);
      const client = new Client({ name: 'test', version: '0' });
      await client.connect(a);
      clients.push(client);

      const r = await client.callTool({ name: 'render_table', arguments: { path: 'post.md', line: 1, caption: 'Numbers' } });
      expect(r.isError).toBeFalsy();
      // The secret really went to Google, with the built-in client's ID.
      const sent = Object.fromEntries(new URLSearchParams(replay.requests.find((q) => q.url.includes('oauth2'))!.request.body));
      expect(sent).toMatchObject({ client_id: BUILTIN.clientId, client_secret: GOOGLE_SECRET });

      const result = JSON.stringify(r);
      expect(result).toContain('REDACTED');
      const written = filesUnder(ws.dir);
      expect(written.some((f) => f.endsWith('.provenance.json'))).toBe(true);
      for (const text of [result, ...logs, ...written.map((f) => readFileSync(f).toString('latin1'))]) {
        expect(text).not.toContain(GOOGLE_SECRET);
        expect(text).not.toContain(REFRESH);
        expect(text).not.toContain(ACCESS);
      }
    }
  });

  it('the generated built-in client file is git-ignored and not tracked, so it can sit in a release checkout but never be committed', () => {
    expect(() => execFileSync('git', ['check-ignore', '-q', 'google-client.json'])).not.toThrow();
    expect(execFileSync('git', ['ls-files', 'google-client.json'], { encoding: 'utf8' })).toBe('');
  });

  it('the repo, test recordings included, holds nothing shaped like a key, and none of the real keys on this machine', async () => {
    const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
      .split('\0')
      .filter(Boolean)
      .filter((f) => statSync(f, { throwIfNoEntry: false })?.isFile());
    expect(files.some((f) => f.startsWith('test/fixtures/recordings/'))).toBe(true);

    // Real keys on this machine, if any: checked for, never printed. A key's
    // shape can't be relied on (a real Pixabay key didn't match the shape
    // above), so the exact values are looked for too, from wherever Draftsman
    // itself reads them: environment variables, the OS keychain (every source
    // that needs a key, the Google sign-in and client secret), and the built-in
    // client if one was generated. CI has no keychain; the local pre-commit
    // hook (scripts/pre-commit.sh) runs this test where the keys are.
    const fromEnv = Object.entries(process.env)
      .filter(([name, value]) => /^DRAFTSMAN_[A-Z0-9_]*(KEY|SECRET|TOKEN)$/.test(name) && value)
      .map(([, value]) => value!);
    const keychain = keyLookup({});
    const stored = [
      ...loadSources(process.cwd()).sources.flatMap(({ def }) => {
        if (def.kind !== 'api' || def.auth.type === 'none') return [];
        return takesRegistration(def) ? Object.values(registrationKeys(def)) : 'env' in def.auth ? [{ id: def.id, env: def.auth.env }] : [];
      }),
      { id: 'google', env: 'DRAFTSMAN_GOOGLE_REFRESH_TOKEN' },
      CLIENT_SECRET_KEY,
    ];
    const fromKeychain = (await Promise.all(stored.map((k) => keychain(k)))).flatMap((found) => (found ? [found.key] : []));
    const builtin = builtinClient()?.clientSecret;
    const realKeys = [...fromEnv, ...fromKeychain, ...(builtin ? [builtin] : [])]
      .filter((k) => k.length >= 8)
      .flatMap((k) => [k, encodeURIComponent(k)]);

    const hits: string[] = [];
    for (const file of files) {
      const bytes = readFileSync(file);
      // Binary files (images, video, fonts) are skipped: compressed data can
      // match a key's shape by chance. Same test git uses: a NUL byte early on.
      if (bytes.subarray(0, 8000).includes(0)) continue;
      const text = bytes.toString('latin1');
      if (KEY_SHAPES.some((shape) => shape.test(text))) hits.push(`${file}: something shaped like a key`);
      if (realKeys.some((k) => text.includes(k))) hits.push(`${file}: a real key from this machine`);
    }
    expect(hits).toEqual([]);
  });
});

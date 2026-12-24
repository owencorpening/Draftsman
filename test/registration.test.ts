// Openverse with and without the user's own registration. The 429 is a real
// recorded answer. Everything about registering is played by a stand-in server
// written from Openverse's API description: no real registration is used here,
// and it hasn't been tried against the real service.

import { describe, expect, it } from 'vitest';

import { loadSources } from '../src/config.js';
import { NetworkError, type Http, type HttpResponse } from '../src/http.js';
import { ImageService } from '../src/images.js';
import { fakeKeys, workspace } from './helpers.js';
import { loadRecording, replayHttp, type Recording } from './recordings.js';

const ID = 'test-client-id-0000';
const SECRET = 'test-client-secret-0000 &+';
const REGISTERED = { DRAFTSMAN_OPENVERSE_CLIENT_ID: ID, DRAFTSMAN_OPENVERSE_CLIENT_SECRET: SECRET };
const TOKEN_URL = 'https://api.openverse.org/v1/auth_tokens/token/';

const json = (status: number, body: unknown, headers?: Record<string, string>): HttpResponse => ({
  status,
  contentType: 'application/json',
  body: Buffer.from(JSON.stringify(body)),
  ...(headers ? { headers } : {}),
});

/** Openverse, stood in for: gives out tokens, and answers a search only with none or a current one. */
function fakeOpenverse(o: { expiresIn?: number; tokenAnswer?: () => HttpResponse; searchAnswer?: () => HttpResponse | undefined } = {}) {
  const replay = replayHttp();
  const seen = { tokens: 0, bodies: [] as string[], auth: [] as (string | undefined)[], current: '' };
  const http: Http = async (url, req) => {
    if (url === TOKEN_URL) {
      seen.tokens++;
      expect(req).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      seen.bodies.push(req.body!);
      if (o.tokenAnswer) return o.tokenAnswer();
      seen.current = `test-token-${seen.tokens}`;
      return json(200, { access_token: seen.current, scope: 'read write', expires_in: o.expiresIn ?? 36000, token_type: 'Bearer' });
    }
    if (url.startsWith('https://api.openverse.org/')) {
      const auth = req.headers['Authorization'];
      seen.auth.push(auth);
      if (auth !== undefined && auth !== `Bearer ${seen.current}`) return json(401, { detail: 'Authentication credentials were not provided.' });
      const answer = o.searchAnswer?.();
      if (answer) return answer;
    }
    return replay.http(url, req);
  };
  return { http, seen };
}

async function setup(http: Http, keys: Record<string, string> = {}, sources: object = { pixabay: false, wikimedia: false, openverse: true }) {
  const ws = await workspace({ config: { sources } });
  const loaded = loadSources(ws.dir);
  let now = Date.parse('2026-12-23T12:00:00Z');
  const logs: string[] = [];
  const images = new ImageService({ ...loaded, cwd: ws.dir, http, keys: fakeKeys(keys), cacheDir: ws.cacheDir, log: (m) => logs.push(m), now: () => new Date(now) });
  return { images, logs, advance: (ms: number) => (now += ms) };
}

const HOUR = 60 * 60 * 1000;

describe('Openverse without a registration', () => {
  it('searches, asking only for licenses that allow commercial use and changes, and sends no token', async () => {
    const replay = replayHttp();
    const { images } = await setup(replay.http);
    const res = await images.search('lighthouse', 5);
    expect(res.results).toHaveLength(5);
    expect(replay.requests).toHaveLength(1);
    expect(new URL(replay.requests[0]!.url).searchParams.get('license_type')).toBe('commercial,modification');
    expect(replay.requests[0]!.request.headers).toEqual({});
  });

  it('reports a 429 (recorded) as the daily limit, with how to register, and the other sources still search', async () => {
    const wikimedia = loadRecording('wikimedia', 'search-lighthouse');
    const url = wikimedia.request.url.replace('%20lighthouse', '%20small-town%20water%20tower');
    const { images, logs } = await setup(replayHttp([], [{ ...wikimedia, request: { method: 'GET', url } }, ...shorter(wikimedia)]).http, {}, { pixabay: false, openverse: true });
    const res = await images.search('small-town water tower', 5);
    expect(res.errors).toEqual([
      {
        source: 'openverse',
        message:
          "Openverse's daily limit for searches without a registration (10 a day) is used up. It can be searched again in about 24 hours. " +
          'To search more, add your own free registration (https://api.openverse.org/v1/#tag/auth): send Openverse a name, a description and your email address, ' +
          'keep the client ID and secret it answers with, and click the link it emails you. Then set the DRAFTSMAN_OPENVERSE_CLIENT_ID and ' +
          'DRAFTSMAN_OPENVERSE_CLIENT_SECRET environment variables, or store them in the keychain under service "draftsman", accounts "openverse-client-id" and "openverse-client-secret".',
      },
    ]);
    expect(res.results).toHaveLength(5);
    expect(res.results.every((r) => r.source === 'wikimedia')).toBe(true);
    expect(logs.join('\n')).toContain('search openverse: ');
  });

  it('keeps what the first query found when the limit is reached partway through a search', async () => {
    const lighthouse = loadRecording('openverse', 'search-lighthouse');
    const limit = loadRecording('openverse', 'search-daily-limit');
    const at = (r: Recording, q: string): Recording => ({ ...r, request: { method: 'GET', url: lighthouse.request.url.replace('q=lighthouse', `q=${q}`) } });
    const replay = replayHttp([], [at(lighthouse, 'small-town%20water%20tower'), at(limit, 'small-town%20tower')]);
    const { images } = await setup(replay.http);
    const res = await images.search('small-town water tower', 5);
    expect(res.results).toHaveLength(5);
    expect(res.searched).toEqual([{ source: 'openverse', queries: ['small-town water tower'], used: 'small-town water tower', matched: 0 }]);
    expect(res.errors).toEqual([{ source: 'openverse', message: expect.stringContaining('daily limit') }]);
    expect(replay.requests).toHaveLength(2); // and doesn't go on asking
  });

  it('with half a registration, searches without one and says which half is missing at the limit', async () => {
    const { http, seen } = fakeOpenverse();
    const { images } = await setup(http, { DRAFTSMAN_OPENVERSE_CLIENT_SECRET: SECRET });
    expect((await images.search('lighthouse', 5)).results).toHaveLength(5);
    expect(seen).toMatchObject({ tokens: 0, auth: [undefined] });
    expect((await images.search('small-town water tower', 5)).errors[0]!.message).toMatch(/the client ID is missing\. Set the DRAFTSMAN_OPENVERSE_CLIENT_ID/);
  });
});

/** The Wikimedia recording, served for the shorter phrases of "small-town water tower" too. */
function shorter(r: Recording): Recording[] {
  return ['small-town%20tower', 'water%20tower'].map((q) => ({ ...r, request: { method: 'GET', url: r.request.url.replace('%20lighthouse', `%20${q}`) } }));
}

describe('Openverse with a registration (stand-in server)', () => {
  it('trades the ID and secret for a token once, sends it with each search, and gets a new one when it runs out', async () => {
    const { http, seen } = fakeOpenverse({ expiresIn: 3 * 3600 });
    const { images, advance } = await setup(http, REGISTERED);
    expect((await images.search('lighthouse', 5)).results).toHaveLength(5);
    expect(Object.fromEntries(new URLSearchParams(seen.bodies[0]))).toEqual({ grant_type: 'client_credentials', client_id: ID, client_secret: SECRET });
    expect(seen.auth).toEqual(['Bearer test-token-1']);

    advance(2 * HOUR); // the search cache (1 hour) has run out, the token hasn't
    await images.search('lighthouse', 5);
    expect(seen).toMatchObject({ tokens: 1, auth: ['Bearer test-token-1', 'Bearer test-token-1'] });

    advance(HOUR - 30_000); // within a minute of running out: replaced before it's refused
    // The search cache still holds this one, so move past it as well.
    advance(HOUR);
    await images.search('lighthouse', 5);
    expect(seen.tokens).toBe(2);
    expect(seen.auth.at(-1)).toBe('Bearer test-token-2');
  });

  it('gets a new token when one is refused early, once, then reports it', async () => {
    const { http, seen } = fakeOpenverse();
    const { images, advance } = await setup(http, REGISTERED);
    await images.search('lighthouse', 5);
    seen.current = 'revoked-by-openverse';
    advance(2 * HOUR);
    expect((await images.search('lighthouse', 5)).errors).toEqual([]);
    expect(seen.auth).toEqual(['Bearer test-token-1', 'Bearer test-token-1', 'Bearer test-token-2']);

    const refusing = fakeOpenverse({ searchAnswer: () => json(401, { detail: 'no' }) });
    const second = await setup(refusing.http, REGISTERED);
    expect((await second.images.search('lighthouse', 5)).errors[0]!.message).toMatch(/^Openverse answered 401/);
    expect(refusing.seen.auth).toHaveLength(2);
  });

  it('searches at the same time share one token request', async () => {
    const { http, seen } = fakeOpenverse();
    const { images } = await setup(http, REGISTERED);
    await Promise.all([images.search('lighthouse', 5), images.search('lighthouse', 5)]);
    expect(seen.tokens).toBe(1);
  });

  it('a refused registration says where to look, never what was sent, and the other sources still search', async () => {
    const { http, seen } = fakeOpenverse({ tokenAnswer: () => json(401, { error: 'invalid_client', echoed: `${ID} ${SECRET}` }) });
    const { images, logs } = await setup(http, REGISTERED, { pixabay: false, openverse: true });
    const res = await images.search('lighthouse', 5);
    expect(res.errors).toEqual([{ source: 'openverse', message: expect.stringMatching(/refused your registration \(it answered 401\).*DRAFTSMAN_OPENVERSE_CLIENT_ID/) }]);
    expect(res.results.filter((r) => r.source === 'wikimedia')).toHaveLength(5);
    expect(seen.auth).toEqual([]);
    for (const text of [JSON.stringify(res), ...logs]) for (const s of [ID, SECRET]) expect(text).not.toContain(s);
  });

  it('a token answer that is no use, or none at all, is an error that quotes nothing', async () => {
    const bad = await setup(fakeOpenverse({ tokenAnswer: () => ({ status: 200, contentType: 'text/html', body: Buffer.from('<p>test-token-secret</p>') }) }).http, REGISTERED);
    expect((await bad.images.search('lighthouse', 5)).errors[0]!.message).toBe('Openverse sent no access token for your registration.');
    const down = await setup(
      async () => {
        throw new NetworkError('timed out', 'timeout');
      },
      REGISTERED,
    );
    expect((await down.images.search('lighthouse', 5)).errors[0]!.message).toBe('Signing in to Openverse with your registration failed: timed out.');
  });

  it('a 429 says which limit it is: the registration’s day, a minute, or the lower one until the email is verified', async () => {
    const at = async (headers: Record<string, string>) => {
      const { http } = fakeOpenverse({ searchAnswer: () => json(429, { detail: 'Request was throttled.' }, headers) });
      return (await (await setup(http, REGISTERED)).images.search('lighthouse', 5)).errors[0]!.message;
    };
    const scope = 'oauth2_client_credentials';
    expect(await at({ [`x-ratelimit-limit-${scope}_sustained`]: '10000/day', [`x-ratelimit-available-${scope}_sustained`]: '0', 'retry-after': '7200' })).toBe(
      "Openverse's daily limit for your registration (10000 a day) is used up. It can be searched again in about 2 hours.",
    );
    expect(await at({ [`x-ratelimit-limit-${scope}_burst`]: '100/min', [`x-ratelimit-available-${scope}_burst`]: '0', 'retry-after': '20' })).toBe(
      "Openverse's limit of 100 requests per minute is used up. It can be searched again in about 20 seconds.",
    );
    // The real answer for a search with no registration, here sent to one that isn't verified yet.
    expect(await at(loadRecording('openverse', 'search-daily-limit').response.headers!)).toMatch(/click the link in the email it sent when you registered\.$/);
  });
});

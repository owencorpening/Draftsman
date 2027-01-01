// Opening a Google Doc picked in Google's Picker (#21): the sign-in with the
// Picker switched on, the picked Doc coming back on the redirect, and the
// tools opening it through the Google Docs adapter. Google's answers are the
// ones recorded in the spike (test/fixtures/gdoc/recorded/a-picker-redirect.json
// and b-get.json); the browser is played by a fetch to the loopback address.
// No test reaches Google, and no token, code or client secret is ever printed.

import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it } from 'vitest';

import { adapterFor, FormatError, type GoogleDocument } from '../src/formats/index.js';
import { notPicked, pickedDocs } from '../src/gdoc-adapter.js';
import { authorizationUrl, DOC_TYPE, DOCS_URL, Google, GoogleError, REFRESH_TOKEN_KEY, SCOPE, TOKEN_URL, type BuiltinClient } from '../src/google.js';
import { createServer } from '../src/server.js';
import { inTabs, tabOf } from './fake-docs.js';
import { replayHttp, type Recording } from './recordings.js';
import { tsx } from './commands.js';

const recorded = path.join(import.meta.dirname, 'fixtures', 'gdoc', 'recorded');
const load = <T>(name: string) => JSON.parse(readFileSync(path.join(recorded, `${name}.json`), 'utf8')) as T;

/** What Google sent back in the spike: the redirect's parameters and the shape of the token answer (values redacted). */
const PICKER = load<{ redirectParameters: Record<string, string>; tokenResponse: Record<string, unknown> }>('a-picker-redirect');
/** The Doc picked in the spike, and documents.get's answer for it. */
const PICKED_ID = PICKER.redirectParameters['picked_file_ids']!;
const DOC = load<{ status: number; document: GoogleDocument }>('b-get').document;
const LINK = `https://docs.google.com/document/d/${PICKED_ID}/edit`;

const CLIENT: BuiltinClient = { clientId: '123456789012-test0client.apps.googleusercontent.com', clientSecret: 'test-client-secret' };
const REFRESH = 'test-picker-refresh-token';
const ACCESS = 'test-picker-access-token';
const CODE = 'test-picker-code';

/** The token endpoint's recorded answer, its redacted values replaced with test ones. One answer serves the code exchange and every refresh. */
const tokenAnswer = (): Recording => ({
  recordedAt: '2026-11-30',
  note: 'Token answer to the Picker sign-in, from test/fixtures/gdoc/recorded/a-picker-redirect.json with test values',
  request: { method: 'POST', url: TOKEN_URL },
  response: { status: 200, contentType: 'application/json', body: { ...PICKER.tokenResponse, access_token: ACCESS, refresh_token: REFRESH, token_type: 'Bearer' } },
});

/** documents.get for a Doc: the recorded Doc for the picked one, or Google's error. */
const docsAnswer = (id: string, status = 200, message = '', doc: GoogleDocument = inTabs(DOC)): Recording => ({
  recordedAt: '2026-11-30',
  note: status === 200 ? 'documents.get for the picked Doc: test/fixtures/gdoc/recorded/b-get.json, put in a tab as includeTabsContent gives it' : `documents.get refused (${status}), in Google's error shape`,
  request: { method: 'GET', url: `${DOCS_URL}/${id}?includeTabsContent=true` },
  response: { status, contentType: 'application/json', body: status === 200 ? doc : { error: { code: status, message, status: status === 404 ? 'NOT_FOUND' : 'PERMISSION_DENIED' } } },
});

/**
 * Plays the browser: follows the consent page to the loopback address with
 * the parameters Google sent in the spike, this sign-in's state, and a test
 * code. `picked` replaces the picked Doc's ID ('' for none).
 */
function browser(picked = PICKED_ID, delayMs = 0) {
  const opened: string[] = [];
  const open = (url: string) => {
    opened.push(url);
    if (delayMs) return void setTimeout(() => answer(url), delayMs);
    answer(url);
  };
  const answer = (url: string) => {
    const u = new URL(url);
    const back = new URL(u.searchParams.get('redirect_uri')!);
    back.search = new URLSearchParams({ ...PICKER.redirectParameters, state: u.searchParams.get('state')!, code: CODE, picked_file_ids: picked }).toString();
    void fetch(back).catch(() => undefined);
  };
  return { open, opened };
}

/** A keychain in memory: what the sign-in stores is what the next lookup finds. */
function keychain(start?: string) {
  let token = start;
  return {
    keys: async ({ id }: { id: string; env: string }) => (id === REFRESH_TOKEN_KEY.id && token ? { key: token, from: 'keychain' as const } : undefined),
    store: async (t: string) => void (token = t),
    stored: () => token,
  };
}

describe('the Picker sign-in', () => {
  it('is the usual sign-in address plus trigger_onepick=true, offering only Docs, with prompt=consent and drive.file alone', () => {
    const u = new URL(authorizationUrl({ clientId: CLIENT.clientId, redirectUri: 'http://127.0.0.1:5000', challenge: 'c', state: 's', pick: true }));
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ trigger_onepick: 'true', mimetypes: DOC_TYPE, prompt: 'consent', scope: SCOPE, access_type: 'offline' });
    const plain = new URL(authorizationUrl({ clientId: CLIENT.clientId, redirectUri: 'http://127.0.0.1:5000', challenge: 'c', state: 's' }));
    expect(plain.searchParams.has('trigger_onepick')).toBe(false);
  });

  it('returns the picked Doc’s link and title, and stores the new refresh token as a sign-in does', async () => {
    const replay = replayHttp([], [tokenAnswer(), docsAnswer(PICKED_ID)]);
    const k = keychain();
    const b = browser();
    const google = new Google({ http: replay.http, keys: k.keys, client: { id: CLIENT.clientId, from: 'builtin', secret: CLIENT.clientSecret } });

    const doc = await google.pickDoc({ store: k.store, open: b.open });

    expect(doc).toEqual({ documentId: PICKED_ID, link: LINK, title: 'Draftsman spike' });
    expect(k.stored()).toBe(REFRESH);
    expect(new URL(b.opened[0]!).searchParams.get('trigger_onepick')).toBe('true');
    // The code went to the token endpoint, and the Doc was read with the new sign-in's access token.
    expect(Object.fromEntries(new URLSearchParams(replay.requests[0]!.request.body))).toMatchObject({ code: CODE, grant_type: 'authorization_code' });
    expect(replay.requests.at(-1)!.request.headers?.['Authorization']).toBe(`Bearer ${ACCESS}`);
  });

  it('gives each tab’s own link for a Doc with more than one', async () => {
    const pick = async (...ids: string[]) => {
      const k = keychain();
      const doc = inTabs(DOC, [tabOf(ids[0]!, 'Notes', DOC, [tabOf(ids[1]!, 'Draft', DOC)])]);
      const google = new Google({ http: replayHttp([], [tokenAnswer(), docsAnswer(PICKED_ID, 200, '', doc)]).http, keys: k.keys, client: { id: CLIENT.clientId, from: 'builtin', secret: CLIENT.clientSecret } });
      return google.pickDoc({ store: k.store, open: browser().open });
    };
    expect(await pick('t.0', 't.abc')).toMatchObject({ link: LINK, tabs: [{ title: 'Notes', link: LINK }, { title: 'Draft', link: `${LINK}?tab=t.abc` }] });
    // The tab it was made with is gone, so the plain link would name none.
    expect(await pick('t.x', 't.abc')).toMatchObject({ link: `${LINK}?tab=t.x`, tabs: [{ link: `${LINK}?tab=t.x` }, { link: `${LINK}?tab=t.abc` }] });
  });

  it('says to pick again when the user picked nothing', async () => {
    const k = keychain();
    const google = new Google({ http: replayHttp([], [tokenAnswer()]).http, keys: k.keys, client: { id: CLIENT.clientId, from: 'builtin', secret: CLIENT.clientSecret } });
    await expect(google.pickDoc({ store: k.store, open: browser('').open })).rejects.toThrow(/No Google Doc was picked/);
  });

  it('says Google isn’t set up when there’s no client', async () => {
    const google = new Google({ http: replayHttp().http, keys: keychain().keys, client: undefined });
    await expect(google.pickDoc({ store: async () => undefined, open: () => undefined })).rejects.toThrow(/Google isn’t set up/);
  });
});

describe('opening a Doc', () => {
  const signedIn = (http: Recording[]) => new Google({ http: replayHttp([], [tokenAnswer(), ...http]).http, keys: keychain(REFRESH).keys, client: { id: CLIENT.clientId, from: 'builtin', secret: CLIENT.clientSecret } });

  it('adapterFor hands a Doc link to the Google Docs adapter it is given, and refuses one without it', () => {
    const docs = { kind: 'gdoc' as const, handles: (t: string) => t === LINK, read: async () => undefined as never, write: async () => undefined as never };
    expect(adapterFor(LINK, docs)).toBe(docs);
    expect(() => adapterFor(LINK)).toThrow(/looks like a Google Doc/);
  });

  it('reads a picked Doc', async () => {
    const doc = await pickedDocs(signedIn([docsAnswer(PICKED_ID)])).get(PICKED_ID);
    expect(doc.title).toBe('Draftsman spike');
  });

  it.each([
    [404, 'Requested entity was not found.'],
    [403, 'The caller does not have permission'],
  ])('a Doc that wasn’t picked (Google answers %i) says to pick it with pick_google_doc first', async (status, message) => {
    const other = '1OtherDocNotPickedXXXXXXXXXXXXXXXXXXXXXXXXX';
    const read = pickedDocs(signedIn([docsAnswer(other, status, message)])).get(other);
    await expect(read).rejects.toBeInstanceOf(FormatError);
    await expect(read).rejects.toThrow(notPicked(other));
  });

  it('a 403 because the Docs API is switched off passes Google’s own message, not “pick it”', async () => {
    const off = 'Google Docs API has not been used in project 123 before or it is disabled.';
    await expect(pickedDocs(signedIn([docsAnswer(PICKED_ID, 403, off)])).get(PICKED_ID)).rejects.toThrow(/has not been used in project/);
  });

  it('not signed in gets the existing sign-in message, before any call to Google', async () => {
    const replay = replayHttp();
    const google = new Google({ http: replay.http, keys: keychain().keys, client: { id: CLIENT.clientId, from: 'builtin', secret: CLIENT.clientSecret } });
    await expect(pickedDocs(google).get(PICKED_ID)).rejects.toThrow(/Not signed in to Google\. Run `npx draftsman google-sign-in`/);
    expect(replay.requests).toEqual([]);
  });

  it('a Google error is still a GoogleError underneath, with its status', async () => {
    await expect(signedIn([docsAnswer(PICKED_ID, 404, 'gone')]).docs().get(PICKED_ID)).rejects.toMatchObject({ status: 404 });
    expect(new GoogleError('x', 403).status).toBe(403);
  });
});

describe('pick_google_doc, through the server', () => {
  const clients: Client[] = [];
  afterEach(async () => {
    await Promise.all(clients.splice(0).map((c) => c.close()));
  });

  async function connect(http: Recording[], k = keychain(), b = browser(), wait: { callWaitMs?: number; progressMs?: number } = {}) {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const logged: string[] = [];
    await createServer({
      cwd: await mkdtemp(path.join(tmpdir(), 'draftsman-picker-')),
      cacheDir: await mkdtemp(path.join(tmpdir(), 'draftsman-cache-')),
      http: replayHttp([], [tokenAnswer(), ...http]).http,
      keys: k.keys,
      env: {},
      builtinGoogleClient: CLIENT,
      googleSignIn: { open: b.open, store: k.store, ...wait },
      log: (m) => logged.push(m),
    }).connect(serverSide);
    const client = new Client({ name: 'test', version: '0.0.0' });
    await client.connect(clientSide);
    clients.push(client);
    return { client, logged, k };
  }

  const text = (r: unknown) => (r as { content: { text: string }[] }).content.map((c) => c.text).join('\n');

  it('returns the picked Doc’s link and title, and the other tools open that link', async () => {
    const { client, logged, k } = await connect([docsAnswer(PICKED_ID)]);
    const picked = await client.callTool({ name: 'pick_google_doc', arguments: {} });
    expect(picked.isError).toBeFalsy();
    expect(picked.structuredContent).toEqual({ status: 'picked', documentId: PICKED_ID, link: LINK, title: 'Draftsman spike' });
    expect(k.stored()).toBe(REFRESH);

    const slots = await client.callTool({ name: 'find_slots', arguments: { path: LINK } });
    expect(slots.isError).toBeFalsy();
    expect(slots.structuredContent).toMatchObject({ path: LINK, slots: [] });

    // No token, code or client secret in any result or log line.
    const everything = [text(picked), text(slots), ...logged].join('\n');
    for (const secret of [REFRESH, ACCESS, CODE, CLIENT.clientSecret]) expect(everything).not.toContain(secret);
  });

  it('a Doc link that wasn’t picked is a tool error saying to use pick_google_doc', async () => {
    const other = '1OtherDocNotPickedXXXXXXXXXXXXXXXXXXXXXXXXX';
    const { client } = await connect([docsAnswer(other, 404, 'Requested entity was not found.')], keychain(REFRESH));
    const r = await client.callTool({ name: 'find_slots', arguments: { path: `https://docs.google.com/document/d/${other}/edit` } });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/pick it with pick_google_doc first/i);
  });

  it('a slow pick answers "waiting", sends progress, and the next call finishes it on the same browser window', async () => {
    const b = browser(PICKED_ID, 300);
    const { client } = await connect([docsAnswer(PICKED_ID)], keychain(), b, { callWaitMs: 100, progressMs: 20 });
    const progress: unknown[] = [];
    const first = await client.callTool({ name: 'pick_google_doc', arguments: {} }, { onprogress: (p) => void progress.push(p) });
    expect(first.isError).toBeFalsy();
    expect(first.structuredContent).toMatchObject({ status: 'waiting' });
    expect(progress.length).toBeGreaterThan(0);

    let again = await client.callTool({ name: 'pick_google_doc', arguments: {} });
    while ((again.structuredContent as { status: string }).status === 'waiting') again = await client.callTool({ name: 'pick_google_doc', arguments: {} });
    expect(again.structuredContent).toEqual({ status: 'picked', documentId: PICKED_ID, link: LINK, title: 'Draftsman spike' });
    expect(b.opened).toHaveLength(1);
  });

  it('a pick that finished between calls is returned by the next call, and the one after starts a new pick', async () => {
    const b = browser(PICKED_ID, 150);
    const { client } = await connect([docsAnswer(PICKED_ID), docsAnswer(PICKED_ID)], keychain(), b, { callWaitMs: 50 });
    const first = await client.callTool({ name: 'pick_google_doc', arguments: {} });
    expect(first.structuredContent).toMatchObject({ status: 'waiting' });
    await new Promise((r) => setTimeout(r, 400));
    const second = await client.callTool({ name: 'pick_google_doc', arguments: {} });
    expect(second.structuredContent).toMatchObject({ status: 'picked', documentId: PICKED_ID });
    expect(b.opened).toHaveLength(1);
    await client.callTool({ name: 'pick_google_doc', arguments: {} });
    expect(b.opened).toHaveLength(2);
  });

  it('a pick with nothing picked is a tool error, not a crash', async () => {
    const { client } = await connect([], keychain(), browser(''));
    const r = await client.callTool({ name: 'pick_google_doc', arguments: {} });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/No Google Doc was picked/);
  });
});

describe('draftsman google-sign-in', () => {
  it('takes only --pick', { timeout: 60_000 }, async () => {
    const out = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
      execFile(...tsx('src/server.ts', 'google-sign-in', '--choose'), { env: { ...process.env, DRAFTSMAN_GOOGLE_CLIENT_ID: '' } }, (e, _stdout, stderr) =>
        resolve({ code: e ? ((e as { code?: number }).code ?? 1) : 0, stderr }),
      );
    });
    expect(out.code).toBe(1);
    expect(out.stderr).toMatch(/takes only --pick, not --choose/);
  });
});

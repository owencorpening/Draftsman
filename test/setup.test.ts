// list_setup: which sources, styles and Google sign-in are set up and ready, from local
// checks only, and never a key or any part of one.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it } from 'vitest';

import { howToAddKey, keepThem, keyLookup, type KeyLookup } from '../src/keys.js';
import { createServer } from '../src/server.js';
import { PRESETS_DIR } from '../src/imagelib/index.js';
import type { Setup, SourceSetup } from '../src/setup.js';
import { STYLES_DIR } from '../src/styles.js';
import { fakeKeys, workspace } from './helpers.js';

// Assembled here, as in no-keys.test.ts, so this file never holds one whole.
const ENV_KEY = ['kQ7vXz2p', 'Lm9TbW4rYc8NhJ3dFg6SaE1u'].join('');
const KEYCHAIN_KEY = ['Hw5Rt8Ub', 'Ne2Kc4Pq9Zj7Va3Xm6Ld1Gy0'].join('');
const REFRESH_TOKEN = ['1//0gTest', 'Rf7Tk2Wq9Bn4Xs6Lp3Mv8Hd5Jc1Zy'].join('');
const CLIENT_ID = '123456789012-test0client.apps.googleusercontent.com';

/** The Linux keychain, stood in for: answers for these accounts only. */
const keychain = (env: NodeJS.ProcessEnv, accounts: Record<string, string>): KeyLookup =>
  keyLookup(env, async (_cmd, args) => accounts[args.at(-1)!], 'linux');

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.close()));
});

/** No network: any HTTP call fails the test. */
const noHttp = async () => {
  throw new Error('list_setup made a network call');
};

async function listSetup(ws: { dir: string; cacheDir: string }, keys: KeyLookup) {
  const server = createServer({ cwd: ws.dir, cacheDir: ws.cacheDir, env: {}, http: noHttp, keys, log: () => {}, builtinGoogleClient: null });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(a);
  clients.push(client);
  return async () => {
    const r = await client.callTool({ name: 'list_setup', arguments: {} });
    expect(r.isError).toBeFalsy();
    const text = (r.content as { type: string; text: string }[])[0]!.text;
    return { text, setup: r.structuredContent as Omit<Setup, 'summary'>, raw: JSON.stringify(r) };
  };
}

const source = (setup: Omit<Setup, 'summary'>, id: string): SourceSetup => setup.sources.find((s) => s.id === id)!;

/** A valid style of the user's own, using the shipped fonts. */
const myStyle = (id = 'mine') =>
  JSON.stringify({
    id,
    name: 'My style',
    fonts: { text: { family: 'Mine', faces: [{ file: path.join(STYLES_DIR, 'fonts', 'DejaVuSans.ttf') }] } },
    colors: { background: '#ffffff', text: '#111111', muted: '#555555', headerBackground: '#eeeeee', headerText: '#222222', rule: '#dddddd', strongRule: '#333333' },
    table: { fontSize: 15, headerFontSize: 13, uppercaseHeader: false, padding: 24, maxWidth: 1100 },
  });

describe('list_setup', () => {
  it('a key present: the source is ready, and says where the key was found', async () => {
    const ws = await workspace({ config: { sources: { pexels: true } } });
    // Pixabay's key from the environment, Pexels' from the (stand-in) Linux keychain.
    const keys = keychain({ DRAFTSMAN_PIXABAY_KEY: ENV_KEY }, { pexels: KEYCHAIN_KEY });
    const { setup, text } = await (await listSetup(ws, keys))();
    expect(source(setup, 'pixabay')).toEqual({ id: 'pixabay', name: 'Pixabay', kind: 'api', added: false, enabled: true, needsKey: true, keyFound: true, keyFrom: 'env', status: 'ready' });
    expect(source(setup, 'pexels')).toMatchObject({ enabled: true, keyFound: true, keyFrom: 'keychain', status: 'ready' });
    expect(text).toContain('- Pixabay (pixabay): on, key found (environment variable), ready');
    expect(text).toContain('- Pexels (pexels): on, key found (keychain), ready');
  });

  it('a key missing: the enabled source needs a key, with how to add one', async () => {
    const ws = await workspace({ config: { sources: { wikimedia: false } } });
    const { setup, text } = await (await listSetup(ws, fakeKeys({})))();
    const fix = howToAddKey({ id: 'pixabay', name: 'Pixabay', env: 'DRAFTSMAN_PIXABAY_KEY', getKeyUrl: 'https://pixabay.com/api/docs/' });
    expect(source(setup, 'pixabay')).toMatchObject({ enabled: true, needsKey: true, keyFound: false, status: 'needs a key', fix });
    expect(source(setup, 'pixabay').keyFrom).toBeUndefined();
    expect(text).toContain(`- Pixabay (pixabay): on, needs a key. ${fix}`);
    expect(text).toContain('No source is ready');
  });

  it('a source off: reported off, with no fix, whether or not it has a key', async () => {
    const ws = await workspace({ config: { sources: { pixabay: false } } });
    const { setup, text } = await (await listSetup(ws, fakeKeys({})))();
    expect(source(setup, 'pixabay')).toMatchObject({ enabled: false, keyFound: false, status: 'off' });
    expect(source(setup, 'pixabay').fix).toBeUndefined();
    expect(source(setup, 'pexels')).toMatchObject({ enabled: false, status: 'off' }); // off by default
    expect(source(setup, 'openverse')).toMatchObject({ enabled: false, status: 'off' });
    expect(source(setup, 'openverse').fix).toBeUndefined();
    expect(source(setup, 'wikimedia')).toMatchObject({ enabled: true, needsKey: false, keyFound: null, status: 'ready' }); // on by default
    expect(text).toContain('- Pixabay (pixabay): off; no key');
    expect(text).toContain('- Openverse (openverse): off; no registration');
    expect(text).toContain('- Wikimedia Commons (wikimedia): on, no key needed, ready');
    expect(text).not.toContain('No source is ready');
  });

  it('Openverse with no registration is limited, with how to add one; with half of one, says which half is missing; with both, ready', async () => {
    const ws = await workspace({ config: { sources: { openverse: true, wikimedia: false, pixabay: false } } });
    const none = await (await listSetup(ws, keychain({}, {})))();
    expect(source(none.setup, 'openverse')).toMatchObject({ enabled: true, needsKey: false, keyFound: false, status: 'limited' });
    const fix = source(none.setup, 'openverse').fix!;
    expect(fix).toContain('Without a registration, Openverse allows a few searches a day.');
    expect(fix).toContain('https://api.openverse.org/v1/#tag/auth');
    expect(fix).toContain('DRAFTSMAN_OPENVERSE_CLIENT_ID and DRAFTSMAN_OPENVERSE_CLIENT_SECRET');
    expect(fix).toContain(keepThem(['openverse-client-id', 'openverse-client-secret']));
    expect(none.text).toContain(`- Openverse (openverse): on, limited. ${fix}`);
    expect(none.text).not.toContain('No source is ready'); // limited still searches

    const half = await (await listSetup(ws, keychain({ DRAFTSMAN_OPENVERSE_CLIENT_ID: ENV_KEY }, {})))();
    expect(source(half.setup, 'openverse')).toMatchObject({ keyFound: false, status: 'limited', fix: expect.stringContaining('the client secret is missing') });

    const both = await (await listSetup(ws, keychain({ DRAFTSMAN_OPENVERSE_CLIENT_ID: ENV_KEY }, { 'openverse-client-secret': KEYCHAIN_KEY })))();
    expect(source(both.setup, 'openverse')).toEqual({ id: 'openverse', name: 'Openverse', kind: 'api', added: false, enabled: true, needsKey: false, keyFound: true, keyFrom: 'keychain', status: 'ready' });
    expect(both.text).toContain('- Openverse (openverse): on, registration found (keychain), ready');
    for (const r of [half.raw, both.raw]) for (const key of [ENV_KEY, KEYCHAIN_KEY]) expect(r).not.toContain(key);
  });

  it('a local folder: needs one set, then the folder must exist; a source the user added is marked as theirs', async () => {
    const own = { ...JSON.parse(await readFile(path.join(PRESETS_DIR, 'wikimedia.json'), 'utf8')), $schema: undefined, id: 'my-library', name: 'My library', enabledByDefault: true };
    const ws = await workspace({
      config: { sources: { local: { folder: 'pictures' } }, extraSources: ['my-library.json'] },
      files: { 'my-library.json': JSON.stringify(own) },
    });
    const run = await listSetup(ws, fakeKeys({}));
    const first = await run();
    expect(source(first.setup, 'local')).toMatchObject({ enabled: true, added: false, status: 'folder not found', folder: path.join(ws.dir, 'pictures') });
    expect(source(first.setup, 'my-library')).toMatchObject({ added: true, enabled: true, status: 'ready' });
    expect(first.text).toContain('- My library (my-library, yours): on, no key needed, ready');
    await mkdir(path.join(ws.dir, 'pictures'));
    expect(source((await run()).setup, 'local')).toMatchObject({ status: 'ready' });

    const unset = await workspace({ config: { sources: { local: true } } });
    expect(source((await (await listSetup(unset, fakeKeys({})))()).setup, 'local')).toMatchObject({ status: 'needs a folder', fix: expect.stringContaining('"local": { "folder"') });
  });

  it('styles: the active one, the shipped ones and the user’s own, and a style file that fails to parse', async () => {
    const ws = await workspace({ config: { style: 'my-style.json' }, files: { 'my-style.json': myStyle() } });
    const run = await listSetup(ws, fakeKeys({}));
    const first = (await run()).setup;
    expect(first.styles.active).toEqual({ id: 'mine', name: 'My style', file: path.join(ws.dir, 'my-style.json') });
    expect(first.styles.available.map((s) => [s.id, s.shipped, s.active])).toEqual([
      ['default', true, false],
      ['sample-brand', true, false],
      ['mine', false, true],
    ]);

    // The user breaks their style file while Draftsman runs.
    await writeFile(path.join(ws.dir, 'my-style.json'), '{ "id": "mine", ');
    const { setup, text } = await run();
    const mine = setup.styles.available.find((s) => !s.shipped)!;
    expect(mine).toMatchObject({ id: null, name: null, active: true, error: expect.stringContaining('is not valid JSON') });
    expect(setup.styles.active.id).toBe('mine'); // still rendering with the copy loaded at startup
    expect(text).toContain('my-style.json (yours, ');
    expect(text).toContain('fails to parse');
    expect(text).toContain('restart Draftsman');

    // A file that is JSON but not a style names the field.
    await writeFile(path.join(ws.dir, 'my-style.json'), JSON.stringify({ ...JSON.parse(myStyle()), colors: { background: 'red' } }));
    expect((await run()).setup.styles.available.find((s) => !s.shipped)!.error).toMatch(/colors\.background: .*hex color/);
  });

  it('Google signed in: a refresh token in the keychain, and nothing asked of Google', async () => {
    const ws = await workspace({ config: { google: { clientId: CLIENT_ID } } });
    const { setup, text } = await (await listSetup(ws, keychain({}, { google: REFRESH_TOKEN })))();
    expect(setup.google).toEqual({ clientSetUp: true, signedIn: true, tokenFrom: 'keychain', status: 'signed in' });
    expect(text).toContain('Google: signed in (token in the keychain); tables get a Google Sheet link.');
  });

  it('Google not signed in: tables get no Sheet link, and the sign-in command', async () => {
    const ws = await workspace({ config: { google: { clientId: CLIENT_ID } } });
    const { setup, text } = await (await listSetup(ws, keychain({}, {})))();
    const fix = 'Tables will be placed as images with no Google Sheet link. Run `npx draftsman google-sign-in` in a terminal once.';
    expect(setup.google).toEqual({ clientSetUp: true, signedIn: false, status: 'not signed in', fix });
    expect(text).toContain(`Google: not signed in. ${fix}`);

    // A client ID that isn't shaped like one counts as no client, and says what's wrong (#29).
    const typo = await (await listSetup(await workspace({ config: { google: { clientId: 'oops' } } }), keychain({}, {})))();
    expect(typo.setup.google).toMatchObject({ clientSetUp: false, status: 'not set up', fix: expect.stringContaining("The Google client ID in google.clientId in .draftsman/config.json isn't shaped like one") });

    // A copy with no Google client at all says so instead.
    const none = await (await listSetup(await workspace(), keychain({}, {})))();
    expect(none.setup.google).toMatchObject({ clientSetUp: false, signedIn: false, status: 'not set up', fix: expect.stringContaining('no built-in Google client') });
  });

  it('no key or Google token, nor any part of one, appears in the summary or the structured result', async () => {
    const ws = await workspace({ config: { sources: { pexels: true }, google: { clientId: CLIENT_ID } } });
    const keys = keychain({ DRAFTSMAN_PIXABAY_KEY: ENV_KEY }, { pexels: KEYCHAIN_KEY, google: REFRESH_TOKEN });
    const { raw, setup } = await (await listSetup(ws, keys))();
    expect(source(setup, 'pixabay').keyFound).toBe(true);
    expect(source(setup, 'pexels').keyFound).toBe(true);
    expect(setup.google.signedIn).toBe(true);
    for (const key of [ENV_KEY, KEYCHAIN_KEY, REFRESH_TOKEN]) {
      for (let i = 0; i + 6 <= key.length; i++) expect(raw, `part of a key at ${i}`).not.toContain(key.slice(i, i + 6));
    }
  });
});

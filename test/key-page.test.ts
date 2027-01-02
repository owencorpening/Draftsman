// The page that gives a buyer their pack key (key-page/, docs/pack-sales.md):
// what it signs and for whom, and that one order never gets two sets of keys.
// Stripe is a stand-in; the order log is SQLite, as D1 is.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { handle, type Database, type Env } from '../key-page/worker.js';
import { checkPackKey, newPackKeyPair, PACK_PRODUCT } from '../src/pack-license.js';

const MIGRATION = path.join(import.meta.dirname, '../key-page/migrations/0001_orders.sql');
const ID = `cs_test_a1${'B2c3'.repeat(14)}`; // 66 characters, as Stripe's are
const ORDER = 'pi_3TestOrder0001';

function d1(db: DatabaseSync): Database {
  const statement = (sql: string, values: unknown[] = []) => ({
    bind: (...v: unknown[]) => statement(sql, v),
    first: async <T>() => (db.prepare(sql).get(...(values as string[])) as T | undefined) ?? null,
    all: () => db.prepare(sql).all(...(values as string[])),
  });
  return { prepare: (sql) => statement(sql), batch: async <T>(list: unknown[]) => (list as ReturnType<typeof statement>[]).map((s) => ({ results: s.all() as T[] })) };
}

const item = (product: string, quantity = 1) => ({ quantity, price: { product } });
const session = (over: object = {}) => ({ livemode: false, payment_status: 'paid', payment_intent: ORDER, line_items: { has_more: false, data: [item('prod_one')] }, ...over });

let env: Env;
let db: DatabaseSync;
let publicKey: JsonWebKey;
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  const pair = await newPackKeyPair();
  publicKey = pair.publicKey;
  db = new DatabaseSync(':memory:');
  db.exec(await readFile(MIGRATION, 'utf8'));
  env = { DB: d1(db), PACK_PRIVATE_KEY: JSON.stringify(pair.privateKey), STRIPE_KEY: 'rk_test_not_real', STRIPE_MODE: 'test', PRODUCT_ONE: 'prod_one', PRODUCT_TEN: 'prod_ten', TEST_PUBLIC_KEY: JSON.stringify(publicKey) };
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const stripe = (body: object, status = 200) => vi.fn(async (_url: unknown, _init?: RequestInit) => Response.json(body, { status }));
const open = (ask: ReturnType<typeof stripe>, { query = `?session_id=${ID}`, today = '2027-01-12' } = {}) => handle(new Request(`https://keys.example/${query}`), env, ask as unknown as typeof fetch, today);
const keysIn = (page: string) => [...page.matchAll(/<textarea[^>]*>([^<]+)</g)].map((m) => m[1]!);
const orders = () => Number(db.prepare('SELECT count(*) AS n FROM orders').get()!['n']);

describe('the key page', () => {
  it('shows one key for a paid one-seat order, and the panel accepts it', async () => {
    const ask = stripe(session());
    const r = await open(ask);
    expect(r.status).toBe(200);
    const keys = keysIn(await r.text());
    expect(keys).toHaveLength(1);
    expect(await checkPackKey(keys[0]!, publicKey)).toEqual({ ok: true, license: { product: PACK_PRODUCT, id: ORDER, seats: 1, issued: '2027-01-12' } });
    expect(ask.mock.calls[0]![0]).toBe(`https://api.stripe.com/v1/checkout/sessions/${ID}?expand[]=line_items`);
  });

  it('shows ten different one-seat keys for the ten-seat product', async () => {
    const keys = keysIn(await (await open(stripe(session({ line_items: { has_more: false, data: [item('prod_ten')] } })))).text());
    const checks = await Promise.all(keys.map((k) => checkPackKey(k, publicKey)));
    expect(checks.map((c) => c.ok && [c.license.id, c.license.seats])).toEqual(Array.from({ length: 10 }, (_, i) => [`${ORDER}-${i + 1}`, 1]));
    expect(new Set(keys).size).toBe(10);
  });

  it('gives a key for each one bought', async () => {
    expect(keysIn(await (await open(stripe(session({ line_items: { has_more: false, data: [item('prod_one', 3)] } })))).text())).toHaveLength(3);
  });

  it('shows the same key on a reload, without asking Stripe again', async () => {
    const first = keysIn(await (await open(stripe(session()))).text());
    const ask = stripe({}, 500);
    expect(keysIn(await (await open(ask, { today: '2027-02-01' })).text())).toEqual(first);
    expect(ask).not.toHaveBeenCalled();
    expect(orders()).toBe(1);
  });

  it('gives one order one key when the page is loaded several times at once', async () => {
    const pages = await Promise.all(Array.from({ length: 5 }, async () => keysIn(await (await open(stripe(session()))).text())));
    expect(new Set(pages.flat()).size).toBe(1);
    expect(orders()).toBe(1);
  });

  it.each([
    ['not paid', session({ payment_status: 'unpaid' }), 402],
    ['free with a coupon', session({ payment_status: 'no_payment_required', payment_intent: null }), 402],
    ['for another product', session({ line_items: { has_more: false, data: [item('prod_other')] } }), 404],
    ['for the pack and another product', session({ line_items: { has_more: false, data: [item('prod_one'), item('prod_other')] } }), 404],
    ['empty', session({ line_items: { has_more: false, data: [] } }), 404],
    ['too big', session({ line_items: { has_more: false, data: [item('prod_ten', 11)] } }), 404],
    ['from live mode, on the test page', session({ livemode: true }), 404],
  ])('gives no key for an order that is %s', async (_what, body, status) => {
    const r = await open(stripe(body));
    expect(r.status).toBe(status);
    expect(await r.text()).not.toContain('DMPACK1');
    expect(orders()).toBe(0);
  });

  it('gives no key for an unset product id', async () => {
    env.PRODUCT_TEN = '';
    expect((await open(stripe(session({ line_items: { has_more: false, data: [item('')] } })))).status).toBe(404);
  });

  it('gives the key later, once a slow payment goes through', async () => {
    expect((await open(stripe(session({ payment_status: 'unpaid' })))).status).toBe(402);
    expect((await open(stripe(session()))).status).toBe(200);
  });

  it('refuses a live page’s test orders', async () => {
    env.STRIPE_MODE = 'live';
    expect((await open(stripe(session()))).status).toBe(404);
  });

  it('shows no key when the signing key isn’t the one the panel checks with, and logs no order', async () => {
    env.PACK_PRIVATE_KEY = JSON.stringify((await newPackKeyPair()).privateKey);
    const r = await open(stripe(session()));
    expect(r.status).toBe(500);
    expect(await r.text()).not.toContain('DMPACK1');
    expect(orders()).toBe(0);
  });

  it('asks Stripe nothing when the address has no session id, or a bad one', async () => {
    const ask = stripe(session());
    for (const query of ['', '?session_id=', '?session_id=cs_test_../../charges', '?session_id=%3Cscript%3E']) expect((await open(ask, { query })).status).toBe(400);
    expect(ask).not.toHaveBeenCalled();
  });

  it('says so when Stripe doesn’t know the order or can’t answer', async () => {
    expect((await open(stripe({}, 404))).status).toBe(404);
    expect((await open(stripe({}, 401))).status).toBe(502);
  });

  it('never puts a secret, an id or a key in the log or on an error page', async () => {
    env.PACK_PRIVATE_KEY = 'private-words-not-json';
    const r = await open(stripe(session()));
    const seen = (await r.text()) + JSON.stringify(errors.mock.calls);
    expect(r.status).toBe(500);
    for (const secret of ['private-words', env.STRIPE_KEY, ID, ORDER]) expect(seen).not.toContain(secret);
  });

  it('tells the browser not to keep the page or pass its address on', async () => {
    const r = await open(stripe(session()));
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');
    expect(r.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('takes only GET and HEAD', async () => {
    expect((await handle(new Request('https://keys.example/', { method: 'POST' }), env)).status).toBe(405);
  });
});

// A stand-in for the shop behind the key page: Stripe's answers, and the order
// log in SQLite, as D1 is. Every order and key here is made up.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import type { Database, Env } from '../key-page/worker.js';
import { newPackKeyPair } from '../src/pack-license.js';

export const ID = `cs_test_a1${'B2c3'.repeat(14)}`; // 66 characters, as Stripe's are
/** As long as Stripe's. */
export const ORDER = 'pi_3TestOrder0001AbCdEfGhIj';

function d1(db: DatabaseSync): Database {
  const statement = (sql: string, values: unknown[] = []) => ({
    bind: (...v: unknown[]) => statement(sql, v),
    first: async <T>() => (db.prepare(sql).get(...(values as string[])) as T | undefined) ?? null,
    all: () => db.prepare(sql).all(...(values as string[])),
  });
  return { prepare: (sql) => statement(sql), batch: async <T>(list: unknown[]) => (list as ReturnType<typeof statement>[]).map((s) => ({ results: s.all() as T[] })) };
}

export const item = (product: string, quantity = 1) => ({ quantity, price: { product } });
export const session = (over: object = {}) => ({ livemode: false, payment_status: 'paid', payment_intent: ORDER, line_items: { has_more: false, data: [item('prod_one')] }, ...over });

/** A new shop: an empty order log and a signing pair of its own. */
export async function newShop(): Promise<{ env: Env; db: DatabaseSync; publicKey: JsonWebKey }> {
  const { privateKey, publicKey } = await newPackKeyPair();
  const db = new DatabaseSync(':memory:');
  db.exec(await readFile(path.join(import.meta.dirname, '../key-page/migrations/0001_orders.sql'), 'utf8'));
  const env = { DB: d1(db), PACK_PRIVATE_KEY: JSON.stringify(privateKey), STRIPE_KEY: 'rk_test_not_real', STRIPE_MODE: 'test', PRODUCT_ONE: 'prod_one', PRODUCT_TEN: 'prod_ten', TEST_PUBLIC_KEY: JSON.stringify(publicKey) };
  return { env, db, publicKey };
}

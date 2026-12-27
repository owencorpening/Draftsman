// The Accessibility and Brand Pack's license key (panels spec, job 12): a
// signed key checked in the panel with no server. Good, tampered and
// wrong-product keys; and what the Word panel offers with and without one.

import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { buyerMessage, issueKey, orderLog, outsideRepo, setPublicKey } from '../scripts/pack-keys.js';
import { checkPackKey, importPrivateKey, newPackKeyPair, PACK_PRODUCT, PACK_PUBLIC_KEY, signPackKey } from '../src/pack-license.js';
import { enterPackKey, features, PACK_STORAGE, storedPack } from '../src/panels/word/pack.js';

const license = { product: PACK_PRODUCT, id: 'order-1001', seats: 1, issued: '2027-01-12' };

async function keys() {
  const pair = await newPackKeyPair();
  return { publicKey: pair.publicKey, sign: async (l: typeof license) => signPackKey(l, await importPrivateKey(pair.privateKey)) };
}

/** Flips one character in the middle of a base64url part. */
const flip = (s: string) => {
  const i = Math.floor(s.length / 2);
  return s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1);
};

describe('a pack key', () => {
  it('checks out when signed with the private key', async () => {
    const k = await keys();
    expect(await checkPackKey(await k.sign(license), k.publicKey)).toEqual({ ok: true, license });
    // Spaces from a copy and paste don't matter.
    expect((await checkPackKey(`  ${await k.sign(license)}\n`, k.publicKey)).ok).toBe(true);
  });

  it('doesn’t check out when tampered with: more seats, or a changed signature', async () => {
    const k = await keys();
    const [prefix, , signature] = (await k.sign(license)).split('.');
    const more = Buffer.from(JSON.stringify({ ...license, seats: 50 })).toString('base64url');
    expect(await checkPackKey(`${prefix}.${more}.${signature}`, k.publicKey)).toEqual({ ok: false, why: 'signature' });
    const [p, payload, sig] = (await k.sign(license)).split('.');
    expect(await checkPackKey(`${p}.${payload}.${flip(sig!)}`, k.publicKey)).toEqual({ ok: false, why: 'signature' });
  });

  it('doesn’t check out when signed by another key', async () => {
    const [mine, theirs] = [await keys(), await keys()];
    expect(await checkPackKey(await theirs.sign(license), mine.publicKey)).toEqual({ ok: false, why: 'signature' });
  });

  it('doesn’t unlock the pack when it is for another product', async () => {
    const k = await keys();
    expect(await checkPackKey(await k.sign({ ...license, product: 'something-else' }), k.publicKey)).toEqual({ ok: false, why: 'product' });
  });

  it('says what isn’t a key at all', async () => {
    const k = await keys();
    for (const bad of ['', 'hello', 'DMPACK1.only-two', 'OTHER.abc.def', 'DMPACK1.***.def']) expect(await checkPackKey(bad, k.publicKey)).toEqual({ ok: false, why: 'malformed' });
  });

  it('unlocks nothing without a public key', async () => {
    const k = await keys();
    expect(await checkPackKey(await k.sign(license), null)).toEqual({ ok: false, why: 'no-key' });
  });

  it('has a public key of the right kind once Owen sets one', () => {
    if (PACK_PUBLIC_KEY) expect(PACK_PUBLIC_KEY).toMatchObject({ kty: 'EC', crv: 'P-256' });
    expect(PACK_PUBLIC_KEY && 'd' in PACK_PUBLIC_KEY).toBeFalsy();
  });
});

describe('the panel and the pack', () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (n: string) => m.get(n) ?? null, setItem: (n: string, v: string) => void m.set(n, v), removeItem: (n: string) => void m.delete(n), m };
  };

  it('offers the audit free, and Apply, alt text and brand corrections with the pack', () => {
    expect(features(false)).toEqual({ apply: false, altText: false, brand: false });
    expect(features(true)).toEqual({ apply: true, altText: true, brand: true });
  });

  it('keeps a key only when it checks out, and drops a stored one that no longer does', async () => {
    const k = await keys();
    const s = store();
    expect((await enterPackKey(s, 'nonsense', k.publicKey)).ok).toBe(false);
    expect(s.m.has(PACK_STORAGE)).toBe(false);
    expect((await enterPackKey(s, await k.sign(license), k.publicKey)).ok).toBe(true);
    expect((await storedPack(s, k.publicKey)).ok).toBe(true);
    // A new key pair (Owen rotated it): the old key is dropped.
    expect((await storedPack(s, (await keys()).publicKey)).ok).toBe(false);
    expect(s.m.has(PACK_STORAGE)).toBe(false);
  });
});

describe('Owen’s key script', () => {
  it('won’t write the private key inside the repo', async () => {
    expect(() => outsideRepo('pack-private.jwk')).toThrow(/inside the repo/);
    expect(() => outsideRepo(path.join(import.meta.dirname, 'x.jwk'))).toThrow(/inside the repo/);
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-pack-'));
    expect(outsideRepo(path.join(dir, 'pack-private.jwk'))).toBe(path.join(dir, 'pack-private.jwk'));
  });

  async function privateKeyFile() {
    const pair = await newPackKeyPair();
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-pack-'));
    const file = path.join(dir, 'pack-private.jwk');
    await writeFile(file, JSON.stringify(pair.privateKey));
    return { file, publicKey: pair.publicKey };
  }

  it('signs a key that checks out, logs it, and gives the same key again for the same order', async () => {
    const { file, publicKey } = await privateKeyFile();
    const first = await issueKey(file, 'order-1001', 1, '2027-01-12');
    expect(first.again).toBe(false);
    expect(await checkPackKey(first.key, publicKey)).toEqual({ ok: true, license: { ...license } });
    expect(await readFile(orderLog(file), 'utf8')).toBe(`2027-01-12,order-1001,1,${first.key}\n`);
    const again = await issueKey(file, 'order-1001', 1, '2027-02-01');
    expect(again).toMatchObject({ key: first.key, again: true, license: { issued: '2027-01-12' } });
    await expect(issueKey(file, 'order-1001', 10)).rejects.toThrow(/already has a key for 1 seats/);
    const team = await issueKey(file, 'order-1002', 10, '2027-01-12');
    expect(await checkPackKey(team.key, publicKey)).toMatchObject({ ok: true, license: { id: 'order-1002', seats: 10 } });
  });

  it('refuses an order id that isn\'t one, and seats below one', async () => {
    const { file } = await privateKeyFile();
    await expect(issueKey(file, 'jane@example.com, 2', 1)).rejects.toThrow(/can't be an order id/);
    await expect(issueKey(file, 'order-1', 0)).rejects.toThrow(/seats/);
  });

  it('writes a message with the key and how to unlock it', () => {
    const m = buyerMessage('DMPACK1.a.b', license);
    expect(m).toContain('DMPACK1.a.b');
    expect(m).toContain('order order-1001, for one person');
    expect(m).toMatch(/Unlock/);
    expect(buyerMessage('DMPACK1.a.b', { ...license, seats: 10 })).toContain('for 10 people');
  });

  it('writes the public key into the license file once, and never the private half', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'draftsman-pack-root-'));
    await mkdir(path.join(dir, 'src'));
    const original = await readFile(path.join(import.meta.dirname, '../src/pack-license.ts'), 'utf8');
    await writeFile(path.join(dir, 'src/pack-license.ts'), original.replace(/export const PACK_PUBLIC_KEY: JsonWebKey \| null = .*;/, 'export const PACK_PUBLIC_KEY: JsonWebKey | null = null;'));
    const pair = await newPackKeyPair();
    await setPublicKey(pair.privateKey, dir);
    const written = await readFile(path.join(dir, 'src/pack-license.ts'), 'utf8');
    expect(written).toContain(`"x":"${pair.publicKey.x}"`);
    expect(written).not.toContain('"d":');
    await expect(setPublicKey(pair.publicKey, dir)).rejects.toThrow(/already has a public key/);
  });
});

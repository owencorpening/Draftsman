// The Accessibility and Brand Pack's license key, checked inside the side
// panels with no server: a payload signed with Owen's private key, checked
// with the public key below. Runs in a browser (Web Crypto) and in Node.
//
// A key is  DMPACK1.<payload>.<signature> , both parts base64url. The payload
// is JSON: { product, id, seats, issued }. scripts/pack-keys.ts makes the key
// pair (the private half never goes in this repo) and signs keys.

export const PACK_PRODUCT = 'draftsman-accessibility-pack';
const PREFIX = 'DMPACK1';
const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN = { name: 'ECDSA', hash: 'SHA-256' } as const;

/**
 * The public half of the signing key. Null until Owen makes the key pair with
 * `npx tsx scripts/pack-keys.ts new <path outside the repo>` and pastes the
 * public key it prints here. Until then no key unlocks the pack.
 */
export const PACK_PUBLIC_KEY: JsonWebKey | null = null;

export interface PackLicense {
  product: string;
  /** Who it was sold to, as Owen records it: an order number, not a name or address. */
  id: string;
  seats: number;
  /** When it was signed, as an ISO date. */
  issued: string;
}

export type PackCheck = { ok: true; license: PackLicense } | { ok: false; why: 'no-key' | 'malformed' | 'signature' | 'product' };

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function unb64url(s: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Checks a pack key: its signature with the public key, then that it is for this product. */
export async function checkPackKey(key: string, publicKey: JsonWebKey | null = PACK_PUBLIC_KEY, subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<PackCheck> {
  if (!publicKey) return { ok: false, why: 'no-key' };
  const parts = key.trim().split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return { ok: false, why: 'malformed' };
  const payload = unb64url(parts[1]!);
  const signature = unb64url(parts[2]!);
  if (!payload || !signature) return { ok: false, why: 'malformed' };
  let verified: boolean;
  try {
    const k = await subtle.importKey('jwk', publicKey, ALGORITHM, false, ['verify']);
    verified = await subtle.verify(SIGN, k, signature, payload);
  } catch {
    return { ok: false, why: 'signature' };
  }
  if (!verified) return { ok: false, why: 'signature' };
  let license: PackLicense;
  try {
    license = JSON.parse(new TextDecoder().decode(payload)) as PackLicense;
  } catch {
    return { ok: false, why: 'malformed' };
  }
  if (license.product !== PACK_PRODUCT) return { ok: false, why: 'product' };
  return { ok: true, license };
}

/** Signs a license into a key. For scripts/pack-keys.ts and the tests; the panels only check. */
export async function signPackKey(license: PackLicense, privateKey: CryptoKey, subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<string> {
  const payload = new TextEncoder().encode(JSON.stringify(license));
  const signature = new Uint8Array(await subtle.sign(SIGN, privateKey, payload));
  return `${PREFIX}.${b64url(payload)}.${b64url(signature)}`;
}

/** A new signing key pair. */
export async function newPackKeyPair(subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<{ publicKey: JsonWebKey; privateKey: JsonWebKey }> {
  const pair = await subtle.generateKey(ALGORITHM, true, ['sign', 'verify']);
  return { publicKey: await subtle.exportKey('jwk', pair.publicKey), privateKey: await subtle.exportKey('jwk', pair.privateKey) };
}

export const importPrivateKey = (jwk: JsonWebKey, subtle: SubtleCrypto = globalThis.crypto.subtle) => subtle.importKey('jwk', jwk, ALGORITHM, false, ['sign']);

// What the panel offers with and without the Accessibility and Brand Pack.
// Free: the strip, the list of findings, Jump and Skip (the audit). The pack
// adds Apply, alt text approval and brand corrections.

import { checkPackKey, PACK_PUBLIC_KEY, type PackCheck } from '../../pack-license.js';

export interface Features {
  apply: boolean;
  altText: boolean;
  brand: boolean;
}

export const features = (unlocked: boolean): Features => ({ apply: unlocked, altText: unlocked, brand: unlocked });

/** Where the panel keeps the key: the task pane's own storage, on this computer. */
export const PACK_STORAGE = 'draftsman-pack-key';

export interface KeyStore {
  getItem(name: string): string | null;
  setItem(name: string, value: string): void;
  removeItem(name: string): void;
}

/** The pack as this computer has it: a stored key that checks out, or none. A stored key that no longer checks out is dropped. */
export async function storedPack(store: KeyStore, publicKey: JsonWebKey | null = PACK_PUBLIC_KEY): Promise<PackCheck> {
  const key = store.getItem(PACK_STORAGE);
  if (!key) return { ok: false, why: 'malformed' };
  const r = await checkPackKey(key, publicKey);
  if (!r.ok) store.removeItem(PACK_STORAGE);
  return r;
}

/** Checks a key the person typed in, and keeps it only when it checks out. */
export async function enterPackKey(store: KeyStore, key: string, publicKey: JsonWebKey | null = PACK_PUBLIC_KEY): Promise<PackCheck> {
  const r = await checkPackKey(key, publicKey);
  if (r.ok) store.setItem(PACK_STORAGE, key.trim());
  return r;
}

export const PACK_WHY: Record<Exclude<PackCheck, { ok: true }>['why'], string> = {
  'no-key': 'This copy of the panel can’t check pack keys yet.',
  malformed: 'That isn’t a pack key. It starts with DMPACK1.',
  signature: 'That key doesn’t check out. Copy it again from your receipt.',
  product: 'That key is for another product.',
};

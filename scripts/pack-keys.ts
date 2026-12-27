// The Accessibility and Brand Pack's signing keys. Owen's, run by hand.
//
//   npx tsx scripts/pack-keys.ts new <file outside this repo>
//       Makes a key pair. The private key goes into the file (it must not be
//       inside the repo, and must not exist yet); the public key is printed,
//       to paste into PACK_PUBLIC_KEY in src/pack-license.ts.
//
//   npx tsx scripts/pack-keys.ts sign <private key file> <order id> [seats]
//       Prints a pack key for one order, for one seat unless seats is given.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { importPrivateKey, newPackKeyPair, PACK_PRODUCT, signPackKey } from '../src/pack-license.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Refuses a private key file inside the repo, where a commit could take it. */
export function outsideRepo(file: string, root = ROOT): string {
  const full = path.resolve(file);
  const rel = path.relative(root, full);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) throw new Error(`${file} is inside the repo. Keep the private key outside it, where no commit can reach it.`);
  return full;
}

async function main(argv: string[]): Promise<void> {
  const [command, a, b, c] = argv;
  if (command === 'new' && a) {
    const file = outsideRepo(a);
    const { publicKey, privateKey } = await newPackKeyPair();
    await writeFile(file, `${JSON.stringify(privateKey)}\n`, { flag: 'wx', mode: 0o600 });
    console.log(`Private key written to ${file}. Keep it safe; it signs every pack key.`);
    console.log('Public key, for PACK_PUBLIC_KEY in src/pack-license.ts:');
    console.log(JSON.stringify({ kty: publicKey.kty, crv: publicKey.crv, x: publicKey.x, y: publicKey.y }));
    return;
  }
  if (command === 'sign' && a && b) {
    const seats = c ? Number.parseInt(c, 10) : 1;
    if (!Number.isInteger(seats) || seats < 1) throw new Error('seats must be a whole number, 1 or more.');
    const key = await importPrivateKey(JSON.parse(await readFile(outsideRepo(a), 'utf8')) as JsonWebKey);
    console.log(await signPackKey({ product: PACK_PRODUCT, id: b, seats, issued: new Date().toISOString().slice(0, 10) }, key));
    return;
  }
  throw new Error('Use: pack-keys.ts new <file outside the repo> | pack-keys.ts sign <private key file> <order id> [seats]');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));

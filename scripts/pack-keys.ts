// The Accessibility and Brand Pack's signing keys. Owen's, run by hand.
//
//   npx tsx scripts/pack-keys.ts new <file outside this repo>
//       Makes a key pair. The private key goes into the file (it must not be
//       inside the repo, and must not exist yet); the public key goes into
//       PACK_PUBLIC_KEY in src/pack-license.ts, ready to commit.
//
//   npx tsx scripts/pack-keys.ts sign <private key file> <order id> [seats]
//       Prints a pack key for one order, one seat unless seats is given, and
//       the message to send the buyer. Each key is logged in <file>.orders.csv
//       beside the private key, so asking again for the same order prints the
//       same key instead of a second one.
//
//   npx tsx scripts/pack-keys.ts check <pack key>
//       Says whether a key checks out with the public key in this repo, and
//       for which order and how many seats.

import { appendFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkPackKey, importPrivateKey, newPackKeyPair, PACK_PRODUCT, PACK_PUBLIC_KEY, signPackKey, type PackLicense } from '../src/pack-license.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LICENSE_FILE = 'src/pack-license.ts';
const UNSET = 'export const PACK_PUBLIC_KEY: JsonWebKey | null = null;';

/** Refuses a private key file inside the repo, where a commit could take it. */
export function outsideRepo(file: string, root = ROOT): string {
  const full = path.resolve(file);
  const rel = path.relative(root, full);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) throw new Error(`${file} is inside the repo. Keep the private key outside it, where no commit can reach it.`);
  return full;
}

/** Writes the public key into src/pack-license.ts. Refuses when one is already there: a new pair stops every key sold under the old one. */
export async function setPublicKey(publicKey: JsonWebKey, root = ROOT): Promise<void> {
  const file = path.join(root, LICENSE_FILE);
  const text = await readFile(file, 'utf8');
  if (!text.includes(UNSET)) throw new Error(`${LICENSE_FILE} already has a public key. A new key pair would stop every key already sold from unlocking, so change it by hand if you mean to.`);
  const jwk = JSON.stringify({ kty: publicKey.kty, crv: publicKey.crv, x: publicKey.x, y: publicKey.y });
  await writeFile(file, text.replace(UNSET, `export const PACK_PUBLIC_KEY: JsonWebKey | null = ${jwk};`));
}

/** The order log beside the private key: one line per key, `issued,id,seats,key`. */
export const orderLog = (privateKeyFile: string) => `${privateKeyFile}.orders.csv`;

/** An order id goes into the key and the log, so it is kept to letters, digits and - _ . # = */
export function orderId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._#=-]{0,63}$/.test(id)) throw new Error(`"${id}" can't be an order id: use the order number from the receipt (letters, digits, - _ . # =).`);
  return id;
}

/** Signs a key for one order, or gives back the one already logged for it. */
export async function issueKey(privateKeyFile: string, id: string, seats: number, today = new Date().toISOString().slice(0, 10)): Promise<{ key: string; license: PackLicense; again: boolean }> {
  if (!Number.isInteger(seats) || seats < 1) throw new Error('seats must be a whole number, 1 or more.');
  orderId(id);
  const file = outsideRepo(privateKeyFile);
  const log = orderLog(file);
  let lines: string[] = [];
  try {
    lines = (await readFile(log, 'utf8')).split('\n').filter(Boolean);
  } catch {
    // no orders yet
  }
  for (const line of lines) {
    const [issued, loggedId, loggedSeats, key] = line.split(',');
    if (loggedId !== id) continue;
    if (Number(loggedSeats) !== seats) throw new Error(`Order ${id} already has a key for ${loggedSeats} seats (issued ${issued}). Use another order id for a change of seats.`);
    return { key: key!, license: { product: PACK_PRODUCT, id, seats, issued: issued! }, again: true };
  }
  const license: PackLicense = { product: PACK_PRODUCT, id, seats, issued: today };
  const key = await signPackKey(license, await importPrivateKey(JSON.parse(await readFile(file, 'utf8')) as JsonWebKey));
  await appendFile(log, `${today},${id},${seats},${key}\n`, { mode: 0o600 });
  return { key, license, again: false };
}

/** The message to send with a key: plain text, for any mail app. */
export function buyerMessage(key: string, license: PackLicense): string {
  const seats = license.seats === 1 ? 'one person' : `${license.seats} people`;
  return [
    'Thank you for buying the Draftsman Accessibility and Brand Pack.',
    '',
    `Your pack key (order ${license.id}, for ${seats}):`,
    '',
    key,
    '',
    'To unlock it, open the Draftsman panel in Word (Home tab, Check document), paste the key under "Accessibility and Brand Pack" and choose Unlock. The key is checked in the panel itself, so nothing is sent anywhere. Keep this message: you can paste the same key again on another computer.',
    '',
    'Questions: reply to this message.',
  ].join('\n');
}

async function main(argv: string[]): Promise<void> {
  const [command, a, b, c] = argv;
  if (command === 'new' && a) {
    const file = outsideRepo(a);
    const current = await readFile(path.join(ROOT, LICENSE_FILE), 'utf8');
    if (!current.includes(UNSET)) throw new Error(`${LICENSE_FILE} already has a public key. A new key pair would stop every key already sold from unlocking.`);
    const { publicKey, privateKey } = await newPackKeyPair();
    await writeFile(file, `${JSON.stringify(privateKey)}\n`, { flag: 'wx', mode: 0o600 });
    await setPublicKey(publicKey);
    console.log(`Private key written to ${file}. Keep it safe and out of any chat; it signs every pack key.`);
    console.log(`Public key written to ${LICENSE_FILE}. Commit that file, and the next release checks keys with it.`);
    return;
  }
  if (command === 'sign' && a && b) {
    const { key, license, again } = await issueKey(a, b, c ? Number.parseInt(c, 10) : 1);
    if (again) console.error(`Order ${b} already had this key (issued ${license.issued}); here it is again.`);
    console.log(buyerMessage(key, license));
    return;
  }
  if (command === 'check' && a) {
    const r = await checkPackKey(a, PACK_PUBLIC_KEY);
    if (r.ok) console.log(`Checks out: order ${r.license.id}, ${r.license.seats} seat(s), issued ${r.license.issued}.`);
    else {
      console.log(`Doesn't check out: ${r.why}${r.why === 'no-key' ? ' (no public key in src/pack-license.ts yet)' : ''}.`);
      process.exitCode = 1;
    }
    return;
  }
  throw new Error('Use: pack-keys.ts new <file outside the repo> | sign <private key file> <order id> [seats] | check <pack key>');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));

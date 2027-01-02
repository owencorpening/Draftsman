# The Accessibility and Brand Pack key

The side panels are free for the audit: the strip, the list of findings, Jump and Skip. A pack key adds Apply, alt text approval and brand corrections. The key is checked inside the panel, with no server: it is signed with Owen's private key and checked with the public key in `src/pack-license.ts`.

## The key

`DMPACK1.<payload>.<signature>`, both parts base64url. The payload is JSON: `{ "product": "draftsman-accessibility-pack", "id": "<order>", "seats": 1, "issued": "2027-01-12" }`. The signature is ECDSA P-256 with SHA-256, which every browser Word and Google Docs use can check. A key whose payload was changed, signed by another key, or for another product unlocks nothing. The `id` is an order number, never a name or an address.

The panel keeps a key that checks out in its own storage on that computer, and drops one that stops checking out (after the key pair changes, say).

## Owen's steps

1. Make the key pair once, with the private key in a file outside the repo:
   `npx tsx scripts/pack-keys.ts new ~/keys/draftsman-pack.jwk`
   It writes the private key there (refusing a path inside the repo or a file that exists) and the public key into `PACK_PUBLIC_KEY` in `src/pack-license.ts`. Commit that file before the release: until a release carries the public key, no key unlocks the pack. Run it only once: a new pair would stop every key already sold.
2. Orders through Stripe get their keys from the key page ([pack-sales.md](pack-sales.md)). For any other order: `npx tsx scripts/pack-keys.ts sign ~/keys/draftsman-pack.jwk <order number> [seats]`. It prints the message to send the buyer, with the key and how to unlock it. Use the order number from the receipt, never a name or an address.
3. Each key is logged in `~/keys/draftsman-pack.jwk.orders.csv`, beside the private key. Signing the same order again prints the same key, so a buyer who lost theirs gets it back, and an order can't get two keys by mistake.
4. A buyer says a key doesn't work: `npx tsx scripts/pack-keys.ts check <key>` says whether it checks out, and for which order and how many seats.

Keep the private key and the order log off the repo and out of any chat: anyone with the private key can make keys.

## Tests

`test/pack-license.test.ts`: good, tampered, other-key, wrong-product and malformed keys; no key unlocks without a public key; the panel keeps only a key that checks out; the script won't write inside the repo, writes only the public half into `src/pack-license.ts` and only once, logs each key and gives the same one again for the same order, and refuses an order id that isn't one.

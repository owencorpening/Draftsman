# The Accessibility and Brand Pack key

The side panels are free for the audit: the strip, the list of findings, Jump and Skip. A pack key adds Apply, alt text approval and brand corrections. The key is checked inside the panel, with no server: it is signed with Owen's private key and checked with the public key in `src/pack-license.ts`.

## The key

`DMPACK1.<payload>.<signature>`, both parts base64url. The payload is JSON: `{ "product": "draftsman-accessibility-pack", "id": "<order>", "seats": 1, "issued": "2027-01-12" }`. The signature is ECDSA P-256 with SHA-256, which every browser Word and Google Docs use can check. A key whose payload was changed, signed by another key, or for another product unlocks nothing. The `id` is an order number, never a name or an address.

The panel keeps a key that checks out in its own storage on that computer, and drops one that stops checking out (after the key pair changes, say).

## Owen's steps

1. Make the key pair, with the private key in a file outside the repo:
   `npx tsx scripts/pack-keys.ts new ~/keys/draftsman-pack.jwk`
   The script refuses a path inside the repo, and won't write over a file.
2. Paste the public key it prints into `PACK_PUBLIC_KEY` in `src/pack-license.ts`. Until then, no key unlocks the pack.
3. For each order: `npx tsx scripts/pack-keys.ts sign ~/keys/draftsman-pack.jwk <order id> [seats]`, and send the key it prints.

Keep the private key off the repo and out of any chat: anyone with it can make keys.

## Tests

`test/pack-license.test.ts`: good, tampered, other-key, wrong-product and malformed keys; no key unlocks before the public key is set; the panel keeps only a key that checks out; the script won't write inside the repo.

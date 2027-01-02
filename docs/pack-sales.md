# Selling the Accessibility and Brand Pack

How a buyer gets a pack key without Owen doing anything, and the steps to turn it on. What a key is and how the panel checks it: [pack-license.md](pack-license.md).

Two products, each paid once: one seat for $149, and ten seats for $990.

## How a sale goes

1. The buyer pays through a Stripe payment link. With Managed Payments on, Stripe is the seller of record: it handles sales tax and VAT, fraud checks, disputes and payment questions.
2. Stripe sends the buyer to the key page with the order's Checkout Session id in the address.
3. The key page (`key-page/`, a Cloudflare Worker) asks Stripe whether that session is paid and holds only pack products.
4. It signs one key per seat with `signPackKey` from `src/pack-license.ts`, the same function `pack-keys.ts sign` uses. Ten seats is ten keys of one seat each, numbered `<order>-1` to `<order>-10`. Buying two of a product gives twice the keys.
5. It checks the first key as the panel will, against the public key in `src/pack-license.ts`. If that fails, no key is shown or logged.
6. It saves the order in its database, then shows the keys with Copy buttons and the steps to unlock the panel. With scripts off, the keys are still there and the page says how to copy them.
7. Opening the same address again shows the same keys. An order can't get a second set, even when the page is loaded several times at once.

When there is no key to show, the page says why and what to do next. It has a "Try again" link where waiting can help. Where it can't, it tells the buyer to ask, at `SUPPORT_EMAIL`, or on Draftsman's page while that isn't set.

A payment that Stripe hasn't confirmed yet shows "Not paid yet". The same address shows the key once it goes through. An order made free with a 100% coupon gets no key.

**Cost:** nothing beyond Stripe's fee on each sale. The Worker and its D1 database fit Cloudflare's free plan (100,000 requests and 100,000 rows written a day). Past a limit the page stops until the next day; it never bills.

**What is kept:** the payment id, session id, seats, date and keys. No name, email or address. The Worker's logs are off.

## When something goes wrong

- **A buyer writes that the page says "Your key isn't ready".** The signing key doesn't match `src/pack-license.ts`. Nobody else is told, as the Worker's logs are off, and it stops every sale until it is fixed (steps 3 and 5 below).
- **A buyer closed the page or lost the key.** Stripe's receipt doesn't hold it. Find their payment in Stripe, get its Checkout Session id (`cs_live_...`), and send them `https://draftsman-pack-keys.owencorpening.workers.dev/?session_id=<id>`. It works even if they never reached the page.
- **Don't run `pack-keys.ts sign` for a Stripe order.** It has its own log, so it would make a second key. Use it only for sales outside Stripe.
- **Refunds.** A key is checked inside the panel, with no server, so a refund doesn't switch it off.
- **See the orders:** `npx wrangler@4.171.0 d1 execute draftsman-pack-orders --env live --remote --command "SELECT order_id, seats, issued FROM orders"`

## Turning on sales (Owen)

Run the commands from `key-page/` unless a step says otherwise. Nothing here goes in a chat or a commit except where it says to commit.

1. **Managed Payments.** In the Stripe Dashboard, live mode: Settings, Managed Payments, activate. Stripe reviews the account first.
2. **Two products**, each with a one-time price and the tax code "Downloadable Software - business use" (`txcd_10202003`): one seat, $149, and ten seats, $990. Copy each product id (`prod_...`) into `PRODUCT_ONE` and `PRODUCT_TEN` under `[env.live.vars]` in `wrangler.toml`. Put the address buyers can write to in `SUPPORT_EMAIL`; it is public.
3. **The signing key pair**, once, from the repo's root:
   `npx tsx scripts/pack-keys.ts new ~/keys/draftsman-pack.jwk`
   Commit `src/pack-license.ts` and back up the private file. **Ship a release of the panel with that public key before selling:** older panels refuse every key.
4. **The order database:**
   `npx wrangler@4.171.0 d1 create draftsman-pack-orders`
   Copy the `database_id` it prints into `[[env.live.d1_databases]]` in `wrangler.toml` (answer no if it offers to edit the file), then:
   `npx wrangler@4.171.0 d1 migrations apply draftsman-pack-orders --env live --remote`
5. **Secrets.** In Stripe, live mode, make a restricted key with one permission, Checkout Sessions: Read. Then:
   `npx wrangler@4.171.0 secret put PACK_PRIVATE_KEY --env live < ~/keys/draftsman-pack.jwk`
   `npx wrangler@4.171.0 secret put STRIPE_KEY --env live` (paste the restricted key when it asks)
   Record both in your own credentials list: names and dates, never values.
6. **Deploy:** `npx wrangler@4.171.0 deploy --env live`. Commit `wrangler.toml`; the ids in it aren't secret.
7. **Two payment links**, one per product, with Enable Managed Payments selected. Under After the payment, choose to redirect customers to your website, with this address, braces included:
   `https://draftsman-pack-keys.owencorpening.workers.dev/?session_id={CHECKOUT_SESSION_ID}`
8. **Buy one seat yourself**, check that the key unlocks the released panel, then refund it. Only then point the panel's "Get a key" link (`panels/word/taskpane.html`) and Draftsman's page at the payment links.

Deploy again after any change to `key-page/`, `src/pack-license.ts` or the ids.

## The test copy

Without `--env live`, every command works on a separate Worker, `draftsman-pack-keys-test`, with its own database, a Stripe test key and a throwaway signing pair (`~/keys/draftsman-pack-test.jwk`; its public half is `TEST_PUBLIC_KEY` in `wrangler.toml`). Its keys unlock nothing. Each Worker refuses the other's orders.

On January 1, 2027 (Central time), test purchases of one seat and ten seats with Stripe's test card gave 1 and 10 keys. All 11 passed `checkPackKey`, and reloading, including eight loads at once, gave the same keys. Managed Payments was off on those links, so step 8 is its first test.

## Tests

`test/key-page.test.ts`, with a stand-in for Stripe and the real table: one and ten seats, a reload, several loads at once, unpaid, free, mixed and other products, test orders on the live page and the other way round, a signing key that doesn't match the panel's, and no secret, id or key in the log.

`test/key-page-accessibility.test.ts` opens every state of the page in a browser: axe, keyboard, what is announced, scripts off, 320 pixels, text at 200%, and contrast in light and dark. Nobody has used it with a real screen reader yet.

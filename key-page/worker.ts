// The page Stripe sends a buyer to after paying for the Accessibility and
// Brand Pack: it checks the order with Stripe, signs the key (one per seat),
// and shows it. The same order always gets the same keys. docs/pack-sales.md.
//
// Nothing about a request is logged, and the address holds the session id, so
// console lines are fixed words: no ids, no keys, no error text.

import { checkPackKey, importPrivateKey, PACK_PRODUCT, PACK_PUBLIC_KEY, signPackKey } from '../src/pack-license.js';
import { keysPage, messagePage } from './page.js';

/** The little of Cloudflare's D1 this uses. */
interface Statement {
  bind(...values: unknown[]): Statement;
  first<T>(): Promise<T | null>;
}
export interface Database {
  prepare(sql: string): Statement;
  batch<T>(statements: Statement[]): Promise<{ results: T[] }[]>;
}

export interface Env {
  DB: Database;
  /** Secrets. */
  PACK_PRIVATE_KEY: string;
  STRIPE_KEY: string;
  /** Settings in wrangler.toml. */
  STRIPE_MODE: string;
  PRODUCT_ONE: string;
  PRODUCT_TEN: string;
  SUPPORT_EMAIL?: string;
  TEST_PUBLIC_KEY?: string;
}

interface Session {
  livemode: boolean;
  payment_status: string;
  payment_intent: string | { id: string } | null;
  line_items?: { has_more: boolean; data: { quantity: number | null; price: { product: string | { id: string } } | null }[] };
}

interface Order {
  order_id: string;
  seats: number;
  keys: string;
}

/** More seats than this in one order isn't a sale this page knows. */
const MOST_SEATS = 100;
/** What to do next, where more than one page says the same. */
const NO_ORDER = 'This page shows your pack key after you pay, but this address doesn’t lead to an order. Part of it may be missing. Open the full address you were sent to after paying, including everything after the question mark. Still no key? Ask us, and say which day you paid.';
const WAIT = 'If you’ve paid, your payment is safe and you don’t need to pay again. Wait a few minutes, then try again. If it still doesn’t work tomorrow, ask us.';

const idOf = (x: string | { id: string } | null | undefined) => (typeof x === 'string' ? x : x?.id);

/** How many seats a session paid for: null when anything in it isn't the pack. */
export function seatsIn(session: Session, env: Pick<Env, 'PRODUCT_ONE' | 'PRODUCT_TEN'>): number | null {
  const items = session.line_items;
  if (!items?.data.length || items.has_more) return null;
  let seats = 0;
  for (const item of items.data) {
    const product = idOf(item.price?.product);
    const each = !product ? 0 : product === env.PRODUCT_ONE ? 1 : product === env.PRODUCT_TEN ? 10 : 0;
    if (!each || !item.quantity || item.quantity < 1) return null;
    seats += each * item.quantity;
  }
  return seats <= MOST_SEATS ? seats : null;
}

/** One key per seat, signed as `pack-keys.ts sign` does. Null when a key wouldn't unlock the panel. */
async function signKeys(order: string, seats: number, issued: string, env: Env): Promise<string[] | null> {
  const live = env.STRIPE_MODE === 'live';
  const publicKey = live ? PACK_PUBLIC_KEY : env.TEST_PUBLIC_KEY ? (JSON.parse(env.TEST_PUBLIC_KEY) as JsonWebKey) : null;
  const privateKey = await importPrivateKey(JSON.parse(env.PACK_PRIVATE_KEY) as JsonWebKey);
  const keys: string[] = [];
  for (let n = 1; n <= seats; n++) {
    const id = seats === 1 ? order : `${order}-${n}`;
    keys.push(await signPackKey({ product: PACK_PRODUCT, id, seats: 1, issued }, privateKey));
  }
  return (await checkPackKey(keys[0]!, publicKey)).ok ? keys : null;
}

export async function handle(request: Request, env: Env, ask: typeof fetch = fetch, today = new Date().toISOString().slice(0, 10)): Promise<Response> {
  const contact = env.SUPPORT_EMAIL;
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { allow: 'GET, HEAD' } });
  const url = new URL(request.url);
  if (url.pathname !== '/') return messagePage(404, 'No page here', 'Your pack key is on the page you were sent to right after paying. Open the address you were sent to. If you didn’t keep it, look in your browser’s history for that day, or ask us.', contact);
  const id = url.searchParams.get('session_id') ?? '';
  if (!/^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(id)) {
    return messagePage(400, 'No order in this address', NO_ORDER, contact);
  }

  try {
    const logged = await env.DB.prepare('SELECT order_id, seats, keys FROM orders WHERE session_id = ?').bind(id).first<Order>();
    if (logged) return keysPage(logged.order_id, JSON.parse(logged.keys) as string[], contact);

    const answer = await ask(`https://api.stripe.com/v1/checkout/sessions/${id}?expand[]=line_items`, {
      headers: { authorization: `Bearer ${env.STRIPE_KEY}`, 'stripe-version': '2025-03-31.basil' },
    });
    if (answer.status === 404) return messagePage(404, 'Order not found', NO_ORDER, contact);
    if (!answer.ok) {
      console.error('Stripe refused the request', answer.status);
      return messagePage(502, 'We can’t check your order right now', WAIT, contact, true);
    }
    const session = (await answer.json()) as Session;
    if (session.livemode !== (env.STRIPE_MODE === 'live')) return messagePage(404, 'Order not found', NO_ORDER, contact);
    if (session.payment_status !== 'paid') return messagePage(402, 'Not paid yet', 'Stripe, which handles the payment, hasn’t confirmed it yet. Some ways of paying take a few days. If you’ve paid, you don’t need to pay again. Bookmark this page and come back to it: your key appears here once the payment goes through.', contact, true);
    const order = idOf(session.payment_intent);
    const seats = seatsIn(session, env);
    if (!order || !seats) return messagePage(404, 'No pack in this order', 'This address is for an order without the Accessibility and Brand Pack, so there is no key to show. If you did buy the pack, ask us, and say which day you paid.', contact);

    const keys = await signKeys(order, seats, today, env);
    if (!keys) {
      console.error('The signing key does not match the public key');
      return messagePage(500, 'Your key isn’t ready', 'Your payment went through, but we couldn’t make your key. The fault is ours, and you don’t need to pay again. Write to us so that we can fix it, and bookmark this page: your key will be on this same page.', contact);
    }
    // Two loads at once both sign, and the first one written wins. Both then show that row.
    const [, row] = await env.DB.batch<Order>([
      env.DB.prepare('INSERT INTO orders (order_id, session_id, seats, issued, keys) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(order, id, seats, today, JSON.stringify(keys)),
      env.DB.prepare('SELECT order_id, seats, keys FROM orders WHERE order_id = ?').bind(order),
    ]);
    return keysPage(order, JSON.parse(row!.results[0]!.keys) as string[], contact);
  } catch {
    console.error('The key page failed');
    return messagePage(500, 'Something went wrong', WAIT, contact, true);
  }
}

export default { fetch: (request: Request, env: Env) => handle(request, env) };

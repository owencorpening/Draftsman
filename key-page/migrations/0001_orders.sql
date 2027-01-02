-- One row per paid order, so an order never gets a second set of keys.
-- order_id is Stripe's payment id (pi_...). No names, emails or addresses.
CREATE TABLE orders (
  order_id   TEXT PRIMARY KEY,
  session_id TEXT NOT NULL UNIQUE,
  seats      INTEGER NOT NULL,
  issued     TEXT NOT NULL,
  keys       TEXT NOT NULL -- a JSON list, one key per seat
);

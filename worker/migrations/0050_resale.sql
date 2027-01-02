-- Ticket resale. A holder lists an unused ticket at face value or less; a buyer pays through the normal checkout; when the
-- payment is confirmed the seller's ticket is cancelled and the buyer gets a new one. The seller is then owed the price.
ALTER TABLE events ADD COLUMN allow_resale INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN resale_listing_id TEXT;
CREATE TABLE IF NOT EXISTS resale_listings (
  id                TEXT PRIMARY KEY,
  event_id          TEXT NOT NULL REFERENCES events (id),
  tier_id           TEXT NOT NULL REFERENCES tiers (id),
  pass_id           TEXT NOT NULL REFERENCES passes (id),
  seller_id         TEXT NOT NULL REFERENCES users (id),
  price_kobo        INTEGER NOT NULL CHECK (price_kobo >= 100),
  face_kobo         INTEGER NOT NULL,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reserved', 'sold', 'cancelled')),
  reserved_order_id TEXT,
  reserved_until    INTEGER,
  sold_order_id     TEXT,
  sold_at           INTEGER,
  created_at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_resale_event ON resale_listings (event_id, status, price_kobo);
CREATE INDEX IF NOT EXISTS idx_resale_seller ON resale_listings (seller_id, created_at DESC);
-- One live listing per ticket.
CREATE UNIQUE INDEX IF NOT EXISTS uq_resale_pass_live ON resale_listings (pass_id) WHERE status IN ('active', 'reserved');
-- What the seller is owed once the sale is paid. Settled by the Tap In team until automatic payouts exist.
CREATE TABLE IF NOT EXISTS resale_payouts (
  id          TEXT PRIMARY KEY,
  listing_id  TEXT NOT NULL,
  order_id    TEXT NOT NULL UNIQUE,
  seller_id   TEXT NOT NULL,
  amount_kobo INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'owed' CHECK (status IN ('owed', 'paid', 'reversed')),
  created_at  INTEGER NOT NULL,
  paid_at     INTEGER,
  note        TEXT
);
CREATE INDEX IF NOT EXISTS idx_resale_payouts_status ON resale_payouts (status, created_at);

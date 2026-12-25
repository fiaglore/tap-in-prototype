-- Waiting list: someone who wants a ticket type that is sold out. When a place opens (a cancelled invite or pass, or a higher limit)
-- the earliest people waiting are told. They still have to buy, so a place is not held for them.
CREATE TABLE IF NOT EXISTS waitlist (
  event_id    TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  tier_id     TEXT NOT NULL REFERENCES tiers (id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  notified_at INTEGER,
  PRIMARY KEY (event_id, tier_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_waitlist_tier ON waitlist (tier_id, created_at);

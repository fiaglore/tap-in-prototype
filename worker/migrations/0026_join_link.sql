-- Tap In Residence: residents register themselves from a link the manager shares (for example on WhatsApp).
--
-- The link is derived, not stored: it is the estate id plus a keyed check value of (estate id, join_gen), so nothing in the database
-- is a working link. "Make a new link" raises join_gen and the old link stops working. The link only lets a signed-in person ASK to
-- join a house; nobody gets in until a manager approves the request.

ALTER TABLE estates ADD COLUMN join_gen INTEGER NOT NULL DEFAULT 0;
ALTER TABLE estates ADD COLUMN join_enabled INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS estate_join_requests (
  id          TEXT PRIMARY KEY,
  estate_id   TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  unit_id     TEXT NOT NULL REFERENCES estate_units (id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users (id),
  identifier  TEXT NOT NULL,                       -- the verified phone or email they signed in with
  name        TEXT,
  role        TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'tenant', 'member')),
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  created_at  INTEGER NOT NULL,
  decided_at  INTEGER,
  decided_by  TEXT
);
-- One open request per person per house, settled by the database.
CREATE UNIQUE INDEX IF NOT EXISTS uq_join_pending ON estate_join_requests (estate_id, unit_id, identifier) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_join_estate ON estate_join_requests (estate_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_join_user ON estate_join_requests (user_id, created_at);

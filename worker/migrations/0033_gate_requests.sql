-- Tap In Residence: approve / deny at the gate.
--
-- When the gate cannot decide on its own (more people than the resident said, a house locked after wrong words, or a visitor with no word at
-- all) the guard asks the house. A request goes to every resident of that house; the first to answer decides. An approval can be used once, by
-- the guard who asked, within the time it was given. Requests expire on their own after a few minutes and are erased after 30 days: the gate's
-- permanent record is gate_events (an entry, or a "refused" row when a resident denies).
--
-- note is the guard's short description of an unannounced visitor ("man in a grey car, says he is Ada's brother"): free text, so it is kept briefly.

CREATE TABLE IF NOT EXISTS gate_requests (
  id            TEXT PRIMARY KEY,
  estate_id     TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  unit_id       TEXT NOT NULL REFERENCES estate_units (id) ON DELETE CASCADE,
  visit_id      TEXT REFERENCES visits (id) ON DELETE SET NULL,          -- set for a valid visit whose headcount differs; NULL for an unannounced visitor
  guard_user_id TEXT NOT NULL REFERENCES users (id),
  reason        TEXT NOT NULL CHECK (reason IN ('headcount', 'locked', 'no_word')),
  note          TEXT,
  expected      INTEGER,
  arrived       INTEGER NOT NULL CHECK (arrived BETWEEN 1 AND 50),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'expired', 'used', 'cancelled')),
  decided_by    TEXT REFERENCES users (id),
  decided_at    INTEGER,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_gate_requests_unit ON gate_requests (unit_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_gate_requests_estate ON gate_requests (estate_id, created_at DESC);

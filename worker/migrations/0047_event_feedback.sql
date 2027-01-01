-- Post-event feedback: people who came (were scanned in) are asked how it went. One answer each, a rating of 1 to 5, quick tags and an
-- optional comment. The organiser sees the results without names. events.feedback_off lets an organiser turn the ask off.
ALTER TABLE events ADD COLUMN feedback_off INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS event_feedback (
  id         TEXT PRIMARY KEY,
  event_id   TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  user_id    TEXT REFERENCES users (id) ON DELETE SET NULL,
  tier_id    TEXT,
  rating     INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  tags       TEXT,
  comment    TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_event_feedback_event ON event_feedback (event_id, created_at DESC);

-- The activity log: every change made in Tap In Residence and in Events (which includes Tap In Office), who made it and when.
-- Written by the Worker around each change, never by hand. It records what kind of change and which fields, not what was typed:
-- no visit words, contact details, codes, selfies or keys. Kept for 400 days, then erased by the daily clean-up.
CREATE TABLE IF NOT EXISTS activity_log (
  id          TEXT PRIMARY KEY,
  at          INTEGER NOT NULL,
  product     TEXT NOT NULL CHECK (product IN ('residence', 'events')),
  actor_id    TEXT,                -- NULL for a visitor or device that is not signed in (a till, a gate, an invitation link)
  actor       TEXT,                -- their email or phone, as it was at the time
  action      TEXT NOT NULL,       -- "METHOD /route/:pattern"
  summary     TEXT NOT NULL,       -- the same, in words
  scope_id    TEXT,                -- the estate or event it happened in, when known
  target_id   TEXT,                -- the thing that was made or changed, when known
  status      INTEGER NOT NULL,
  detail      TEXT                 -- small JSON: which fields, a few safe values
);
CREATE INDEX IF NOT EXISTS idx_activity_product ON activity_log (product, at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_scope ON activity_log (scope_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_actor ON activity_log (actor_id, at DESC);

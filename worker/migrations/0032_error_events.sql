-- 0032: a short log of the server's own failures (5xx), so the support console can show what is going wrong before anyone reports it.
-- Only: when, which route (ids replaced by :id), the status and code, and a short message with emails, numbers and long tokens blanked.
-- No user, no IP, no request body. Kept 14 days, at most 5,000 rows. Additive only.
CREATE TABLE IF NOT EXISTS error_events (
  id       TEXT PRIMARY KEY,
  at       INTEGER NOT NULL,
  method   TEXT NOT NULL,
  path     TEXT NOT NULL,
  status   INTEGER NOT NULL,
  code     TEXT NOT NULL,
  message  TEXT
);
CREATE INDEX IF NOT EXISTS idx_error_events_at ON error_events (at DESC);

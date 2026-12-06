-- 0031: the support console's case notes and data requests.
--   staff_notes     an internal note a team member leaves on a person, so the next one knows what was tried. Deleted with the account.
--   data_requests   a person's request to see, correct or delete their data, logged by the team when it arrives (email, call, message),
--                   with the date it is due (30 days) and what was done. Closed requests are purged after two years.
-- Additive only.
CREATE TABLE IF NOT EXISTS staff_notes (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL,
  staff_id          TEXT NOT NULL,
  staff_identifier  TEXT NOT NULL,
  body              TEXT NOT NULL,
  created_at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_staff_notes_user ON staff_notes (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS data_requests (
  id                TEXT PRIMARY KEY,
  kind              TEXT NOT NULL CHECK (kind IN ('access', 'delete', 'correct', 'other')),
  contact           TEXT NOT NULL,                 -- how to reach them (their email or phone, as they gave it)
  user_id           TEXT,                          -- the account, when we could match one
  channel           TEXT NOT NULL,                 -- email, call, message, in person, other
  details           TEXT,
  received_at       INTEGER NOT NULL,
  due_at            INTEGER NOT NULL,              -- received_at + 30 days
  status            TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'done', 'refused')),
  resolution        TEXT,
  logged_by         TEXT NOT NULL,
  closed_at         INTEGER,
  closed_by         TEXT
);
CREATE INDEX IF NOT EXISTS idx_data_requests_status ON data_requests (status, due_at);

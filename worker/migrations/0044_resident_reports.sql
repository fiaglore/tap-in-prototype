-- Tap In Residence: residents report problems (a broken streetlight, no water, a security worry) to the estate manager, who updates
-- the status and leaves a note. The resident sees the status on their own page and is told when it changes.
CREATE TABLE IF NOT EXISTS estate_reports (
  id            TEXT PRIMARY KEY,
  estate_id     TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  unit_id       TEXT,
  unit_label    TEXT,
  user_id       TEXT REFERENCES users (id) ON DELETE SET NULL,
  reporter      TEXT,
  category      TEXT NOT NULL,
  title         TEXT NOT NULL,
  details       TEXT,
  urgent        INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  manager_note  TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  resolved_at   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_estate_reports_estate ON estate_reports (estate_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_estate_reports_user ON estate_reports (user_id, created_at DESC);

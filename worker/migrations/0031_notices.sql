-- Tap In Residence: the estate notice board. A manager posts a notice; residents (and, unless it is residents-only, the gate staff) read it.
CREATE TABLE IF NOT EXISTS estate_notices (
  id          TEXT PRIMARY KEY,
  estate_id   TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  body        TEXT,
  audience    TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'residents')),
  pinned      INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_notices_estate ON estate_notices (estate_id, created_at);

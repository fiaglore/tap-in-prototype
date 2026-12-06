-- Tap In Residence: a resident can message the gate. One thread per resident per estate; any guard on that estate can answer.
-- Messages are kept CHAT_KEEP_DAYS (see lib/residence.js) and then erased, with any thread left empty.
CREATE TABLE IF NOT EXISTS res_threads (
  id                TEXT PRIMARY KEY,
  estate_id         TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  unit_id           TEXT REFERENCES estate_units (id) ON DELETE SET NULL,
  resident_user_id  TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at        INTEGER NOT NULL,
  last_at           INTEGER NOT NULL,
  last_resident_at  INTEGER NOT NULL DEFAULT 0,   -- when the resident last wrote
  resident_read_at  INTEGER NOT NULL DEFAULT 0,   -- when the resident last opened the thread
  security_read_at  INTEGER NOT NULL DEFAULT 0,   -- when any guard last opened it
  last_security_at  INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_res_threads ON res_threads (estate_id, resident_user_id);
CREATE INDEX IF NOT EXISTS idx_res_threads_estate ON res_threads (estate_id, last_at);

CREATE TABLE IF NOT EXISTS res_messages (
  id            TEXT PRIMARY KEY,
  thread_id     TEXT NOT NULL REFERENCES res_threads (id) ON DELETE CASCADE,
  from_role     TEXT NOT NULL CHECK (from_role IN ('resident', 'security')),
  from_user_id  TEXT NOT NULL,
  body          TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_res_messages_thread ON res_messages (thread_id, created_at);

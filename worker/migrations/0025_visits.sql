-- Tap In Residence, phase 2: visits, the visit word, and the gate's record.
--
-- A visit is made by one resident for one house. The visitor gets a WORD, never a code or link. Only a keyed hash of the word is
-- used to match it (HMAC under SECRET_PEPPER, bound to the house), and the same word may be in use in two different houses. The
-- resident's app can show the word back to them, so a copy is kept encrypted (AES-GCM, key derived from SECRET_PEPPER and the visit id);
-- it is erased as soon as the visit is over. Security and managers never receive a word: no route returns it to anyone but the
-- resident who made the visit.
--
-- req_state is reserved for phase 3 (approve / deny when the headcount differs or a guess fails); phase 2 never sets it.

CREATE TABLE IF NOT EXISTS visits (
  id           TEXT PRIMARY KEY,
  estate_id    TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  unit_id      TEXT NOT NULL REFERENCES estate_units (id) ON DELETE CASCADE,
  created_by   TEXT NOT NULL REFERENCES users (id),
  type         TEXT NOT NULL CHECK (type IN ('guest', 'delivery', 'contractor')),
  name         TEXT,
  headcount    INTEGER NOT NULL DEFAULT 1 CHECK (headcount BETWEEN 1 AND 50),
  entry_mode   TEXT NOT NULL DEFAULT 'single' CHECK (entry_mode IN ('single', 'reentry', 'standing')),
  valid_from   INTEGER NOT NULL,
  valid_until  INTEGER,                                  -- only a standing visit may be open-ended
  word_hash    TEXT NOT NULL,
  word_enc     TEXT,                                     -- the word, encrypted for the resident; NULL once the visit is over
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'used', 'cancelled', 'ended')),
  plate        TEXT,                                     -- contractors only
  company      TEXT,                                     -- contractors only
  days_mask    INTEGER NOT NULL DEFAULT 127,             -- contractors only: working days, as in src/lib/schedule.js
  from_min     INTEGER NOT NULL DEFAULT 0,
  to_min       INTEGER NOT NULL DEFAULT 1440,
  req_state    TEXT,
  created_at   INTEGER NOT NULL,
  used_at      INTEGER,
  ended_at     INTEGER
);
-- One word per house at a time, settled by the database, so two residents cannot be given the same word in a house.
CREATE UNIQUE INDEX IF NOT EXISTS uq_visits_word ON visits (unit_id, word_hash) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_visits_creator ON visits (created_by, status, valid_from);
CREATE INDEX IF NOT EXISTS idx_visits_estate ON visits (estate_id, status);

-- Everything that happens at the gate: people let in, wrong words, a house locked after too many wrong tries, alerts. Never stores
-- what a visitor said, only that it was not valid.
CREATE TABLE IF NOT EXISTS gate_events (
  id            TEXT PRIMARY KEY,
  estate_id     TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  unit_id       TEXT REFERENCES estate_units (id) ON DELETE SET NULL,
  visit_id      TEXT REFERENCES visits (id) ON DELETE SET NULL,
  guard_user_id TEXT REFERENCES users (id),
  kind          TEXT NOT NULL CHECK (kind IN ('entry', 'not_valid', 'locked', 'alert', 'refused')),
  expected      INTEGER,
  arrived       INTEGER,
  confirmed_by  TEXT,                                    -- 'called': the guard phoned the resident when the numbers differed
  client_id     TEXT,                                    -- lets a guard's phone retry an entry safely after a dropped signal
  at            INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_gate_client ON gate_events (client_id) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_gate_estate ON gate_events (estate_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_gate_unit ON gate_events (unit_id, kind, at);

-- Notifications get a topic for estates. A CHECK cannot be widened in place, so the table is rebuilt (nothing references it).
CREATE TABLE notifications_new (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  area        TEXT NOT NULL CHECK (area IN ('app', 'console')),
  topic       TEXT NOT NULL CHECK (topic IN ('checkin', 'access', 'events', 'business', 'residence')),
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT,
  url         TEXT,
  event_id    TEXT,
  tag         TEXT,
  created_at  INTEGER NOT NULL,
  read_at     INTEGER,
  pushed_at   INTEGER
);
INSERT INTO notifications_new SELECT id, user_id, area, topic, kind, title, body, url, event_id, tag, created_at, read_at, pushed_at FROM notifications;
DROP TABLE notifications;
ALTER TABLE notifications_new RENAME TO notifications;
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, area, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_tag ON notifications (user_id, tag, created_at DESC) WHERE tag IS NOT NULL;

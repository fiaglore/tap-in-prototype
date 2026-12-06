-- Tap In Residence: regulars and approve / deny at the gate.
--
-- A regular is a person a resident lets in again and again (house help, a driver, family). It keeps its own word, which does not
-- expire, and a weekly schedule. The access itself is a standing row in `visits` (regular_id points back here), so the gate checks a
-- regular's word exactly like any other. Pausing a regular keeps the word but the gate answers "paused".
CREATE TABLE IF NOT EXISTS res_regulars (
  id          TEXT PRIMARY KEY,
  estate_id   TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  unit_id     TEXT NOT NULL REFERENCES estate_units (id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('family', 'help', 'driver', 'delivery', 'other')),
  paused      INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_res_regulars_user ON res_regulars (user_id, unit_id);
CREATE INDEX IF NOT EXISTS idx_visits_regular ON visits (regular_id) WHERE regular_id IS NOT NULL;

-- A request from the gate to the residents of a house: "someone is here, may they come in?". The first resident to answer decides.
--   kind 'visitor'   : someone with no valid word (or a locked house). Allowed means the guard may let them in once.
--   kind 'headcount' : the visitor has a valid word but more people came than the resident said. Allowed means the guard may let that many in.
-- A request lasts REQUEST_TTL_SEC unanswered; an answer can be used for REQUEST_USE_SEC (see lib/residence.js). Used once.
CREATE TABLE IF NOT EXISTS gate_requests (
  id             TEXT PRIMARY KEY,
  estate_id      TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  unit_id        TEXT NOT NULL REFERENCES estate_units (id) ON DELETE CASCADE,
  guard_user_id  TEXT NOT NULL REFERENCES users (id),
  kind           TEXT NOT NULL CHECK (kind IN ('visitor', 'headcount')),
  name           TEXT,
  note           TEXT,
  headcount      INTEGER NOT NULL DEFAULT 1,
  expected       INTEGER,
  visit_id       TEXT,
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'used', 'cancelled')),
  created_at     INTEGER NOT NULL,
  expires_at     INTEGER NOT NULL,
  decided_at     INTEGER,
  decided_by     TEXT
);
CREATE INDEX IF NOT EXISTS idx_gate_requests_unit ON gate_requests (unit_id, status, expires_at);
CREATE INDEX IF NOT EXISTS idx_gate_requests_estate ON gate_requests (estate_id, created_at);

-- An entry the resident approved in the app points at its request, so the log can say who vouched for it.
ALTER TABLE gate_events ADD COLUMN request_id TEXT;

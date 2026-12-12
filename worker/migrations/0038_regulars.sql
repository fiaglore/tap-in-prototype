-- Tap In Residence: regulars.
--
-- A regular is a person a resident lets in again and again (house help, a driver, family). It keeps its own word, which does not
-- expire, and a weekly schedule. The access itself is a standing row in `visits` (regular_id points back here, a column added in
-- 0027_unique_words), so the gate checks a regular's word exactly like any other. Pausing a regular keeps the word but the gate answers
-- "paused".
--
-- Brought over from the 6 December branch (0033_regulars_requests). That migration also made its own gate_requests table; it is left out
-- here because approve / deny at the gate already exists (0033_gate_requests) and a regular goes through that flow like any visit.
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

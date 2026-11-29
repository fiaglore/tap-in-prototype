-- Tap In for Residence, phase 1: estates (gated communities), their houses/flats ("units"), residents and gate/manager staff.
--
-- A third product next to Tap In (events) and Tap In for Business (offices). It has its own tables rather than reusing `events`:
-- an estate is not an event, and widening events.kind (a CHECK constraint) would mean rebuilding `events`, which a dozen tables
-- reference with ON DELETE CASCADE. Everything is bound to a phone or email, never to an account, so people can be added before
-- they have signed in and claim their place by signing in with that phone or email (the same pattern as office invites).
--
-- Designed so the later phases fit without touching these tables (they add migrations, they never change these):
--   visits / visit words / entries   -> visits (+ words keyed by HMAC), visit_entries, unit-scoped; a request/approval state on the visit
--   chat                             -> visit_messages and gate_messages, keyed by visit or estate, with a retention constant
--   regulars (favourites)            -> regulars, per resident
--   home parties                     -> an events row (listed = 0, free) linked by estate_events below, plus the existing guests/tiers
-- Nothing here stores a visitor's word, plate or phone: that is phase 2.

CREATE TABLE IF NOT EXISTS estates (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  city           TEXT,
  address        TEXT,
  owner_id       TEXT NOT NULL REFERENCES users (id),   -- who created it; they are also its first manager
  tz_offset_min  INTEGER NOT NULL DEFAULT 60,           -- minutes east of UTC, used to read schedules (Lagos)
  created_at     INTEGER NOT NULL
);

-- Houses and flats. label_key is the label folded for matching ("12  Palm close" and "12 palm close" are one house).
CREATE TABLE IF NOT EXISTS estate_units (
  id          TEXT PRIMARY KEY,
  estate_id   TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  label       TEXT NOT NULL,
  label_key   TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_estate_units_key ON estate_units (estate_id, label_key);

-- People who live in a unit. identifier is a normalised phone or email. user_id is filled in when they first sign in.
CREATE TABLE IF NOT EXISTS estate_residents (
  id          TEXT PRIMARY KEY,
  estate_id   TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  unit_id     TEXT NOT NULL REFERENCES estate_units (id) ON DELETE CASCADE,
  identifier  TEXT NOT NULL,
  name        TEXT,
  role        TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'tenant', 'member')),
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  user_id     TEXT REFERENCES users (id),
  created_at  INTEGER NOT NULL,
  claimed_at  INTEGER,
  removed_at  INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_estate_residents ON estate_residents (unit_id, identifier);
CREATE INDEX IF NOT EXISTS idx_estate_residents_identifier ON estate_residents (identifier) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_estate_residents_estate ON estate_residents (estate_id, status);

-- The gate and the office: managers run the estate, security work the gate. One person can hold both.
CREATE TABLE IF NOT EXISTS estate_staff (
  id          TEXT PRIMARY KEY,
  estate_id   TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  identifier  TEXT NOT NULL,
  name        TEXT,
  role        TEXT NOT NULL CHECK (role IN ('manager', 'security')),
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  added_by    TEXT,
  created_at  INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_estate_staff ON estate_staff (estate_id, identifier, role);
CREATE INDEX IF NOT EXISTS idx_estate_staff_identifier ON estate_staff (identifier) WHERE status = 'active';

-- Marks an existing event as belonging to an estate (a resident's home party, later; an estate-wide event the manager publishes).
-- This is how the three products stay apart: an event listed here shows only in Tap In for Residence, never in Tap In or Business.
CREATE TABLE IF NOT EXISTS estate_events (
  event_id    TEXT PRIMARY KEY REFERENCES events (id) ON DELETE CASCADE,
  estate_id   TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  unit_id     TEXT REFERENCES estate_units (id) ON DELETE SET NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_estate_events_estate ON estate_events (estate_id);

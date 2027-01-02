-- Tap In Residence: service charges and amenity booking.
-- Charges: the manager sets a charge (a levy, security fee, ...) for every house (or chosen houses); each house has one item that is
-- due, paid or waived. Money is not taken in the app: the manager records what was paid (cash or transfer).
CREATE TABLE IF NOT EXISTS estate_charges (
  id          TEXT PRIMARY KEY,
  estate_id   TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  details     TEXT,
  amount_kobo INTEGER NOT NULL CHECK (amount_kobo > 0),
  due_at      INTEGER NOT NULL,
  created_by  TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_estate_charges_estate ON estate_charges (estate_id, due_at DESC);
CREATE TABLE IF NOT EXISTS estate_charge_items (
  id          TEXT PRIMARY KEY,
  charge_id   TEXT NOT NULL REFERENCES estate_charges (id) ON DELETE CASCADE,
  estate_id   TEXT NOT NULL,
  unit_id     TEXT NOT NULL REFERENCES estate_units (id) ON DELETE CASCADE,
  unit_label  TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'paid', 'waived')),
  method      TEXT,
  note        TEXT,
  paid_at     INTEGER,
  reminded_soon INTEGER,
  reminded_over INTEGER,
  UNIQUE (charge_id, unit_id)
);
CREATE INDEX IF NOT EXISTS idx_charge_items_unit ON estate_charge_items (unit_id, status);
CREATE INDEX IF NOT EXISTS idx_charge_items_charge ON estate_charge_items (charge_id, status);

-- Amenities: a hall, a pool, a court. Residents book slots; a slot holds up to `capacity` bookings.
CREATE TABLE IF NOT EXISTS estate_amenities (
  id            TEXT PRIMARY KEY,
  estate_id     TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  details       TEXT,
  open_min      INTEGER NOT NULL DEFAULT 480,
  close_min     INTEGER NOT NULL DEFAULT 1200,
  slot_min      INTEGER NOT NULL DEFAULT 60,
  capacity      INTEGER NOT NULL DEFAULT 1,
  days_mask     INTEGER NOT NULL DEFAULT 127,
  advance_days  INTEGER NOT NULL DEFAULT 14,
  per_house_day INTEGER NOT NULL DEFAULT 1,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_estate_amenities_estate ON estate_amenities (estate_id, active);
CREATE TABLE IF NOT EXISTS amenity_bookings (
  id          TEXT PRIMARY KEY,
  amenity_id  TEXT NOT NULL REFERENCES estate_amenities (id) ON DELETE CASCADE,
  estate_id   TEXT NOT NULL,
  unit_id     TEXT NOT NULL,
  unit_label  TEXT NOT NULL,
  user_id     TEXT,
  booked_by   TEXT,
  starts_at   INTEGER NOT NULL,
  ends_at     INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'cancelled')),
  note        TEXT,
  created_at  INTEGER NOT NULL,
  cancelled_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_bookings_amenity ON amenity_bookings (amenity_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_bookings_unit ON amenity_bookings (unit_id, starts_at);

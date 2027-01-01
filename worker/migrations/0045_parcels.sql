-- Tap In Residence: the parcel log. Security records a parcel or delivery left at the gate for a house; the house is told and sees it
-- until it is collected. Security marks it collected. Collected parcels are erased after 30 days.
CREATE TABLE IF NOT EXISTS estate_parcels (
  id           TEXT PRIMARY KEY,
  estate_id    TEXT NOT NULL REFERENCES estates (id) ON DELETE CASCADE,
  unit_id      TEXT NOT NULL REFERENCES estate_units (id) ON DELETE CASCADE,
  unit_label   TEXT NOT NULL,
  courier      TEXT,
  description  TEXT,
  logged_by    TEXT,
  status       TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'collected')),
  collected_by TEXT,
  created_at   INTEGER NOT NULL,
  collected_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_estate_parcels_estate ON estate_parcels (estate_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_estate_parcels_unit ON estate_parcels (unit_id, status);

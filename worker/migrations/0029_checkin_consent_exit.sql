-- Business: selfie retention and consent (launch plan item 16), exit scans (item 15).

-- How long this office keeps check-in selfies. 0 = the live selfie is checked but the picture is not kept.
ALTER TABLE events ADD COLUMN checkin_selfie_keep_days INTEGER NOT NULL DEFAULT 7;
-- When the office owner confirmed they are the one responsible for staff data. Required before self check-in can be turned on.
ALTER TABLE events ADD COLUMN checkin_owner_ack_at INTEGER;
-- Offices that already had self check-in on keep running; they are asked to confirm the next time they change settings.
UPDATE events SET checkin_owner_ack_at = CAST(strftime('%s','now') AS INTEGER) WHERE checkin_enabled = 1;

-- Each person agrees, per office and per version of the notice. A change in retention makes a new notice id.
CREATE TABLE checkin_consents (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id    TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  notice_id   TEXT NOT NULL,
  accepted_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, event_id)
);

-- Exit scans (Business). Kept apart from `scans` so that every count of entries stays an entry count.
-- source: door (a scanner at the exit), self (the person checked out from their phone at the office), manual.
CREATE TABLE exits (
  id         TEXT PRIMARY KEY,
  event_id   TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  pass_id    TEXT REFERENCES passes(id) ON DELETE CASCADE,
  guest_id   TEXT REFERENCES guests(id) ON DELETE CASCADE,
  zone_id    TEXT,
  at         INTEGER NOT NULL,
  source     TEXT NOT NULL DEFAULT 'door' CHECK (source IN ('door', 'self', 'manual')),
  steward_id TEXT
);
CREATE INDEX idx_exits_event_at ON exits (event_id, at);
CREATE INDEX idx_exits_pass ON exits (pass_id, at);

-- Messages to invited guests (people who RSVP through their invitation link and have no Tap In account).
-- Each message shows on the guest's own invitation page; seen_at says they opened it.
CREATE TABLE IF NOT EXISTS event_message_guests (
  message_id TEXT NOT NULL REFERENCES event_messages (id) ON DELETE CASCADE,
  guest_id   TEXT NOT NULL REFERENCES guests (id) ON DELETE CASCADE,
  seen_at    INTEGER,
  PRIMARY KEY (message_id, guest_id)
);
CREATE INDEX IF NOT EXISTS idx_emg_guest ON event_message_guests (guest_id);

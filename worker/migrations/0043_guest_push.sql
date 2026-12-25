-- Browser alerts for invited guests (no account). A guest turns them on from their invitation page; the browser's push address is kept
-- against the guest, and a message to them wakes it. pushed_at says the browser has already been told about that message.
CREATE TABLE IF NOT EXISTS guest_push (
  id         TEXT PRIMARY KEY,
  guest_id   TEXT NOT NULL REFERENCES guests (id) ON DELETE CASCADE,
  endpoint   TEXT NOT NULL UNIQUE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  fail_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_guest_push_guest ON guest_push (guest_id);
ALTER TABLE event_message_guests ADD COLUMN pushed_at INTEGER;

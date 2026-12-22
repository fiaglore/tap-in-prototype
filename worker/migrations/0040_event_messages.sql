-- Messages from an organiser (Tap In Events) or an office owner (Tap In Office) to the people who hold a pass.
-- Each message is also written to those people's inboxes (notifications.tag = 'msg:<id>'), which is how "read by" is counted.
CREATE TABLE IF NOT EXISTS event_messages (
  id             TEXT PRIMARY KEY,
  event_id       TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  sender         TEXT,
  audience       TEXT NOT NULL,
  audience_label TEXT NOT NULL,
  title          TEXT NOT NULL,
  body           TEXT NOT NULL,
  push           INTEGER NOT NULL DEFAULT 1,
  email          INTEGER NOT NULL DEFAULT 0,
  recipients     INTEGER NOT NULL DEFAULT 0,
  emailed        INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_event_messages_event ON event_messages (event_id, created_at DESC);

-- A person can mute messages from one event or office without switching off all event alerts.
CREATE TABLE IF NOT EXISTS event_message_mutes (
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  event_id   TEXT NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, event_id)
);

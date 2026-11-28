-- Notifications: an inbox for each person (the app and the website's consoles each have their own), and browser push.
-- A push carries no text. It only wakes the browser, which then asks the server for what is new, so nothing readable passes
-- through the browser vendors' push services.

CREATE TABLE IF NOT EXISTS notifications (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  area        TEXT NOT NULL CHECK (area IN ('app', 'console')),   -- which bell it appears in
  topic       TEXT NOT NULL CHECK (topic IN ('checkin', 'access', 'events', 'business')),
  kind        TEXT NOT NULL,                                      -- e.g. checkin.recorded
  title       TEXT NOT NULL,
  body        TEXT,
  url         TEXT,                                               -- a page on this site to open
  event_id    TEXT,
  tag         TEXT,                                               -- lets a repeat of the same thing be skipped for a while
  created_at  INTEGER NOT NULL,
  read_at     INTEGER,
  pushed_at   INTEGER                                             -- set when a browser has been told about it
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, area, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_tag ON notifications (user_id, tag, created_at DESC) WHERE tag IS NOT NULL;

-- One row per browser that agreed to push. A browser belongs to the person who last turned it on there.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  last_ok_at  INTEGER,
  fail_count  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions (user_id);

-- What a person wants, per topic. No row means both on.
CREATE TABLE IF NOT EXISTS notification_prefs (
  user_id  TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  topic    TEXT NOT NULL,
  in_app   INTEGER NOT NULL DEFAULT 1,
  push     INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (user_id, topic)
);

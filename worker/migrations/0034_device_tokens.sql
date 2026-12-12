-- Native (phone app) push: one row per phone that has the Tap In app and said yes to notifications. The token is Firebase Cloud Messaging's
-- address for that app install (it also reaches iPhones, through Apple's push service, once an APNs key is added in Firebase).
-- A token is removed when the app signs out, when the phone's push service says it is gone, after repeated failures, or when the account is deleted.

CREATE TABLE IF NOT EXISTS device_tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token       TEXT NOT NULL UNIQUE,
  platform    TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
  app         TEXT NOT NULL CHECK (app IN ('app', 'business', 'residence')),
  created_at  INTEGER NOT NULL,
  last_ok_at  INTEGER,
  fail_count  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_device_user ON device_tokens (user_id);

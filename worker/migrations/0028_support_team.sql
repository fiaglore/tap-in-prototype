-- 0028: support team members added from the console by an owner (people on the STAFF_IDENTIFIERS secret).
--   staff_members   one row per support person, by verified email. Removing sets removed_at, so the record of who was ever on the
--                   team stays; adding them again clears it. Owners (the secret list) are not stored here.
-- Additive only.
CREATE TABLE IF NOT EXISTS staff_members (
  id            TEXT PRIMARY KEY,
  identifier    TEXT NOT NULL UNIQUE,   -- lower-case email
  added_by      TEXT NOT NULL,          -- the owner's identifier
  added_at      INTEGER NOT NULL,
  removed_at    INTEGER,
  removed_by    TEXT
);

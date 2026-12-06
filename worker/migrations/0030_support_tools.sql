-- 0030: what the support console needs to answer "why can't they sign in / why no notifications".
--   sessions.device   a short label of where a sign-in happened ("Android · Chrome"), worked out from the browser's own description when
--                     the session starts. The description itself is never stored. Older sessions have none.
--   system_state      a few named facts about the service (when Firebase's daily email cap was last hit, when the email provider last
--                     failed). One row per name, overwritten, so it never grows.
-- Additive only.
ALTER TABLE sessions ADD COLUMN device TEXT;
CREATE TABLE IF NOT EXISTS system_state (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL,
  at     INTEGER NOT NULL
);

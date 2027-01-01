-- Tap In Office: "forgot to scan out". When on, a person still scanned in after their shift ended (plus the delay) is reminded, the
-- office is told, and an admin can close the entry out at the time the shift ended. Closed-out entries are recorded as manual exits.
ALTER TABLE events ADD COLUMN exit_reminders INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN exit_delay_min INTEGER NOT NULL DEFAULT 30;

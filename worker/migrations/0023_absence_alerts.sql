-- Absence alerts: tell the owner (and security staff) when people have not arrived by their group's start time.
-- Off until the owner turns it on. One digest per access group per day.
ALTER TABLE events ADD COLUMN absence_alerts INTEGER NOT NULL DEFAULT 0;
-- Minutes after a group's start time (plus its grace) before the alert goes out.
ALTER TABLE events ADD COLUMN absence_delay_min INTEGER NOT NULL DEFAULT 30;

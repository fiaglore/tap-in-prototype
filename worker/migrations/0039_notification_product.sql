-- Notifications belong to one Tap In app (Events, Office or Residence), not just to a person. The same email signs in to all three, so
-- until now a Residence visitor alert also showed in the Events and Office bells and rang the Events and Office phone apps.
-- `product` is 'app' (Tap In Events), 'business' (Tap In Office) or 'residence'. Each bell and each phone app shows only its own.

ALTER TABLE notifications ADD COLUMN product TEXT NOT NULL DEFAULT 'app';

-- Sort what is already there: by topic, and passes for an office by the kind of event they belong to.
UPDATE notifications SET product = 'residence' WHERE topic = 'residence';
UPDATE notifications SET product = 'business' WHERE topic = 'business';
UPDATE notifications SET product = 'business' WHERE product = 'app' AND event_id IN (SELECT id FROM events WHERE kind = 'workplace');

CREATE INDEX IF NOT EXISTS idx_notifications_product ON notifications (user_id, area, product, created_at DESC);

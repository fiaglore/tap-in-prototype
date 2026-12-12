-- A cover picture for an event, shown on the Play page and the Events app's slideshow. One JPEG per event (already cropped and re-encoded
-- by the organiser's browser, so it carries no camera data; the server checks the bytes again). Kept apart from `events` so the event
-- list never has to read the picture.
CREATE TABLE IF NOT EXISTS event_covers (
  event_id   TEXT PRIMARY KEY REFERENCES events (id) ON DELETE CASCADE,
  jpeg_b64   TEXT NOT NULL,
  bytes      INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

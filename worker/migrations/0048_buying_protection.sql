-- Buying protection: an organiser can require a verified phone number to get tickets, and orders remember which card paid (as a keyed hash,
-- never the card) so the organiser is told when different accounts pay with the same card.
ALTER TABLE events ADD COLUMN require_phone INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN card_fp TEXT;
CREATE INDEX IF NOT EXISTS idx_orders_card ON orders (event_id, card_fp) WHERE card_fp IS NOT NULL;

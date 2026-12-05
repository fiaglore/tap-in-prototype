-- A visit word is unique across every estate and house, not just inside one house, and is not reused for a while after its visit ends.
--
-- word_hash (the hash bound to the house) is still what the gate matches. word_key is a second, house-free keyed hash of the word, used
-- only to make sure the same word is never held by two visits anywhere. It is cleared once the word has been out of use for the
-- cooldown (WORD_COOLDOWN_DAYS in src/lib/residence.js), which is when the word may be given out again.
--
-- regular_id is for the regular visitors a resident keeps (phase 3): a regular keeps its own word, so visits made from a regular are the
-- one exception and do not take part in the uniqueness rule. Nothing sets it yet.
--
-- Visits that already exist have no word_key (their word hash is bound to a house and cannot be turned into one), so they are not
-- covered by the new rule. They are few and short-lived.
ALTER TABLE visits ADD COLUMN word_key TEXT;
ALTER TABLE visits ADD COLUMN regular_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_visits_word_key ON visits (word_key) WHERE word_key IS NOT NULL AND regular_id IS NULL;

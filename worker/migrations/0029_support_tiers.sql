-- 0029: support tiers. Each support person added in the console gets a tier that decides what they can do:
--   engineer, care (customer care), finance, auditor (read only). Owners (the STAFF_IDENTIFIERS secret) are not stored here.
-- Existing support people become 'care', which is what they could do before (everything except team changes and deleting accounts).
-- Additive only.
ALTER TABLE staff_members ADD COLUMN tier TEXT NOT NULL DEFAULT 'care';

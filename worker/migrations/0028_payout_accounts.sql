-- Organiser payout accounts. Tap In never holds an organiser's money: each organiser has a provider sub-account (Paystack "subaccount"),
-- and every ticket payment is split by the provider at the moment of payment (the platform commission to Tap In, the rest to the organiser's bank).
-- Only the provider's sub-account code and the last four digits of the account are kept here; the full account number goes to the provider
-- and is not stored.
CREATE TABLE IF NOT EXISTS payout_accounts (
  user_id          TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  provider         TEXT NOT NULL,
  subaccount_code  TEXT NOT NULL,
  bank_code        TEXT NOT NULL,
  bank_name        TEXT,
  account_name     TEXT NOT NULL,
  account_last4    TEXT NOT NULL,
  business_name    TEXT NOT NULL,
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL
);
-- What each order was split to, so the books can be checked against the provider's settlement report.
ALTER TABLE orders ADD COLUMN split_subaccount TEXT;

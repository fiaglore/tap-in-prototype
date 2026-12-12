# Implementation Tracker

A feature is **Done** only when it passes its acceptance test (dossier section 20). Status: Todo, In progress, Blocked (needs owner input), Done.

## Phase 0: Audit
| Item | Status |
|---|---|
| Technical audit and gap analysis (`docs/TECHNICAL_AUDIT.md`) | Done |
| P0: stop paid tickets being issued without payment (S1) | Done, tested |
| Fix clock-dependent test (invite code year) | Done |
| Confirm live-site configuration (secrets, D1 backups, domains) | Blocked: needs owner access/screenshots |

## Phase 1: Commercial readiness
Decisions (from the owner): neutral payment layer first, no provider chosen yet; organiser money settles by provider splits (Tap In never holds funds); fees configurable per event (`fee_mode` pass or absorb) with the commission set by `PLATFORM_COMMISSION_BPS` and `PLATFORM_FLAT_KOBO`.

| Item | Acceptance test (dossier 20) | Status |
|---|---|---|
| `orders`, `payment_events`, `order_ledger` tables (migration 0014) | n/a | Done |
| Provider interface and mock provider; checkout route; fee calculation | 1 | Done, tested |
| Verified webhook, replay-safe, idempotent issuance, wrong-amount hold | 2, 3 | Done, tested |
| Refund (full) revoking tickets and reversing the ledger | 12 | Done, tested |
| Ledger and organiser finance summary that reconciles | 11 | Done, tested |
| Real provider adapter (Paystack) | live payment | Built and tested against a stub (`src/lib/payments/paystack.js`); needs the staging checklist in `docs/LAUNCH_PLAN.md` with a Paystack test key. Flutterwave: not built |
| Provider split/subaccount creation per organiser | settlement | Built and tested against a stub (`/api/payout-account`, organiser Sales tab); needs the Paystack staging run |
| Checkout screens on the sales page (discount code, quote, redirect, wait for confirmation) | 1 | Done (needs a real provider to test end to end) |
| Partial refunds (per ticket, books stay balanced to the kobo) and chargebacks (open blocks refunds; lost reverses the books) | 12 | Done, tested. Payout statements wait on the provider |
| SMS (OTP, ticket confirmation) | 14 | OTP by SMS built (Termii, Africa's Talking), needs an account and sender ID. Ticket-confirmation texts: not built |
| Tests run in CI (`.github/workflows/worker-tests.yml`) | n/a | Done |
| MFA (authenticator app, recovery codes): mandatory for staff, required for organiser refunds if turned on (mandatory with `REQUIRE_ORGANISER_MFA=1`) | 13, 15 | Done, tested |
| Staging environment config and operations runbook (`docs/RUNBOOK.md`) | 16 | Written; staging needs the owner to create its database; restore drill script and log built (`worker/scripts/restore-drill.sh`, `docs/RESTORE_LOG.md`), never run |

Open business decisions: who bears the provider's processing fee (currently recorded as a Tap In cost, see `src/lib/fees.js`); commission rates (checkout stays closed until set); refund policy wording (needs legal review).

## Phase 2 items built early
| Item | Status |
|---|---|
| Ticket transfers (old pass revoked, new pass issued, organiser can switch off, 10 a day limit, refund follows the ticket) | Done, tested. Notifying both parties needs an SMS/email provider (Blocked); the transfer shows in the app instantly |
| Discount codes (percent or fixed, per ticket type, use limit, expiry, quote before paying) | Done, tested |
| Discovery filters (search, country, region, city, category, date, price, free, not sold out) and organiser category/country/region fields | Done, tested. Currency and time zone display still NGN and Lagos only |
| Organiser "Sales & discounts" tab (money summary, orders, refunds, discount codes, fees, transfers) | Done |

## Owner actions outstanding (reminder list)
1. Payment provider account (Paystack or Flutterwave): keys and webhook secret, then the real adapter and organiser split accounts.
2. Commission rates (`PLATFORM_COMMISSION_BPS`, `PLATFORM_FLAT_KOBO`), and who bears the provider's processing fee.
3. SMS provider (Termii or Africa's Talking), sender ID; WhatsApp Business verification and message templates; transactional email domain.
4. Legal and data-protection adviser (NDPA 2023, refund and cookie policies, data-processing agreements); penetration test.
5. Apple Developer and Google Play accounts.
6. Cloudflare: confirm production secrets, create the staging database, confirm D1 Time Travel, practise one restore.

## Phase 3 items
| Item | Status |
|---|---|
| Public API v1: keys with scopes, sandbox vs live, rate limit, events, attendance, payments (`docs/API.md`) | Done, tested |
| Outbound webhooks: signed, retried, `order.fulfilled` / `order.refunded` / `order.disputed` | Done, tested (cron every 15 minutes retries) |
| API key and webhook screens (console: Developers) | Done, browser-checked |
| Hosted OpenAPI file, per-key limits UI, creating orders via API | Todo |
| Business: departments and employee IDs (set when adding people or later), attendance filtered and rolled up by department, CSV with both | Done, tested |
| Business: visitor check-out and an "On site now" emergency list (printable) | Done, tested. Exit scans now exist (door scanner toggle and self check-out; see launch plan item 15); where an office does not scan people out, staff are only "scanned in today" and the page says so |
| Business: incident log (security, access, safety, other) with resolve and CSV | Done, tested |
| Business: team access roles (viewer, security) so colleagues see only what they need; owner-only for changes, gate key and money | Done, tested, browser-checked |
| Business subscriptions (Starter / Professional / Enterprise) | Blocked: needs the payment provider for billing and decisions on plan limits and prices |
| NFC / hardware | Not started. Needs hardware choices and a security design; see below |
| Tap In Identity | Not started on purpose: the dossier requires a separate privacy, consent and regulatory assessment first |
| Multi-currency, time zones, other countries | Not started: Phase 4, and a market must not open before payments, legal and support are ready |

NFC note: reading a plain NFC tag ID is not safe (IDs can be copied). A safe design uses secure credentials (for example a signed, expiring credential in Apple/Google Wallet "smart tap" or a secure-element card) checked by the same gate logic. That needs a hardware pilot (which reader, which phones) before code.

## Sign-in separation
| Item | Status |
|---|---|
| The app and the organiser/Business consoles are separate sign-ins (own cookie, own sessions); the console asks before reusing the app account and offers a different email | Done, tested (browser-checked). The team console (`/admin/`) still shares the app sign-in. The API itself does not refuse an app session on organiser routes; the separation is which session each page uses |

## Later phases
Phases 2 to 4 are listed in `docs/TECHNICAL_AUDIT.md` section 7 and are not started. Per the dossier, no phase starts until the previous one passes acceptance.

## Launch plan
The 17 priority actions, what is built and what each needs from the owner, are in `docs/LAUNCH_PLAN.md`.

### Phase 4 (Business), see `docs/LAUNCH_PLAN.md` items 14 to 17
| Item | Status |
|---|---|
| Positioning (visitor management and attendance, not access control) | Recommendation written; owner's decision |
| Overnight shifts (hours that end before they start; the shift counts towards the day it began) | Done, tested |
| Exit scans: scanner toggle, self check-out, `exits` table, hours in attendance and CSV, "left" on the on-site list | Done, tested. Online only; no forgot-to-scan-out handling; not timekeeping for pay |
| Selfie retention per office (0 to 30 days, default 7), location cleared after 30 days | Done, tested |
| Staff consent notice before first check-in, withdrawal that deletes selfies and locations, owner acknowledgement before turning on | Done, tested. Wording is a draft for the lawyer; consent as a lawful basis for employees is a legal question |
| Pricing | Framework only; blocked on the payment provider and the pilot |

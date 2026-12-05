# Launch plan: priority actions

Status of the 17 priority actions. "Code" items are built and tested in this repository. "Owner" items need an account, a signature or a decision that only the owner can give; each says exactly what to do and how to prove it is done.

Ranking: **1. Residence** (best problem fit), **2. Events** (strongest engine; revenue gated by the payment provider), **3. Business** (useful niche tool, most privacy risk, weakest positioning).

## Phase 1: before any real users (all products)

| # | Action | Status | What is left |
|---|---|---|---|
| 1 | Live Cloudflare: `OTP_MODE` not `demo`, `SECRET_PEPPER` and `RESEND_API_KEY` set | Tooling built. **Owner to run** | The running Worker now reports this about itself and refuses demo codes on a production host (below). Someone with Cloudflare access must run the check against the live site and fix what it flags |
| 2 | SMS provider so phone sign-in works | Code done, tested (Termii and Africa's Talking). **Owner to supply an account** | Create the account, get a sender ID approved, set the secrets (below) |
| 3 | One real D1 restore into staging, with the date logged | Script and log built. **Owner to run** | `worker/scripts/restore-drill.sh`, then add a line to `docs/RESTORE_LOG.md` |
| 4 | Legal review and a penetration test | **Owner**: commission both | Scope below |
| 5 | Google Play and Apple developer accounts | **Owner**: create | Needed before signed apps, FCM and APNs (phase 2, item 7) |

### 1. Confirm the live configuration
Three ways, from quickest:
1. `node worker/scripts/check-live.mjs https://www.tap-in.world` (also `business.` and `residence.`): reads the public `/api/config`; exit code 1 if there is a blocker.
2. Signed in to the team console, open `/api/admin/readiness`: the full list, from the settings the running Worker really sees (checkout and payments modes, staff list, push keys, hostnames). It shows presence only, never a value.
3. Cloudflare dashboard, Workers, `tap-in`, Settings: `OTP_MODE` must read `firebase` or `live`; secrets `SECRET_PEPPER` (32+ characters) and `RESEND_API_KEY` must exist. `npx wrangler secret list` shows the names.

Safety net added: if a Worker has `MAIN_HOST` set (a production Worker) and `OTP_MODE` is `demo`, it now answers sign-in with `otp_demo_on_production` and never shows a code, so a bad deploy fails closed. Staging and local have no `MAIN_HOST` and are unaffected. (`ALLOW_DEMO_OTP=1` overrides it; do not set that on production.)

### 2. SMS provider
Pick one and set the variables in `wrangler.jsonc` and the secret with `wrangler secret put`:

| | Termii | Africa's Talking |
|---|---|---|
| `SMS_PROVIDER` | `termii` | `africastalking` |
| Secret | `TERMII_API_KEY` | `AT_API_KEY` |
| Variables | `SMS_SENDER_ID` (must be an approved sender ID); optional `TERMII_CHANNEL` (`dnd` default, so codes reach numbers on Nigeria's Do-Not-Disturb list) | `AT_USERNAME`; optional `SMS_SENDER_ID`; `AT_SANDBOX=1` for testing |

Nigerian sender IDs take days to approve: apply first. With a provider set, phone numbers work in `live` and in `firebase` mode (email still uses the link); without one nothing changes. Test with your own number, then run the readiness check.

### 3. Restore drill
Create the staging database once (steps in `worker/wrangler.jsonc`), then `cd worker && scripts/restore-drill.sh`. It exports production, loads it into the empty staging database, compares every table's row count, and prints the time taken. Do the first drill before real users sign up (the rows are test data then).

### 4. Legal review and penetration test: briefs
**Legal (Nigeria; get a local firm with data-protection experience):** NDPA 2023 compliance (lawful basis, DPIA for selfie and location features, DPO, NDPC registration, 72-hour breach duty, cross-border transfer to Cloudflare, Firebase, Resend, SMS providers); privacy policy and terms (`worker/public/privacy`, `worker/public/terms`); refund policy for tickets; cookie policy; data-processing agreements with each provider; Residence: visitor and resident data held on behalf of estates (controller or processor?); Business: staff monitoring and check-in selfies.
**Penetration test:** scope the three hostnames, `/api/*`, the public API v1 with keys, the gate and steward scanners, signed pass tokens, sign-in and rate limits, MFA, and the Android apps. Ask for a retest after fixes. Test against staging, not production.

### 5. Developer accounts
Google Play Console (one-off fee) and Apple Developer Program (annual fee; an organisation needs a D-U-N-S number, which takes time). Register under the company, not a person. You then create: an FCM project (Android push), an APNs key (iPhone push), signing keys (keep offline copies), and the Associated Links files for the three apps (`mobile*/deeplinks`).

## Phase 2: Residence first
See the sections added below as each item is built.

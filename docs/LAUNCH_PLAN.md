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

| # | Action | Status | What is left |
|---|---|---|---|
| 6 | Approve / deny at the gate | **Done, tested, browser-checked** | Pilot feedback on wording and timing |
| 7 | Native push | Code done, tested. **Needs item 5** | Firebase project, `google-services.json`, `FCM_SERVICE_ACCOUNT` (steps in `mobile-residence/README.md`) |
| 8 | Android build on real phones | **Owner** | Build, install, run the checklist below |
| 9 | Pilot with one or two estates, paper log in parallel | **Owner** | Plan below |

### 6. Approve / deny at the gate
The gate now has a way to ask the house instead of phoning:
- **More people than the resident said:** "Ask the resident in the app" (the phone-call confirmation still works as a fallback).
- **A house locked after wrong words:** the guard can ask the resident to approve the visitor.
- **A visitor with no word:** the guard picks the house, types who the visitor says they are and how many, and the house is asked.
Every resident of the house is notified; the **first answer wins** (settled by the database). A request lasts 3 minutes; an approval can be used once, for exactly that number of people, within 5 minutes, by the guard who asked. A denial is written to the gate log automatically. If nobody in the house has the app, the guard is told at once to phone. A house can have 3 requests waiting, and a guard 30 an hour. The word is never shown to anyone but the resident who made the visit. Requests (and the guard's note) are erased after 30 days; the log keeps 180.
Wording and timings are constants in `worker/src/lib/residence.js` (`REQUEST_TTL_SEC`, `APPROVAL_USE_SEC`).

### 7. Native push
Server: `src/lib/fcm.js` (Firebase Cloud Messaging HTTP v1, signed service-account token, dead tokens removed), `POST /api/me/devices` and `/api/me/devices/remove`, wired into the same notification path as browser push, so every notification (gate requests, arrivals, locks) reaches phones. Phone app: registration, permission card, tap-to-open, sign-out cleanup (`js/native.js`, `residence/prompts.js`). The Android project has the plugin and the Android 13 permission. The lock screen shows titles only by default; have counsel review that (item 4) before turning `NATIVE_PUSH_BODY` on.

### 8. Real-phone checklist (Android build)
Build from CI (`.github/workflows/mobile-residence.yml`) or `cd mobile-residence && npm ci && npx cap sync android && cd android && ./gradlew assembleDebug`. On at least one low-end phone (2 GB RAM, Android 10 or 11) and one recent phone (Android 14+), on mobile data as well as wifi:
1. Install, open, sign in by email, switch between Resident, Security, Manager. Back button never loops.
2. Resident: create a visit, copy the message, see the word. Security (second phone): check the word, let in. The resident's phone buzzes with the app **closed** (after item 7 is set up).
3. Approve/deny: guard asks for a visitor with no word; resident approves from the notification; guard sees Approved within a few seconds. Repeat with Deny and with no answer (wait 3 minutes).
4. Turn on flight mode at the gate: a let-in is saved on the phone and sent when the signal returns, once, not twice.
5. Sign out on a phone, then trigger a request: that phone must not buzz.
6. Note: time to open, any white screens, battery use over a shift.

### 9. Pilot plan (one or two estates)
- Run the **paper log in parallel** for the whole pilot; compare the two every day for the first week (anyone in the paper log but not in the app, and the reverse).
- Pick estates with a manager who will enter the resident list (import from a spreadsheet) and 10 to 30 houses that agree to take part. Brief the guards in person, with a one-page card: "ask for the house and the word; if no word, ask the house in the app; if the app is down, use the paper log".
- Success measures, set before starting: share of visitors let in with an app check, median seconds from "ask the resident" to an answer, guard-reported problems per week, residents still using it in week 4.
- Stop rules: any wrong entry (someone let in who should not have been) is reviewed the same day; if the app is down during a shift the paper log carries on without anyone being turned away.
- Before the pilot: items 1 to 3 and the legal review of the resident and visitor data (item 4) must be done, because the pilot holds real names, phone numbers and visit records.

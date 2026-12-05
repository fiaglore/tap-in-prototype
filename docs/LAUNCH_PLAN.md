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

## Phase 3: Events second

| # | Action | Status | What is left |
|---|---|---|---|
| 10 | Paystack or Flutterwave account, commission rates | **Owner** (tooling built) | Open the account, decide the rates with `worker/scripts/fee-sim.mjs` |
| 11 | Real provider adapter and organiser splits | **Paystack adapter and splits built and tested against a stub.** Not yet run against Paystack | Run the staging checklist below with a test key |
| 12 | Load-test the gate path | Script built and validated locally. **Owner to run against staging** | `worker/scripts/load-gate.mjs`; record the numbers |
| 13 | Small paid-event pilot | **Owner** | Plan below; needs 10, 11, 12 and the legal review |

### 10. Account and commission
Open a **Paystack** business account (Nigeria; needs CAC documents, a settlement bank account and a director's ID: allow days to weeks). Paystack was chosen for the first adapter because it has first-class split payments (sub-accounts), which is how organisers are paid without Tap In holding their money. Flutterwave would need a second adapter (`src/lib/payments/provider.js` is the interface).
Choosing the rates: `node worker/scripts/fee-sim.mjs 500 100` prints, for tickets from N1,000 to N100,000, what the buyer pays, what the organiser gets, the commission, an **assumed** Paystack fee (1.5% + N100, N100 waived under N2,500, capped at N2,000: check Paystack's current pricing and edit the constants) and what Tap In keeps. Things it shows: a flat fee matters on cheap tickets (percent alone can go negative after Paystack's fee), and "buyers pay the fee" adds 6 to 15% to the price of small tickets, which is what organisers will ask about. Set the result as `PLATFORM_COMMISSION_BPS` (basis points, 500 = 5%) and `PLATFORM_FLAT_KOBO` (per ticket). Checkout stays closed until the commission is set.
Open decision (unchanged from the tracker): Paystack's fee is currently borne by Tap In, out of its commission (`fee_mode`, `src/lib/fees.js`). Pricing and refund wording need the legal review.

### 11. What was built
- `src/lib/payments/paystack.js`: initialise a payment, verify the webhook (HMAC-SHA512 over the raw body), refund. A ticket is still only issued from a verified webhook; amount and currency are checked against the order; replays are ignored.
- **Splits:** each organiser sets a payout account (Sales & discounts tab, "Where your ticket money goes"; API `/api/payout-account`). Tap In makes a Paystack sub-account with a 0% share; each payment is sent with `subaccount` and `transaction_charge` = our commission, so Paystack pays the commission to Tap In and the rest to the organiser at the moment of payment. Only the sub-account code and the last four digits are stored. Checkout is refused (409) for an organiser with no payout account.
- The readiness report (`/api/admin/readiness`) flags a missing or non-secret key, an unknown provider and an unset commission.

**To turn it on in staging (test money):**
1. Staging secrets: `npx wrangler secret put PAYSTACK_SECRET_KEY --env staging` with the **test** secret key (`sk_test_...`), and `PAYMENT_WEBHOOK_SECRET` is not used by Paystack. In `wrangler.jsonc` staging vars set `TICKET_CHECKOUT` to `live`, `PAYMENT_PROVIDER` to `paystack`, and the commission variables.
2. In Paystack's dashboard (test mode) set the webhook URL to `https://tap-in-staging.<account>.workers.dev/api/webhooks/payments/paystack`.
3. Run through this checklist and tick each line (these are the parts written from Paystack's documentation and not yet exercised):
   - [ ] Organiser saves a payout account with a Paystack test bank account; the saved name is right.
   - [ ] A test card payment for a "buyers pay" event: the order becomes paid, tickets appear, the organiser's sub-account shows the ticket price and the main account shows the commission.
   - [ ] The same for an "organiser absorbs" event.
   - [ ] A replayed webhook (Paystack dashboard, resend) issues nothing twice.
   - [ ] A wrong-amount case is held for review (use the Paystack test tools or edit an order in staging).
   - [ ] Refund from the organiser console: Paystack shows the refund, and **check which account it was debited from** (the adapter assumes Paystack handles the split reversal; if not, the organiser's balance needs a manual adjustment and the refund policy must say so).
   - [ ] A test dispute: opened and resolved both ways (the adapter maps `merchant-accepted` to lost and `declined` to won: confirm).
   - [ ] Paystack's actual fee on a test transaction matches `fees` in the webhook, and the finance tab reconciles.
4. Production: `sk_live_...` secret, live webhook URL, `TICKET_CHECKOUT=live`, then the readiness report must show no blockers.

### 12. Gate load test
`cd worker && node scripts/load-gate.mjs --base https://tap-in-staging.<account>.workers.dev --tickets 5000 --concurrency 40`. It signs in to staging (demo sign-in only: it refuses any other site), creates an event, imports the tickets, runs the scanners (with 10% repeat scans that must be refused), then downloads the offline list. Pass marks: no 5xx, every answer right, p95 under 800 ms, p99 under 2,000 ms. Run it from Lagos and from a cloud machine, at the size of your biggest expected event (up to 20,000 tickets; the offline list is about 330 bytes per ticket, so roughly 1 MiB per 3,000), and again with two or three runs at once. Local validation (3,000 tickets, in-process database) passed with p95 32 ms, but that number says nothing about Cloudflare and D1: **record the real numbers here**: date ____, tickets ____, scanners ____, p95 ____, p99 ____, scans/second ____.
What it does not cover: live rotating QR codes (secure-QR events) and the browser scanner's own speed; time a few dozen real scans by hand on a phone with a poor signal.

### 13. Small paid-event pilot
- One organiser you know, one event of 100 to 300 tickets, ticket price at least N3,000 (so fees are not eaten by Paystack's flat fee), sold only through Tap In with a link.
- Before: items 10 to 12 done, legal review of the refund and ticket terms, the organiser's payout account verified with a N100 test purchase, support contact on the sales page.
- Day of: gate staff use the scanner app with the offline list downloaded beforehand; a printed backup list at the door.
- After: reconcile `/api/events/:id/finance` against Paystack's settlement report to the kobo; review every order in `review`, `refund_due` or disputed; ask the organiser and 10 buyers what confused them.
- Stop rule: any order paid but without tickets, or tickets without payment, pauses checkout (`TICKET_CHECKOUT=off`) until explained.


---

## Phase 4: Business last

Decide positioning first (item 14), then build only what that decision needs.

### 14. Positioning: visitor and attendance management, not access control (recommendation: your call)
**Recommendation: stay in lightweight visitor management and attendance. Do not sell Business as door access control yet.**
- *Why.* Access control means doors that open: readers, controllers, locks, fail-safe behaviour in a fire, installers and maintenance contracts. None of that exists (the NFC and hardware work has not started), a phone-and-QR system is not accepted as a lock, and a failure mode (a door that stays shut in an emergency, or opens for a screenshot) is a safety and liability problem a small team should not take on. The product that is built and tested is: staff pass, rotating QR at a door scanner or self check-in, visitor invites and walk-ins, who is on site (emergency list), attendance and punctuality, incident log.
- *What to say.* "Know who is in your building and who turned up," not "control your doors." Keep the word "security" for the visitor and incident side.
- *What to stay away from selling:* automatic opening of doors or gates, anything that says it replaces a guard, and anything that implies a staff-monitoring or surveillance product. Selfie checks are an attendance-integrity measure, not a replacement for a supervisor.
- *When to revisit access control.* Only with a hardware partner who owns installation and support, a pilot customer who asks for it and will pay for it, and the rotating-code design (already built) shown to be sound on their readers.
- *Who this is for first.* Offices and sites of 20 to 300 people with a reception or gate, that today run a paper visitor book and a staff sign-in sheet. Estates and event venues are already served by Residence and Events.

If you choose the access-control route instead, items 15 and 16 are not enough: the plan changes to hardware, certification, and a long pilot, and this document would need a new Phase.

### 15. Overnight shifts and exit scans (built, because attendance stays in scope)
- **Overnight groups.** A group's hours can now end earlier than they start (22:00 to 06:00). The evening part is valid on the shift day and the morning part belongs to the previous day's shift. Attendance, performance, self check-in and absence alerts count the early-morning hours towards the day the shift began, and lateness is measured against the start (arriving 00:10 for a 22:00 shift is late; arriving 21:55 is not). Start equal to end is refused.
- **Exit scans.** `POST /api/gate/scan` with `direction: "out"` (a checkbox on the scanner for offices: "Scanning people out (exit)") and `POST /api/checkin/out` (a "Leaving the office? Check out" button after check-in; same rotating code and location check, no selfie, no location stored). They go to their own `exits` table, so entry counts are unchanged. Exit scans are never refused for hours, area or a used pass, only for a code that is not a pass. They need a signal: the offline path does not carry exits.
- **Reports.** The on-site list marks staff as left once an exit follows their last entry. The daily attendance report and CSV add "Last exit scan" and "Hours" (first entry to last exit of the shift day). People never scanned out show no hours; nothing is guessed.
- **What to check on real hardware.** Run one real night shift in a pilot: the person arrives before midnight, leaves after 06:00, and the report shows one shift on the day it began with sensible hours. Check an office in a time zone other than Lagos only if you actually have one; offsets are read from the office, but only Lagos has been tried.
- **Not built:** automatic exit when a shift ends, "forgot to scan out" reminders, break and lunch scans, overtime rules, payroll export. Hours here are presence at the door, not paid time, and the page should not be sold as timekeeping for pay.

### 16. Selfie retention and consent before self check-in goes to customers (built; legal wording is yours)
- **Retention is the office's choice, short by default.** Selfies are kept 7 days by default (0 to 30). `0` checks the live selfie when taken and does not keep the picture. The daily purge deletes each office's selfies at its own number of days. Where a phone was at check-in is deleted after 30 days whatever the setting; the time of arrival stays on the attendance record. Exit scans store no place and no picture.
- **Staff must agree first.** Before a person's first check-in at an office (and again whenever the office changes its keep-days) they are shown a plain notice: what is collected, when the location is used, who can see the selfie, how long it is kept, that it is not used for face recognition, and that they can withdraw. Nothing is recorded until they agree (`needs_consent`). The page offers "Withdraw my consent and delete my selfies and locations", which deletes those for that office at once and asks again next time (their attendance times stay).
- **The organisation takes responsibility.** Self check-in cannot be switched on until the office owner ticks that their organisation is responsible for this staff data under the NDPA and has told staff (`owner_ack_required`). Offices that already had it on were treated as having confirmed. The words of that sentence and of the staff notice (`noticeFor` in `src/routes/checkin.js`) are drafts: **give both to the lawyer in item 4**, including whether staff consent is a valid basis at all for an employee (employment relationships make "freely given" doubtful; you may need legitimate interest with a notice instead, which changes the wording and whether withdrawal deletes).
- **Open decisions for you:** whether 7 days is the right default; whether any customer may be allowed more than 30; whether a customer who refuses must be offered another way to record attendance (the notice says to ask the admin: they must have an answer); whether to offer location-only check-in with no selfie at all (set the selfie mode to Never, already possible).
- **Not built:** a data-subject request page (access and correction), a processor agreement template for customers (Tap In is the processor, the office is the controller; the lawyer should produce this), and an admin view of who has agreed.

### 17. Pricing (framework only, blocked until the payment provider is live)
No code: prices need the provider's real fees and the legal review first. Use this to decide.
- **What costs money:** Resend/SMS per sign-in code, Cloudflare Workers and D1 (flat at this size), push, support time, and for Business the selfie storage (small at 7 days).
- **Suggested shape to test:** per office per month, tiered by number of people with a pass (for example up to 25, 100, 300), all features included; visitor management and attendance in every tier; a free tier of 5 people so a trial needs no sales call. Charge monthly in naira by card or bank transfer; annual at a discount once you have three paying customers who stay.
- **Check before publishing prices:** your cost per active person per month (sign-in codes dominate, so measure it from the pilot), the payment provider's fee on a N-priced card payment, VAT treatment, and what happens when someone does not pay (the site must not lock a gate or a fire list: reduce to read-only, never to "cannot sign in").
- **Do not do yet:** usage-based pricing per scan (staff will resent it and it punishes busy doors), or setup fees that need a contract before the product is proven.
- **Next step:** after the pilot, write down what each pilot customer said they would pay and compare with your cost per person. Only then fix numbers.

### Phase 4 owner checklist
- [ ] Confirm the positioning in item 14 (or choose access control and re-plan).
- [ ] Lawyer reviews the staff notice and the owner acknowledgement (item 16), plus a processor agreement for customers.
- [ ] Pilot one office for four weeks: self check-in on, seven-day selfies, one overnight group if they have one, exit scans at the main gate; compare against their paper sign-in sheet weekly.
- [ ] Decide pricing after the pilot (item 17).

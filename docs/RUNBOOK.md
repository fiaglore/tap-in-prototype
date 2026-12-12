# Operations runbook: environments, deployment, backup and recovery

Written from the code in this repository. Items marked **VERIFY** need someone with Cloudflare access to confirm them against the live account; they have not been checked.

## 1. Environments

| Environment | Worker | Database | Money | Who uses it |
|---|---|---|---|---|
| Production | `tap-in` (`www.tap-in.world`, `office.tap-in.world`, `residence.tap-in.world`) | D1 `tap-in-db` | Real, once a provider is connected | Customers |
| Staging | `tap-in-staging` (`--env staging`) | D1 `tap-in-staging` (empty, test data only) | Test provider only (`TICKET_CHECKOUT=mock`) | The team |
| Local | `npm run dev` | local SQLite | None | Developers |

Rules: staging and production use **different** `SECRET_PEPPER` values. Never copy production data into staging. Never put live payment keys in staging. Production must keep `TICKET_CHECKOUT` at `off` or `live`, never `demo` or `mock`.

One-time staging setup is in the comment block in `worker/wrangler.jsonc`.

## 2. Deploying

1. Open a pull request. The **Worker tests** workflow must pass (`.github/workflows/worker-tests.yml`).
2. Deploy to staging: `cd worker && npx wrangler d1 migrations apply tap-in-staging --remote --env staging && npx wrangler deploy --env staging`.
3. Check staging by hand: sign in, create an event, buy a free ticket, take a mock payment, scan a pass.
4. Production: take a backup first (section 3), then `npx wrangler d1 migrations apply tap-in-db --remote && npx wrangler deploy`.
5. **Apply migrations before deploying code that needs them.** Migration `0017_session_scope.sql` adds a column that every sign-in check reads: deploying the code first signs everyone out and breaks the site until the migration runs.
6. Migration `0018_business.sql` (departments, incidents, team access, visitor check-out) is needed by the Office console screens and by the attendance report: apply it before deploying code that reads it.
7. Migration `0019_ticket_limits_waves.sql` (per-person ticket limits and sales waves) adds columns to `tiers` and a `tier_buys` table. Apply it before deploying code that reads it: the checkout and the public sales page select the new columns. Every existing ticket type starts at 2 tickets per person.
8. Migrations `0020_checkin.sql` and `0021_checkin_selfie_hash.sql` (secure self check-in for offices: location settings on `events`, and a `checkins` table holding each check-in's evidence, including selfies) are needed by the Office console's Self check-in tab and by `POST /api/checkin`: apply them before deploying code that reads them. Self check-in is off for every office until its owner turns it on. Check-in selfies are cleared 30 days after they are taken by the daily purge, so the cron trigger must be running. The page needs the browser's location permission, so `public/_headers` allows `geolocation=(self)`; the phone app has no location permission set up for it yet.
8b. **Hostname change (Tap In Office).** The product moved from `business.tap-in.world` to `office.tap-in.world`. Attach `office.tap-in.world` to the Worker as a custom domain **before** deploying code that redirects to it (worker/README.md, "Setting up office.tap-in.world in Cloudflare"), keep `business.tap-in.world` attached so old links redirect, and add the new host to Firebase's authorised domains.
9. Migration `0022_notifications.sql` (the notification inbox, browser push subscriptions and preferences) is needed by every page that shows the bell and by the actions that send notifications (check-in, revoking a pass, incidents, ticket transfers, refunds): apply it before deploying code that reads it. The in-app inbox works at once. **Browser push stays off until the keys are set:** run `node scripts/make-vapid-keys.mjs` in `worker/`, add the public key to `wrangler.jsonc` as `VAPID_PUBLIC_KEY`, and store the private key with `npx wrangler secret put VAPID_PRIVATE_KEY` (optionally set `VAPID_SUBJECT` to a `mailto:` address). Keep the private key in the password manager; changing the pair makes every browser subscribe again. Pushes carry no text: the browser fetches what is new from the server. Event reminders run from the 15-minute cron and access-ending reminders from the daily one, so both cron triggers must be running; notifications older than 60 days are cleared by the daily purge. Phone-app (native) push is not built yet.
10. Migration `0023_absence_alerts.sql` (two columns on `events` for absence alerts) is read by the check-in settings and by the 15-minute cron: apply it before deploying code that reads it. Absence alerts are off for every office until its owner turns them on (Self check-in tab). The new Performance tab and its CSV exports read existing tables only, so they need nothing else.
11. Migration `0024_residence.sql` (Tap In Residence: estates, units, residents, staff and `estate_events`) is read by `GET /api/residence/me`, by every `GET /api/me` and `/api/claim` (they filter on `estate_events`), by the daily purge and by account deletion: **apply it before deploying code that reads it**, or sign-in checks and `/api/me` fail. It only adds tables. Before the first deploy that serves `residence.tap-in.world`: attach that hostname to the Worker as a custom domain, add it to Firebase's Authorized domains, and set `RESIDENCE_HOST` (in `wrangler.jsonc`). Deploying before the domain exists sends `/residence/` links on the other hosts to a host that does not resolve. Take the D1 export (section 3) first, as for any migration. Removed residents are erased 30 days after removal by the daily purge, so the daily cron must be running. There is no native phone push yet: residents are reached by the in-app inbox and browser push only.
12. Migration `0025_visits.sql` (visits, the gate's record, and a rebuilt `notifications` table that allows the `residence` topic) must be applied **before** deploying the phase 2 code: the Worker reads `visits` and `gate_events` and writes notifications with the new topic. **Take the D1 export first**: this is the one migration that drops and recreates a table (`notifications`, whose rows are copied across by the migration itself; nothing else references it). The migration adds no data of its own. Visits and the gate's record are erased by the daily purge (visits 90 days after they end, the record 180 days), and a 15-minute cron ends expired visits so their words are freed, so both cron triggers must be running.
13. Migration `0026_join_link.sql` (two columns on `estates` and the `estate_join_requests` table) is read by `GET /api/residence/me` (which every Residence page calls) and by the manager's Estate tab: **apply it before deploying code that reads it**, or sign-in to every Residence side fails. It only adds. Migration `0027_unique_words.sql` (two columns on `visits` and a unique index) is read by every new visit; apply it before deploying that code too. Back up the D1 database first, as for any migration.
14. Migration `0028_support_team.sql` (the `staff_members` table for support people added in the console) is safe to apply before or after the code: without it only owners get in, and the Team page lists nobody. Apply it first anyway so adding people works the moment the code is live.
15. Migration `0029_support_tiers.sql` adds `staff_members.tier` (default `care`, so people already added keep what they could do). Apply it **before** the code that reads it: without the column only owners get in (support people are refused until it is applied).
16. Migration `0030_support_tools.sql` adds `sessions.device` and the `system_state` table. Apply it **before** deploying: until the column exists, signing in falls back to storing no device label (it still works), and the health card reads as 'nothing known'.
17. Migration `0031_notes_requests.sql` adds `staff_notes` and `data_requests`. Apply it **before** deploying: until then the Notes card and the Requests page show an error, and deleting an account still works (the notes clean-up is separate and skipped if the table is missing).
18. Migration `0032_error_events.sql` adds `error_events`. Apply it **before** deploying: without the table nothing breaks (failures just are not logged and the Errors page is empty), but the log only starts once it exists. The site notice needs no migration.
19. Migration `0033_gate_requests.sql` (approve / deny at the gate) only adds a table: apply it before deploying code that reads it (the resident home screen asks for pending requests). Requests are erased after 30 days by the daily purge. Migration `0034_device_tokens.sql` (phone push tokens) also only adds a table; push stays off until the secret `FCM_SERVICE_ACCOUNT` is set (see `mobile-residence/README.md`). Keep `FCM_SERVICE_ACCOUNT` in the password manager list of secrets (section 3).
20. Migration `0035_payout_accounts.sql` (organiser payout accounts, and which sub-account each order was split to) only adds a table and one column on `orders`: apply it before deploying code that reads it (checkout reads `payout_accounts` when Paystack is the provider). Paystack setup is in `docs/LAUNCH_PLAN.md` item 11; the secret is `PAYSTACK_SECRET_KEY`.
21. Migration `0036_checkin_consent_exit.sql` (Business: selfie retention, consent, exit scans) adds two columns to `events`, a `checkin_consents` table and an `exits` table. Apply it **before** deploying code that reads it: self check-in reads the new columns on every check-in. Two behaviour changes land with it: (a) selfies are now kept 7 days by default instead of 30 (existing offices are shortened to 7; an owner can set 0 to 30 in the Self check-in tab), and (b) staff must agree to a notice before their next check-in (offices with self check-in already on are treated as owner-acknowledged, but each person is asked once). Tell customers before you deploy. Where a phone was at check-in is now cleared after 30 days by the daily purge (the same cron as the other purges).
22. Migrations only ever add (apart from the one table rebuild in item 12). If a migration must be undone, restore (section 4) rather than editing it.

Rollback of code only: `npx wrangler rollback` (Cloudflare keeps recent versions). Rollback does not undo database changes.

## 3. Backups

- **D1 Time Travel** keeps a point-in-time history of the database. Retention depends on the Cloudflare plan (**VERIFY**: 7 days on Free, 30 days on Paid). Check it: `npx wrangler d1 time-travel info tap-in-db`.
- **Manual export before every production deploy and weekly:** `npx wrangler d1 export tap-in-db --remote --output=tap-in-$(date +%F).sql`. Store the file in encrypted storage that is **not** on the same Cloudflare account. The export contains personal data and hashed secrets: treat it as confidential, and delete old copies according to the retention policy.
- Secrets are not in the database. Keep an offline record of which secrets exist (names, not values) and who can reset them: `SECRET_PEPPER`, `STAFF_IDENTIFIERS`, `ORGANISER_IDENTIFIERS`, `RESEND_API_KEY`, `TERMII_API_KEY` or `AT_API_KEY`, `FCM_SERVICE_ACCOUNT`, `PAYSTACK_SECRET_KEY`, `PAYMENT_WEBHOOK_SECRET`, the provider secret key, `APPLE_*`, `GOOGLE_*`.
- **`SECRET_PEPPER` is critical.** Every invite, one-time code, session, gate key and pass check is keyed by it, and two-step secrets are encrypted under it. If it is lost or changed, all existing passes stop verifying and all sessions and two-step enrolments are invalid. Store a copy in the company password manager.

## 4. Recovery

**A. Bad data change or bad migration (database is up):**
1. Stop writes if possible: deploy a maintenance version or set `TICKET_CHECKOUT` to `off`.
2. Find the time just before the problem and restore: `npx wrangler d1 time-travel restore tap-in-db --timestamp=<UNIX_OR_ISO_TIME>`. Wrangler prints the bookmark to undo the restore.
3. Re-deploy the last good code (`npx wrangler rollback`).
4. Reconcile payments for the gap (section 5).

**B. Database lost or corrupt beyond Time Travel:** create a new D1 database, apply all migrations, import the latest export (`npx wrangler d1 execute <db> --remote --file=backup.sql`), update `database_id` in `wrangler.jsonc`, deploy.

**C. Cloudflare outage:** nothing to do on our side; passes already on phones keep working offline for secure-QR events, and the gate scanner works from its cached list. Tell organisers to use the gate app's offline mode.

**D. Practice it.** Restore into an empty staging database at least once a quarter with `worker/scripts/restore-drill.sh` (it exports, loads, and compares every table's row count), and log it in `docs/RESTORE_LOG.md`: _last tested: never_ (**not yet done**). The drill copies production data, so do the first one before real users sign up, or use a scratch database and delete it afterwards.

## 5. After any outage or restore: reconcile payments

1. In the payment provider's dashboard, list successful charges for the gap.
2. For each, the provider can **resend the webhook**; Tap In handles replays safely (no duplicate tickets).
3. Check `GET /api/events/:id/finance` for each affected event: `reconciled` must be true.
4. Orders in `refund_due` or `review` need a person: refund or approve in the provider dashboard and note the outcome.

## 6. Security incident (summary)

1. Contain: rotate `SECRET_PEPPER`? **No** (that logs everyone out and voids every pass). First: suspend affected accounts from the team console, rotate the affected gate keys, rotate the provider and webhook secrets, set `TICKET_CHECKOUT` to `off` if payments are involved.
2. Investigate with the team console audit log and Cloudflare logs (observability is enabled).
3. Under the Nigeria Data Protection Act 2023 a personal-data breach may have to be reported to the NDPC within 72 hours. Involve the data-protection adviser at once. **This is a legal duty to confirm with counsel; it is not legal advice.**

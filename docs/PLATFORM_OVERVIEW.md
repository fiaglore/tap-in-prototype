# Tap In: platform documentation

*Written 23 December 2026 from the code and configuration as they stand (commit `8f85cc4`). Where something could not be checked live, it says so. No passwords, keys or private data are in this document; secrets are named, never shown.*

**In one sentence:** Tap In replaces paper tickets, wristbands and access cards with the phone people already carry. One platform runs four products, each with its own website, colours and Android app.

---

## 1. The four products

| Product | Who it is for | What it does | Colour |
|---|---|---|---|
| **Tap In** (events and passes) | Event organisers, venues and the people who attend | Organisers create events and issue invite codes or sell tickets. Attendees keep their passes in the app and show a live QR code at the gate. Door staff scan it and see admit or do not admit. | Plum |
| **Tap In Office** | Offices, workplaces, schools | Staff and visitors get passes for the doors they are allowed through, at the hours they are allowed. Staff can check in from their phones (with a location check and an optional selfie). Managers see attendance, visitors and who has not arrived. | Navy |
| **Tap In Residence** | Gated estates and apartment blocks | A resident gives each visitor one secret word. The guard at the gate asks the visitor, types the word, and the screen says Valid or Not valid. Managers run the estate and keep the record. | Burnt orange |
| **Tap In Support** | The Tap In team only | The team's private console: find a person, see why they cannot sign in, fix problems, look up orders and errors, log data requests, show a site-wide notice. | Lime on meadow green |

## 2. Every address

### Websites (all served by one system; see section 5)

| Address | What is there |
|---|---|
| **www.tap-in.world** (also tap-in.world) | The main site for Tap In (events and passes) |
| **office.tap-in.world** | Tap In Office |
| **residence.tap-in.world** | Tap In Residence |
| business.tap-in.world | The old name of Tap In Office. Every address here forwards to office.tap-in.world, so old links and installed copies keep working. |

### Pages on the main site (www.tap-in.world)

| Path | Page | Who uses it |
|---|---|---|
| `/` | Home, with the animated "Tap to enter" opening | Everyone |
| `/enter/` | The opening screen the Tap In Android app starts on | Attendees |
| `/app/` | **Your passes**: sign in, add an invite code, see passes, show the live QR | Attendees |
| `/organiser/` | **Organiser console**: create events, make invite codes, see attendees, live numbers, gate keys, message everyone with a pass | Organisers |
| `/organisers/` | Information page for organisers | Anyone |
| `/play/` | Upcoming public events | Anyone |
| `/e/?id=…` | One event's ticket page | Anyone |
| `/i/#…` | An invitation or visitor link (no app needed) | Guests, visitors |
| `/gate/` | **Gate scanner** for door staff | Door staff |
| `/checkin/` | Self check-in for office staff | Office staff |
| `/signin/` | Landing page for older emailed sign-in links | Anyone |
| `/privacy/`, `/terms/` | Privacy policy, terms of use | Anyone |
| **`/admin/`** | **Tap In Support** (team only) | The Tap In team |
| `/download/…apk` | Android app downloads (section 3) | Anyone |

### Tap In Office (office.tap-in.world)

| Path | Page |
|---|---|
| `/` | Office landing page |
| `/start/` | "Staff or Admin?" chooser |
| `/app/` | Staff: office pass, check in, notifications |
| `/offices/` | **Office console** (admin): people, groups and doors, attendance, visitors, door staff |
| `/checkin/` | Staff self check-in |
| `/gate/` | Door scanner |

### Tap In Residence (residence.tap-in.world)

| Path | Page | Who uses it |
|---|---|---|
| `/` | Landing page | Anyone |
| `/enter/` | "Tap to enter", then the choice of side | Everyone |
| `/start/` | Choose Resident, Security or Manager | Everyone |
| `/join/#code` | The page a resident registers from, using the link their manager shares | Residents |
| `/resident/` | **Resident**: invite visitors, see the word for each, regulars, approvals, messages, notices | Residents |
| `/security/` | **Security**: the gate screen (pick the house, type the word, Valid or Not valid), the entry log, messages | Guards |
| `/manager/` | **Manager**: set up houses and residents, add guards, notices, gate log, move residents | Estate managers |

### Switched off on purpose
`/vendor/`, `/till/` and the wallet tab (customer wallets and vendor tills) are withdrawn. They show "not found" until a licensed payment partner is signed. See section 7.

## 3. The Android apps

Each app is a thin shell around the live website, so a change to the website reaches the app straight away with no app update.

| App | Name on the phone | Opens | Download |
|---|---|---|---|
| Tap In | Tap In | www.tap-in.world | `www.tap-in.world/download/tap-in.apk` |
| Tap In Office | Tap In Office | office.tap-in.world | `www.tap-in.world/download/tap-in-office.apk` |
| Tap In Residence | Tap In Residence | residence.tap-in.world | `www.tap-in.world/download/tap-in-residence.apk` |
| Tap In Support | Tap In Support | tap-in.world/admin/ | `www.tap-in.world/download/tap-in-support.apk` |

- The download addresses fetch the newest build automatically; a new build replaces the old one within a few minutes. The builds are published on GitHub as `events-latest`, `office-latest`, `residence-latest` and `support-latest`.
- **These are test builds signed with a debug key.** Android may warn before installing and people must allow installs from the website. They are not on Google Play.
- **There is no iPhone app.** On iPhone, people use the website and "Add to Home Screen". (Tap In Support and Tap In Residence are installable web apps.)
- What each app asks the phone for: **Tap In** the internet and the camera (the gate scanner and selfie); **Tap In Office** the internet, the camera and location (for the staff check-in); **Tap In Residence** the internet and permission to show notifications; **Tap In Support** the internet only.
- Source: `mobile/` (Tap In), `mobile-office/`, `mobile-residence/`, `mobile-support/`. Built by GitHub Actions on every change.

## 4. How people sign in

- **Email and a 6-digit code.** Someone types their email, we email a 6-digit code (sent through a service called Resend, from `signin@tap-in.world`), they type it in. There are no passwords. The code works for 10 minutes. Limits stop anyone asking for too many.
- **Phone-number sign-in is not available yet.** It needs a text-message provider (planned: Termii or Africa's Talking).
- **Firebase email links were switched off** site-wide; Resend codes are the only email sign-in.
- **Two separate sign-ins:** the "app" sign-in (attendees, residents, office staff) and the "console" sign-in (organisers, office admins, security, managers, estate staff). Someone with both roles is signed in to both without typing a code twice.
- **Tap In Support is team-only:** its sign-in sends a code only to team addresses, and everyone also needs two-step sign-in (an authenticator app).

## 5. How it works (for technical readers)

- **One Cloudflare Worker** serves the websites (`worker/public/`) and the API (`/api/*`, about 270 routes). It decides what to show by the address visited (`worker/src/lib/hosts.js`).
- **Database:** Cloudflare D1 (SQLite), called `tap-in-db`. Changes to its structure are numbered files in `worker/migrations/` (43 so far, the latest `0040`). Rule: they only ever add, and are applied **before** the code that needs them.
- **Code:** plain JavaScript with no build step. 65 test files (about 890 checks) run on every change and must pass before anything is merged.
- **Shared look:** one stylesheet (`css/tapin.css`) holds the colours and fonts. Headings use Zilla Slab, text uses Public Sans, and a monospace face (IBM Plex Mono) is used only for codes. Each product sets its own colour palette.
- **Notifications:** an in-app inbox plus browser push. There is **no native phone push yet** (it needs Google and Apple developer accounts).
- **Scheduled jobs:** every 15 minutes (reminders, ended visits, absence alerts, webhooks) and daily (clean-up of old records, with set retention periods).
- **Privacy by design:** visitor words are never shown to security or managers and are stored as keyed hashes; a resident sees only their own home; records are deleted on a schedule (for example, the gate record after 180 days, visits after 90).
- **Services used:** Cloudflare (hosting, database, logs), GitHub (code, tests and app builds), Resend (sign-in emails), Google Fonts (fonts). Secrets (kept in Cloudflare, never in the code): `SECRET_PEPPER`, `RESEND_API_KEY`, `VAPID_PRIVATE_KEY`, `STAFF_IDENTIFIERS`.

## 6. Tap In Support, in detail

Open **tap-in.world/admin/** (or the Support app). Team members only.

**Who can do what.** Owners are set by an engineer; they add other people on the **Team** page, each at a tier:

| Tier | Can |
|---|---|
| Owner | Everything, including the team and deleting accounts |
| Engineer | Sign-in problems, devices, notifications, errors, the site notice, estate and office tools |
| Customer care | People, passes, invites, events, notes, data requests, sign-in help, estate and office tools, export |
| Finance | Read everything; orders and payments |
| Auditor | Read only, including the audit log |

**What is in it:** Overview (health and counts), People (search; why can't they sign in; devices; notifications; private notes), Invites, Events, Office and Residence pages, **Orders** (read only), **Errors** (the server's own failures), **Requests** (people asking to see, fix or delete their data; 30-day clock), **Team**, and the **Audit log** (everything the team does, who, to whom and why; it cannot be edited). Owners and engineers can also put up a **site notice**: one short message shown at the top of every Tap In page and app.

## 7. Where things stand

**Working and built**
- All four products and their websites; the four Android test apps; the team console.
- Events: invites, public ticket pages, live QR passes, gate scanners and door staff, guest lists and invitations, wristbands, offline gates, Apple and Google Wallet passes (once their credentials are set), a public event list.
- Office: groups, doors and hours, attendance, visitors, secure self check-in, absence alerts.
- Residence: estates, houses and residents, the visit word and the gate screen, wrong-word locks, an offline-safe let-in, the join link, regulars, approve or deny at the gate, messages between residents and security, estate notices.

**Switched off or not finished**
- **Payments.** Paid tickets, wallets, vendors and tills are off. Free tickets and invites work. A payment provider (Paystack is planned) must be connected and tested first.
- **Phone sign-in by text message.** Not available (needs a provider).
- **Native phone push and iPhone apps.** Need Google Play and Apple developer accounts.
- **Real-phone testing.** The apps were built by automation and checked in a browser. They have not been through a full test on real phones at a real gate.
- **Legal review and a security test** (penetration test) are planned and not done.
- **A restore drill** (proving a backup can be restored) is planned.
- Some Resend sender-domain setup depends on settings only the account owner can see; if sign-in emails do not arrive, check that `tap-in.world` is verified in Resend.

## 8. Running it (for the team)

- **Deploy:** open a pull request, wait for the tests, apply any database changes (after taking a backup), then deploy. Details: `docs/RUNBOOK.md`.
- **Backups and recovery:** `docs/RUNBOOK.md`, sections 3 and 4.
- **Going live checklist:** `docs/LAUNCH_PLAN.md`.
- **Developer API for partners:** `docs/API.md`.
- **Technical review notes:** `docs/TECHNICAL_AUDIT.md`. Build history: `docs/IMPLEMENTATION_TRACKER.md`.
- **Everything about the server:** `worker/README.md`.
- **Environments:** production (`tap-in`), a staging copy (`tap-in-staging`, test data only) and local development.

## 9. Words used in this document

| Word | Meaning |
|---|---|
| Worker | The single program, run by Cloudflare, that serves the website and the API |
| D1 | Cloudflare's database |
| Migration | A numbered change to the database's structure |
| Pass | A person's entry right, shown in the app as a live QR code |
| Invite code | A code an organiser gives out that turns into a pass |
| Visit word | The one secret word a resident gives a visitor at Tap In Residence |
| Console | A private management page (organiser, office, estate or support) |
| Owner / tier | A person's level of access in Tap In Support |
| APK | An Android app file |

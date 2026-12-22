# Tap In server

One Cloudflare Worker serves both the website (`public/`) and the API (`/api/*`). Data lives in a D1 (SQLite) database.

| Page | Path | Who it is for |
|------|------|---------------|
| Landing | `/` | Everyone |
| Attendee app | `/app/` | Short onboarding, register, add an invite code, "Around me" view of your passes, show a pass (QR), customise your card |
| Organiser console | `/organiser/` | Sidebar console: create events, generate invite codes, attendees, live numbers, gate key |
| Gate scanner | `/gate/` | Door staff: scan or type a pass, see admit / do not admit |

The card design (colours, finish, pattern, name) is appearance only and is saved in the browser on that device, not on the server.


### Fonts
The site and all four apps (Tap In, Office, Residence, Support) share one type system, set once in `public/css/tapin.css`: **Zilla Slab** for headings (`--display`), **Public Sans** for everything else (`--body`), and **IBM Plex Mono** only where a code must be read exactly (`--mono`: one-time codes, invite codes, tokens, bulk lists). Small uppercase labels use Public Sans, not the monospace face. Every page loads the three families from Google Fonts with one link (the CSP already allows it); change a family in `tapin.css` and in those links together. The phone apps open the live site, so they pick it up with no app update. The lettering inside the logos is artwork and is not affected. `node test/fonts.mjs` checks that every page loads the new fonts, nothing still names the old ones, and monospace is only used for real codes.

## How codes are generated on the back end

Everything random comes from the Workers Web Crypto source (`crypto.getRandomValues`), never `Math.random`. Nothing secret is stored in the clear: the database holds HMAC-SHA-256 hashes keyed with a server-only secret (`SECRET_PEPPER`), so a leaked database cannot be turned back into working codes or tested offline.

| Thing | Format | How it is made | What is stored |
|-------|--------|----------------|----------------|
| Invite code | `PGF-26-VIP-7K4Q-9XM2` | Event prefix (initials of the event name), 2-digit year, ticket-type code, then 8 random characters from a 32-character alphabet with no look-alikes (40 bits). Duplicates are caught by a UNIQUE index and regenerated. | `HMAC(pepper, "invite|" + normalised code)` and the last 4 characters as a hint. The plain code is returned once, when generated. |
| Sign-in code (OTP) | 6 digits | Rejection sampling over random bytes, so every digit is equally likely. Valid 10 minutes, 5 guesses, 5 requests per 15 minutes per phone or email, and 40 per network address. | `HMAC(pepper, identifier + code)`. A new request cancels the old code. |
| Pass | `TP-XXXXX-XXXXX-XXXXX-XXXXX` | `TP` + the pass's random 10-character id + a 10-character check value (first 50 bits of `HMAC(pepper, "pass|" + id)`). Shown as a QR code. | Only the id. The check value is recomputed at the gate, so a forged or edited pass is rejected before the database is touched. |
| Gate key | `GK-XXXX-...` (6 groups) | 24 random characters (120 bits). | Hash and last 4 characters. Rotating it retires the old key instantly. |
| Session | cookie `tapin_session` | 32 random bytes, HttpOnly, SameSite=Lax, 30 days. | Hash only. |

Why a keyed hash and not a plain one: a 6-digit code has only a million possibilities and a 40-bit invite is small enough to enumerate, so plain SHA-256 values could be cracked in seconds if the database leaked. With the secret key they cannot be.

Typing is forgiving: codes are normalised (case, spaces and dashes ignored, `O` read as `0`, `I`/`L` read as `1`) before hashing.

### Race safety

Two people claiming one code, or two gates scanning one pass, are settled by the database, not by application checks:

- Claim: one batch inserts the pass only if the invite is still unused and marks it claimed. `passes.invite_id` is UNIQUE.
- Entry: a partial unique index allows one granted entry per pass per area (unless the event allows re-entry). The second scan hits the constraint and is answered "already used".

## API

Cookie-authenticated unless noted. JSON in, JSON out. Errors look like `{"error":{"code","message"}}`.

| Method and path | Purpose |
|-----------------|---------|
| `GET /api/config` | Mode and whether the server is configured (no auth) |
| `POST /api/auth/otp/request` `{identifier}` | Send a sign-in code (demo mode returns `dev_code`) |
| `POST /api/auth/otp/verify` `{identifier, code}` | Sign in or register; sets the session cookie |
| `POST /api/auth/logout`, `PATCH /api/me`, `GET /api/me`, `GET /api/me/history` | Account |
| `POST /api/claim` `{code}` or `{invite_id}` | Turn an invite into a pass |
| `GET/POST /api/events`, `GET/PATCH /api/events/:id` | Organiser: events |
| `POST /api/events/:id/invites` `{tier_id, count, label?, bound_to?, expires_at?}` | Generate codes (up to 500 per call) |
| `GET /api/events/:id/invites`, `.../invites/:id/revoke` | List and cancel |
| `GET /api/events/:id/attendees`, `POST .../passes/:id/revoke` | Attendees |
| `POST /api/events/:id/gate-key` | Rotate the gate key |
| `GET /api/gate/info`, `POST /api/gate/scan` `{token, zone_id}` | Gate, with `Authorization: Bearer <gate key>` |

## Tap In Office (offices)

Offices are sold as a separate product, **Tap In Office**, on its own hostname, **office.tap-in.world**: the landing page is its root (`/`) and its console is `/offices/`. See "Office subdomain" below. The homepage is about event ticketing and entry; it links to Business once, near the bottom.


An office is an event with `kind = "workplace"`, so it reuses passes, doors (zones), the gate scanner and the scan log.

- **Doors and access groups.** Offices have their own console at `/offices/`, separate from the organiser (`/organiser/`, events only). Each access group (Staff, Contractor, Visitor) opens certain doors and can be limited to days and hours, read in Lagos time (`events.tz_offset_min`, default +60). Overnight shifts are not supported yet.
- **Adding people.** `POST /api/events/:id/people` takes `{ tier_id, people: [{ contact, name? }], access_until? }`. Each person gets an invite tied to their own phone or email, which appears in their Tap In app after they sign in. Bad and duplicate contacts are reported back, not fatal.
- **Visitors and contractors.** `access_until` is copied onto the pass when it is claimed; the gate refuses it afterwards (`expired`). Outside a group's hours the gate answers `outside_hours`.
- **Offboarding.** Cancelling a pass (Who has access) shuts the door at the next scan.
- Staff can enter again and again; offices ignore the event "re-entry" rule.

Migration `0003_workplaces.sql` adds the columns. Apply it with `npm run db:migrate:remote` before deploying.

### Office subdomain

One Worker answers on both hostnames; `src/lib/hosts.js` decides what each one shows, driven by `OFFICE_HOST` and `MAIN_HOST` in `wrangler.jsonc`.

**Each product has its own colours.** `data-brand` on `<html>` (set by `js/theme.js` before first paint) picks a palette in `css/tapin.css`; the font, spacing and shapes are shared. Tap In is plum (the default). Tap In Office is white and navy (`data-brand="office"`: the office hostname, the Business phone app, or `?source=bizapp`). Tap In Residence is burnt orange (`data-brand="residence"`: the residence hostname, the Residence phone app or `?source=residenceapp`, and its own pages `/residence/`, `/resident/`, `/security/`, `/manager/` wherever they are served; the pages also carry the attribute in their HTML so there is no flash of plum). Its dark palette is a warm near-black brown (`#2A1208`) with orange (`#F08A4B`) accents and orange buttons with white text; its light palette is warm white with deep orange (`#A94400` for text, `#B8480A` for buttons). The check marks and refusals at the gate keep the shared green and red. A new product adds its own `:root[data-brand="..."]` block (dark) and a `[data-mode="light"]` block, a lockup in `js/brand.js`, its animated-background palette in `js/liquid.js` and `css/fx.css`, its party colours in `js/rave.js`/`home.css`, its default pass card in `js/card.js`, and its theme and status-bar colours in `js/theme.js` and `js/native.js`. Logo files live in `logo/`.

**Office and the main app are separate products.** The hostname decides which one is asking (`audience()` in `src/lib/hosts.js`, reported by `/api/config`). On the main host `/api/me` and `/api/me/history` leave out office access, `/api/claim` refuses office invite codes (`use_office_app`) and the app tells people with office access that it moved. On the office host only office access appears, and ticket codes are refused (`use_main_app`). The Office app opens on a "Tap to enter" screen with two boxes, **Staff** (`/app/`: office pass, check in, notifications) and **Admin** (`/offices/`); `/start/` is the same choice as a page, used by the Switch tab. With the two hostnames unset (workers.dev, localhost, tests) nothing is separated. Tests: `node test/audience.mjs`.
- **office.tap-in.world**: `/` is the Office landing page (served in place), `/offices/` is the console. `/office/` redirects to `/`, and event pages (`/organiser/`, `/play/`, `/e/`) redirect to www.
- **www.tap-in.world** (and the bare domain): `/office/` and `/offices/` redirect (301) to the office host. The rest is unchanged.
- Shared on both hosts: the API, `/app/`, `/gate/`, `/i/`, `/signin/`, `/privacy/`, `/terms/`. Existing visitor links, scanner links and passes keep working.
- On `workers.dev`, `localhost` or with the two settings unset, nothing redirects, so there is always a way in.
- The session cookie is **host-only**, so people sign in once on each host. Sign-in links are emailed for the host they were requested on.
- `run_worker_first` lists the pages that vary by host (`/`, `/business*`, `/offices*`, `/organiser*`, `/play*`); without it they are answered from assets and never reach the Worker.

**The product was called Tap In for Business until December 2026.** `business.tap-in.world` is kept as `LEGACY_OFFICE_HOST` in `wrangler.jsonc`: every page on it redirects (301) to the same path on `office.tap-in.world` (`/business/` and `/office/` go to `/`), so old links, bookmarks, shared invitation links and installed copies of the first Android build (which open `business.tap-in.world/enter/?source=bizapp`) keep working. `source=bizapp` and the stored `tapin.bizapp` flag are still recognised. The API also answers on the old host. The notification topic key `business` and the migration file `0018_business.sql` keep their names because they are stored in the database.

**Setting up `office.tap-in.world` in Cloudflare, in this order.** Deploying the code first would send visitors to a hostname that does not exist yet.
1. **Attach the hostname to the Worker.** Cloudflare dashboard > Workers & Pages > `tap-in` > Settings > Domains & Routes > Add > Custom domain > `office.tap-in.world` > Add domain. The `tap-in.world` zone is on the same account, so Cloudflare creates the DNS record and the certificate itself. Wait for the domain to show Active (usually a minute; a certificate can take a few more).
2. **Keep `business.tap-in.world` attached** (do not remove it). It is what redirects old links.
3. **Firebase** (Authentication > Settings > Authorized domains): add `office.tap-in.world`, or email sign-in fails there. Keep `business.tap-in.world` while old sign-in emails may still be in inboxes.
4. **Resend** (only if the email fallback is switched on): nothing to change, because emails are sent from `tap-in.world`.
5. **Android App Links:** serve `/.well-known/assetlinks.json` on `office.tap-in.world` with the app's package `world.tapin.office` and its signing key's SHA-256 (see `mobile-office/deeplinks/`). Until then links open in the browser and the app still works.
6. **Deploy** (`npx wrangler deploy`), then check `https://office.tap-in.world/`, `https://office.tap-in.world/offices/` and that `https://business.tap-in.world/offices/` lands on the office host.
Tests: `node test/hosts.mjs`.

## Tap In Residence (gated estates and apartment blocks)

A third product next to Tap In (events) and Tap In Office (offices), on its own hostname, **residence.tap-in.world** (`RESIDENCE_HOST` in `wrangler.jsonc`). Residents invite visitors, security checks them at the gate, managers run the estate and keep the record. In its copy a community is an "estate", a home is a "house" or "flat" (`unit` in the schema).

**Built so far:** phase 1 (estates, houses, residents and staff; the landing page, the "Tap to enter" screen with three boxes, the three sides; the Android shell) and phase 2 (visits, visit words, the gate screen, the entry log; below). **Not built yet:** approve/deny, chat, regulars, home parties (the schema leaves room for them: `visits.req_state`, see `migrations/0025_visits.sql`).

- **Three sides.** **Resident** (`/resident/`, the "app" sign-in), **Security** (`/security/`) and **Manager** (`/manager/`), which share the "console" sign-in. A person matched to several roles does not sign in twice: the account already signed in on the other side is reused (`POST /api/auth/app/link` from the console side, `/api/auth/console/link` from the app side, both now also allowed on the Residence host), with the same "Signed in as ..." strip and **Use a different email** as in Business. `/residence/start/` is the choice as a page, used by the Switch tab.
- **People are matched by phone or email.** A manager creates an estate (they become its first manager), adds houses, and pastes a list or CSV of residents (`phone or email, house, name, optional owner/tenant/member`; a header row is understood; houses that do not exist are created; bad and duplicate rows are reported, not fatal; **Preview** writes nothing). Security and other managers are added the same way. Nobody needs an account first: they claim their place by signing in with the phone or email on file (`GET /api/residence/me` stamps `claimed_at`).
- **Privacy.** A resident sees only their own homes: never the other people in the house and never the rest of the estate. Removed residents are erased after `REMOVED_RESIDENT_KEEP_DAYS` (30) by the daily clean-up. Deleting an account frees the place so the next person with that address cannot claim it; someone who set up an estate must hand it over first. The retention constants for later phases (entry log 180 days, visits 90, chat 30) live in `src/lib/residence.js`.
- **Separation.** The hostname decides which product is asking (`audience()` returns `residence`). `/api/residence/*` answers only on the Residence host (`404 use_residence_app` elsewhere); `/api/me` on each host leaves out the other products' events (an event listed in `estate_events` belongs to Residence and is never shown in Tap In or Office); `/api/claim` refuses an estate invite on the other hosts (`use_residence_app`) and refuses ticket and office invites on the Residence host (`use_main_app`, `use_office_app`) without using the code up. The main and business hosts redirect `/residence/`, `/resident/`, `/security/`, `/manager/` to the Residence host; the Residence host serves its landing page, `/enter/` and `/start/` in place and sends event and office pages to their own hosts.
- **Why a new table rather than a new `events.kind`.** `events.kind` is a CHECK constraint; widening it means rebuilding `events`, which a dozen tables reference with `ON DELETE CASCADE`: too risky for production data. `estate_events` (empty today) marks an event as an estate's instead, and is where home parties will link in.
- **API (phase 1).** `GET /api/residence/me`; `GET|POST /api/residence/estates`, `GET|PATCH .../estates/:id`; `GET|POST .../units`, `PATCH|DELETE .../units/:unitId`; `GET|POST .../residents`, `POST .../residents/import {text, dry_run?}`, `PATCH .../residents/:rid`, `POST .../residents/:rid/remove`; `GET|POST .../staff`, `POST .../staff/:sid/remove`. All manager routes answer 404 to anyone who does not manage that estate. Limits: 5 estates per person, 3000 houses, 12 people per house, 1000 lines per import, 40 imports an hour. `ESTATE_CREATOR_IDENTIFIERS` (optional, comma-separated) restricts who may set up an estate, like `ORGANISER_IDENTIFIERS`.
- **Brand.** Burnt orange accent, the wordmark with RESIDENCE under it (`brand.js`, `logo/tap-in-residence-*.svg`). The lettering is outlined from Inter Bold by `scripts/make-residence-lettering.py`, which reproduces the existing OFFICE lettering exactly before being used for the new phrase.
- **Phone app.** [`../mobile-residence/`](../mobile-residence/README.md). Notifications: there is **no native phone push yet** (no Google or Apple developer account; FCM and APNs are not built). Approve/deny requests will reach residents through the in-app inbox and browser push (`src/lib/inbox.js`, `src/lib/push.js`) and short polling while the app is open. That is the biggest weakness of the product until real phone push exists: a resident whose app is closed will not be alerted.

### Visits and the gate (phase 2)
- **A visit** (`POST /api/residence/visits`) is made by one resident for one of their houses: type **guest, delivery or contractor**, optional name, headcount (default 1), window, and entry mode **single** (default), **re-entry** (as often as needed during the window) or **standing** (no end). Contractors also give company, plate (optional) and working days and hours (`src/lib/schedule.js`); plate, company and days are refused for anything else. Delivery lasts 12 hours by default, other visits the rest of today. A resident sees only their own visits (`GET /api/residence/visits`) and can cancel them.
- **The word.** One word per visit, never a code, link or QR. The server suggests words from a curated list (`SUGGESTED_WORDS` in `src/lib/words.js`: easy, distinct, at least six letters) or the resident types their own: at least 6 letters, letters only, not on the common-words list, not a pattern like `abcdef`, and not active for that house (the database enforces this: `uq_visits_word`). **No word is held by two visits anywhere**: not in the same house, not in another house, not in another estate. The database enforces it (`uq_visits_word_key`, a house-free keyed hash, migration `0027`), suggestions skip every word in use, and typing a word that is taken is refused. A finished visit's word stays out of use for `WORD_COOLDOWN_DAYS` (30) and is then given out again; the suggestion list has 368 words, and when every single word is in use the server falls back to two suggested words run together (`lanternmeadow`), so a free word always exists. The exception will be a resident's regular visitors, which keep their own word (`visits.regular_id`, built with regulars). Matching at the gate is still inside the house. Only `HMAC(pepper, "visitword|<house>|<word>")` is used to match; the resident's app shows the word back from an AES-GCM copy sealed under a key derived from the pepper and the visit id, erased when the visit ends. **No route returns a word to security or to a manager** (a test searches every guard and manager response for every word issued).
- **The gate** (Security side). The guard picks a house (`GET .../gate/houses?q=` returns names only) and types what the visitor says (`POST .../gate/check`). The answer is **valid** (with a short-lived ticket and display information: type, name, expected headcount, and company and plate for contractors), **not valid**, **not valid now** (right word, wrong time, not counted as a wrong try) or **locked**. The guard enters how many arrived and lets them in (`POST .../gate/admit`, needs the ticket). If the number differs from the resident's, entry is refused until the guard records that the resident confirmed it by phone; this is logged and the resident is told. That is a stopgap: the in-app Approve / Deny request replaces it in the next phase.
- **Wrong words.** `WRONG_TRIES_BEFORE_LOCK` (3) wrong words at a house within 10 minutes stop word checks there (even the right word), tell that house's residents and the managers, and log a lock. `ESTATE_FAILS_BEFORE_ALERT` (6) wrong words anywhere in the estate within 15 minutes alert the managers (not repeated for 30 minutes). Guards are limited to 90 checks a minute, residents to 60 new visits an hour. What a visitor said wrongly is never stored.
- **Weak signal.** A word can only be checked with a connection, because the word is not on any phone. Letting people in is saved on the guard's phone and sent again until the server has it; each entry carries a `client_id` so a retry is recorded once, and a single-entry word lets one group in even if two guards check it at the same moment.
- **Records.** `gate_events` holds entries, wrong words, locks and turn-aways. Guards see the last 24 hours without other guards' names (`GET .../gate/log`); managers see up to 90 days and download a formula-safe CSV (`GET .../log`, `.../log.csv`). Retention: visits 90 days after they end, the gate record 180 days (`src/lib/residence.js`).
- **Notifications.** A resident is told when their visitor arrives (and about a locked house); managers are told about alerts. They use the existing inbox, bell and browser push (new topic `residence`, which can be muted) and the page refreshes every 15 seconds while open. There is no native phone push yet.
- **People who leave.** Removing a resident, or a resident deleting their account, cancels their active visits at once.
- Migration `0025_visits.sql` adds `visits` and `gate_events` and rebuilds `notifications` to allow the new topic (its rows are copied across; a test checks it).

### Residents registering themselves (join link)
- **The manager shares a link** (Estate tab, "Invite residents"): **Share on WhatsApp** opens WhatsApp with a ready message, **Copy link** copies it. Each house in the list also has its own WhatsApp button, which opens the link with that house already chosen. The link is `https://residence.tap-in.world/join/#<code>`; the code stays after the `#`, so it never reaches server logs.
- **Rotating messages.** The WhatsApp/copy text is one of three friendly messages (`public/residence/invite-messages.js`). The card shows the one that will go out; sharing it, copying it, or pressing **Different message** moves to the next. The position is remembered on that device only. Houses shared one at a time get the house name in front.
- **House picker.** Residents (join page) and guards (gate) choose the house from a compact drop-down of the houses the manager set up: a list about six rows tall that scrolls inside itself, so 100+ flats never stretch the page. Typing narrows it. The server returns the whole list (up to 400) in natural order (A2 before A10) when nothing is typed, and the best 50 matches for a typed search; it carries only house names, never who lives there.
- **The code is worked out, never stored** (`src/lib/joinlink.js`): the estate id plus a keyed check value of `(estate id, join_gen)`. **Make a new link** raises `join_gen` and the old link stops working at once; **Turn the link off** disables it (`estates.join_enabled`). Migration `0026_join_link.sql`.
- **The link only lets someone ask.** They open it (the estate's name is shown, nothing else), sign in, find their house by name (names only, never who lives there), say whether they own or rent, and send a request (`POST /api/residence/join/request`). A manager sees who (name, verified phone or email, house) under **People, Waiting for approval**, can correct the role or house, and **Approves** or **Declines**. Approving makes them a resident straight away (their phone or email was verified at sign-in) and tells them; a decline is shown to them for a week. Managers are notified of new requests (bell, topic `residence`).
- **Limits.** Looking up the estate: 60 an hour per network. Searching houses: 200 an hour per person. A person can make 5 requests a day (only real requests count) and an estate holds at most 300 waiting requests. A request is erased 30 days after it is decided, or made if nobody answered, and when the person deletes their account.
- **Sign-in link fix.** The emailed sign-in link used to send everyone to `/app/` and into the app's session. Security and Manager need the console session, so those people arrived signed in to the wrong thing and were asked to sign in again (another email, drawing on the same Firebase cap). The link now returns people to the page they started from (`js/signin-return.js`: only known pages, `#` kept), and to the right session.
- Tests: `node test/residence-join.mjs`.

### Residence subdomain
Set it up in this order: (1) attach `residence.tap-in.world` to the `tap-in` Worker as a custom domain (Workers & Pages > tap-in > Settings > Domains & Routes); (2) in Firebase, Authentication > Settings > Authorized domains, add `residence.tap-in.world`, or email sign-in fails there; (3) apply migration `0024_residence.sql`; (4) deploy. Deploying first would send the `/residence/` links on the other hosts to a hostname that does not exist yet. Tests: `node test/residence.mjs`, `node test/residence-visits.mjs`, `node test/residence-join.mjs`, `node test/residence-hosts.mjs`, `node test/residence-app.mjs`.

## Events and concerts (phase 2)

- **Ticket limits.** A ticket type can have a limit (the most tickets that may be issued; cancelled invites free their place). It is checked inside the database insert, so two buyers cannot both take the last ticket, and a batch that does not fit issues nothing (`409 sold_out`). Organisers change limits and prices in the Tickets tab (`PATCH /api/events/:id/tiers/:tierId`); a limit cannot go below what is already issued. The public page shows "Sold out", and "Only N left" once it is 20 or fewer, and never the real counts.
- **Sales window.** `sales_start` and `sales_end` limit when the public page sells (`sales_not_open`, `sales_closed`). Organisers can still issue codes themselves outside it. `sales_start` cannot be later than the event's date (`sales_open_after_event`), when creating, editing the window, or moving the event earlier; the date boxes in the console enforce it too.
- **Live QR.** Turn on `secure_qr` for an event and the app never receives the permanent pass code. It asks `GET /api/me/passes/:id/live` every 20 seconds for a code that is good for about 90 seconds, so a screenshot is useless almost at once. The gate refuses the permanent code on such an event (`static_pass`) and old codes (`stale_code`). Phones need a connection at the gate, so it is off by default.

Migration `0005_event_sales.sql` adds the columns.

## The Play page (public events)

`/play/` lists upcoming events, and each card opens that event's own ticket page (`/e/?id=...`). `GET /api/public/events` returns only events with `listed = 1` that are upcoming (until about 12 hours after they start; undated events stay), soonest first, up to 60, with just a name, venue, city, date, sales state, a sold-out flag and the cheapest price. No codes, keys or counts. New events are listed by default and the organiser can untick "Show on the public Play page" for a private event (in the create form, or later in the event's Gate key & rules tab). Offices are never listed, and events that existed before migration `0007_listed_events.sql` stay unlisted until their organiser turns it on. The organiser console shows its sign-in at the top of the page.

## Selfie on the pass

A pass is only as good as the check at the door, and a name alone cannot be matched to a face. With **Selfie check** on (a setting per event or office; offices default to on), a person adds a selfie when they claim a pass, and door staff see it next to their name on every scan.

- **Capture.** In the app (and on the ticket page) the browser opens the camera, crops the picture square, shrinks it to 256px and re-encodes it as a JPEG (which drops camera metadata such as GPS). If the camera is unavailable there is a file-picker fallback. `js/selfie.js`.
- **Claiming.** If the event asks for a photo and the person has none, `/api/claim` and the public buy endpoint answer `428 photo_required` *without* using up the invite; the app takes the selfie and retries.
- **At the gate.** The scan response carries `photo` (a data URL) for every scan of a known pass at that event, refusals included, because a refused "already used" scan shown with the face is how staff spot a shared screenshot. `photo_new` flags a photo added or changed in the last 24 hours, and `photo_missing` flags a pass with no photo (so staff check ID instead).
- **Storage and privacy.** One small photo per person in `user_photos` (base64 text, 60 KB limit, validated server-side: JPEG only, 96 to 640 px, no EXIF/XMP/comment segments). It is returned only to its owner (`GET/PUT/DELETE /api/me/photo`) and inside a gate scan for an event that asks for it. Organisers see only whether a photo is on file; it is never listed, exported or shown to other events. People can delete theirs any time (Me tab). Changing it is limited to 6 a day, and the daily clean-up deletes a photo a month after it was last set unless its owner still has an active office pass or a recent event pass.

**What it does not do.** It does not prove the photo is of the account holder or that a real person took it (there is no liveness check), so someone who deliberately uploads another person's face can still pass it on. It makes casual sharing, screenshots and resale visible and awkward, and the "photo changed recently" flag makes a last-minute swap stand out. A face photo is sensitive personal data: tell people why you collect it, and take advice on Nigerian data-protection rules before relying on it.

Migration `0006_photos.sql` adds `events.require_photo` and the `user_photos` table.

## Payments (phase 3: customers and vendors)

**Withdrawn for now.** `PAYMENTS_MODE` is `off` in `wrangler.jsonc` until a licensed payment partner is signed: the wallet tab is hidden in the app, `/vendor/` and `/till/` answer with the not-found page, and every wallet, vendor and till API route returns `404 payments_unavailable`. Ticketing is unaffected. Set it back to `demo` to bring the demo back.

**Demo money only.** In `demo` mode wallets hold play money, top-ups and payouts are only recorded, and nothing real moves. In `live` mode the server refuses top-ups and payouts (`501 payments_not_connected`) until a payment provider is wired in. Holding or moving real customer money in Nigeria also has regulatory requirements (licensing, KYC, settlement through a licensed partner), so take advice before going live.

- **Customer** (`/app/`, Wallet tab): a balance, demo top-ups, and "Pay a vendor". The customer enters an amount and shows a pay code (QR). The amount is inside the signed code, so the vendor can only charge exactly that, the code works once, and it expires after about 5 minutes.
- **Vendor** (`/vendor/`): create a business and get a till key (shown once, stored only as a hash). See sales, refund a payment (once, out of the business balance), record a payout, make a new till key, and choose whether to appear in the public "Tap In enabled" list.
- **Till** (`/till/`): a device enters the till key, then scans or types the customer's pay code. The till never sees the customer's balance.
- **API:** `GET /api/wallet`, `POST /api/wallet/topup`, `POST /api/wallet/pay-code`; `GET/POST /api/vendors`, `GET/PATCH /api/vendors/:id`, `POST /api/vendors/:id/{till-key,refunds,payout}`; `GET /api/till/info`, `POST /api/till/charge`; `GET /api/public/vendors`.
- **Money safety.** Amounts are integer kobo. Every movement is one database batch (one transaction) with its ledger row. Balances have `CHECK (>= 0)`, so the database itself refuses an overdraft, even when two payments race. A unique index makes a pay code chargeable once, and another allows one refund per payment. A test checks that wallets + vendor balances + payouts always equal top-ups.

Migration `0004_payments.sql` creates `wallets`, `vendors` and `ledger`.

## Editing an event after setup

Console tab **Edit details** (events and offices):
- Name, venue, city and date (`PATCH /api/events/:id`). The invite-code prefix stays as it was, so codes issued
  before a rename keep working.
- Areas (doors): add, rename, and remove until someone has been scanned there and as long as no ticket type is left
  without an area (`POST /api/events/:id/zones`, `PATCH|DELETE /api/events/:id/zones/:zoneId`).
- Ticket types (access groups): rename, change which areas they open and, for offices, the days and hours
  (`PATCH /api/events/:id/tiers/:tierId`); add new ones with price and limit (`POST /api/events/:id/tiers`); remove one
  only while nothing has been issued for it (`DELETE …/tiers/:tierId`). Area and hour changes apply at the next scan.

## Attendance (Tap In Office)

Console tab **Attendance** (offices): pick a range (this week, last 7 days, last week, this month, last month, or any
dates up to 92 days) and a grace period. Days are in the office's time zone.
- Per person: days in against days expected (their group's working days), attendance %, late days (first scan after
  the group's start time plus the grace), average arrival, and, for 14 days or fewer, the arrival time each day.
  Groups with no set hours are never late. There is no exit scan, so "last seen" is the last door used, not a leaving time.
- Per day: expected, in, late, visitors. Visitors (invited and walk-in) are listed separately.
- People given access who have not added their pass yet are counted separately, not as absent.
- CSV: `/api/events/:id/attendance.csv?type=daily|summary|visitors&from=YYYY-MM-DD&to=YYYY-MM-DD&grace=15`
  (daily rows, one row per person, or the visitor log), formula-safe.

## Visitors (Tap In Office)

Visitors are guests of kind `visitor` (migration 0010 adds `host`, `purpose`, `valid_from`, `valid_until`, `walk_in`).
- **One-tap visitor link** (console tab **Visitors**): name, phone or email, who they are visiting, reason, the visit
  window (default: the rest of today, office time) and the group (which doors). The visitor opens `/i/#<token>` (no app,
  no account) and shows the QR. The gate refuses it before the window (`outside_hours`) and after it (`expired`).
- **Walk-in check-in** (door scanner, offices only): name, who they are visiting, phone (optional), reason, group.
  `POST /api/gate/walkin` records the visitor, lets them in at that door against the signed-in steward, and returns a
  link valid to the end of the day (with a "Send their pass on WhatsApp" button). Walk-ins need a connection.
- The Visitors tab lists today, upcoming and the past 30 days, with who they visited, how they came (invited or walk-in)
  and when they arrived. Host notifications need an SMS or email provider, which is not connected yet.

## Apple Wallet and Google Wallet

"Add to Apple Wallet" and "Save to Google Wallet" appear on Tap In passes, invitations and visitor passes once the
credentials below are set as Worker secrets (`npx wrangler secret put NAME`); until then they are hidden and the
endpoints answer `404 wallet_not_set_up`. The wallet pass carries the same code as the Tap In pass, so the gate needs
no changes. Live-QR events are not offered (a wallet pass cannot change its code every 30 seconds).

**Apple** (needs an Apple Developer account):
1. Certificates, Identifiers & Profiles: create a Pass Type ID (e.g. `pass.world.tap-in`), then a Pass Type ID
   certificate for it, and download Apple's WWDR intermediate certificate (G4).
2. Export the certificate and key as PEM: `openssl pkcs12 -in pass.p12 -clcerts -nokeys -out pass-cert.pem` and
   `openssl pkcs12 -in pass.p12 -nocerts -nodes -out pass-key.pem`; `openssl x509 -inform DER -in AppleWWDRCAG4.cer -out wwdr.pem`.
3. Secrets: `APPLE_PASS_TYPE_ID`, `APPLE_TEAM_ID`, `APPLE_PASS_CERT` (pass-cert.pem), `APPLE_PASS_KEY` (pass-key.pem,
   PKCS #8 or PKCS #1), `APPLE_WWDR_CERT` (wwdr.pem).

The `.pkpass` (`src/lib/wallet.js`, `zip.js`, `cms.js`) is a stored ZIP with a SHA-1 manifest and a detached CMS
signature made with WebCrypto; `test/wallet.mjs` verifies it with openssl using a throwaway certificate.

**Google** (needs a Google Wallet issuer account, approved by Google for public use):
1. In the Google Pay & Wallet Console, note the Issuer ID. In Google Cloud, create a service account, enable the
   Google Wallet API, add the service account as a user of the issuer, and download its JSON key.
2. Secrets: `GOOGLE_WALLET_ISSUER_ID`, `GOOGLE_WALLET_SERVICE_ACCOUNT` (the whole JSON key).
The link is a signed "save to wallet" JWT that carries a generic class and object; no other API call is needed.

## Printed wristbands

A physical way in instead of a phone or a paper ticket, **made only for confirmed guests**. Console tab **Guest list**, card **Wristbands**.
- **Who is confirmed.** People who replied **Yes** to an invitation (as many wristbands as they said are coming), holders of a **Tap In pass**, and holders of an **imported ticket**. Everyone else (replied No, no reply, nobody in particular) is refused (`not_confirmed`). There is no way to make anonymous wristbands. Someone already inside is refused (`already_entered`). Events only, not offices.
- **One per person.** A party of 3 gets 3 wristbands, each with its own code, scanned separately, so the arrivals are people, not parties. The sheet shows name, table, ticket type, "2 of 3", QR and the readable code `WB-XXXXX-XXXXX`; "Download codes (CSV)" gives the same for a wristband printer.
- **The original stops admitting.** Once someone has wristbands, their phone invitation, pass or old imported code is refused at the gate with "Wristbands were made for this ticket" (`use_wristband`), so nobody gets in twice. This is also sent to offline scanners (`wristbanded` in `/api/gate/list`).
- **Reprint and replace.** Codes are worked out from the event key, the person, their seat and a generation (`wristbandCode` in `src/lib/codes.js`), so a sheet can be reprinted at any time; only hashes are stored. A lost wristband is cancelled in the guest list (its code stops working); making wristbands for that person again gives that seat a new code.
- **At the gate** a wristband is an imported-ticket row pointing at the original (`guests.wristband_of`), so the scanner, offline mode and the once-per-area rule work unchanged, and each person still gets the ticket type's areas. Selfie checks do not apply to wristbands (the scanner says "check ID").
- **Counts.** A ticket with wristbands is counted through its wristbands, never twice, in the overview and the report (`wristbands` in the report's guest list).
- API: `GET /api/events/:id/wristbands` lists the confirmed people and how many wristbands each has; `POST /api/events/:id/wristbands { people: [{ kind: 'guest' | 'pass', id }] }` makes whatever is missing and returns every active wristband for them (so it also reprints). Migration `0011_wristbands.sql` adds the columns; apply it with `npm run db:migrate:remote` before deploying. Tests: `node test/wristbands.mjs`.

## Gate team and the event report

- **Gate team** (console tab; "Door staff" for offices): the organiser adds each steward by name and gets a one-time
  scanner link and QR code (`/gate/#k=ST-…`). Opening it signs that phone's scanner in as the steward and keeps it
  signed in. Only a scrambled copy of the key is stored, and removing a steward stops their scanner at the next scan.
  Every scan records `steward_id`; the shared gate key still works as a backup and its scans show as "Shared gate key".
- **Report** (console tab): tickets issued and used, no-shows, refusals grouped as fake / reused / screenshot /
  cancelled / wrong area / wrong time, an estimated "value protected" (fake + reused + screenshot attempts × average
  paid ticket price), the busiest minute, entries over time, each steward's lane (admits, refusals, busiest minute,
  average per busy minute), and "worth a look" prompts (shared-key scans, a steward who never refuses while others do,
  tickets shown again 3+ times, bursts of fake codes). Printable, and `/api/events/:id/scans.csv` exports every scan
  (no phone numbers or emails; formula-safe cells).

## Guest lists: invitations and imported tickets

Both live in the `guests` table (migration 0009) and need no Tap In account. Console tab: **Guest list**.

- **Invitations** (weddings, parties, launches). The host adds guests, one per line: name, phone or email, party
  size (1 to 20), table. Each guest gets a link (`/i/#<token>`, sent by copy, WhatsApp, or the CSV of links). The
  invitation page shows the event, their party and table, takes the RSVP (yes with how many, or no), and shows the
  entry QR (`TG-…`). One scan lets the whole party in (the RSVP number if they answered, otherwise the party size).
  Link and code are derived from the guest id with HMAC, so nothing secret is stored; cancelling the guest stops both.
  New event form: "Start from the private-event setup" pre-fills one entrance, a free Guest ticket, unlisted.
- **Imported tickets** (sold on another platform, Instagram, bank transfer). Paste or upload a CSV; columns are found by
  header (code / barcode / reference, name, ticket type) or assumed in that order. Codes are stored as
  HMAC(pepper, event + code), normalised for case, spaces and dashes, and are only valid at that event. A ticket type
  named in the list is matched to the event's; otherwise the chosen default is used. Repeats are skipped.
- At the gate, the scanner accepts Tap In passes, invitation codes and imported codes, with the same rules (area,
  re-entry, single use, cancelled). The camera also reads common barcodes (Code 128, EAN-13, PDF417 and others) where
  the phone supports them. Guests are counted in the overview, report and CSV.

## Offline gates

- **Passes.** The app keeps the signed-in person's passes on the phone (cleared on sign out) and a service worker
  (`/app/sw.js`) keeps the app itself, so passes open with no signal. Live passes come with a rolling key
  (`roll_key` in `/api/me`); the phone makes a new `TR-…` code every 30 seconds from it, corrected by the server time,
  so screenshots still go stale with no connection. Key chain: event offline key = HMAC(pepper, "offline|" + event),
  pass key = HMAC(event key, "pass|" + pass), code mac = HMAC(pass key, "roll|" + window). The gate accepts `TQ`
  (server-made) and `TR` codes.
- **Scanners.** A signed-in scanner downloads the event's list every minute (`GET /api/gate/list`: rules, tickets with
  first name and initial, entries so far, imported-code hashes, the event offline key) and keeps it on the phone, with
  a service worker (`/gate/sw.js`) for the page. With no signal (or no answer within 6 seconds) it decides each scan
  itself with the server's rules (`public/js/offline.js` mirrors `codes.js` and `schedule.js`, and a test checks they
  agree), queues it, and sends the queue with `POST /api/gate/sync` when the signal returns. Offline scans are stored
  with an `OF` id prefix and the steward; resending is harmless.
- **Limits.** Scanners that are offline at the same time cannot see each other's entries: a ticket let in at two of
  them is recorded with reason `offline_duplicate` and flagged in the report. Offline, a plain `TP`/`TG` code is
  accepted if its ticket is on the list (its mac needs the server's secret), and server-made `TQ` codes are refused as
  out of date (the app shows `TR` codes). Photos are not downloaded; offline scans at photo events say "check ID".
  Removing a steward takes effect at their next sync.

## Link previews, privacy and terms

- Every public page has Open Graph tags and the share image `public/og.png` (1200x630). Static pages point at
  `https://www.tap-in.world` (the custom domain; `tap-in.world` redirects to it). Change them if the domain changes.
- Ticket sales pages (`/e/?id=…`) get the event's name, place and date written into their title and preview tags by
  the Worker (`salePageHtml` in `src/routes/public.js`), using the host the link was opened on.
- `/privacy/` and `/terms/` are plain pages linked from the footers, every sign-in form and the app's Me tab.
  They describe what the code actually stores; update them whenever that changes. Contact: hello@tap-in.world.

## Support console (Tap In team only)

`/admin/` is a console for the Tap In team to solve people's problems: find a person, see their passes, invites and recent entries, and fix things.

**Who gets in.** The team list is the Worker secret `STAFF_IDENTIFIERS` (comma-separated emails or phone numbers). Nothing is in the repository. It fails closed: with no list, in `demo` sign-in mode, signed out, or not on the list, every `/api/admin/*` route answers a plain 404, so the console's existence is not revealed. Team members sign in with the normal verified sign-in (Firebase email link or live code). Console sessions last 8 hours, then ask again.

**Owners, and support tiers.** The secret list are the **owners**: they can do everything. An owner opens **Team** in the console and adds people by email (up to 25) at a **tier**; each must sign in with that verified email and set up two-step sign-in like everyone else. Tiers (`src/lib/tiers.js`, one table, enforced on the server for every `/api/admin` route and only mirrored by the page):

| Tier | Can | Cannot |
|---|---|---|
| Owner | everything, including the team and deleting accounts | |
| Engineer | sign-in help (sign out, send link, clear limits), Office and Residence tools, plus (as they land) devices, notifications, errors, site notice | suspend or rename people, passes, invites, events, export a person's data, orders, the team |
| Customer care | people, passes, invites, events, sign-in help, Office and Residence tools, export | errors, site notice, money actions, the team, deleting accounts |
| Finance | read everything, orders and payments | change people, passes, events, or anything else |
| Auditor | read everything, including the audit log | change anything |

**Sign-in help, devices, notifications and health.** On a person's page: *Why can't they sign in?* (their limit and when it clears, a locked code, suspension, Firebase's daily cap, our provider failing, with a plain next step), *Where they are signed in* (each device with a coarse label such as "Android · Chrome", and a button to sign one device out), and *Notifications* (whether any phone or browser allowed pushes, failing devices, topics they turned off, and a test notification limited to three an hour). The label is worked out from the browser's description at sign-in and only the label is stored (`sessions.device`). On Overview, engineers and owners see **Service health** (sign-in mode, Firebase email and whether its cap was hit, our email provider and its last failure, push keys, payments) and can send themselves a test email. What the service last saw fail is kept in `system_state` (migration 0030), one overwritten row per fact. Tests: `node test/admin-support.mjs`.

**Notes and data requests.** *Notes* on a person's page are private to the team: plain text up to 1,000 characters, never edited, with the author's name. Owners, customer care, engineers and finance can write them; the author or an owner can delete one (with a reason, audited); the text is not copied into the audit log and the notes go when the account is deleted. *Requests* (nav) is the log of people asking to see, correct or delete their data. Staff log each one the day it arrives (how it came, an optional date, matched to an account when the contact is known); it gets a 30-day due date and shows days left or "late by"; closing needs a note of what was done. A finished deletion request keeps that it was done, not who asked. Closed requests are purged after two years. Owners and customer care log and handle them; everyone on the team can read. Overview shows how many are open and late. Nothing here is shown to the person and no app has a request button (decided: console only). Tests: `node test/admin-requests.mjs`.

**Orders and payments (read only).** *Orders* (nav, for owners, finance, customer care and auditors) finds an order by its id, the provider's reference, or the buyer's name, email or phone, and lists **Needs a person**: held for review, a refund owed or in progress, an open dispute, or paid for more than 15 minutes with no tickets issued. An order shows the buyer, event, tickets issued, every amount, the ledger, whether the books add up, and what the payment provider told us. Opening an order is in the audit log. It is read only on purpose: money moves only through the provider-confirmed paths (organiser refunds and the payment webhook), so there is no refund or status button here; support-initiated refunds would need the payment provider wired in first. Overview shows how many orders need a person. Nothing shows a card detail, a provider secret or a webhook body. Tests: `node test/admin-orders.mjs`.

**The Tap In Support app.** The console is also an app, for the team only. *On Android:* `mobile-support/` is a Capacitor shell (app id `world.tapin.support`, name "Tap In Support") that opens `https://tap-in.world/admin/?source=supportapp` and may only navigate to `tap-in.world`; it asks for the internet and nothing else, and claims no web links (that host is shared with the main Tap In app). `.github/workflows/mobile-support.yml` builds a debug APK on every change under `mobile-support/` and, on main, publishes it as `releases/download/support-latest/tap-in-support.apk`; the console's sign-in page links to it on Android phones. *On iPhone and desktop:* `/admin/` is an installable web app (`/admin/site.webmanifest`, scoped to `/admin/`; icons from `scripts/make-app-icons.cjs support`), with an "Install as an app" button where the browser offers it and an Add to Home Screen hint on iPhone. **Only the team can sign in:** the sign-in screen uses `POST /api/auth/staff/request`, which sends a link or code only to an address on the team (owners, or active support people). Anyone else gets the identical answer and nothing is sent, no account is made and nothing is recorded; the network flood limit still applies. Signing in some other way still ends at "No access", and everyone needs two-step sign-in, an 8-hour session, and their tier. Icon and splash sources: `scripts/make-support-assets.cjs`. **The APK was not built or run on a phone while writing it** (no Android SDK here): the first CI run is its first real build. Tests: `node test/admin-signin.mjs`, `node test/support-app.mjs`.

**Site notice and errors (engineers and owners).** *Site notice*: on Overview an engineer can put one short message (up to 240 characters, as a heads-up, warning or problem, for 1 hour to 14 days or until cleared) at the top of every Tap In page and app. Every page loads `/js/notice.js`, which reads the public `GET /api/notice` (no sign-in, cached 30 seconds) and shows the message as plain text, never HTML; a person can dismiss it for that tab. It is stored in `system_state` (no extra table), setting and clearing it need a reason and are audited with the words shown. *Errors* (nav): the server's own failures (unhandled exceptions and 5xx answers), grouped by route and as a latest list, for the last hour, day or week. It records only when, the route (ids replaced by `:id`), status, code and a short message with emails, numbers and long tokens blanked; no user, no address, no body. At most 200 an hour are kept, 5,000 in all, removed after 14 days (migration 0032). Overview shows the count for the last hour. Tests: `node test/admin-notice-errors.mjs`.

Anything that changes something and is not in the table needs Owner or Customer care, so a new route is safe by default. A tier change, removal or add takes effect on the person's next click, ends their sessions on removal, and is in the audit log with a reason. Support rows are kept (`staff_members`, migrations 0028 and 0029) so the record of who was ever on the team stays. If the migrations are not yet applied, owners still get in and nobody else does. Tests: `node test/admin-team.mjs`, `node test/admin-tiers.mjs`.

```
cd worker
npx wrangler d1 migrations apply tap-in-db --remote   # 0013 first
npx wrangler secret put STAFF_IDENTIFIERS          # e.g. ola@tap-in.world, ada@tap-in.world
npx wrangler deploy
```

**What the team can do.** Search people, passes, invites and events. Email a person a sign-in link, sign them out everywhere, clear their sign-in limits, fix their name, suspend or restore them, export their data, delete their account (same rules as self-deletion: events they run must be settled first), revoke or restore a pass, revoke an unused invite, and take an event off the public list or put it back.

**What it deliberately cannot do.** Change a person's email or phone, sign in as them, read secrets, invite codes or sign-in codes, or act on other team members (no suspending or deleting each other or yourself).

**Accountability.** Every change needs a written reason and is added to an append-only audit log (who, when, what, why). Opening a person's page is logged too. The log can be read in the console but no route edits or removes entries. For one more layer, put Cloudflare Access in front of `/admin/*`.

## Deploy

The database `tap-in-db` already exists and has the schema applied (migration `0001_init.sql`). To put the Worker and site live:

```bash
cd worker
npm install
npx wrangler login
openssl rand -base64 48 | npx wrangler secret put SECRET_PEPPER   # set once; never change it casually
npx wrangler deploy
```

Or connect the GitHub repo in the Cloudflare dashboard (Workers Builds), set **Root directory** to `worker`, and add `SECRET_PEPPER` under Settings, Variables and Secrets.

**Keep `SECRET_PEPPER` safe.** Changing or losing it invalidates every invite code, pass, gate key and sign-in code already issued. The server refuses to run (503) until it is set.

New migrations go in `migrations/` and are applied with `npm run db:migrate`.

## Going live with real sign-in codes

**Email without a domain (Firebase).** Set `OTP_MODE` to `firebase` and `FIREBASE_API_KEY` to your Firebase Web API key. Firebase emails a sign-in link (not a 6-digit code); the link opens `/signin/`, and the Worker confirms it with Google. Phone numbers are refused in this mode. In Firebase: Authentication > Sign-in method > enable *Email link (passwordless)*, and add `www.tap-in.world`, `office.tap-in.world`, `residence.tap-in.world` (and any other host you use) under Settings > Authorized domains.

**Firebase has its own daily cap.** Firebase limits how many sign-in emails a whole project may send in a day (`QUOTA_EXCEEDED: Exceeded daily quota for email sign-in` in the Worker logs). When it is used up nobody can be sent a link until it resets, whatever Tap In's own limits say, and testing on all three products draws on the same allowance. The app then says so (`email_quota`) and gives the request back to the person. The fix is a higher Firebase plan, or sending the emails through your own provider (`OTP_MODE=live`, `src/lib/otp-delivery.js`).

**Sign-in emails through Resend (our own sender).** With `RESEND_API_KEY` (a Worker secret) and `EMAIL_FROM` (in `wrangler.jsonc`, an address on a domain verified in Resend) set, `src/lib/otp-delivery.js` emails 6-digit codes through [Resend](https://resend.com). Two ways it is used, with no code change:
- While `OTP_MODE` is `firebase`, Firebase still emails the link. **When Firebase's daily cap is used up, the Worker emails a code through Resend instead** and the sign-in page asks for the code, so sign-in keeps working. Nothing happens until the secret is set.
- With `OTP_MODE` set to `live`, every sign-in is a Resend code (phone numbers are refused until a text-message provider exists). The 5 per address / 40 per network limits apply to both.

Setup, once: (1) create a Resend account and add the domain `tap-in.world` (Resend shows the SPF and DKIM DNS records; add them in Cloudflare DNS, where the zone lives); (2) wait for Resend to show the domain as verified; (3) create an API key with sending access; (4) `cd worker && npx wrangler secret put RESEND_API_KEY` and paste it; (5) check with a sign-in. Keep the key in the password manager. Resend has a free plan; check its current limits at resend.com/pricing, since this repository cannot see them. Tests: `node test/email-provider.mjs`.

`OTP_MODE` is `demo` in `wrangler.jsonc`: no message is sent and the code is shown on screen. That is fine for trying the product, but anyone could then sign in as any phone number or email. Before real use, implement `sendSms` / `sendEmail` in `src/lib/otp-delivery.js` with a provider (for Nigeria, a local SMS aggregator or Termii/Twilio; Resend or Postmark for email), set `OTP_MODE` to `live`, and keep the secret keys as Worker secrets. In `live` mode the server refuses to send until a provider is wired in; it never falls back to demo.

To limit who can create events, set `ORGANISER_IDENTIFIERS` to a comma-separated list of phone numbers (+234...) or emails.

## Limits worth knowing

- A phone cannot act as a tap-to-enter NFC card from a web page. Today the gate reads the QR (camera on supported browsers, USB scanner, or typed code). Tap-to-enter needs a native app.
- Passes are a static QR: a screenshot works until the holder is scanned in. Rotating, time-limited QR codes are a sensible next step.
- Rate limits use the database, which is good enough for one event; very large events should move them to Durable Objects or Cloudflare's rate-limiting rules.

## Develop and test

```bash
node test/smoke.mjs         # 50 checks against the real Worker code using a SQLite stand-in for D1
node test/dev-server.mjs    # whole site on http://localhost:8787 (same code, in-memory database)
npx wrangler dev            # the real runtime (needs npm install)
```

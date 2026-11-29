# Tap In for Business: Android app

A thin native shell (Capacitor 8) around the Tap In for Business web app, a sibling of the consumer app in [`../mobile/`](../mobile/).
It installs next to the consumer app: its own app id (`world.tapin.business`), name ("Tap In Business") and App Links.

The shell opens `https://business.tap-in.world/enter/?source=bizapp` full screen (the "Tap to enter" opening, then a Staff / Admin choice at `/start/`), so the app is always the same code as the
website and updates the moment the Worker is deployed. The `source=bizapp` marker makes `js/native.js` add `is-biz` to the page,
and `js/appnav.js` then shows the Business tabs instead of the event tabs.

**Two sides, one app.** After the opening, people choose a box:

- **Staff** (`/app/`): their office pass, check in when they arrive (a camera scanner for the QR on the screen at the office), notifications, and account. Only office access appears here; tickets and event passes are not part of Tap In for Business.
- **Admin** (`/offices/`): the office console and the gate scanner, below.

**Colours.** Tap In for Business is white and navy (`#0A2A5E`) in the website, the app and the icons, so each Tap In product reads as its own brand. The Android icons and splash are generated from `assets/*.png` with `npm run assets`; regenerate them from `../logo/tap-in-business-app-icon.svg` if the logo changes.

**Switching sides.** Staff and Admin are the same person, so moving between them reuses the account already signed in on the other side: no sign-in link. A strip at the top says "Signed in as ..." and offers **Use a different email** for people who keep separate emails for each side. Signing out on purpose turns the automatic reuse off until the app is reopened. (`POST /api/auth/app/link` makes the Staff session from an Admin one, Business hostname only; `/api/auth/console/link` does the reverse.)

**Back button.** The phone's Back button goes one step up inside the app: Check in returns to the pass, a side tab returns to the pass, the scanner returns to the office console, and at the top of either side the app is put away. The Check in page also has an on-screen Back and a Done button. None of them go through the Staff / Admin choice.

**Location.** Self check-in confirms the phone is at the office, so the manifest declares `ACCESS_FINE_LOCATION` and `ACCESS_COARSE_LOCATION` (not required to install). Android asks the first time check-in needs it, only while the app is open. If someone said no, the page tells them where to switch it back on in the phone's settings.

The main Tap In app (`../mobile/`) no longer shows office passes or accepts office invite codes; it points people here instead. The split follows the hostname (`business.tap-in.world` against `www.tap-in.world`), so `/api/me` and `/api/claim` answer for the product that is asking.

**Admin tabs**

| Tab | Page | What is in it |
|---|---|---|
| Office | `/offices/` | Sign in, your offices, people and access groups, departments, visitors, who is on site, incidents, team access, entry log |
| Scan | `/gate/` | The gate scanner for staff and visitor passes (camera permission is in the manifest) |

Tapping the Tap In logo goes to Office. Sign-in is the console's own (phone or email); the session is host-only to
`business.tap-in.world`, so people sign in once in this app.

## Build it
Node 22, JDK 21 and the Android SDK (or Android Studio).

```bash
cd mobile-business
npm ci
npx cap sync android
cd android && ./gradlew assembleDebug     # android/app/build/outputs/apk/debug/app-debug.apk
```

`.github/workflows/mobile-business.yml` builds the debug APK on every change under `mobile-business/`; download it from the run's Artifacts.

## Before the first Play Store release
1. Decide the app id (`world.tapin.business`): it cannot change after publishing.
2. Create an upload key and turn on Play App Signing.
3. Serve `deeplinks/assetlinks.json.template` (filled in with the Play signing key's SHA-256) at `/.well-known/assetlinks.json` on
   `business.tap-in.world`. Until then links open in the browser; the app still works. Note: the consumer app's file must list both packages if both are served from one host (they are on different hosts, so each host serves its own).
4. Store listing: privacy policy (`/privacy/`), screenshots, data-safety form.
5. **Icon.** The app icon and splash show the Tap In logo with FOR BUSINESS under it (`../logo/tap-in-business-app-icon.svg`). To change them, edit `assets/` and run `npm run assets`.

# Tap In Residence: Android app

A thin native shell (Capacitor 8) around the Tap In Residence web app, a sibling of [`../mobile/`](../mobile/) (events) and [`../mobile-office/`](../mobile-office/) (offices).
It installs next to them: its own app id (`world.tapin.residence`), name ("Tap In Residence") and App Links.

The shell opens `https://residence.tap-in.world/enter/?source=residenceapp` full screen (the "Tap to enter" opening with three boxes), so the app is always the same code as the
website and updates the moment the Worker is deployed. The `source=residenceapp` marker makes `js/native.js` add `is-res` to the page,
and `js/appnav.js` then shows the Residence tabs.

**Three sides, one app.** After the opening, people choose a box:

| Side | Page | Tabs | What it is for |
|---|---|---|---|
| **Resident** | `/resident/` | Home, Regulars, Security (messages), Notices, Account, Switch | Your home, your visitors and the word for each (New visit is a button on Home); regulars (house help, a driver, family) with their own word and schedule; approve or deny someone at the gate. (Parties come next.) |
| **Security** | `/security/` | Gate, Log, Messages, Notices, Account, Switch | The gate screen: house, word, headcount, entry log. |
| **Manager** | `/manager/` | Estate, People, Notices, Gate log, Account, Switch | Set up and edit the estate, move residents, post notices, read the entry log. |

**Switching sides.** One person can hold several roles, and moving between them reuses the account already signed in on the other side: no sign-in link. Resident is the "app" sign-in; Security and Manager share the "console" sign-in
(`worker/src/lib/session.js`). A strip at the top says "Signed in as ..." and offers **Use a different email**. Signing out on purpose turns the automatic reuse off until the app is reopened.

**Back button.** Back goes from a tab to the side's first tab, and from there puts the app away (`js/native.js`). It never goes back through the opening or the choice of side.

**Permissions.** None beyond the internet. The manifest has no camera and no location on purpose: nothing in phases 1 and 2 needs them. Add `CAMERA` (a plate or ID photo at the gate) or location only when a feature needs it, and say why in the store listing.

**Notifications.** The app has phone push built in (`@capacitor/push-notifications`, Firebase Cloud Messaging), switched on by three things you provide; until then residents are reached by the in-app bell and browser push, and nothing breaks:
1. A Firebase project (needs the Google account from the launch plan, item 5). Add an Android app with id `world.tapin.residence`, download `google-services.json` and put it at `mobile-residence/android/app/google-services.json` (the Gradle file already applies the Google services plugin when it exists). It holds no secret.
2. In Firebase, Project settings > Service accounts > Generate new private key; store the whole JSON on the Worker: `cd worker && npx wrangler secret put FCM_SERVICE_ACCOUNT`.
3. For iPhone later: upload an APNs key in Firebase (Project settings > Cloud Messaging). The same server code then reaches iPhones.
The lock screen shows the notification's title only ("Someone is at the gate for 12 Palm Close"); `NATIVE_PUSH_BODY=1` adds the longer line. Residents turn it on from the card on their home screen; signing out removes the phone's token, so it stops ringing for the person who left. The Android 13 permission (`POST_NOTIFICATIONS`) is in the manifest.

## Build it
Node 22, JDK 21 and the Android SDK (or Android Studio).

```bash
cd mobile-residence
npm ci
npx cap sync android
cd android && ./gradlew assembleDebug     # android/app/build/outputs/apk/debug/app-debug.apk
```

`.github/workflows/mobile-residence.yml` builds the debug APK on every change under `mobile-residence/`; download it from the run's Artifacts.
**This was not built or run on a phone while writing it** (no Android SDK in the development environment): the first workflow run is the first real build.
`npx cap sync android` and the icon generation do work without the SDK, and were run.

## Before the first Play Store release
1. Decide the app id (`world.tapin.residence`): it cannot change after publishing.
2. Create an upload key and turn on Play App Signing.
3. Serve `deeplinks/assetlinks.json.template` (filled in with the Play signing key's SHA-256) at `/.well-known/assetlinks.json` on
   `residence.tap-in.world`. Until then links open in the browser; the app still works.
4. Store listing: privacy policy (`/privacy/`), screenshots, data-safety form (the app collects names, phone numbers and emails of residents, and visit records).
5. **Icon.** The app icon and splash show the Tap In logo with RESIDENCE under it (`../logo/tap-in-residence-app-icon.svg`, lettering outlined by `../worker/scripts/make-residence-lettering.py`). To change them, regenerate the PNGs in `assets/` and run `npm run assets`.

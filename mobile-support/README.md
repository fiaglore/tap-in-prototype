# Tap In Support: Android app

A thin native shell (Capacitor 8) around the Tap In Support console (`https://tap-in.world/admin/`), a sibling of [`../mobile-residence/`](../mobile-residence/) and [`../mobile-office/`](../mobile-office/).
Its own app id (`world.tapin.support`) and name ("Tap In Support"). **For the Tap In team only.**

**Who can sign in.** Nobody gets in by asking: the sign-in screen only sends a link to an address on the team (owners, or support people an owner added on the Team page). Anyone else sees the same screen and nothing is sent. Signing in by any other route still lands on "No access". Everyone needs two-step sign-in, sessions last 8 hours, and what each person can do depends on their tier (Owner, Engineer, Customer care, Finance, Auditor). Full details: `worker/README.md`, "The Tap In team's support console".

The shell opens `https://tap-in.world/admin/?source=supportapp` full screen, so the app is always the same code as the website and updates the moment the Worker is deployed. It may only navigate to `tap-in.world`.

**No app links.** Unlike Residence, this app does not claim `https://` links: `tap-in.world` belongs to the main Tap In app too. The emailed sign-in link opens in the browser; the app notices it is done and signs itself in (the same hand-off Residence uses).

**Permissions.** None beyond the internet. **Notifications.** None on the phone yet (no Google or Apple developer account, so no FCM or APNs).

## Build it
Node 22, JDK 21 and the Android SDK (or Android Studio).

```bash
cd mobile-support
npm ci
npx cap sync android
cd android && ./gradlew assembleDebug     # android/app/build/outputs/apk/debug/app-debug.apk
```

`.github/workflows/mobile-support.yml` builds the debug APK on every change under `mobile-support/`, and on main publishes it as
`https://github.com/fiaglore/tap-in-prototype/releases/download/support-latest/tap-in-support.apk` (the console links to it).
It is signed with a debug key, so Android may warn before installing. **It was not built or run on a phone while writing it** (no Android SDK in the development environment): the first workflow run is the first real build.

## Icon and splash
The icon is `../logo/tap-in-support-app-icon.svg` (Tap In with SUPPORT under it, a two-tone lime wordmark on meadow green). Regenerate the sources with
`NODE_PATH=$(npm root -g) node ../worker/scripts/make-support-assets.cjs`, then `npm run assets`.

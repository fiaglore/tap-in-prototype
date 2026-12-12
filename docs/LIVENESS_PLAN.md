# Native app liveness: plan

Follow-up to the secure self check-in for Tap In for Business offices (migrations `0020` and `0021`, `worker/src/routes/checkin.js`). Status: **plan only, nothing built.**

## Goal

A web page cannot prove that a selfie came from a live camera on a real device. Today the server issues a signed, timed challenge and refuses a reused picture, which stops saved or pre-made photos sent through the page. It does not stop a script that calls the API and sends a freshly made JPEG after the timer. The fix is to take the selfie in the phone app and have the phone prove it is a genuine app instance.

**Where it lives.** Staff check in through the consumer app in `mobile/` (a Capacitor shell with Android and iPhone projects). `mobile-business/` is the Android admin app and does not need to change. The web check-in page stays as the fallback.

## What we are defending against

| Attack | Today | After this work |
|---|---|---|
| Saved or pre-made photo sent to the API | Partly blocked (challenge and reuse checks) | Blocked: needs a genuine-app proof |
| Virtual camera or injected video | Not blocked | Blocked: native camera plus attestation |
| Photo or video of someone's face held up to the camera | Not blocked | Mostly blocked by on-device liveness |
| Fake GPS app | Not blocked | Flagged (mock-location detection) |
| A colleague checks in for you on their phone | Not blocked | Flagged (device binding, optional face match) |

## Components

**1. App and device attestation (the core piece).** Android uses Play Integrity; iPhone uses App Attest.
- The server's existing selfie challenge becomes the attestation nonce.
- The server verifies the token and accepts check-ins only from a genuine, unmodified Tap In app on a real device.
- It fails closed if verification is unavailable.

**2. Native live capture.** A small custom Capacitor plugin (Kotlin and Swift) opens the front camera directly.
- No web view camera, no file path, no virtual camera.
- On-device liveness uses ML Kit on Android and Vision on iPhone. The server picks a random prompt each time (blink, turn left, smile).
- The plugin returns the JPEG plus a signed proof binding the nonce, the photo hash, the time and the liveness result.
- The web view reaches it through `window.TapInNative` (see `worker/public/js/native.js`); `worker/public/checkin/checkin.js` uses it when present and falls back to `selfie.js` otherwise.

**3. Device binding.** Each phone makes a key in the Android Keystore or iPhone Secure Enclave on first check-in and signs every check-in with it.
- One person maps to one device per office.
- A new device needs an extra selfie or owner approval.
- One device used by several accounts in a day is flagged.

**4. Location hardening.** Native location reports whether the fix came from a mock provider (Android mock-location flag, iPhone `isSimulatedBySoftware`), and that goes inside the signed proof. Location permission strings and manifest entries are added to the app (they are not set up yet).

**5. Optional face match.** Compare the check-in selfie with the person's enrolled photo. It only flags for the owner's review, with both photos side by side, and never auto-rejects. It needs a decision on the model and on bias and accuracy.

**6. Server and console.**
- A new migration for device keys and attestation results, and an office setting "Require the Tap In app" (web fallback on or off).
- The check-in review list gains liveness, attestation and new-device columns.
- New secrets: a Google service account for Play Integrity and the App Attest app id.

**7. Privacy.** Face images are sensitive personal data under Nigeria's NDPA 2023.
- Update the privacy policy and do a short data-protection impact assessment.
- Offer a non-biometric alternative, such as manager approval, because employee consent is shaky.
- Keep the 30-day selfie retention; do not store face templates unless face match is built.
- Fill in the store data-safety and privacy labels, and the camera and location usage strings.

## Phases

| Phase | Scope | Needs |
|---|---|---|
| 0. Prerequisites | Apple Developer and Google Play accounts, app signing, a Google Cloud project linked to Play | Accounts not yet created (US$99 a year and US$25 once) |
| 1. Android proof of concept | Native capture plugin, Play Integrity, server verification, "Require app" setting | A real Android phone (emulators fail integrity checks) |
| 2. iPhone parity | App Attest and the Swift capture | A Mac with Xcode and a real iPhone |
| 3. Binding and location | Device keys, mock-location flag, review UI | Phase 1 |
| 4. Face match (optional) | Enrolment, comparison, side-by-side review | A decision on the model, and legal review |
| 5. Hardening and rollout | Red-team test, staged rollout per office | All of the above |

Start with phases 0 and 1: they deliver the main benefit, and phase 0 is the real blocker.

## Testing

- **Server:** unit tests with recorded Play Integrity verdicts and App Attest samples, covering replayed nonces, expired nonces, a wrong app id, and verification being down.
- **Devices:** a physical-device checklist covering a virtual camera, a rooted phone, a fake GPS app, a photo of a face, a video replay, and two phones sharing an account.

## Decisions needed

1. **Liveness source:** on-device ML Kit and Vision (free, private, weaker against deepfakes) or a paid vendor SDK (stronger, per-check cost, another data processor). Recommendation: on-device now, a vendor option later for high-security offices.
2. **Face match:** build it, or skip it and rely on device binding plus owner review?
3. **Require-app mode:** may owners switch the web fallback off? That locks out anyone without the app.
4. **iPhone timing:** is a Mac available, or should phase 1 be Android-only?
5. **Accounts:** can the Apple and Google accounts be created now?

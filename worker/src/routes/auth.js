import { HttpError, cleanText, hmacHex, newId, nowSec, parseIdentifier, safeEqual, sha256Base64url } from '../lib/util.js';
import { clientIp, json, readJson } from '../lib/http.js';
import { hashOtp, makeOtp } from '../lib/codes.js';
import { deliverOtp, demoOnProduction, emailConfigured, isDemo, isFirebase, smsConfigured } from '../lib/otp-delivery.js';
import { completeSignIn, sendSignInLink } from '../lib/firebase.js';
import { audience } from '../lib/hosts.js';
import { isFull, record, release, take } from '../lib/limits.js';
import { currentUser, endSession, publicUser, startSession } from '../lib/session.js';
import { setState } from '../lib/state.js';
import { staffList } from '../lib/staff.js';
import { verifyTurnstile } from '../lib/turnstile.js';

const OTP_TTL = 600; // 10 minutes
const OTP_MAX_ATTEMPTS = 5;
export const OTP_REQUESTS_PER_PERSON = 5; // sign-in codes or links one address can ask for in 15 minutes
const OTP_REQUESTS_PER_NETWORK = 40; // and one network address (a carrier shares one between many phones)
const APP_LOGIN_TTL = 600; // the note the browser leaves for the phone app lasts 10 minutes
const APP_TOKEN = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url

// An optional challenge from the phone app. Absent is fine; present but malformed is refused rather than ignored.
function appChallenge(v) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !APP_TOKEN.test(v)) throw new HttpError(400, 'invalid_app_challenge', 'Start signing in again from the app.');
  return v;
}
const appLoginHash = (env, challenge) => hmacHex(env.SECRET_PEPPER, 'applogin|' + challenge);

// POST /api/auth/staff/request  { identifier }   the sign-in the Tap In Support console and app use.
// Only people on the team are sent a link or code. Anyone else gets exactly the same answer and nothing is sent, no account is made and
// nothing is recorded, so this cannot be used to find out who is on the team, or to sign up. (The console also refuses anyone not on the
// team after sign-in, whichever way they signed in.)
export async function staffOtpRequest(ctx) {
  const { request, env } = ctx;
  const body = await readJson(request);
  const id = parseIdentifier(body.identifier);
  if (!id) throw new HttpError(400, 'invalid_identifier', 'Enter a valid phone number or email address.');
  appChallenge(body.app_challenge);
  let onTeam = staffList(env).includes(id.value);
  if (!onTeam && id.kind === 'email') {
    try { onTeam = !!(await env.DB.prepare('SELECT 1 AS x FROM staff_members WHERE identifier = ?1 AND removed_at IS NULL').bind(id.value).first()); } catch { onTeam = false; }
  }
  if (onTeam) return otpRequest({ ...ctx, request: new Request(request.url, { method: 'POST', headers: request.headers, body: JSON.stringify(body) }) });
  // Not on the team: look the same as a real request, but send nothing. Still limited per network so it cannot be used to flood.
  if (!(await take(env.DB, 'otp:ip:' + clientIp(request), OTP_REQUESTS_PER_NETWORK, 900))) throw new HttpError(429, 'rate_limited', 'Too many sign-in requests from this network just now. Try again in a few minutes.');
  return json(isFirebase(env) ? { ok: true, channel: 'email-link', expires_in: 3600 } : { ok: true, channel: id.kind === 'email' ? 'email' : 'sms', expires_in: OTP_TTL });
}

// POST /api/auth/otp/request  { identifier }
// Same response whether or not the person already has an account, so this cannot be used to find out who is registered.
export async function otpRequest({ request, env }) {
  const body = await readJson(request);
  const id = parseIdentifier(body.identifier);
  if (!id) throw new HttpError(400, 'invalid_identifier', 'Enter a valid phone number or email address.');

  appChallenge(body.app_challenge);
  await verifyTurnstile(env, request, body.turnstile_token);
  const ip = clientIp(request);
  // Per address: a sign-in link can be slow to arrive, so people ask again. Per network: many phones on a mobile carrier share one
  // address, so this is a flood guard, not a per-person limit.
  const idOk = await take(env.DB, 'otp:id:' + id.value, OTP_REQUESTS_PER_PERSON, 900);
  const ipOk = idOk && (await take(env.DB, 'otp:ip:' + ip, OTP_REQUESTS_PER_NETWORK, 900));
  if (!idOk) throw new HttpError(429, 'rate_limited', `That address has asked for ${OTP_REQUESTS_PER_PERSON} sign-in ${isFirebase(env) && !(id.kind === 'phone' && smsConfigured(env)) ? 'links' : 'codes'} in the last 15 minutes. Use the latest one in your inbox (check spam), or try again in about 15 minutes.`);
  if (!ipOk) throw new HttpError(429, 'rate_limited', 'Too many sign-in requests from this network just now. Try again in a few minutes.');

  if (demoOnProduction(env)) throw new HttpError(503, 'otp_demo_on_production', 'Sign-in is not set up on this site yet. Please try again later.');

  // Firebase only emails links. A phone number goes the code route below, by text message, once an SMS provider is set up.
  if (isFirebase(env) && !(id.kind === 'phone' && smsConfigured(env))) {
    if (id.kind !== 'email') {
      throw new HttpError(400, 'email_only', 'Sign in with your email address for now. Phone sign-in is coming.');
    }
    // From the phone app the challenge rides in the link, so the browser that opens it can leave a note for the app.
    const ac = appChallenge(body.app_challenge);
    try {
      await sendSignInLink(env, id.value, new URL(request.url).origin + '/signin/' + (ac ? '?ac=' + ac : ''));
      return json({ ok: true, channel: 'email-link', expires_in: 3600 });
    } catch (err) {
      // Firebase's daily cap on sign-in emails is used up. If our own email provider is set up, send a 6-digit code with it instead,
      // so sign-in keeps working. Anything else, or no provider: the email was never sent, so this request does not count.
      if (err && err.code === 'email_quota') await setState(env, 'email.firebase_quota', {});
      if (!(err && err.code === 'email_quota' && emailConfigured(env))) {
        await release(env.DB, 'otp:id:' + id.value); await release(env.DB, 'otp:ip:' + ip);
        throw err;
      }
    }
  }

  const now = nowSec();
  const code = makeOtp();
  await env.DB.batch([
    // Only the newest code works.
    env.DB.prepare('UPDATE otps SET consumed_at = ?1 WHERE identifier = ?2 AND consumed_at IS NULL').bind(now, id.value),
    env.DB.prepare(
      'INSERT INTO otps (id, identifier, code_hash, attempts, expires_at, created_at) VALUES (?1, ?2, ?3, 0, ?4, ?5)'
    ).bind(newId(16), id.value, await hashOtp(env.SECRET_PEPPER, id.value, code), now + OTP_TTL, now)
  ]);

  try {
    await deliverOtp(env, { kind: id.kind, to: id.value, code });
  } catch (err) {
    await release(env.DB, 'otp:id:' + id.value); await release(env.DB, 'otp:ip:' + ip);
    throw err;
  }

  const out = { ok: true, channel: id.kind === 'email' ? 'email' : 'sms', expires_in: OTP_TTL };
  if (isDemo(env)) out.dev_code = code;
  return json(out);
}

// POST /api/auth/otp/verify  { identifier, code }
// A correct code signs the person in, creating their account the first time.
export async function otpVerify({ request, env }) {
  const body = await readJson(request);
  const id = parseIdentifier(body.identifier);
  const code = String(body.code ?? '').replace(/\D/g, '');
  if (!id || code.length !== 6) throw new HttpError(400, 'invalid_code', 'Enter the 6-digit code.');

  const ip = clientIp(request);
  if (!(await take(env.DB, 'verify:ip:' + ip, 40, 900))) {
    throw new HttpError(429, 'rate_limited', 'Too many attempts. Wait a few minutes and try again.');
  }

  const now = nowSec();
  const row = await env.DB.prepare(
    'SELECT id, code_hash FROM otps WHERE identifier = ?1 AND consumed_at IS NULL AND expires_at > ?2 ORDER BY created_at DESC LIMIT 1'
  )
    .bind(id.value, now)
    .first();
  const wrong = new HttpError(400, 'code_invalid', 'That code is wrong or has expired. Request a new one.');
  if (!row) throw wrong;

  // Count the attempt before comparing, so parallel guesses cannot beat the limit.
  const attempt = await env.DB.prepare(
    'UPDATE otps SET attempts = attempts + 1 WHERE id = ?1 AND attempts < ?2 AND consumed_at IS NULL'
  )
    .bind(row.id, OTP_MAX_ATTEMPTS)
    .run();
  if (attempt.meta.changes !== 1) {
    throw new HttpError(429, 'too_many_attempts', 'Too many wrong codes. Request a new code.');
  }

  const expected = await hashOtp(env.SECRET_PEPPER, id.value, code);
  if (!safeEqual(expected, row.code_hash)) throw wrong;

  // Single use, even under a race: only one request can flip consumed_at.
  const used = await env.DB.prepare('UPDATE otps SET consumed_at = ?1 WHERE id = ?2 AND consumed_at IS NULL')
    .bind(now, row.id)
    .run();
  if (used.meta.changes !== 1) throw wrong;

  return signInUser(env, request, id, now);
}

// Finds or creates the account for a verified identifier and starts a session.
async function signInUser(env, request, id, now, appChallengeValue = null) {
  const column = id.kind === 'email' ? 'email' : 'phone';
  const made = await env.DB.prepare(
    `INSERT OR IGNORE INTO users (id, ${column}, name, created_at) VALUES (?1, ?2, NULL, ?3)`
  )
    .bind(newId(12), id.value, now)
    .run();
  const user = await env.DB.prepare(`SELECT id, phone, email, name, suspended_at FROM users WHERE ${column} = ?1`)
    .bind(id.value)
    .first();
  if (user.suspended_at) throw new HttpError(403, 'account_suspended', 'This account is suspended. Write to hello@tap-in.world.');

  const setCookie = await startSession(env, request, user.id);
  const out = { user: publicUser(user), is_new: made.meta.changes === 1 };
  if (appChallengeValue) {
    // The link was asked for by the phone app. Leave a note it can collect. The first note for a challenge wins: nobody can
    // swap in another account's note while it is still valid. Only an expired note is replaced (someone retrying).
    await env.DB.prepare(
      `INSERT INTO app_logins (challenge_hash, user_id, created_at, expires_at, redeemed_at) VALUES (?1, ?2, ?3, ?4, NULL)
       ON CONFLICT (challenge_hash) DO UPDATE SET user_id = excluded.user_id, created_at = excluded.created_at,
         expires_at = excluded.expires_at, redeemed_at = NULL
       WHERE app_logins.expires_at <= excluded.created_at`
    )
      .bind(await appLoginHash(env, appChallengeValue), user.id, now, now + APP_LOGIN_TTL)
      .run();
    out.app_handoff = true;
  }
  return json(out, 200, { 'Set-Cookie': setCookie });
}

// POST /api/auth/email-link/complete  { email, oobCode }
// The page the emailed link opens sends the one-time code here. Google confirms it; we never trust the browser's word.
export async function emailLinkComplete({ request, env }) {
  if (!isFirebase(env)) throw new HttpError(404, 'not_found', 'Not found.');
  const body = await readJson(request);
  const id = parseIdentifier(body.email);
  const oob = String(body.oobCode ?? '');
  const ac = appChallenge(body.app_challenge);
  if (!id || id.kind !== 'email' || !oob || oob.length > 300) {
    throw new HttpError(400, 'link_invalid', 'That sign-in link is not valid. Request a new one.');
  }
  if (!(await take(env.DB, 'verify:ip:' + clientIp(request), 40, 900))) {
    throw new HttpError(429, 'rate_limited', 'Too many attempts. Wait a few minutes and try again.');
  }
  const confirmed = await completeSignIn(env, id.value, oob);
  if (confirmed !== id.value) {
    throw new HttpError(400, 'email_mismatch', 'That link was sent to a different email address.');
  }
  return signInUser(env, request, id, nowSec(), ac);
}

// POST /api/auth/app/redeem  { verifier }
// The phone app collects the note the browser left, proving it is the app that asked: only it holds the verifier whose
// SHA-256 is the challenge. A wrong, expired or already used verifier all look the same ("not yet"), and the secret is 256
// bits, so guessing it is not feasible.
export async function appRedeem({ request, env }) {
  const body = await readJson(request);
  const verifier = String(body.verifier ?? '');
  if (!APP_TOKEN.test(verifier)) throw new HttpError(400, 'invalid_verifier', 'Start signing in again from the app.');
  const now = nowSec();
  const hash = await appLoginHash(env, await sha256Base64url(verifier));
  // Only one request can flip redeemed_at, so the note works once even if two arrive together.
  const taken = await env.DB.prepare(
    'UPDATE app_logins SET redeemed_at = ?1 WHERE challenge_hash = ?2 AND redeemed_at IS NULL AND expires_at > ?1'
  )
    .bind(now, hash)
    .run();
  if (taken.meta.changes !== 1) return json({ pending: true });
  const user = await env.DB.prepare(
    'SELECT u.id, u.phone, u.email, u.name FROM app_logins a JOIN users u ON u.id = a.user_id WHERE a.challenge_hash = ?1 AND u.suspended_at IS NULL'
  )
    .bind(hash)
    .first();
  if (!user) return json({ pending: true });
  const setCookie = await startSession(env, request, user.id);
  return json({ user: publicUser(user), is_new: !user.name }, 200, { 'Set-Cookie': setCookie });
}

// POST /api/auth/console/link
// Someone signed in to the app asks to use the same account for the organiser console. Only they can ask: it needs their
// app session, and the console session it creates is a separate one they can end on their own.
export async function linkConsole({ request, env }) {
  const user = await currentUser(env, request, 'app');
  if (!user) throw new HttpError(401, 'unauthorised', 'Sign in to the Tap In app first.');
  const setCookie = await startSession(env, request, user.id, 'console');
  return json({ user: publicUser(user) }, 200, { 'Set-Cookie': setCookie });
}

// POST /api/auth/app/link  -> the Office app's Staff side (or the Residence app's Resident side) reuses the account the person is
// signed in to on the Admin / Security / Manager side. Only on those hostnames: the main Tap In app stays a separate product.
// Same device, same person, no email link needed.
export async function linkApp({ request, env }) {
  const aud = audience(request, env);
  if (aud !== 'office' && aud !== 'residence') throw new HttpError(403, 'not_office', 'This is only for Tap In Office and Tap In Residence.');
  const user = await currentUser(env, request, 'console');
  if (!user) throw new HttpError(401, 'unauthorised', 'Sign in to ' + (aud === 'residence' ? 'Tap In Residence' : 'Tap In Office') + ' first.');
  const setCookie = await startSession(env, request, user.id, 'app');
  return json({ user: publicUser(user) }, 200, { 'Set-Cookie': setCookie });
}

export async function logout({ request, env }) {
  const setCookie = await endSession(env, request);
  return json({ ok: true }, 200, { 'Set-Cookie': setCookie });
}

// PATCH /api/me  { name }
export async function patchMe({ request, env, user }) {
  const body = await readJson(request);
  const name = cleanText(body.name, 'name', { min: 1, max: 60 });
  await env.DB.prepare('UPDATE users SET name = ?1 WHERE id = ?2').bind(name, user.id).run();
  return json({ user: publicUser({ ...user, name }) });
}

// DELETE /api/me  { confirm: "DELETE" }
// Deletes the account: the person's name, email, phone and photo go, every pass they hold is cancelled, and they are
// signed out everywhere. Rows that other people's records point at (attendance, invites, ledger) stay, but now point at an
// anonymous placeholder. Someone who runs events or vendors, or holds wallet money, is asked to settle that first, because
// deleting them would break other people's tickets and money.
export async function deleteMe({ request, env, user }) {
  const body = await readJson(request);
  if (body.confirm !== 'DELETE') throw new HttpError(400, 'confirm_required', 'Type DELETE to confirm.');
  await assertCanDelete(env, user);
  const clearCookie = await endSession(env, request);
  await deleteAccountData(env, user);
  return json({ ok: true }, 200, { 'Set-Cookie': clearCookie });
}

// Throws if deleting this person would break other people's tickets or money. Shared with the team's console.
export async function assertCanDelete(env, user) {
  const owns = await env.DB.prepare(
    'SELECT (SELECT COUNT(*) FROM events WHERE owner_id = ?1) AS events, (SELECT COUNT(*) FROM vendors WHERE owner_id = ?1) AS vendors, (SELECT COUNT(*) FROM estates WHERE owner_id = ?1) AS estates'
  )
    .bind(user.id)
    .first();
  if (owns.events > 0 || owns.vendors > 0) {
    throw new HttpError(409, 'runs_events', 'You run events or vendors on Tap In. Email hello@tap-in.world and we will close them with you first, then delete your account.', { events: owns.events, vendors: owns.vendors });
  }
  if (owns.estates > 0) {
    throw new HttpError(409, 'runs_estates', 'You set up an estate on Tap In Residence. Email hello@tap-in.world and we will hand it over or close it with you first, then delete your account.', { estates: owns.estates });
  }
  const wallet = await env.DB.prepare('SELECT balance_kobo FROM wallets WHERE user_id = ?1').bind(user.id).first();
  if (wallet && wallet.balance_kobo > 0) {
    throw new HttpError(409, 'wallet_balance', 'Your wallet still holds money. Spend or withdraw it first.');
  }
}

// The deletion itself: see deleteMe. Does not touch anyone's cookie.
export async function deleteAccountData(env, user) {
  const email = user.email || null;
  const phone = user.phone || null;
  await env.DB.batch([
    env.DB.prepare("UPDATE passes SET status = 'revoked' WHERE user_id = ?1").bind(user.id),
    // An invite made for this email or phone must not turn into one that anybody holding the code can use.
    env.DB.prepare("UPDATE invites SET bound_identifier = 'deleted:' || ?1 WHERE bound_identifier IN (?2, ?3)").bind(user.id, email, phone),
    env.DB.prepare('DELETE FROM user_photos WHERE user_id = ?1').bind(user.id),
    env.DB.prepare('DELETE FROM device_tokens WHERE user_id = ?1').bind(user.id),
    env.DB.prepare('DELETE FROM payout_accounts WHERE user_id = ?1').bind(user.id),
    env.DB.prepare('DELETE FROM push_subscriptions WHERE user_id = ?1').bind(user.id),
    // A place made for this phone or email in an estate must not be claimable by whoever signs up with it next.
    env.DB.prepare("UPDATE estate_residents SET status = 'removed', removed_at = ?3, user_id = NULL WHERE user_id = ?1 OR identifier IN (?2, ?4)").bind(user.id, email, nowSec(), phone),
    env.DB.prepare("UPDATE estate_staff SET status = 'removed' WHERE identifier IN (?1, ?2)").bind(email, phone),
    env.DB.prepare('DELETE FROM estate_join_requests WHERE user_id = ?1').bind(user.id),
    env.DB.prepare("UPDATE visits SET status = 'cancelled', word_enc = NULL, ended_at = ?2 WHERE created_by = ?1 AND status = 'active'").bind(user.id, nowSec()),
    // Check-in selfies and locations go with the account; the attendance entry itself stays on the office's record.
    env.DB.prepare('UPDATE checkins SET selfie_b64 = NULL, lat = NULL, lng = NULL WHERE user_id = ?1').bind(user.id),
    env.DB.prepare('DELETE FROM wallets WHERE user_id = ?1').bind(user.id),
    env.DB.prepare('DELETE FROM app_logins WHERE user_id = ?1').bind(user.id),
    env.DB.prepare('DELETE FROM otps WHERE identifier IN (?1, ?2)').bind(email, phone),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(user.id),
    // The row stays so records that point at it keep working; nothing in it identifies anyone, and the address can sign up afresh.
    env.DB.prepare("UPDATE users SET email = 'deleted-' || id || '@deleted.invalid', phone = NULL, name = NULL, suspended_at = NULL WHERE id = ?1").bind(user.id)
  ]);
  // The team's private notes about them go too. Separate, so an older database without the table still deletes the account.
  try { await env.DB.prepare('DELETE FROM staff_notes WHERE user_id = ?1').bind(user.id).run(); } catch { /* no table yet */ }
  // Their regulars (names of house help, drivers, family) go too; the standing visits behind them were cancelled above.
  try { await env.DB.prepare('DELETE FROM res_regulars WHERE user_id = ?1').bind(user.id).run(); } catch { /* no table yet */ }
}

// Used by claim and gate routes to count a failure against a bucket.
export const noteFailure = (db, bucket) => record(db, bucket);
export const tooManyFailures = (db, bucket, limit, windowSec) => isFull(db, bucket, limit, windowSec);

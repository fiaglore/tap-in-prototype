// The support console's tools for "I cannot sign in" and "I get no notifications": what is blocking a person, where they are signed in,
// whether their phone can receive pushes, and whether the service's own email and push plumbing is healthy. Behind requireStaff and the
// tier rules (lib/tiers.js). Reading is open to the tiers that fix these things; changing needs 'signin'; service health needs 'tech'.
// Nothing here shows a code, a link, a token or a push key.

import { HttpError, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { audit } from '../lib/staff.js';
import { reasonOf } from './admin.js';
import { count, take } from '../lib/limits.js';
import { emailConfigured, isFirebase, otpMode, sendEmail } from '../lib/otp-delivery.js';
import { getState } from '../lib/state.js';
import { pushEnabled } from '../lib/push.js';
import { tell } from '../lib/inbox.js';
import { paymentsOff } from '../lib/money.js';
import { OTP_REQUESTS_PER_PERSON } from './auth.js';

async function loadUser(env, id) {
  const u = await env.DB.prepare('SELECT id, phone, email, name, suspended_at FROM users WHERE id = ?1').bind(String(id).slice(0, 60)).first();
  if (!u) throw new HttpError(404, 'user_not_found', 'No such person.');
  if (u.email && u.email.endsWith('@deleted.invalid')) throw new HttpError(409, 'deleted', 'This account has been deleted.');
  return u;
}
const hhmm = (t) => new Date(t * 1000).toISOString().slice(11, 16) + ' UTC';

// GET /api/admin/users/:id/signin   why might they not be able to sign in?
export async function userSignin({ env, params }) {
  const u = await loadUser(env, params.id);
  const now = nowSec();
  const ids = [u.email, u.phone].filter(Boolean);
  const limits = [];
  for (const id of ids) {
    const n = await count(env.DB, 'otp:id:' + id, 900);
    const oldest = n ? (await env.DB.prepare('SELECT MIN(at) AS t FROM rate_events WHERE bucket = ?1 AND at > ?2').bind('otp:id:' + id, now - 900).first()).t : null;
    limits.push({ identifier: id, asked_15min: n, limit: OTP_REQUESTS_PER_PERSON, blocked: n >= OTP_REQUESTS_PER_PERSON, clears_at: n >= OTP_REQUESTS_PER_PERSON && oldest ? oldest + 900 : null });
  }
  const codes = ids.length ? (await env.DB.prepare(`SELECT identifier, created_at, expires_at, attempts, consumed_at FROM otps WHERE identifier IN (${ids.map((_, i) => '?' + (i + 1)).join(',')}) ORDER BY created_at DESC LIMIT 5`).bind(...ids).all()).results : [];
  const sessions = (await env.DB.prepare('SELECT scope, COUNT(*) AS n, MAX(created_at) AS last FROM sessions WHERE user_id = ?1 AND expires_at > ?2 GROUP BY scope').bind(u.id, now).all()).results;
  const fbQuota = await getState(env, 'email.firebase_quota');
  const resendFail = await getState(env, 'email.resend_fail');
  const mode = otpMode(env);
  const findings = [];
  if (u.suspended_at) findings.push({ level: 'bad', text: 'This account is suspended, so sign-in is refused. Restore it first.' });
  if (!u.email && u.phone && isFirebase(env)) findings.push({ level: 'bad', text: 'They only have a phone number, and sign-in is by emailed link at the moment. They need to sign in with an email address.' });
  for (const l of limits) if (l.blocked) findings.push({ level: 'bad', text: `${l.identifier} has asked for ${l.asked_15min} sign-in emails in 15 minutes (the limit is ${l.limit}). It clears about ${hhmm(l.clears_at)}. "Clear sign-in limits" lifts it now.` });
  const last = codes[0];
  if (last && !last.consumed_at && last.attempts >= 5) findings.push({ level: 'warn', text: 'Their latest code was entered wrongly five times and is locked. They need a new one.' });
  if (fbQuota && fbQuota.at > now - 86400) findings.push({ level: 'warn', text: `Firebase's daily cap on sign-in emails was hit at ${hhmm(fbQuota.at)}. ${emailConfigured(env) ? 'Codes go out by our own email provider instead, so it should still work.' : 'Links may not be sent until it resets, and our own email provider is not set up.'}` });
  if (resendFail && resendFail.at > now - 3600) findings.push({ level: 'warn', text: `Our email provider failed ${Math.round((now - resendFail.at) / 60)} minutes ago (${resendFail.code}). Check the Health card.` });
  if (mode === 'demo') findings.push({ level: 'warn', text: 'Sign-in is in demo mode on this server, so no email is sent.' });
  if (!findings.length) findings.push({ level: 'ok', text: 'Nothing on our side is blocking them. Ask them to check spam and the exact address, then use "Email a sign-in link".' });
  return json({
    identifiers: ids, suspended: !!u.suspended_at, sign_in_mode: mode, limits,
    recent_codes: codes.map((c) => ({ identifier: c.identifier, asked_at: c.created_at, used: !!c.consumed_at, wrong_tries: c.attempts, expired: c.expires_at < now })),
    sessions: sessions.map((s) => ({ area: s.scope, active: s.n, last: s.last })), findings
  });
}

// GET /api/admin/users/:id/devices   where they are signed in
export async function userDevices({ env, params }) {
  const u = await loadUser(env, params.id);
  const now = nowSec();
  let rows;
  try {
    rows = (await env.DB.prepare('SELECT rowid AS rid, scope, device, created_at, expires_at, mfa_at FROM sessions WHERE user_id = ?1 AND expires_at > ?2 ORDER BY created_at DESC LIMIT 30').bind(u.id, now).all()).results;
  } catch {
    rows = (await env.DB.prepare('SELECT rowid AS rid, scope, NULL AS device, created_at, expires_at, mfa_at FROM sessions WHERE user_id = ?1 AND expires_at > ?2 ORDER BY created_at DESC LIMIT 30').bind(u.id, now).all()).results;
  }
  return json({ sessions: rows.map((r) => ({ id: r.rid, area: r.scope, device: r.device || null, signed_in_at: r.created_at, expires_at: r.expires_at, second_step: !!r.mfa_at })) });
}

// POST /api/admin/users/:id/sessions/:rid/end { reason }   signs one device out, not all of them
export async function endDevice({ request, env, params, user: staff }) {
  const body = await readJson(request);
  const reason = reasonOf(body);
  const u = await loadUser(env, params.id);
  if (u.id === staff.id) throw new HttpError(400, 'is_you', 'Use Sign out for your own devices.');
  const rid = Number(params.rid);
  if (!Number.isInteger(rid)) throw new HttpError(400, 'invalid_request', 'Not a device.');
  const row = await env.DB.prepare('SELECT scope FROM sessions WHERE rowid = ?1 AND user_id = ?2').bind(rid, u.id).first();
  if (!row) throw new HttpError(404, 'session_not_found', 'That device has already signed out.');
  await env.DB.prepare('DELETE FROM sessions WHERE rowid = ?1 AND user_id = ?2').bind(rid, u.id).run();
  await audit(env, staff, 'user.end_device', { type: 'user', id: u.id, reason, detail: { area: row.scope } });
  return json({ ok: true });
}

// What a push address says about the phone or browser, without keeping or showing the address itself.
const pushService = (endpoint) => {
  try { const h = new URL(endpoint).hostname; return /fcm\.googleapis\.com|android\.googleapis\.com/.test(h) ? 'Chrome or Android' : /push\.apple\.com/.test(h) ? 'Apple (Safari or iPhone)' : /mozilla|push\.services\.mozilla/.test(h) ? 'Firefox' : /notify\.windows\.com/.test(h) ? 'Edge or Windows' : 'Another browser'; } catch { return 'Unknown'; }
};

// GET /api/admin/users/:id/notifications   can their phone receive pushes, and what have they been sent?
export async function userNotifications({ env, params }) {
  const u = await loadUser(env, params.id);
  const subs = (await env.DB.prepare('SELECT endpoint, created_at, last_ok_at, fail_count FROM push_subscriptions WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 10').bind(u.id).all()).results;
  const prefs = (await env.DB.prepare('SELECT topic, in_app, push FROM notification_prefs WHERE user_id = ?1').bind(u.id).all()).results;
  const recent = (await env.DB.prepare('SELECT title, topic, area, created_at, read_at, pushed_at FROM notifications WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 10').bind(u.id).all()).results;
  const findings = [];
  if (!pushEnabled(env)) findings.push({ level: 'bad', text: 'Push is not switched on for the whole service (no push keys). Nobody gets pushes until it is.' });
  if (!subs.length) findings.push({ level: 'warn', text: 'No phone or browser has allowed notifications. They need to open the app, tap the notification prompt and allow it. On iPhone the site must be added to the Home Screen first.' });
  for (const s of subs) if (s.fail_count >= 3) findings.push({ level: 'warn', text: `A ${pushService(s.endpoint)} device failed ${s.fail_count} times in a row. It is probably no longer valid; they should turn notifications on again.` });
  const off = prefs.filter((p) => !p.push || !p.in_app).map((p) => p.topic + (p.push ? ' (in app only)' : ' (push off)'));
  if (off.length) findings.push({ level: 'warn', text: 'They turned some notifications off: ' + off.join(', ') + '.' });
  if (!findings.length) findings.push({ level: 'ok', text: 'Notifications look set up. Send a test to be sure.' });
  return json({
    push_enabled: pushEnabled(env),
    devices: subs.map((s) => ({ service: pushService(s.endpoint), added_at: s.created_at, last_ok_at: s.last_ok_at, failures: s.fail_count })),
    prefs: prefs.map((p) => ({ topic: p.topic, in_app: !!p.in_app, push: !!p.push })),
    recent: recent.map((n) => ({ title: n.title, topic: n.topic, at: n.created_at, read: !!n.read_at, pushed: !!n.pushed_at })), findings
  });
}

// POST /api/admin/users/:id/notify-test { reason }   a harmless test notification to them
export async function notifyTest({ request, env, params, user: staff, ctx }) {
  const body = await readJson(request);
  const reason = reasonOf(body);
  const u = await loadUser(env, params.id);
  if (!(await take(env.DB, 'admin:notify-test:' + u.id, 3, 3600))) throw new HttpError(429, 'rate_limited', 'Three tests have already gone to this person in the last hour.');
  const sent = await tell(env, ctx, [u.id], { area: 'app', topic: 'access', kind: 'support.test', title: 'Test from Tap In Support', body: 'If you can see this, notifications are working on this device.', url: '/app/' });
  await audit(env, staff, 'user.notify_test', { type: 'user', id: u.id, reason, detail: { in_app: sent } });
  return json({ ok: true, in_app: sent });
}

// GET /api/admin/health   is the service's own email and push plumbing working?
export async function health({ env }) {
  const now = nowSec();
  const one = (sql, ...a) => env.DB.prepare(sql).bind(...a).first();
  const [asked, limited, active] = await Promise.all([
    one("SELECT COUNT(*) AS n FROM rate_events WHERE bucket LIKE 'otp:ip:%' AND at > ?1", now - 3600),
    one("SELECT COUNT(*) AS n FROM (SELECT bucket FROM rate_events WHERE bucket LIKE 'otp:id:%' AND at > ?1 GROUP BY bucket HAVING COUNT(*) >= ?2)", now - 900, OTP_REQUESTS_PER_PERSON),
    one('SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?1', now)
  ]);
  const fbQuota = await getState(env, 'email.firebase_quota');
  const resendFail = await getState(env, 'email.resend_fail');
  const items = [
    { name: 'Sign-in mode', status: otpMode(env) === 'demo' ? 'warn' : 'ok', text: otpMode(env) === 'firebase' ? 'Emailed links (Firebase)' : otpMode(env) === 'live' ? 'Emailed codes' : 'Demo: nothing is emailed' },
    { name: 'Firebase email', status: isFirebase(env) ? (env.FIREBASE_API_KEY ? (fbQuota && fbQuota.at > now - 86400 ? 'warn' : 'ok') : 'bad') : 'off', text: isFirebase(env) ? (env.FIREBASE_API_KEY ? (fbQuota && fbQuota.at > now - 86400 ? 'Daily cap hit at ' + hhmm(fbQuota.at) + '; codes go by our own provider' : 'Key set; the daily cap has not been hit lately') : 'Key missing') : 'Not used' },
    { name: 'Our email provider (Resend)', status: emailConfigured(env) ? (resendFail && resendFail.at > now - 86400 ? 'warn' : 'ok') : 'bad', text: emailConfigured(env) ? (resendFail && resendFail.at > now - 86400 ? 'Last failure ' + hhmm(resendFail.at) + ' (' + resendFail.code + ')' : 'Set up; no failures in the last day') : 'Not set up, so there is no fallback when Firebase’s cap is hit' },
    { name: 'Push notifications', status: pushEnabled(env) ? 'ok' : 'bad', text: pushEnabled(env) ? 'Push keys set' : 'No push keys: nobody gets pushes' },
    { name: 'Payments', status: paymentsOff(env) ? 'off' : 'ok', text: paymentsOff(env) ? 'Off (by design for now)' : 'On' }
  ];
  return json({ items, sign_in_emails_last_hour: asked.n, people_limited_now: limited.n, signed_in_sessions: active.n, can_test_email: emailConfigured(env) });
}

// POST /api/admin/health/test-email { reason }   sends one test email to the staff member's own address
export async function testEmail({ request, env, user: staff }) {
  const body = await readJson(request);
  const reason = reasonOf(body);
  if (!staff.email) throw new HttpError(400, 'no_email', 'Your account has no email address to send to.');
  if (!emailConfigured(env)) throw new HttpError(400, 'not_configured', 'Our own email provider is not set up, so there is nothing to test.');
  if (!(await take(env.DB, 'admin:test-email:' + staff.id, 3, 3600))) throw new HttpError(429, 'rate_limited', 'Three test emails have already gone to you in the last hour.');
  await sendEmail(env, staff.email, 'Tap In Support: test email', 'This is a test from the Tap In Support console. If you can read it, our email provider is working.');
  await audit(env, staff, 'health.test_email', { type: 'system', id: 'email', reason });
  return json({ ok: true, to: staff.email });
}

// GET /api/admin/errors?hours=24   what the server has been failing at: grouped, then the latest
export async function errors({ env, url }) {
  const hours = Math.min(168, Math.max(1, Number(url.searchParams.get('hours')) || 24));
  const since = nowSec() - hours * 3600;
  let groups = [], recent = [], total = 0;
  try {
    groups = (await env.DB.prepare('SELECT method, path, status, code, COUNT(*) AS n, MAX(at) AS last_at, (SELECT message FROM error_events x WHERE x.method = e.method AND x.path = e.path AND x.status = e.status AND x.code = e.code ORDER BY x.at DESC, x.rowid DESC LIMIT 1) AS sample FROM error_events e WHERE at > ?1 GROUP BY method, path, status, code ORDER BY n DESC, last_at DESC LIMIT 30').bind(since).all()).results;
    recent = (await env.DB.prepare('SELECT at, method, path, status, code, message FROM error_events WHERE at > ?1 ORDER BY at DESC, rowid DESC LIMIT 50').bind(since).all()).results;
    total = (await env.DB.prepare('SELECT COUNT(*) AS n FROM error_events WHERE at > ?1').bind(since).first()).n;
  } catch { /* the table is not there yet */ }
  return json({ hours, total, groups, recent });
}

// How many failures lately, for the Overview.
export async function errorCount(env, seconds = 3600) {
  try { return (await env.DB.prepare('SELECT COUNT(*) AS n FROM error_events WHERE at > ?1').bind(nowSec() - seconds).first()).n; } catch { return 0; }
}

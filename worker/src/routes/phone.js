// Add a verified phone number to an account that signed up with email. The number is proven with a text-message code, and one number
// belongs to one account, so it cannot be used to open a second account.
import { HttpError, newId, nowSec, parseIdentifier, safeEqual } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { take, release } from '../lib/limits.js';
import { makeOtp, hashOtp } from '../lib/codes.js';
import { deliverOtp, isDemo, smsConfigured } from '../lib/otp-delivery.js';

const TTL = 600;

// POST /api/me/phone/request { phone }
export async function request({ request: req, env, user }) {
  const b = await readJson(req);
  const id = parseIdentifier(b.phone);
  if (!id || id.kind !== 'phone') throw new HttpError(400, 'invalid_phone', 'Enter a valid phone number.');
  if (user.phone) throw new HttpError(409, 'already_has_phone', 'This account already has a phone number.');
  if (!(smsConfigured(env) || isDemo(env))) throw new HttpError(503, 'sms_not_set_up', 'Text messages are not set up yet, so a phone number cannot be verified.');
  if (!(await take(env.DB, 'phone:u:' + user.id, 5, 900)) || !(await take(env.DB, 'phone:n:' + id.value, 5, 900))) throw new HttpError(429, 'rate_limited', 'Too many tries. Wait a few minutes.');
  const used = await env.DB.prepare('SELECT 1 AS x FROM users WHERE phone = ?1').bind(id.value).first();
  if (used) throw new HttpError(409, 'phone_in_use', 'That number already has a Tap In account. Sign in with it instead of adding it here.');
  const now = nowSec(), code = makeOtp(), key = 'phone:' + user.id + ':' + id.value;
  await env.DB.batch([
    env.DB.prepare('UPDATE otps SET consumed_at = ?1 WHERE identifier = ?2 AND consumed_at IS NULL').bind(now, key),
    env.DB.prepare('INSERT INTO otps (id, identifier, code_hash, attempts, expires_at, created_at) VALUES (?1, ?2, ?3, 0, ?4, ?5)').bind(newId(16), key, await hashOtp(env.SECRET_PEPPER, key, code), now + TTL, now)
  ]);
  try { await deliverOtp(env, { kind: 'phone', to: id.value, code }); } catch (err) { await release(env.DB, 'phone:u:' + user.id); throw err; }
  return json({ ok: true, expires_in: TTL, ...(isDemo(env) ? { dev_code: code } : {}) });
}

// POST /api/me/phone/verify { phone, code }
export async function verify({ request: req, env, user }) {
  const b = await readJson(req);
  const id = parseIdentifier(b.phone);
  const code = String(b.code ?? '').replace(/\D/g, '');
  if (!id || id.kind !== 'phone' || code.length !== 6) throw new HttpError(400, 'invalid_code', 'Enter the 6-digit code.');
  if (!(await take(env.DB, 'phone-verify:u:' + user.id, 15, 900))) throw new HttpError(429, 'rate_limited', 'Too many attempts. Wait a few minutes.');
  const key = 'phone:' + user.id + ':' + id.value, now = nowSec();
  const wrong = new HttpError(400, 'code_invalid', 'That code is wrong or has expired. Request a new one.');
  const row = await env.DB.prepare('SELECT id, code_hash FROM otps WHERE identifier = ?1 AND consumed_at IS NULL AND expires_at > ?2 ORDER BY created_at DESC LIMIT 1').bind(key, now).first();
  if (!row) throw wrong;
  const att = await env.DB.prepare('UPDATE otps SET attempts = attempts + 1 WHERE id = ?1 AND attempts < 5 AND consumed_at IS NULL').bind(row.id).run();
  if (att.meta.changes !== 1) throw new HttpError(429, 'too_many_attempts', 'Too many wrong codes. Request a new code.');
  if (!safeEqual(await hashOtp(env.SECRET_PEPPER, key, code), row.code_hash)) throw wrong;
  const used = await env.DB.prepare('UPDATE otps SET consumed_at = ?1 WHERE id = ?2 AND consumed_at IS NULL').bind(now, row.id).run();
  if (used.meta.changes !== 1) throw wrong;
  try { await env.DB.prepare('UPDATE users SET phone = ?2 WHERE id = ?1 AND phone IS NULL').bind(user.id, id.value).run(); }
  catch { throw new HttpError(409, 'phone_in_use', 'That number already has a Tap In account.'); }
  return json({ ok: true, phone: id.value });
}

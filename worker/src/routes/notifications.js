// A person's notifications: the list behind the bell, what they want to hear about, and browser push.
import { HttpError, newId, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { areaOf } from '../lib/session.js';
import { TOPICS } from '../lib/inbox.js';
import { pushEnabled, validEndpoint } from '../lib/push.js';
import { fcmEnabled } from '../lib/fcm.js';

const area = (request) => (areaOf(request) === 'console' ? 'console' : 'app');
// Which Tap In app is asking (Events, Office or Residence): each bell shows only its own notifications.
const product = (request) => { const p = request.headers.get('x-tap-in-product'); return p === 'residence' || p === 'business' ? p : 'app'; };
const MAX_SUBS = 10;
const out = (r) => ({ id: r.id, topic: r.topic, kind: r.kind, title: r.title, body: r.body, url: r.url, event_id: r.event_id, at: r.created_at, read: !!r.read_at });

// GET /api/me/notifications
export async function list({ request, env, user }) {
  const a = area(request), pr = product(request);
  const rows = (await env.DB.prepare('SELECT * FROM notifications WHERE user_id = ?1 AND area = ?2 AND product = ?3 ORDER BY created_at DESC LIMIT 50').bind(user.id, a, pr).all()).results;
  const unread = (await env.DB.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?1 AND area = ?2 AND product = ?3 AND read_at IS NULL').bind(user.id, a, pr).first()).n;
  const muted = new Set((await env.DB.prepare('SELECT event_id FROM event_message_mutes WHERE user_id = ?1').bind(user.id).all()).results.map((r) => r.event_id));
  return json({ notifications: rows.map((r) => ({ ...out(r), muted: muted.has(r.event_id) })), unread }, 200, { 'Cache-Control': 'no-store' });
}

// POST /api/me/notifications/read { ids: [...] } or { all: true }
export async function markRead({ request, env, user }) {
  const b = await readJson(request);
  const a = area(request), pr = product(request), now = nowSec();
  if (b.all === true) await env.DB.prepare('UPDATE notifications SET read_at = ?3 WHERE user_id = ?1 AND area = ?2 AND product = ?4 AND read_at IS NULL').bind(user.id, a, now, pr).run();
  else if (Array.isArray(b.ids) && b.ids.length && b.ids.length <= 100) await env.DB.prepare('UPDATE notifications SET read_at = ?3 WHERE user_id = ?1 AND area = ?2 AND product = ?5 AND read_at IS NULL AND id IN (SELECT value FROM json_each(?4))').bind(user.id, a, now, JSON.stringify(b.ids.map(String)), pr).run();
  else throw new HttpError(400, 'invalid_request', 'Send { all: true } or a list of ids.');
  return json({ ok: true });
}

// GET /api/me/notifications/prefs
export async function getPrefs({ env, user }) {
  const rows = new Map((await env.DB.prepare('SELECT topic, in_app, push FROM notification_prefs WHERE user_id = ?1').bind(user.id).all()).results.map((r) => [r.topic, r]));
  return json({ topics: Object.entries(TOPICS).map(([topic, label]) => ({ topic, label, in_app: !!(rows.get(topic)?.in_app ?? 1), push: !!(rows.get(topic)?.push ?? 1) })), push_available: pushEnabled(env), native_push_available: fcmEnabled(env) });
}

// PUT /api/me/notifications/prefs { topic, in_app?, push? }
export async function setPrefs({ request, env, user }) {
  const b = await readJson(request);
  if (!TOPICS[b.topic]) throw new HttpError(400, 'invalid_topic', 'Unknown topic.');
  const cur = (await env.DB.prepare('SELECT in_app, push FROM notification_prefs WHERE user_id = ?1 AND topic = ?2').bind(user.id, b.topic).first()) || { in_app: 1, push: 1 };
  const next = { in_app: typeof b.in_app === 'boolean' ? +b.in_app : cur.in_app, push: typeof b.push === 'boolean' ? +b.push : cur.push };
  await env.DB.prepare('INSERT INTO notification_prefs (user_id, topic, in_app, push) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (user_id, topic) DO UPDATE SET in_app = ?3, push = ?4').bind(user.id, b.topic, next.in_app, next.push).run();
  return json({ ok: true });
}

// GET /api/push/key: the public key the browser needs to subscribe (null when push is not set up on this server).
export async function pushKey({ env }) {
  return json({ public_key: pushEnabled(env) ? env.VAPID_PUBLIC_KEY : null });
}

// POST /api/me/push/subscribe { endpoint, keys: { p256dh, auth } }
export async function subscribe({ request, env, user }) {
  if (!pushEnabled(env)) throw new HttpError(503, 'push_off', 'Browser notifications are not available yet.');
  const b = await readJson(request);
  const p256dh = b?.keys?.p256dh, auth = b?.keys?.auth;
  if (!validEndpoint(b.endpoint) || typeof p256dh !== 'string' || typeof auth !== 'string' || p256dh.length > 200 || auth.length > 100) throw new HttpError(400, 'invalid_subscription', 'That browser subscription is not valid.');
  const now = nowSec();
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = ?2, p256dh = ?4, auth = ?5, fail_count = 0`
  ).bind(newId(12), user.id, b.endpoint, p256dh, auth, now).run();
  // A person keeps a handful of browsers; the oldest go first.
  await env.DB.prepare('DELETE FROM push_subscriptions WHERE user_id = ?1 AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id = ?1 ORDER BY created_at DESC LIMIT ?2)').bind(user.id, MAX_SUBS).run();
  return json({ ok: true }, 201);
}

// POST /api/me/push/unsubscribe { endpoint }
export async function unsubscribe({ request, env, user }) {
  const b = await readJson(request);
  await env.DB.prepare('DELETE FROM push_subscriptions WHERE user_id = ?1 AND endpoint = ?2').bind(user.id, String(b.endpoint ?? '').slice(0, 700)).run();
  return json({ ok: true });
}

// GET /api/me/notifications/pending-push
// The service worker calls this when a push wakes it. It returns what has not yet been shown and marks it shown, once.
export async function pendingPush({ request, env, user }) {
  const a = area(request), pr = product(request), now = nowSec();
  const rows = (await env.DB.prepare('SELECT * FROM notifications WHERE user_id = ?1 AND area = ?2 AND product = ?4 AND read_at IS NULL AND pushed_at IS NULL AND created_at > ?3 ORDER BY created_at LIMIT 5').bind(user.id, a, now - 86400, pr).all()).results;
  if (rows.length) await env.DB.prepare('UPDATE notifications SET pushed_at = ?2 WHERE id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(rows.map((r) => r.id)), now).run();
  return json({ notifications: rows.map(out) }, 200, { 'Cache-Control': 'no-store' });
}

// ---- Phone apps (native push) ----------------------------------------------------------------------------------------------
const MAX_DEVICES = 10;
// POST /api/me/devices { token, platform: "android" | "ios", app?: "app" | "business" | "residence" }
export async function registerDevice({ request, env, user }) {
  if (!fcmEnabled(env)) throw new HttpError(503, 'push_off', 'Phone notifications are not available yet.');
  const b = await readJson(request);
  const token = typeof b.token === 'string' ? b.token : '';
  if (token.length < 20 || token.length > 4096 || !/^[\w:.\-]+$/.test(token)) throw new HttpError(400, 'invalid_token', 'That device token is not valid.');
  if (!['android', 'ios'].includes(b.platform)) throw new HttpError(400, 'invalid_platform', 'Unknown platform.');
  const app = ['app', 'business', 'residence'].includes(b.app) ? b.app : 'app';
  // The same phone signing in as someone else takes the token over: it must never keep ringing for the previous person.
  await env.DB.prepare(
    `INSERT INTO device_tokens (id, user_id, token, platform, app, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT (token) DO UPDATE SET user_id = ?2, platform = ?4, app = ?5, fail_count = 0`
  ).bind(newId(12), user.id, token, b.platform, app, nowSec()).run();
  await env.DB.prepare('DELETE FROM device_tokens WHERE user_id = ?1 AND id NOT IN (SELECT id FROM device_tokens WHERE user_id = ?1 ORDER BY created_at DESC LIMIT ?2)').bind(user.id, MAX_DEVICES).run();
  return json({ ok: true }, 201);
}

// POST /api/me/devices/remove { token }  (the app calls this when the person signs out)
export async function removeDevice({ request, env, user }) {
  const b = await readJson(request);
  await env.DB.prepare('DELETE FROM device_tokens WHERE user_id = ?1 AND token = ?2').bind(user.id, String(b.token ?? '').slice(0, 4096)).run();
  return json({ ok: true });
}

// Notifications: write to people's inboxes, and wake their browsers. Never throws: a notification must not break the action
// that caused it.
import { newId, nowSec } from './util.js';
import { pushEnabled, wake } from './push.js';
import { fcmEnabled, sendToDevice } from './fcm.js';

export const TOPICS = {
  checkin: 'Check-in',
  access: 'Passes and access',
  events: 'Events and tickets',
  business: 'Office alerts',
  residence: 'Estate visitors and the gate'
};
export const PRODUCTS = ['app', 'business', 'residence'];   // Tap In Events, Tap In Office, Tap In Residence
// Which app a notification belongs to: said outright, else by its topic, else by the kind of event it is about.
async function productFor(env, m) {
  if (PRODUCTS.includes(m.product)) return m.product;
  if (m.topic === 'residence') return 'residence';
  if (m.topic === 'business') return 'business';
  if (m.event_id) {
    const k = (await env.DB.prepare('SELECT kind FROM events WHERE id = ?1').bind(m.event_id).first())?.kind;
    if (k === 'workplace') return 'business';
  }
  return 'app';
}
const safeUrl = (u) => (typeof u === 'string' && /^\/(?!\/)[\w\-./?=&#%]*$/.test(u) ? u.slice(0, 200) : null);

// tell(env, ctx, userIds, { area, topic, kind, title, body, url, event_id, tag, dedupe_secs })
//   area: 'app' (the attendee app) or 'console' (the organiser and Office consoles): which bell shows it.
//   silent: in the bell only, no phone or browser alert.
//   tag + dedupe_secs: skip if the same person already got this tag within that many seconds.
export async function tell(env, ctx, userIds, m) {
  try {
    const ids = [...new Set((userIds || []).filter(Boolean))];
    if (!ids.length || !TOPICS[m.topic]) return 0;
    const now = nowSec();
    const j = JSON.stringify(ids);
    const prefs = new Map((await env.DB.prepare('SELECT user_id, in_app, push FROM notification_prefs WHERE topic = ?1 AND user_id IN (SELECT value FROM json_each(?2))').bind(m.topic, j).all()).results.map((r) => [r.user_id, r]));
    let recent = new Set();
    if (m.tag) recent = new Set((await env.DB.prepare('SELECT DISTINCT user_id FROM notifications WHERE tag = ?1 AND created_at > ?2 AND user_id IN (SELECT value FROM json_each(?3))').bind(m.tag, now - (m.dedupe_secs || 3600), j).all()).results.map((r) => r.user_id));
    const targets = ids.filter((id) => (prefs.get(id)?.in_app ?? 1) && !recent.has(id));
    if (!targets.length) return 0;
    const product = await productFor(env, m);
    await env.DB.batch(targets.map((id) => env.DB.prepare(
      'INSERT INTO notifications (id, user_id, area, topic, kind, title, body, url, event_id, tag, created_at, product) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)'
    ).bind(newId(14), id, m.area === 'console' ? 'console' : 'app', m.topic, String(m.kind).slice(0, 60), String(m.title).slice(0, 120), m.body ? String(m.body).slice(0, 300) : null, safeUrl(m.url), m.event_id || null, m.tag || null, now, product)));
    if (!m.silent && (pushEnabled(env) || fcmEnabled(env))) {
      const wantPush = targets.filter((id) => prefs.get(id)?.push ?? 1);
      if (wantPush.length) {
        const job = pushTo(env, wantPush, now, m, product);
        if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
      }
    }
    return targets.length;
  } catch (err) {
    console.error('notification failed', err && err.message ? err.message : err);
    return 0;
  }
}

async function pushTo(env, userIds, now, m, product) {
  if (fcmEnabled(env)) await pushToPhones(env, userIds, now, m, product);
  if (!pushEnabled(env)) return;
  const subs = (await env.DB.prepare('SELECT id, endpoint, fail_count FROM push_subscriptions WHERE user_id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(userIds)).all()).results;
  await Promise.all(subs.map(async (s) => {
    const status = await wake(env, s, now);
    if (status >= 200 && status < 300) await env.DB.prepare('UPDATE push_subscriptions SET last_ok_at = ?2, fail_count = 0 WHERE id = ?1').bind(s.id, now).run();
    else if (status === 404 || status === 410) await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?1').bind(s.id).run(); // the browser unsubscribed
    else if (s.fail_count >= 4) await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?1').bind(s.id).run();
    else await env.DB.prepare('UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?1').bind(s.id).run();
  }));
}

// People who run an office: the owner, plus team members with one of `roles` (default: security). `exclude` skips someone (the person who did it).
export async function officeStaffIds(env, eventId, { roles = ['security'], exclude = [] } = {}) {
  const owner = (await env.DB.prepare('SELECT owner_id FROM events WHERE id = ?1').bind(eventId).first())?.owner_id;
  const members = (await env.DB.prepare(
    `SELECT u.id FROM event_members m JOIN users u ON (u.email = m.identifier OR u.phone = m.identifier)
     WHERE m.event_id = ?1 AND m.role IN (SELECT value FROM json_each(?2)) AND u.suspended_at IS NULL`
  ).bind(eventId, JSON.stringify(roles)).all()).results.map((r) => r.id);
  return [owner, ...members].filter((id) => id && !exclude.includes(id));
}

export async function userIdByIdentifier(env, value) {
  return (await env.DB.prepare('SELECT id FROM users WHERE (email = ?1 OR phone = ?1) AND suspended_at IS NULL').bind(value).first())?.id || null;
}

// The Tap In phone apps: Firebase Cloud Messaging, with the notification's title (see lib/fcm.js).
// Only the phone app the notification belongs to rings: a Residence alert does not ring the Events or Office app on the same phone.
async function pushToPhones(env, userIds, now, m, product) {
  const devices = (await env.DB.prepare('SELECT id, token, fail_count FROM device_tokens WHERE app = ?2 AND user_id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(userIds), product).all()).results;
  await Promise.all(devices.map(async (d) => {
    const r = await sendToDevice(env, d, { title: m.title, body: m.body, url: safeUrl(m.url), kind: m.kind, tag: m.tag }, { now });
    if (r === 'ok') await env.DB.prepare('UPDATE device_tokens SET last_ok_at = ?2, fail_count = 0 WHERE id = ?1').bind(d.id, now).run();
    else if (r === 'gone' || d.fail_count >= 4) await env.DB.prepare('DELETE FROM device_tokens WHERE id = ?1').bind(d.id).run();
    else await env.DB.prepare('UPDATE device_tokens SET fail_count = fail_count + 1 WHERE id = ?1').bind(d.id).run();
  }));
}

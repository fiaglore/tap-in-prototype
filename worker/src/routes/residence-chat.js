// Tap In Residence: resident to security messages. One thread per resident per estate; every guard of the estate can read and answer it.
// Managers are not in these threads. A guard's name is not shown to the resident (they see "Security") or to other guards.
import { HttpError, cleanText, newId, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { take } from '../lib/limits.js';
import { tell, userIdByIdentifier } from '../lib/inbox.js';
import { myIdentifiers } from '../lib/residence.js';
import { residenceOnly } from './residence.js';

const MAX_BODY = 500;
const SHOWN = 100;
// Message ids sort by the moment they were made, so two sent in the same second keep their order.
const msgId = () => Date.now().toString(36).padStart(9, '0') + newId(6);
const ids = (user) => JSON.stringify(myIdentifiers(user));

async function guardEstate(env, user, id) {
  const e = await env.DB.prepare(
    `SELECT e.* FROM estates e WHERE e.id = ?1 AND EXISTS (SELECT 1 FROM estate_staff s WHERE s.estate_id = e.id AND s.role = 'security' AND s.status = 'active' AND s.identifier IN (SELECT value FROM json_each(?2)))`
  ).bind(String(id).slice(0, 40), ids(user)).first();
  if (!e) throw new HttpError(404, 'not_found', 'Estate not found.');
  return e;
}
// The resident's active place in an estate (their house), or null.
async function placeOf(env, user, estateId) {
  return env.DB.prepare(
    `SELECT r.unit_id, u.label, e.id AS estate_id, e.name AS estate_name FROM estate_residents r JOIN estate_units u ON u.id = r.unit_id JOIN estates e ON e.id = r.estate_id
     WHERE r.status = 'active' AND r.identifier IN (SELECT value FROM json_each(?1)) AND (?2 IS NULL OR r.estate_id = ?2) ORDER BY r.created_at LIMIT 1`
  ).bind(ids(user), estateId ? String(estateId).slice(0, 40) : null).first();
}
const messageOut = (m, me) => ({ id: m.id, from: m.from_role === 'resident' ? (me === 'resident' ? 'me' : 'resident') : (me === 'security' && m.from_user_id === m.me_id ? 'me' : 'security'), body: m.body, at: m.created_at });
const rows = async (env, threadId, userId, me) => (await env.DB.prepare('SELECT * FROM (SELECT * FROM res_messages WHERE thread_id = ?1 ORDER BY created_at DESC, id DESC LIMIT ?2) ORDER BY created_at, id').bind(threadId, SHOWN).all()).results.map((m) => messageOut({ ...m, me_id: userId }, me));
async function guardIds(env, estateId) {
  const g = (await env.DB.prepare("SELECT identifier FROM estate_staff WHERE estate_id = ?1 AND role = 'security' AND status = 'active'").bind(estateId).all()).results;
  return (await Promise.all(g.map((x) => userIdByIdentifier(env, x.identifier)))).filter(Boolean);
}
async function cleanBody(v) {
  const body = cleanText(v, 'message', { min: 1, max: MAX_BODY });
  return body;
}

// GET /api/residence/chat/unread  -> how many conversations are waiting for me: replies from the gate (as a resident) and residents' messages nobody at the gate has opened (as a guard).
export async function unread({ request, env, user }) {
  residenceOnly(request, env);
  const resident = (await env.DB.prepare('SELECT COUNT(*) AS n FROM res_threads WHERE resident_user_id = ?1 AND last_security_at > resident_read_at').bind(user.id).first()).n;
  const security = (await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM res_threads t WHERE t.last_resident_at > t.security_read_at AND EXISTS (
       SELECT 1 FROM estate_staff s WHERE s.estate_id = t.estate_id AND s.role = 'security' AND s.status = 'active' AND s.identifier IN (SELECT value FROM json_each(?1)))`
  ).bind(ids(user)).first()).n;
  const requests = (await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM gate_requests q WHERE q.status = 'pending' AND q.expires_at >= ?2
       AND q.unit_id IN (SELECT unit_id FROM estate_residents WHERE status = 'active' AND identifier IN (SELECT value FROM json_each(?1)))`
  ).bind(ids(user), nowSec()).first()).n;
  return json({ resident, security, requests });
}

// GET /api/residence/chat?estate=ID  (resident) -> my thread with the gate; opening it marks it read.
export async function residentThread({ request, env, user, url }) {
  residenceOnly(request, env);
  const place = await placeOf(env, user, url.searchParams.get('estate'));
  if (!place) throw new HttpError(404, 'not_a_resident', 'You are not a resident of an estate yet.');
  const t = await env.DB.prepare('SELECT * FROM res_threads WHERE estate_id = ?1 AND resident_user_id = ?2').bind(place.estate_id, user.id).first();
  if (!t) return json({ estate: { id: place.estate_id, name: place.estate_name }, house: place.label, messages: [] });
  await env.DB.prepare('UPDATE res_threads SET resident_read_at = ?2 WHERE id = ?1').bind(t.id, nowSec()).run();
  return json({ estate: { id: place.estate_id, name: place.estate_name }, house: place.label, messages: await rows(env, t.id, user.id, 'resident') });
}

// POST /api/residence/chat { estate_id?, body }  (resident)
export async function residentSend({ request, env, user, ctx }) {
  residenceOnly(request, env);
  const b = await readJson(request);
  const place = await placeOf(env, user, b.estate_id);
  if (!place) throw new HttpError(404, 'not_a_resident', 'You are not a resident of an estate yet.');
  if (!(await take(env.DB, 'res:chat:' + user.id, 20, 60))) throw new HttpError(429, 'rate_limited', 'You are sending messages very fast. Wait a moment.');
  const body = await cleanBody(b.body);
  const now = nowSec();
  await env.DB.prepare('INSERT OR IGNORE INTO res_threads (id, estate_id, unit_id, resident_user_id, created_at, last_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)').bind(newId(10), place.estate_id, place.unit_id, user.id, now).run();
  const t = await env.DB.prepare('SELECT id FROM res_threads WHERE estate_id = ?1 AND resident_user_id = ?2').bind(place.estate_id, user.id).first();
  const id = msgId();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO res_messages (id, thread_id, from_role, from_user_id, body, created_at) VALUES (?1, ?2, 'resident', ?3, ?4, ?5)").bind(id, t.id, user.id, body, now),
    env.DB.prepare('UPDATE res_threads SET unit_id = ?2, last_at = ?3, last_resident_at = ?3, resident_read_at = ?3 WHERE id = ?1').bind(t.id, place.unit_id, now)
  ]);
  await tell(env, ctx, await guardIds(env, place.estate_id), { area: 'console', topic: 'residence', kind: 'chat.resident', title: `${place.label}: message for security`, body: body.slice(0, 200), url: '/security/#messages', tag: 'chat:' + t.id, dedupe_secs: 120 });
  return json({ message: { id, from: 'me', body, at: now } }, 201);
}

// GET /api/residence/estates/:id/chat  (security) -> threads, newest first, with unread flags
export async function guardThreads({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  const list = (await env.DB.prepare(
    `SELECT t.id, t.last_at, t.last_resident_at, t.security_read_at, u.label AS house, COALESCE(er.name, us.name, us.email, us.phone) AS who,
            (SELECT m.body FROM res_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_body,
            (SELECT m.from_role FROM res_messages m WHERE m.thread_id = t.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last_from
     FROM res_threads t LEFT JOIN estate_units u ON u.id = t.unit_id LEFT JOIN users us ON us.id = t.resident_user_id
     LEFT JOIN estate_residents er ON er.estate_id = t.estate_id AND er.user_id = t.resident_user_id AND er.status = 'active'
     WHERE t.estate_id = ?1 GROUP BY t.id ORDER BY t.last_at DESC LIMIT 100`
  ).bind(e.id).all()).results;
  return json({ threads: list.map((t) => ({ id: t.id, house: t.house, name: t.who, last: t.last_body, last_from: t.last_from, at: t.last_at, unread: t.last_resident_at > t.security_read_at })) });
}

async function threadOf(env, estateId, tid) {
  const t = await env.DB.prepare('SELECT t.*, u.label AS house FROM res_threads t LEFT JOIN estate_units u ON u.id = t.unit_id WHERE t.id = ?1 AND t.estate_id = ?2').bind(String(tid).slice(0, 40), estateId).first();
  if (!t) throw new HttpError(404, 'not_found', 'Conversation not found.');
  return t;
}

// GET /api/residence/estates/:id/chat/:tid  (security) -> the conversation; opening it marks it read for the gate
export async function guardThread({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  const t = await threadOf(env, e.id, params.tid);
  await env.DB.prepare('UPDATE res_threads SET security_read_at = ?2 WHERE id = ?1').bind(t.id, nowSec()).run();
  return json({ thread: { id: t.id, house: t.house }, messages: await rows(env, t.id, user.id, 'security') });
}

// POST /api/residence/estates/:id/chat/:tid { body }  (security)
export async function guardSend({ request, env, user, params, ctx }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  const t = await threadOf(env, e.id, params.tid);
  if (!(await take(env.DB, 'res:chat:' + user.id, 30, 60))) throw new HttpError(429, 'rate_limited', 'You are sending messages very fast. Wait a moment.');
  const body = await cleanBody((await readJson(request)).body);
  const now = nowSec(), id = msgId();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO res_messages (id, thread_id, from_role, from_user_id, body, created_at) VALUES (?1, ?2, 'security', ?3, ?4, ?5)").bind(id, t.id, user.id, body, now),
    env.DB.prepare('UPDATE res_threads SET last_at = ?2, last_security_at = ?2, security_read_at = ?2 WHERE id = ?1').bind(t.id, now)
  ]);
  await tell(env, ctx, [t.resident_user_id], { area: 'app', topic: 'residence', kind: 'chat.security', title: `Security at ${e.name}`, body: body.slice(0, 200), url: '/resident/#security', tag: 'chatr:' + t.id, dedupe_secs: 60 });
  return json({ message: { id, from: 'me', body, at: now } }, 201);
}

// Erase old messages, then any thread left with none (called by the daily clean-up).
export const chatCleanup = (env, now, keepDays) => [
  env.DB.prepare('DELETE FROM res_messages WHERE created_at < ?1').bind(now - keepDays * 86400),
  env.DB.prepare('DELETE FROM res_threads WHERE NOT EXISTS (SELECT 1 FROM res_messages m WHERE m.thread_id = res_threads.id)')
];

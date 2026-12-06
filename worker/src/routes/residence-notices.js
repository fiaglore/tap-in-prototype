// Tap In Residence: the estate notice board. Managers post and remove; residents and gate staff read.
import { HttpError, cleanText, newId, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { take } from '../lib/limits.js';
import { tell, userIdByIdentifier } from '../lib/inbox.js';
import { myIdentifiers } from '../lib/residence.js';
import { managedEstate, residenceOnly } from './residence.js';

export const NOTICE_KEEP_DAYS = 365;
const MAX_LIVE_NOTICES = 200;
const out = (n) => ({ id: n.id, estate_id: n.estate_id, estate: n.estate_name, title: n.title, body: n.body, audience: n.audience, pinned: !!n.pinned, created_at: n.created_at, expires_at: n.expires_at });

// GET /api/residence/estates/:id/notices  (manager): everything on the board, including residents-only notices.
export async function listManaged({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const rows = (await env.DB.prepare('SELECT n.*, ?2 AS estate_name FROM estate_notices n WHERE n.estate_id = ?1 AND (n.expires_at IS NULL OR n.expires_at > ?3) ORDER BY n.pinned DESC, n.created_at DESC LIMIT 100').bind(e.id, e.name, nowSec()).all()).results;
  return json({ notices: rows.map(out) });
}

// POST /api/residence/estates/:id/notices { title, body?, audience?: 'all'|'residents', pinned?, days? (how long it stays up) }
export async function post({ request, env, user, params, ctx }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  if (!(await take(env.DB, 'res:notice:' + user.id, 30, 86400))) throw new HttpError(429, 'rate_limited', 'Too many notices today. Try again tomorrow.');
  const b = await readJson(request);
  const title = cleanText(b.title, 'title', { min: 2, max: 100 });
  const body = cleanText(b.body, 'message', { optional: true, max: 1500 });
  const audience = b.audience === 'residents' ? 'residents' : 'all';
  const days = b.days === undefined || b.days === null || b.days === '' ? null : Number(b.days);
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) throw new HttpError(400, 'invalid_days', 'A notice can stay up for 1 to 365 days.');
  const now = nowSec();
  const live = (await env.DB.prepare('SELECT COUNT(*) AS n FROM estate_notices WHERE estate_id = ?1 AND (expires_at IS NULL OR expires_at > ?2)').bind(e.id, now).first()).n;
  if (live >= MAX_LIVE_NOTICES) throw new HttpError(409, 'too_many_notices', 'The board is full. Remove some old notices first.');
  const id = newId(10);
  await env.DB.prepare('INSERT INTO estate_notices (id, estate_id, title, body, audience, pinned, created_by, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)')
    .bind(id, e.id, title, body, audience, b.pinned ? 1 : 0, user.email || user.phone || user.id, now, days ? now + days * 86400 : null).run();
  // Tell everyone who is meant to read it: residents who have signed in, and the gate staff unless it is for residents only.
  const residents = (await env.DB.prepare("SELECT DISTINCT user_id FROM estate_residents WHERE estate_id = ?1 AND status = 'active' AND user_id IS NOT NULL").bind(e.id).all()).results.map((r) => r.user_id);
  await tell(env, ctx, residents, { area: 'app', topic: 'residence', kind: 'notice.posted', title: `${e.name}: ${title}`, body: body ? body.slice(0, 200) : null, url: '/resident/#notices', tag: 'notice:' + id });
  if (audience === 'all') {
    const guards = (await env.DB.prepare("SELECT identifier FROM estate_staff WHERE estate_id = ?1 AND role = 'security' AND status = 'active'").bind(e.id).all()).results;
    const ids = (await Promise.all(guards.map((g) => userIdByIdentifier(env, g.identifier)))).filter(Boolean);
    await tell(env, ctx, ids, { area: 'console', topic: 'residence', kind: 'notice.posted', title: `${e.name}: ${title}`, body: body ? body.slice(0, 200) : null, url: '/security/#notices', tag: 'notice:' + id });
  }
  return json({ notice: out({ id, estate_id: e.id, estate_name: e.name, title, body, audience, pinned: b.pinned ? 1 : 0, created_at: now, expires_at: days ? now + days * 86400 : null }) }, 201);
}

// PATCH /api/residence/estates/:id/notices/:nid { title?, body?, audience?, pinned?, days? }
// Fixes a notice in place. Nobody is alerted again; `days` restarts the clock (null = until removed).
export async function patch({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const n = await env.DB.prepare('SELECT * FROM estate_notices WHERE id = ?1 AND estate_id = ?2').bind(String(params.nid).slice(0, 40), e.id).first();
  if (!n) throw new HttpError(404, 'not_found', 'Notice not found.');
  const b = await readJson(request);
  const title = b.title === undefined ? n.title : cleanText(b.title, 'title', { min: 2, max: 100 });
  const body = b.body === undefined ? n.body : cleanText(b.body, 'message', { optional: true, max: 1500 });
  const audience = b.audience === undefined ? n.audience : b.audience === 'residents' ? 'residents' : 'all';
  const pinned = b.pinned === undefined ? n.pinned : b.pinned ? 1 : 0;
  let expires = n.expires_at;
  if (b.days !== undefined) {
    const days = b.days === null || b.days === '' ? null : Number(b.days);
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) throw new HttpError(400, 'invalid_days', 'A notice can stay up for 1 to 365 days.');
    expires = days ? nowSec() + days * 86400 : null;
  }
  await env.DB.prepare('UPDATE estate_notices SET title = ?3, body = ?4, audience = ?5, pinned = ?6, expires_at = ?7 WHERE id = ?1 AND estate_id = ?2').bind(n.id, e.id, title, body, audience, pinned, expires).run();
  return json({ notice: out({ ...n, estate_name: e.name, title, body, audience, pinned, expires_at: expires }) });
}

// POST /api/residence/estates/:id/notices/:nid/pin { pinned }
export async function pin({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const b = await readJson(request);
  const r = await env.DB.prepare('UPDATE estate_notices SET pinned = ?3 WHERE id = ?1 AND estate_id = ?2').bind(String(params.nid).slice(0, 40), e.id, b.pinned ? 1 : 0).run();
  if (r.meta.changes !== 1) throw new HttpError(404, 'not_found', 'Notice not found.');
  return json({ ok: true });
}

// DELETE /api/residence/estates/:id/notices/:nid
export async function remove({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const r = await env.DB.prepare('DELETE FROM estate_notices WHERE id = ?1 AND estate_id = ?2').bind(String(params.nid).slice(0, 40), e.id).run();
  if (r.meta.changes !== 1) throw new HttpError(404, 'not_found', 'Notice not found.');
  return json({ ok: true });
}

// GET /api/residence/notices  (resident or gate staff): the live notices of every estate I belong to. Residents see all of them; gate staff see the ones not marked residents-only.
export async function mine({ request, env, user }) {
  residenceOnly(request, env);
  const ids = JSON.stringify(myIdentifiers(user));
  const rows = (await env.DB.prepare(
    `SELECT n.*, e.name AS estate_name FROM estate_notices n JOIN estates e ON e.id = n.estate_id
     WHERE (n.expires_at IS NULL OR n.expires_at > ?2) AND (
       EXISTS (SELECT 1 FROM estate_residents r WHERE r.estate_id = n.estate_id AND r.status = 'active' AND r.identifier IN (SELECT value FROM json_each(?1)))
       OR (n.audience = 'all' AND EXISTS (SELECT 1 FROM estate_staff s WHERE s.estate_id = n.estate_id AND s.status = 'active' AND s.identifier IN (SELECT value FROM json_each(?1))))
       OR EXISTS (SELECT 1 FROM estate_staff s WHERE s.estate_id = n.estate_id AND s.role = 'manager' AND s.status = 'active' AND s.identifier IN (SELECT value FROM json_each(?1))))
     ORDER BY n.pinned DESC, n.created_at DESC LIMIT 100`
  ).bind(ids, nowSec()).all()).results;
  return json({ notices: rows.map(out) });
}

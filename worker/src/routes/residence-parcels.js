// Tap In Residence: the parcel log. The gate records a parcel for a house, the house is told and sees it until it is collected.
import { HttpError, cleanText, newId, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { take } from '../lib/limits.js';
import { tell, userIdByIdentifier } from '../lib/inbox.js';
import { myIdentifiers, unitKey } from '../lib/residence.js';
import { residenceOnly } from './residence.js';

export const PARCEL_KEEP_DAYS = 30;
const MAX_WAITING_PER_HOUSE = 30;
const ids = (user) => JSON.stringify(myIdentifiers(user));
const who = (u) => u.email || u.phone || u.id;
const out = (p) => ({ id: p.id, estate_id: p.estate_id, estate: p.estate_name, house: p.unit_label, courier: p.courier, description: p.description, status: p.status, collected_by: p.collected_by, created_at: p.created_at, collected_at: p.collected_at });

// The estate, if this user is active security or manager there. `role` says which they are.
async function staffEstate(env, user, id, roles) {
  const e = await env.DB.prepare(
    `SELECT e.*, (SELECT s.role FROM estate_staff s WHERE s.estate_id = e.id AND s.status = 'active' AND s.role IN (SELECT value FROM json_each(?3)) AND s.identifier IN (SELECT value FROM json_each(?2)) LIMIT 1) AS my_role
     FROM estates e WHERE e.id = ?1`
  ).bind(String(id).slice(0, 40), ids(user), JSON.stringify(roles)).first();
  if (!e || !e.my_role) throw new HttpError(404, 'not_found', 'Estate not found.');
  return e;
}
async function unitFor(env, estateId, b) {
  if (b.unit_id) return env.DB.prepare('SELECT id, label FROM estate_units WHERE id = ?1 AND estate_id = ?2').bind(String(b.unit_id).slice(0, 40), estateId).first();
  const key = unitKey(b.house);
  return key ? env.DB.prepare('SELECT id, label FROM estate_units WHERE estate_id = ?1 AND label_key = ?2').bind(estateId, key).first() : null;
}
async function residentsOf(env, unitId) {
  const people = (await env.DB.prepare("SELECT identifier FROM estate_residents WHERE unit_id = ?1 AND status = 'active'").bind(unitId).all()).results;
  return [...new Set((await Promise.all(people.map((p) => userIdByIdentifier(env, p.identifier)))).filter(Boolean))];
}

// POST /api/residence/estates/:id/parcels { unit_id | house, courier?, description? }  (security)
export async function log({ request, env, user, params, ctx }) {
  residenceOnly(request, env);
  const e = await staffEstate(env, user, params.id, ['security']);
  const b = await readJson(request);
  const unit = await unitFor(env, e.id, b);
  if (!unit) throw new HttpError(404, 'unknown_house', 'That house is not on this estate. Pick it from the list.');
  const courier = cleanText(b.courier, 'courier', { optional: true, max: 40 });
  const description = cleanText(b.description, 'description', { optional: true, max: 120 });
  if (!(await take(env.DB, 'res:parcel:' + user.id, 200, 86400))) throw new HttpError(429, 'rate_limited', 'Too many parcels logged today.');
  const waiting = (await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_parcels WHERE unit_id = ?1 AND status = 'waiting'").bind(unit.id).first()).n;
  if (waiting >= MAX_WAITING_PER_HOUSE) throw new HttpError(409, 'too_many_parcels', 'This house already has many parcels waiting. Ask them to collect.');
  const id = newId(10), now = nowSec();
  await env.DB.prepare('INSERT INTO estate_parcels (id, estate_id, unit_id, unit_label, courier, description, logged_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
    .bind(id, e.id, unit.id, unit.label, courier, description, who(user), now).run();
  const targets = await residentsOf(env, unit.id);
  await tell(env, ctx, targets, { area: 'app', topic: 'residence', kind: 'parcel.arrived', title: `A parcel is waiting at the gate${courier ? ' from ' + courier : ''}`.slice(0, 120),
    body: [description, `${e.name}, house ${unit.label}. Collect it from security.`].filter(Boolean).join('. '), url: '/resident/#parcels', tag: 'parcel:' + id });
  return json({ parcel: out({ id, estate_id: e.id, estate_name: e.name, unit_label: unit.label, courier, description, status: 'waiting', created_at: now }), told: targets.length }, 201);
}

// GET /api/residence/estates/:id/parcels  (security or manager): what is waiting, and what was collected in the last day
export async function list({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await staffEstate(env, user, params.id, ['security', 'manager']);
  const rows = (await env.DB.prepare(
    `SELECT p.*, ?2 AS estate_name FROM estate_parcels p WHERE p.estate_id = ?1 AND (p.status = 'waiting' OR p.collected_at > ?3)
     ORDER BY (p.status = 'collected'), p.created_at DESC LIMIT 300`
  ).bind(e.id, e.name, nowSec() - 86400).all()).results;
  return json({ parcels: rows.map(out), waiting: rows.filter((r) => r.status === 'waiting').length });
}

// POST /api/residence/estates/:id/parcels/:pid/collect { by? }  (security)
export async function collect({ request, env, user, params, ctx }) {
  residenceOnly(request, env);
  const e = await staffEstate(env, user, params.id, ['security']);
  let b = {}; try { const t = await request.text(); if (t) b = JSON.parse(t); } catch { throw new HttpError(400, 'bad_json', 'The request body is not valid JSON.'); }
  const by = cleanText(b.by, 'name', { optional: true, max: 60 });
  const p = await env.DB.prepare('SELECT * FROM estate_parcels WHERE id = ?1 AND estate_id = ?2').bind(String(params.pid).slice(0, 40), e.id).first();
  if (!p) throw new HttpError(404, 'not_found', 'Parcel not found.');
  const r = await env.DB.prepare("UPDATE estate_parcels SET status = 'collected', collected_by = ?3, collected_at = ?4 WHERE id = ?1 AND estate_id = ?2 AND status = 'waiting'").bind(p.id, e.id, by, nowSec()).run();
  if (r.meta.changes !== 1) throw new HttpError(409, 'already_collected', 'That parcel was already collected.');
  await tell(env, ctx, await residentsOf(env, p.unit_id), { area: 'app', topic: 'residence', kind: 'parcel.collected', title: 'Parcel collected', body: `${p.courier ? p.courier + ': ' : ''}${p.description || 'Your parcel'} was handed over${by ? ' to ' + by : ''}.`, url: '/resident/#parcels', tag: 'parcel:' + p.id + ':c' });
  return json({ ok: true });
}

// GET /api/residence/parcels  (resident): parcels for my houses, waiting first, then collected in the last two weeks
export async function mine({ request, env, user }) {
  residenceOnly(request, env);
  const rows = (await env.DB.prepare(
    `SELECT p.*, e.name AS estate_name FROM estate_parcels p JOIN estates e ON e.id = p.estate_id
     WHERE p.unit_id IN (SELECT unit_id FROM estate_residents WHERE status = 'active' AND identifier IN (SELECT value FROM json_each(?1)))
       AND (p.status = 'waiting' OR p.collected_at > ?2) ORDER BY (p.status = 'collected'), p.created_at DESC LIMIT 100`
  ).bind(ids(user), nowSec() - 14 * 86400).all()).results;
  return json({ parcels: rows.map(out), waiting: rows.filter((r) => r.status === 'waiting').length });
}

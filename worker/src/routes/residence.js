// Tap In Residence (gated estates and apartment blocks): estates, houses, residents and staff. Phase 1.
//
// Three sides: Resident (the app session), Security and Manager (the console session). Everyone is matched by the phone or
// email an estate manager typed in, so people can be added before they have signed in and claim their place by signing in.
// Every manager route checks the caller manages that estate; someone else's estate answers 404, the same as one that does not exist.
import { HttpError, cleanText, newId, nowSec, parseIdentifier } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { take } from '../lib/limits.js';
import { audience } from '../lib/hosts.js';
import { publicUser } from '../lib/session.js';
import {
  MAX_ESTATES_PER_USER, MAX_RESIDENTS_PER_UNIT, MAX_STAFF_PER_ESTATE, MAX_UNITS_PER_ESTATE, RESIDENT_ROLES, STAFF_ROLES,
  cleanUnitLabel, contactOf, myIdentifiers, parseResidentList, parseRole, unitKey
} from '../lib/residence.js';

// Residence data lives only on the Residence hostname. Where the hostnames are not set up (workers.dev, localhost, tests) it answers everywhere.
export function residenceOnly(request, env) {
  const aud = audience(request, env);
  if (aud && aud !== 'residence') throw new HttpError(404, 'use_residence_app', 'This is part of Tap In Residence. Open it at ' + (env.RESIDENCE_HOST || 'residence.tap-in.world') + '.');
}

const who = (u) => u.email || u.phone || u.id;
// A manager's ordinary edits are generous, but not unlimited: this stops a script from filling an estate with junk.
async function editBudget(env, user) {
  if (!(await take(env.DB, 'res:edit:' + user.id, 300, 3600))) throw new HttpError(429, 'rate_limited', 'Too many changes in a short time. Try again in a few minutes.');
}
const idList = (user) => JSON.stringify(myIdentifiers(user));

function assertCreator(env, user) {
  const allow = String(env.ESTATE_CREATOR_IDENTIFIERS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!allow.length) return;
  if (!myIdentifiers(user).some((m) => allow.includes(m.toLowerCase()))) throw new HttpError(403, 'not_allowed', 'This account is not allowed to set up an estate yet.');
}

// The estate, if this user is one of its active managers. Otherwise 404.
export async function managedEstate(env, user, id) {
  const e = await env.DB.prepare(
    `SELECT e.* FROM estates e WHERE e.id = ?1 AND EXISTS (
       SELECT 1 FROM estate_staff s WHERE s.estate_id = e.id AND s.role = 'manager' AND s.status = 'active' AND s.identifier IN (SELECT value FROM json_each(?2)))`
  ).bind(String(id).slice(0, 40), idList(user)).first();
  if (!e) throw new HttpError(404, 'not_found', 'Estate not found.');
  return e;
}

// ---- Who am I, and on which sides ----------------------------------------------------------------------------------------
// GET /api/residence/me
export async function me({ request, env, user }) {
  residenceOnly(request, env);
  const ids = idList(user);
  const now = nowSec();
  // First sign-in: remember which account claimed each place that was made for this phone or email.
  await env.DB.prepare(
    `UPDATE estate_residents SET user_id = ?1, claimed_at = COALESCE(claimed_at, ?2)
     WHERE status = 'active' AND identifier IN (SELECT value FROM json_each(?3)) AND (user_id IS NULL OR user_id != ?1)`
  ).bind(user.id, now, ids).run();
  // A resident sees only their own homes: never the other people who live there, and never the rest of the estate.
  const resident = (await env.DB.prepare(
    `SELECT r.id, r.role, e.id AS estate_id, e.name AS estate_name, e.city, u.id AS unit_id, u.label
     FROM estate_residents r JOIN estates e ON e.id = r.estate_id JOIN estate_units u ON u.id = r.unit_id
     WHERE r.status = 'active' AND r.identifier IN (SELECT value FROM json_each(?1)) ORDER BY e.name, u.label`
  ).bind(ids).all()).results.map((r) => ({ id: r.id, role: r.role, estate: { id: r.estate_id, name: r.estate_name, city: r.city }, unit: { id: r.unit_id, label: r.label } }));
  const staff = (await env.DB.prepare(
    `SELECT s.role, e.id AS estate_id, e.name AS estate_name, e.city FROM estate_staff s JOIN estates e ON e.id = s.estate_id
     WHERE s.status = 'active' AND s.identifier IN (SELECT value FROM json_each(?1)) ORDER BY e.name`
  ).bind(ids).all()).results;
  const side = (role) => staff.filter((s) => s.role === role).map((s) => ({ id: s.estate_id, name: s.estate_name, city: s.city }));
  const manager = side('manager'), security = side('security');
  // Where my own requests to join a house stand (a decline is shown for a week, then forgotten).
  const requests = (await env.DB.prepare(
    `SELECT j.status, e.name AS estate_name, u.label FROM estate_join_requests j JOIN estates e ON e.id = j.estate_id JOIN estate_units u ON u.id = j.unit_id
     WHERE j.user_id = ?1 AND (j.status = 'pending' OR (j.status = 'declined' AND j.decided_at > ?2)) ORDER BY j.created_at DESC LIMIT 10`
  ).bind(user.id, now - 7 * 86400).all()).results.map((r) => ({ status: r.status, estate: r.estate_name, house: r.label }));
  return json({ user: publicUser(user), resident, security, manager, requests, sides: { resident: resident.length > 0, security: security.length > 0, manager: manager.length > 0 } });
}

// ---- Estates (manager) ----------------------------------------------------------------------------------------------------
async function estateOut(env, e) {
  const c = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM estate_units WHERE estate_id = ?1) AS units,
            (SELECT COUNT(*) FROM estate_residents WHERE estate_id = ?1 AND status = 'active') AS residents,
            (SELECT COUNT(*) FROM estate_residents WHERE estate_id = ?1 AND status = 'active' AND claimed_at IS NOT NULL) AS claimed,
            (SELECT COUNT(*) FROM estate_staff WHERE estate_id = ?1 AND status = 'active' AND role = 'security') AS security,
            (SELECT COUNT(*) FROM estate_staff WHERE estate_id = ?1 AND status = 'active' AND role = 'manager') AS managers`
  ).bind(e.id).first();
  return { id: e.id, name: e.name, city: e.city, address: e.address, created_at: e.created_at, counts: c };
}

// GET /api/residence/estates  -> the estates I manage
export async function listEstates({ request, env, user }) {
  residenceOnly(request, env);
  const rows = (await env.DB.prepare(
    `SELECT e.* FROM estates e WHERE EXISTS (SELECT 1 FROM estate_staff s WHERE s.estate_id = e.id AND s.role = 'manager' AND s.status = 'active' AND s.identifier IN (SELECT value FROM json_each(?1)))
     ORDER BY e.created_at`
  ).bind(idList(user)).all()).results;
  return json({ estates: await Promise.all(rows.map((e) => estateOut(env, e))) });
}

// POST /api/residence/estates { name, city?, address? }
export async function createEstate({ request, env, user }) {
  residenceOnly(request, env);
  assertCreator(env, user);
  const b = await readJson(request);
  const name = cleanText(b.name, 'estate name', { min: 2, max: 80 });
  const city = cleanText(b.city, 'city', { optional: true, max: 60 });
  const address = cleanText(b.address, 'address', { optional: true, max: 160 });
  if (!(await take(env.DB, 'res:estate:' + user.id, 10, 86400))) throw new HttpError(429, 'rate_limited', 'Too many estates created today. Try again tomorrow.');
  const mine = (await env.DB.prepare('SELECT COUNT(*) AS n FROM estates WHERE owner_id = ?1').bind(user.id).first()).n;
  if (mine >= MAX_ESTATES_PER_USER) throw new HttpError(400, 'estate_limit', `You can set up up to ${MAX_ESTATES_PER_USER} estates. Write to hello@tap-in.world if you manage more.`);
  const id = newId(10), now = nowSec();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO estates (id, name, city, address, owner_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(id, name, city, address, user.id, now),
    // The creator is the first manager, matched by the phone or email they signed in with.
    env.DB.prepare("INSERT INTO estate_staff (id, estate_id, identifier, name, role, added_by, created_at) VALUES (?1, ?2, ?3, ?4, 'manager', ?5, ?6)").bind(newId(10), id, user.email || user.phone, user.name || null, who(user), now)
  ]);
  return json({ estate: await estateOut(env, await managedEstate(env, user, id)) }, 201);
}

// GET /api/residence/estates/:id
export async function getEstate({ request, env, user, params }) {
  residenceOnly(request, env);
  return json({ estate: await estateOut(env, await managedEstate(env, user, params.id)) });
}

// PATCH /api/residence/estates/:id { name?, city?, address? }
export async function patchEstate({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const b = await readJson(request);
  const name = b.name === undefined ? e.name : cleanText(b.name, 'estate name', { min: 2, max: 80 });
  const city = b.city === undefined ? e.city : cleanText(b.city, 'city', { optional: true, max: 60 });
  const address = b.address === undefined ? e.address : cleanText(b.address, 'address', { optional: true, max: 160 });
  await env.DB.prepare('UPDATE estates SET name = ?2, city = ?3, address = ?4 WHERE id = ?1').bind(e.id, name, city, address).run();
  return json({ estate: await estateOut(env, { ...e, name, city, address }) });
}

// ---- Houses (manager) -------------------------------------------------------------------------------------------------------
// GET /api/residence/estates/:id/units
export async function listUnits({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const rows = (await env.DB.prepare(
    `SELECT u.id, u.label,
            (SELECT COUNT(*) FROM estate_residents r WHERE r.unit_id = u.id AND r.status = 'active') AS residents,
            (SELECT COUNT(*) FROM estate_residents r WHERE r.unit_id = u.id AND r.status = 'active' AND r.claimed_at IS NOT NULL) AS claimed
     FROM estate_units u WHERE u.estate_id = ?1 ORDER BY u.label_key`
  ).bind(e.id).all()).results;
  return json({ units: rows });
}

// POST /api/residence/estates/:id/units { labels: ["1", "2", ...] } or { text: "one per line" }
export async function addUnits({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  await editBudget(env, user);
  const b = await readJson(request);
  const raw = Array.isArray(b.labels) ? b.labels : String(b.text ?? '').split(/[\n,;]+/);
  if (raw.length > 1000) throw new HttpError(400, 'too_many_rows', 'Add up to 1000 houses at a time.');
  const have = new Set((await env.DB.prepare('SELECT label_key FROM estate_units WHERE estate_id = ?1').bind(e.id).all()).results.map((r) => r.label_key));
  const add = [], skipped = [], errors = [];
  raw.forEach((l, i) => {
    if (!String(l ?? '').trim()) return;
    let label;
    try { label = cleanUnitLabel(l); } catch (x) { errors.push({ line: i + 1, reason: x.message }); return; }
    const key = unitKey(label);
    if (!key) { errors.push({ line: i + 1, reason: 'Enter a house name or number.' }); return; }
    if (have.has(key)) { skipped.push({ line: i + 1, label, reason: 'Already in the list.' }); return; }
    have.add(key); add.push({ id: newId(10), label, key });
  });
  const total = (await env.DB.prepare('SELECT COUNT(*) AS n FROM estate_units WHERE estate_id = ?1').bind(e.id).first()).n;
  if (total + add.length > MAX_UNITS_PER_ESTATE) throw new HttpError(400, 'unit_limit', `An estate can have up to ${MAX_UNITS_PER_ESTATE} houses.`);
  const now = nowSec();
  if (add.length) await env.DB.batch(add.map((u) => env.DB.prepare('INSERT INTO estate_units (id, estate_id, label, label_key, created_at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(u.id, e.id, u.label, u.key, now)));
  return json({ added: add.length, skipped, errors }, add.length ? 201 : 200);
}

// PATCH /api/residence/estates/:id/units/:unitId { label }
export async function renameUnit({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const label = cleanUnitLabel((await readJson(request)).label);
  try {
    const r = await env.DB.prepare('UPDATE estate_units SET label = ?3, label_key = ?4 WHERE id = ?1 AND estate_id = ?2').bind(String(params.unitId).slice(0, 40), e.id, label, unitKey(label)).run();
    if (r.meta.changes !== 1) throw new HttpError(404, 'not_found', 'House not found.');
  } catch (x) {
    if (/UNIQUE/i.test(String(x?.message))) throw new HttpError(409, 'unit_exists', 'Another house already has that name.');
    throw x;
  }
  return json({ ok: true });
}

// DELETE /api/residence/estates/:id/units/:unitId  (only an empty house)
export async function deleteUnit({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const uid = String(params.unitId).slice(0, 40);
  if (!(await env.DB.prepare('SELECT 1 AS x FROM estate_units WHERE id = ?1 AND estate_id = ?2').bind(uid, e.id).first())) throw new HttpError(404, 'not_found', 'House not found.');
  const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_residents WHERE unit_id = ?1 AND status = 'active'").bind(uid).first()).n;
  if (n) throw new HttpError(409, 'unit_occupied', 'Remove the people in this house first.');
  const r = await env.DB.prepare('DELETE FROM estate_units WHERE id = ?1 AND estate_id = ?2').bind(uid, e.id).run();
  if (r.meta.changes !== 1) throw new HttpError(404, 'not_found', 'House not found.');
  return json({ ok: true });
}

// ---- Residents (manager) ----------------------------------------------------------------------------------------------------
// GET /api/residence/estates/:id/residents?unit=<unitId>&q=<text>&limit=
export async function listResidents({ request, env, user, params, url }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const unit = url.searchParams.get('unit');
  const q = (url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 60);
  const limit = Math.min(500, Math.max(1, Number.parseInt(url.searchParams.get('limit'), 10) || 200));
  const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
  const rows = (await env.DB.prepare(
    `SELECT r.id, r.identifier, r.name, r.role, r.claimed_at, u.id AS unit_id, u.label
     FROM estate_residents r JOIN estate_units u ON u.id = r.unit_id
     WHERE r.estate_id = ?1 AND r.status = 'active' AND (?2 IS NULL OR r.unit_id = ?2)
       AND (?3 = '' OR lower(coalesce(r.name, '')) LIKE ?4 ESCAPE '\\' OR lower(r.identifier) LIKE ?4 ESCAPE '\\' OR u.label_key LIKE ?4 ESCAPE '\\')
     ORDER BY u.label_key, r.created_at LIMIT ?5`
  ).bind(e.id, unit ? String(unit).slice(0, 40) : null, q, like, limit).all()).results;
  return json({ residents: rows.map((r) => ({ id: r.id, contact: r.identifier, name: r.name, role: r.role, claimed: !!r.claimed_at, unit: { id: r.unit_id, label: r.label } })) });
}

// The shared core of "add one person" and "import a list". Returns what happened to each row; writes only when `commit` is true.
async function applyResidents(env, estate, rows, commit) {
  const units = new Map((await env.DB.prepare('SELECT id, label_key FROM estate_units WHERE estate_id = ?1').bind(estate.id).all()).results.map((u) => [u.label_key, u.id]));
  const unitCount = units.size;
  const existing = new Map(); // "unitId|identifier" -> { id, status }
  const perUnit = new Map(); // unitId -> active count
  for (const r of (await env.DB.prepare('SELECT id, unit_id, identifier, status FROM estate_residents WHERE estate_id = ?1').bind(estate.id).all()).results) {
    existing.set(r.unit_id + '|' + r.identifier, r);
    if (r.status === 'active') perUnit.set(r.unit_id, (perUnit.get(r.unit_id) || 0) + 1);
  }
  const now = nowSec();
  const newUnits = [], inserts = [], reactivate = [], skipped = [], errors = [];
  const seen = new Set();
  for (const row of rows) {
    const bad = (reason) => errors.push({ line: row.line, contact: String(row.contact || '').slice(0, 80), reason });
    const contact = contactOf(row.contact);
    if (!contact) { bad('Not a valid phone number or email.'); continue; }
    let label;
    try { label = cleanUnitLabel(row.unit); } catch { bad('Missing house.'); continue; }
    const key = unitKey(label);
    if (!key) { bad('Missing house.'); continue; }
    let name = null;
    if (row.name) { try { name = cleanText(row.name, 'name', { max: 80 }); } catch { bad('That name is too long.'); continue; } }
    const role = parseRole(row.role);
    if (!role) { bad('Role must be owner, tenant or member.'); continue; }
    let unitId = units.get(key);
    if (!unitId) {
      if (unitCount + newUnits.length >= MAX_UNITS_PER_ESTATE) { bad('The estate has the most houses it can have.'); continue; }
      unitId = newId(10); units.set(key, unitId); newUnits.push({ id: unitId, label, key });
    }
    const k = unitId + '|' + contact;
    if (seen.has(k)) { skipped.push({ line: row.line, contact, reason: 'Listed twice.' }); continue; }
    seen.add(k);
    const ex = existing.get(k);
    if (ex && ex.status === 'active') { skipped.push({ line: row.line, contact, reason: 'Already in that house.' }); continue; }
    if ((perUnit.get(unitId) || 0) >= MAX_RESIDENTS_PER_UNIT) { bad(`A house can have up to ${MAX_RESIDENTS_PER_UNIT} people.`); continue; }
    perUnit.set(unitId, (perUnit.get(unitId) || 0) + 1);
    if (ex) reactivate.push({ id: ex.id, name, role }); else inserts.push({ id: newId(10), unitId, contact, name, role });
  }
  if (commit && (newUnits.length || inserts.length || reactivate.length)) {
    await env.DB.batch([
      ...newUnits.map((u) => env.DB.prepare('INSERT INTO estate_units (id, estate_id, label, label_key, created_at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(u.id, estate.id, u.label, u.key, now)),
      ...inserts.map((r) => env.DB.prepare('INSERT INTO estate_residents (id, estate_id, unit_id, identifier, name, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(r.id, estate.id, r.unitId, r.contact, r.name, r.role, now)),
      ...reactivate.map((r) => env.DB.prepare("UPDATE estate_residents SET status = 'active', removed_at = NULL, name = COALESCE(?2, name), role = ?3 WHERE id = ?1").bind(r.id, r.name, r.role))
    ]);
  }
  return { added: inserts.length, returned: reactivate.length, houses_created: newUnits.length, skipped, errors };
}

// POST /api/residence/estates/:id/residents { contact, house, name?, role? }
export async function addResident({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  await editBudget(env, user);
  const b = await readJson(request);
  const out = await applyResidents(env, e, [{ line: 1, contact: b.contact, unit: b.house, name: b.name, role: b.role }], true);
  if (out.errors.length) throw new HttpError(400, 'invalid_resident', out.errors[0].reason);
  if (out.skipped.length) throw new HttpError(409, 'already_there', out.skipped[0].reason);
  return json(out, 201);
}

// POST /api/residence/estates/:id/residents/import { text, dry_run? }
// Phone or email, house, name, optional role. Houses that do not exist yet are created. Bad rows are reported, not fatal.
export async function importResidents({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const b = await readJson(request, 400000);
  if (!(await take(env.DB, 'res:import:' + user.id, 40, 3600))) throw new HttpError(429, 'rate_limited', 'Too many imports. Try again in an hour.');
  const rows = parseResidentList(b.text);
  if (!rows.length) throw new HttpError(400, 'empty', 'Paste at least one line: phone or email, house, name.');
  const out = await applyResidents(env, e, rows, !b.dry_run);
  return json({ ...out, dry_run: !!b.dry_run, rows: rows.length }, b.dry_run || !(out.added || out.returned || out.houses_created) ? 200 : 201);
}

// PATCH /api/residence/estates/:id/residents/:rid { name?, role?, house? }
// `house` moves the person to another house of this estate. Visitors they invited for the old house are cancelled, as when someone is removed.
export async function patchResident({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const b = await readJson(request);
  const role = b.role === undefined ? null : RESIDENT_ROLES.includes(b.role) ? b.role : (() => { throw new HttpError(400, 'invalid_role', 'Role must be owner, tenant or member.'); })();
  const name = b.name === undefined ? null : cleanText(b.name, 'name', { optional: true, max: 80 });
  const rid = String(params.rid).slice(0, 40);
  const cur = await env.DB.prepare("SELECT unit_id, identifier, user_id FROM estate_residents WHERE id = ?1 AND estate_id = ?2 AND status = 'active'").bind(rid, e.id).first();
  if (!cur) throw new HttpError(404, 'not_found', 'Resident not found.');
  let moveTo = null;
  if (b.house !== undefined) {
    const key = unitKey(cleanUnitLabel(b.house));
    const unit = await env.DB.prepare('SELECT id, label FROM estate_units WHERE estate_id = ?1 AND label_key = ?2').bind(e.id, key).first();
    if (!unit) throw new HttpError(404, 'house_not_found', 'That house is not on this estate. Add it under Houses first.');
    if (unit.id !== cur.unit_id) {
      const there = (await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_residents WHERE unit_id = ?1 AND status = 'active'").bind(unit.id).first()).n;
      if (there >= MAX_RESIDENTS_PER_UNIT) throw new HttpError(409, 'house_full', `${unit.label} already has ${MAX_RESIDENTS_PER_UNIT} people.`);
      if (await env.DB.prepare("SELECT 1 AS x FROM estate_residents WHERE unit_id = ?1 AND identifier = ?2 AND status = 'active'").bind(unit.id, cur.identifier).first()) throw new HttpError(409, 'already_there', `That person is already in ${unit.label}.`);
      moveTo = unit.id;
    }
  }
  const stmts = [];
  if (moveTo) {
    const now = nowSec();
    // A removed row for the same person in the new house would clash with the unique index; it is only waiting to be erased.
    stmts.push(env.DB.prepare("DELETE FROM estate_residents WHERE unit_id = ?1 AND identifier = ?2 AND status = 'removed'").bind(moveTo, cur.identifier));
    stmts.push(env.DB.prepare("UPDATE visits SET status = 'cancelled', word_enc = NULL, ended_at = ?3 WHERE unit_id = ?1 AND created_by = ?2 AND status = 'active'").bind(cur.unit_id, cur.user_id || '', now));
    // Their regulars were for the old house; the standing visits behind them were cancelled just above.
    stmts.push(env.DB.prepare('DELETE FROM res_regulars WHERE unit_id = ?1 AND user_id = ?2').bind(cur.unit_id, cur.user_id || ''));
  }
  stmts.push(env.DB.prepare("UPDATE estate_residents SET role = COALESCE(?3, role), name = CASE WHEN ?4 THEN ?5 ELSE name END, unit_id = COALESCE(?6, unit_id) WHERE id = ?1 AND estate_id = ?2 AND status = 'active'")
    .bind(rid, e.id, role, b.name === undefined ? 0 : 1, name, moveTo));
  const res = await env.DB.batch(stmts);
  if (res[res.length - 1].meta.changes !== 1) throw new HttpError(404, 'not_found', 'Resident not found.');
  return json({ ok: true, moved: !!moveTo });
}

// POST /api/residence/estates/:id/residents/:rid/remove
export async function removeResident({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const row = await env.DB.prepare("SELECT unit_id, user_id FROM estate_residents WHERE id = ?1 AND estate_id = ?2 AND status = 'active'").bind(String(params.rid).slice(0, 40), e.id).first();
  if (!row) throw new HttpError(404, 'not_found', 'Resident not found.');
  const now = nowSec();
  await env.DB.batch([
    env.DB.prepare("UPDATE estate_residents SET status = 'removed', removed_at = ?2 WHERE id = ?1").bind(String(params.rid).slice(0, 40), now),
    // Their visitors stop working with them: a person who no longer lives there cannot keep letting people in.
    env.DB.prepare("UPDATE visits SET status = 'cancelled', word_enc = NULL, ended_at = ?3 WHERE unit_id = ?1 AND created_by = ?2 AND status = 'active'").bind(row.unit_id, row.user_id || '', now),
    // And so do their regulars.
    env.DB.prepare('DELETE FROM res_regulars WHERE unit_id = ?1 AND user_id = ?2').bind(row.unit_id, row.user_id || '')
  ]);
  return json({ ok: true });
}

// ---- Staff (manager): the guards and the other managers --------------------------------------------------------------------
// GET /api/residence/estates/:id/staff
export async function listStaff({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const rows = (await env.DB.prepare("SELECT id, identifier, name, role, created_at FROM estate_staff WHERE estate_id = ?1 AND status = 'active' ORDER BY role, created_at").bind(e.id).all()).results;
  return json({ staff: rows.map((s) => ({ id: s.id, contact: s.identifier, name: s.name, role: s.role, created_at: s.created_at })) });
}

// POST /api/residence/estates/:id/staff { contact, role: "security" | "manager", name? }
export async function addStaff({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  await editBudget(env, user);
  const b = await readJson(request);
  const id = parseIdentifier(b.contact);
  if (!id) throw new HttpError(400, 'invalid_identifier', 'Enter a valid phone number or email.');
  if (!STAFF_ROLES.includes(b.role)) throw new HttpError(400, 'invalid_role', 'Choose "security" or "manager".');
  const name = cleanText(b.name, 'name', { optional: true, max: 80 });
  const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_staff WHERE estate_id = ?1 AND status = 'active'").bind(e.id).first()).n;
  if (n >= MAX_STAFF_PER_ESTATE) throw new HttpError(400, 'staff_limit', `An estate can have up to ${MAX_STAFF_PER_ESTATE} staff.`);
  const prev = await env.DB.prepare('SELECT id, status FROM estate_staff WHERE estate_id = ?1 AND identifier = ?2 AND role = ?3').bind(e.id, id.value, b.role).first();
  if (prev && prev.status === 'active') throw new HttpError(409, 'already_there', 'That person already has this role.');
  if (prev) {
    await env.DB.prepare("UPDATE estate_staff SET status = 'active', name = COALESCE(?2, name) WHERE id = ?1").bind(prev.id, name).run();
    return json({ staff: { id: prev.id, contact: id.value, role: b.role, name } }, 201);
  }
  const sid = newId(10);
  await env.DB.prepare('INSERT INTO estate_staff (id, estate_id, identifier, name, role, added_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(sid, e.id, id.value, name, b.role, who(user), nowSec()).run();
  return json({ staff: { id: sid, contact: id.value, role: b.role, name } }, 201);
}

// POST /api/residence/estates/:id/staff/:sid/remove  (the last manager cannot be removed)
export async function removeStaff({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const sid = String(params.sid).slice(0, 40);
  const s = await env.DB.prepare("SELECT role FROM estate_staff WHERE id = ?1 AND estate_id = ?2 AND status = 'active'").bind(sid, e.id).first();
  if (!s) throw new HttpError(404, 'not_found', 'Staff member not found.');
  if (s.role === 'manager') {
    const m = (await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_staff WHERE estate_id = ?1 AND role = 'manager' AND status = 'active'").bind(e.id).first()).n;
    if (m <= 1) throw new HttpError(409, 'last_manager', 'An estate needs at least one manager. Add another first.');
  }
  await env.DB.prepare("UPDATE estate_staff SET status = 'removed' WHERE id = ?1").bind(sid).run();
  return json({ ok: true });
}

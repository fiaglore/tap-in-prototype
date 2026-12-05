// Tap In Residence: residents register themselves from a link their manager shares (on WhatsApp, say).
//
// The link only lets a signed-in person ASK to join a house. They prove who they are by signing in (a verified phone or email), they
// choose their house and say whether they own or rent, and a manager approves or declines. Nobody gets any access from the link alone.
import { HttpError, newId, nowSec } from '../lib/util.js';
import { clientIp, json, readJson } from '../lib/http.js';
import { take } from '../lib/limits.js';
import { tell, userIdByIdentifier } from '../lib/inbox.js';
import { estateForToken, joinToken } from '../lib/joinlink.js';
import { JOIN_REQUESTS_PER_PERSON_PER_DAY, MAX_PENDING_JOIN_REQUESTS, MAX_RESIDENTS_PER_UNIT, RESIDENT_ROLES, myIdentifiers, unitKey } from '../lib/residence.js';
import { managedEstate, residenceOnly } from './residence.js';

const BAD_LINK = () => new HttpError(404, 'join_invalid', 'This link is not working. Ask your estate manager for a new one.');
const who = (u) => u.email || u.phone || u.id;

// ---- The person joining ---------------------------------------------------------------------------------------------------
// POST /api/residence/join/info { token }  (no sign-in) -> the estate's name, so the person can see where the link leads
export async function joinInfo({ request, env }) {
  residenceOnly(request, env);
  if (!(await take(env.DB, 'res:joininfo:' + clientIp(request), 60, 3600))) throw new HttpError(429, 'rate_limited', 'Too many tries. Wait a few minutes.');
  const e = await estateForToken(env, (await readJson(request)).token);
  if (!e) throw BAD_LINK();
  return json({ estate: { name: e.name, city: e.city } });
}

// POST /api/residence/join/houses { token, q }  (signed in) -> up to 20 house names matching what they typed. Names only.
export async function joinHouses({ request, env, user }) {
  residenceOnly(request, env);
  const b = await readJson(request);
  if (!(await take(env.DB, 'res:joinhouses:' + user.id, 200, 3600))) throw new HttpError(429, 'rate_limited', 'Too many searches. Wait a few minutes.');
  const e = await estateForToken(env, b.token);
  if (!e) throw BAD_LINK();
  if (b.unit_id) { // one named house (a link made for a particular house)
    const one = await env.DB.prepare('SELECT id, label FROM estate_units WHERE id = ?1 AND estate_id = ?2').bind(String(b.unit_id).slice(0, 40), e.id).first();
    return json({ houses: one ? [one] : [] });
  }
  const q = unitKey(b.q || '').slice(0, 40);
  const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
  const rows = (await env.DB.prepare("SELECT id, label FROM estate_units WHERE estate_id = ?1 AND (?2 = '' OR label_key LIKE ?3 ESCAPE '\\') ORDER BY (label_key = ?2) DESC, label_key LIMIT 20").bind(e.id, q, like).all()).results;
  return json({ houses: rows });
}

// POST /api/residence/join/request { token, unit_id, role? }  (signed in)
export async function joinRequest({ request, env, user }) {
  residenceOnly(request, env);
  const b = await readJson(request);
  // Any call is limited (so a link cannot be probed), but only a real request counts against the five a day.
  if (!(await take(env.DB, 'res:joinany:' + user.id, 60, 3600))) throw new HttpError(429, 'rate_limited', 'Too many tries. Wait a few minutes.');
  const e = await estateForToken(env, b.token);
  if (!e) throw BAD_LINK();
  const role = b.role === undefined ? 'owner' : b.role;
  if (!RESIDENT_ROLES.includes(role)) throw new HttpError(400, 'invalid_role', 'Choose owner, tenant or member of the household.');
  if (!user.name) throw new HttpError(400, 'name_required', 'Add your name first, so your manager knows who you are.');
  const unit = await env.DB.prepare('SELECT id, label FROM estate_units WHERE id = ?1 AND estate_id = ?2').bind(String(b.unit_id ?? '').slice(0, 40), e.id).first();
  if (!unit) throw new HttpError(404, 'house_not_found', 'Choose your house from the list.');
  const already = await env.DB.prepare("SELECT 1 AS x FROM estate_residents WHERE unit_id = ?1 AND status = 'active' AND identifier IN (SELECT value FROM json_each(?2))").bind(unit.id, JSON.stringify(myIdentifiers(user))).first();
  if (already) throw new HttpError(409, 'already_there', 'You are already registered at this house. Open the Resident page.');
  const pending = (await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_join_requests WHERE estate_id = ?1 AND status = 'pending'").bind(e.id).first()).n;
  if (pending >= MAX_PENDING_JOIN_REQUESTS) throw new HttpError(429, 'too_many_requests', 'This estate has many requests waiting. Ask your manager to clear them, then try again.');
  if (!(await take(env.DB, 'res:joinreq:' + user.id, JOIN_REQUESTS_PER_PERSON_PER_DAY, 86400))) throw new HttpError(429, 'rate_limited', 'You have asked to join several houses today. Try again tomorrow, or ask your manager to add you.');
  const id = newId(12), now = nowSec();
  try {
    await env.DB.prepare('INSERT INTO estate_join_requests (id, estate_id, unit_id, user_id, identifier, name, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)').bind(id, e.id, unit.id, user.id, who(user), user.name, role, now).run();
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message))) throw new HttpError(409, 'already_requested', 'You have already asked to join this house. Your manager will approve you soon.');
    throw err;
  }
  const mgrs = (await Promise.all((await env.DB.prepare("SELECT identifier FROM estate_staff WHERE estate_id = ?1 AND role = 'manager' AND status = 'active'").bind(e.id).all()).results.map((r) => userIdByIdentifier(env, r.identifier)))).filter(Boolean);
  await tell(env, null, mgrs, { area: 'console', topic: 'residence', kind: 'join.request', title: `${user.name} asked to join ${unit.label}`, body: `${e.name}. Check you know them, then approve.`, url: '/manager/#people', tag: 'join:' + e.id, dedupe_secs: 600 });
  return json({ request: { id, status: 'pending', house: unit.label, estate: e.name } }, 201);
}

// ---- The manager --------------------------------------------------------------------------------------------------------------
// GET /api/residence/estates/:id/join  -> whether the link is on, and the link's code (the page builds the address from it)
export async function getJoin({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const pending = (await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_join_requests WHERE estate_id = ?1 AND status = 'pending'").bind(e.id).first()).n;
  return json({ enabled: !!e.join_enabled, token: await joinToken(env, e), pending });
}

// POST /api/residence/estates/:id/join { enabled }  -> switch the link on or off
export async function setJoin({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const b = await readJson(request);
  if (typeof b.enabled !== 'boolean') throw new HttpError(400, 'invalid_request', 'Send { "enabled": true } or false.');
  await env.DB.prepare('UPDATE estates SET join_enabled = ?2 WHERE id = ?1').bind(e.id, b.enabled ? 1 : 0).run();
  return json({ enabled: b.enabled });
}

// POST /api/residence/estates/:id/join/rotate  -> a new link; the old one stops working at once
export async function rotateJoin({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  await env.DB.prepare('UPDATE estates SET join_gen = join_gen + 1, join_enabled = 1 WHERE id = ?1').bind(e.id).run();
  return json({ enabled: true, token: await joinToken(env, { id: e.id, join_gen: e.join_gen + 1 }) });
}

// GET /api/residence/estates/:id/join/requests  -> people waiting for approval
export async function listJoinRequests({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const rows = (await env.DB.prepare(
    `SELECT j.id, j.name, j.identifier, j.role, j.created_at, u.id AS unit_id, u.label,
            (SELECT COUNT(*) FROM estate_residents r WHERE r.unit_id = j.unit_id AND r.status = 'active') AS people
     FROM estate_join_requests j JOIN estate_units u ON u.id = j.unit_id WHERE j.estate_id = ?1 AND j.status = 'pending' ORDER BY j.created_at LIMIT 200`
  ).bind(e.id).all()).results;
  return json({ requests: rows.map((r) => ({ id: r.id, name: r.name, contact: r.identifier, role: r.role, at: r.created_at, house: { id: r.unit_id, label: r.label }, already_in_house: r.people })) });
}

// POST /api/residence/estates/:id/join/requests/:rid/approve { role?, unit_id? }
// The manager may correct the role or the house. The person becomes a resident of that house straight away (their phone or email was
// verified when they signed in, so their place is claimed).
export async function approveJoin({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const b = await readJson(request);
  const rid = String(params.rid).slice(0, 40);
  const j = await env.DB.prepare("SELECT * FROM estate_join_requests WHERE id = ?1 AND estate_id = ?2 AND status = 'pending'").bind(rid, e.id).first();
  if (!j) throw new HttpError(404, 'not_found', 'That request is not waiting any more.');
  const role = b.role === undefined ? j.role : b.role;
  if (!RESIDENT_ROLES.includes(role)) throw new HttpError(400, 'invalid_role', 'Role must be owner, tenant or member.');
  const unit = await env.DB.prepare('SELECT id, label FROM estate_units WHERE id = ?1 AND estate_id = ?2').bind(b.unit_id === undefined ? j.unit_id : String(b.unit_id).slice(0, 40), e.id).first();
  if (!unit) throw new HttpError(404, 'house_not_found', 'House not found.');
  const existing = await env.DB.prepare('SELECT id, status FROM estate_residents WHERE unit_id = ?1 AND identifier = ?2').bind(unit.id, j.identifier).first();
  if (!existing || existing.status !== 'active') {
    const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_residents WHERE unit_id = ?1 AND status = 'active'").bind(unit.id).first()).n;
    if (n >= MAX_RESIDENTS_PER_UNIT) throw new HttpError(409, 'unit_full', `A house can have up to ${MAX_RESIDENTS_PER_UNIT} people.`);
  }
  const now = nowSec();
  // Only one request can flip to approved, so two managers tapping Approve together add the person once.
  const claim = await env.DB.prepare("UPDATE estate_join_requests SET status = 'approved', decided_at = ?2, decided_by = ?3, unit_id = ?4, role = ?5 WHERE id = ?1 AND status = 'pending'").bind(rid, now, who(user), unit.id, role).run();
  if (claim.meta.changes !== 1) throw new HttpError(404, 'not_found', 'That request is not waiting any more.');
  if (!existing) {
    await env.DB.prepare("INSERT INTO estate_residents (id, estate_id, unit_id, identifier, name, role, user_id, created_at, claimed_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)").bind(newId(10), e.id, unit.id, j.identifier, j.name, role, j.user_id, now).run();
  } else if (existing.status !== 'active') {
    await env.DB.prepare("UPDATE estate_residents SET status = 'active', removed_at = NULL, role = ?2, name = COALESCE(?3, name), user_id = ?4, claimed_at = COALESCE(claimed_at, ?5) WHERE id = ?1").bind(existing.id, role, j.name, j.user_id, now).run();
  }
  await tell(env, null, [j.user_id], { area: 'app', topic: 'residence', kind: 'join.approved', title: `You are in: ${unit.label}`, body: `${e.name}. You can invite visitors now.`, url: '/resident/#home', tag: 'joined:' + j.id, dedupe_secs: 60 });
  return json({ ok: true, house: unit.label });
}

// POST /api/residence/estates/:id/join/requests/:rid/decline
export async function declineJoin({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const r = await env.DB.prepare("UPDATE estate_join_requests SET status = 'declined', decided_at = ?3, decided_by = ?4 WHERE id = ?1 AND estate_id = ?2 AND status = 'pending'").bind(String(params.rid).slice(0, 40), e.id, nowSec(), who(user)).run();
  if (r.meta.changes !== 1) throw new HttpError(404, 'not_found', 'That request is not waiting any more.');
  return json({ ok: true });
}

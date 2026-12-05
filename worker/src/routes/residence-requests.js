// Tap In Residence, phase 3: approve / deny at the gate. The guard asks the house; the first resident to answer decides.
// See migrations/0026_gate_requests.sql. Nothing here ever shows a visit's word to anyone.
import { HttpError, cleanText, newId, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { take } from '../lib/limits.js';
import { tell, userIdByIdentifier } from '../lib/inbox.js';
import { APPROVAL_USE_SEC, MAX_PENDING_REQUESTS_PER_HOUSE, REQUESTS_PER_GUARD_PER_HOUR, REQUEST_TTL_SEC, WRONG_TRIES_BEFORE_LOCK, WRONG_TRY_WINDOW_SEC, myIdentifiers, unitKey } from '../lib/residence.js';
import { readTicket } from '../lib/words.js';
import { residenceOnly } from './residence.js';

const ids = (user) => JSON.stringify(myIdentifiers(user));
const REASON_TEXT = {
  headcount: (r) => `More people than you said: you expected ${r.expected}, ${r.arrived} ${r.arrived === 1 ? 'is' : 'are'} at the gate.`,
  locked: (r) => `Someone gave the wrong word ${WRONG_TRIES_BEFORE_LOCK} times. ${r.arrived} ${r.arrived === 1 ? 'person is' : 'people are'} at the gate.`,
  no_word: (r) => `${r.arrived} ${r.arrived === 1 ? 'person is' : 'people are'} at the gate without a word.`
};

async function guardEstate(env, user, id) {
  const e = await env.DB.prepare(
    `SELECT e.* FROM estates e WHERE e.id = ?1 AND EXISTS (SELECT 1 FROM estate_staff s WHERE s.estate_id = e.id AND s.role = 'security' AND s.status = 'active' AND s.identifier IN (SELECT value FROM json_each(?2)))`
  ).bind(String(id).slice(0, 40), ids(user)).first();
  if (!e) throw new HttpError(404, 'not_found', 'Estate not found.');
  return e;
}

// Pending requests whose time is up are expired as they are looked at, so no answer ever depends on the cron.
const expireOld = (env, now) => env.DB.prepare("UPDATE gate_requests SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?1").bind(now).run();

async function unitFor(env, estateId, b) {
  if (b.unit_id) return env.DB.prepare('SELECT id, label FROM estate_units WHERE id = ?1 AND estate_id = ?2').bind(String(b.unit_id).slice(0, 40), estateId).first();
  const key = unitKey(b.house);
  return key ? env.DB.prepare('SELECT id, label FROM estate_units WHERE estate_id = ?1 AND label_key = ?2').bind(estateId, key).first() : null;
}

// ---- Security --------------------------------------------------------------------------------------------------------------------
// POST /api/residence/estates/:id/gate/requests { unit_id | house, reason, headcount, ticket? (headcount), note? (no_word) }
export async function createRequest({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  const b = await readJson(request);
  const reason = b.reason;
  if (!['headcount', 'locked', 'no_word'].includes(reason)) throw new HttpError(400, 'invalid_reason', 'Choose why you are asking the resident.');
  const arrived = Number(b.headcount);
  if (!Number.isInteger(arrived) || arrived < 1 || arrived > 50) throw new HttpError(400, 'invalid_headcount', 'Enter how many people are at the gate, from 1 to 50.');
  if (!(await take(env.DB, 'res:req:' + user.id, REQUESTS_PER_GUARD_PER_HOUR, 3600))) throw new HttpError(429, 'rate_limited', 'You have asked a lot of residents in the last hour. Phone the resident instead.');
  const now = nowSec();

  let unit, visit = null, expected = null, note = null;
  if (reason === 'headcount') {
    const t = await readTicket(env, b.ticket, now);
    if (!t || t.guardId !== user.id || t.estateId !== e.id) throw new HttpError(400, 'ticket_expired', 'That check has expired. Check the word again.');
    visit = await env.DB.prepare('SELECT v.id, v.unit_id, v.headcount, u.label FROM visits v JOIN estate_units u ON u.id = v.unit_id WHERE v.id = ?1').bind(t.visitId).first();
    if (!visit) throw new HttpError(400, 'ticket_expired', 'That check has expired. Check the word again.');
    if (arrived === visit.headcount) throw new HttpError(400, 'headcount_matches', 'That is the number the resident expected. Let them in.');
    unit = { id: visit.unit_id, label: visit.label }; expected = visit.headcount;
  } else {
    unit = await unitFor(env, e.id, b);
    if (!unit) throw new HttpError(404, 'house_not_found', 'That house is not on this estate. Check the name or number.');
    if (reason === 'locked') {
      const fails = (await env.DB.prepare("SELECT COUNT(*) AS n FROM gate_events WHERE unit_id = ?1 AND kind = 'not_valid' AND at > ?2").bind(unit.id, now - WRONG_TRY_WINDOW_SEC).first()).n;
      if (fails < WRONG_TRIES_BEFORE_LOCK) throw new HttpError(400, 'not_locked', 'This house is not locked.');
    } else {
      note = cleanText(b.note, 'note', { min: 3, max: 80 }); // who the visitor says they are: the resident needs something to go on
    }
  }

  await expireOld(env, now);
  const pending = (await env.DB.prepare("SELECT COUNT(*) AS n FROM gate_requests WHERE unit_id = ?1 AND status = 'pending'").bind(unit.id).first()).n;
  if (pending >= MAX_PENDING_REQUESTS_PER_HOUSE) throw new HttpError(429, 'too_many_requests', 'This house already has requests waiting for an answer. Wait for the resident, or phone them.');

  // Everyone who lives there and has the app set up. If nobody can be reached the guard is told at once, not left waiting.
  const people = (await env.DB.prepare("SELECT identifier FROM estate_residents WHERE unit_id = ?1 AND status = 'active'").bind(unit.id).all()).results;
  const targets = [...new Set((await Promise.all(people.map((p) => userIdByIdentifier(env, p.identifier)))).filter(Boolean))];
  if (!targets.length) throw new HttpError(409, 'no_resident_reachable', 'No resident of this house can be reached in the app. Phone them.', { phone_instead: true });

  const id = newId(12);
  await env.DB.prepare(
    `INSERT INTO gate_requests (id, estate_id, unit_id, visit_id, guard_user_id, reason, note, expected, arrived, status, created_at, expires_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'pending', ?10, ?11)`
  ).bind(id, e.id, unit.id, visit ? visit.id : null, user.id, reason, note, expected, arrived, now, now + REQUEST_TTL_SEC).run();
  await tell(env, null, targets, {
    area: 'app', topic: 'residence', kind: 'gate.request', title: `Someone is at the gate for ${unit.label}`,
    body: REASON_TEXT[reason]({ expected, arrived }) + ' Open the app to approve or deny.', url: '/resident/#home', tag: 'req:' + id, dedupe_secs: REQUEST_TTL_SEC
  });
  return json({ request: { id, status: 'pending', expires_at: now + REQUEST_TTL_SEC, house: unit.label, residents_notified: targets.length } }, 201);
}

// GET /api/residence/estates/:id/gate/requests/:rid  -> where the request stands (the guard polls this)
export async function getRequest({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  const now = nowSec();
  await expireOld(env, now);
  const r = await env.DB.prepare('SELECT id, status, reason, arrived, expected, expires_at, decided_at, created_at FROM gate_requests WHERE id = ?1 AND estate_id = ?2 AND guard_user_id = ?3').bind(String(params.rid).slice(0, 40), e.id, user.id).first();
  if (!r) throw new HttpError(404, 'not_found', 'Request not found.');
  // An approval that was not used in time is no longer an approval.
  const stale = r.status === 'approved' && r.decided_at + APPROVAL_USE_SEC < now;
  return json({ request: { ...r, status: stale ? 'expired' : r.status } }, 200, { 'Cache-Control': 'no-store' });
}

// POST /api/residence/estates/:id/gate/requests/:rid/cancel  -> the guard no longer needs the answer
export async function cancelRequest({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  const r = await env.DB.prepare("UPDATE gate_requests SET status = 'cancelled' WHERE id = ?1 AND estate_id = ?2 AND guard_user_id = ?3 AND status = 'pending'").bind(String(params.rid).slice(0, 40), e.id, user.id).run();
  if (r.meta.changes !== 1) throw new HttpError(404, 'not_found', 'Request not found, or it already has an answer.');
  return json({ ok: true });
}

// Used by gateAdmit: an approved request the guard may use now, for exactly the number of people the resident saw. Returns the row.
export async function approvedRequestFor(env, user, e, requestId, arrived, visitId) {
  const now = nowSec();
  const r = await env.DB.prepare("SELECT * FROM gate_requests WHERE id = ?1 AND estate_id = ?2 AND guard_user_id = ?3").bind(String(requestId).slice(0, 40), e.id, user.id).first();
  if (!r || r.status !== 'approved' || r.decided_at + APPROVAL_USE_SEC < now) throw new HttpError(409, 'not_approved', 'There is no resident approval for this. Ask the resident again.');
  if (r.arrived !== arrived) throw new HttpError(409, 'approval_differs', `The resident approved ${r.arrived} ${r.arrived === 1 ? 'person' : 'people'}, not ${arrived}. Ask again.`);
  if ((r.visit_id || null) !== (visitId || null)) throw new HttpError(409, 'not_approved', 'That approval was for a different visitor.');
  return r;
}
// Spend an approval. Only one request can do it, so a second tap or a retry cannot let a second group in.
export async function useApproval(env, id) {
  const r = await env.DB.prepare("UPDATE gate_requests SET status = 'used' WHERE id = ?1 AND status = 'approved'").bind(id).run();
  if (r.meta.changes !== 1) throw new HttpError(409, 'already_used', 'This approval has already been used.');
}

// ---- Residents -------------------------------------------------------------------------------------------------------------------
// GET /api/residence/requests  -> what is waiting for me to answer, across my houses
export async function myRequests({ request, env, user }) {
  residenceOnly(request, env);
  const now = nowSec();
  await expireOld(env, now);
  const rows = (await env.DB.prepare(
    `SELECT r.id, r.reason, r.note, r.expected, r.arrived, r.created_at, r.expires_at, u.label AS house, es.name AS estate, v.name AS visitor, v.type
     FROM gate_requests r JOIN estate_units u ON u.id = r.unit_id JOIN estates es ON es.id = r.estate_id LEFT JOIN visits v ON v.id = r.visit_id
     WHERE r.status = 'pending' AND r.expires_at > ?1
       AND EXISTS (SELECT 1 FROM estate_residents er WHERE er.unit_id = r.unit_id AND er.status = 'active' AND er.identifier IN (SELECT value FROM json_each(?2)))
     ORDER BY r.created_at DESC LIMIT 10`
  ).bind(now, ids(user)).all()).results;
  return json({ requests: rows.map((r) => ({ ...r, text: REASON_TEXT[r.reason](r) })) }, 200, { 'Cache-Control': 'no-store' });
}

async function decide(env, user, rid, status) {
  const now = nowSec();
  const r = await env.DB.prepare(
    `SELECT r.*, u.label FROM gate_requests r JOIN estate_units u ON u.id = r.unit_id
     WHERE r.id = ?1 AND EXISTS (SELECT 1 FROM estate_residents er WHERE er.unit_id = r.unit_id AND er.status = 'active' AND er.identifier IN (SELECT value FROM json_each(?2)))`
  ).bind(String(rid).slice(0, 40), ids(user)).first();
  if (!r) throw new HttpError(404, 'not_found', 'Request not found.');
  // The first answer wins, settled by the database: two residents tapping at once cannot both decide.
  const won = await env.DB.prepare("UPDATE gate_requests SET status = ?2, decided_by = ?3, decided_at = ?4 WHERE id = ?1 AND status = 'pending' AND expires_at > ?4").bind(r.id, status, user.id, now).run();
  if (won.meta.changes !== 1) {
    const now2 = (await env.DB.prepare('SELECT status FROM gate_requests WHERE id = ?1').bind(r.id).first()).status;
    const why = { approved: 'Someone in your house already approved this.', denied: 'Someone in your house already denied this.', expired: 'This request has run out of time. The gate will ask again if needed.', cancelled: 'The gate no longer needs an answer.', used: 'This was already dealt with.', pending: 'This request has run out of time.' }[now2];
    throw new HttpError(409, 'already_answered', why);
  }
  if (status === 'denied') {
    // A refusal is part of the gate's record, whether or not the guard taps anything.
    await env.DB.prepare("INSERT INTO gate_events (id, estate_id, unit_id, visit_id, guard_user_id, kind, expected, arrived, confirmed_by, at) VALUES (?1, ?2, ?3, ?4, ?5, 'refused', ?6, ?7, 'denied_by_resident', ?8)")
      .bind(newId(12), r.estate_id, r.unit_id, r.visit_id, r.guard_user_id, r.expected, r.arrived, now).run();
  }
  return json({ ok: true, status });
}
// POST /api/residence/requests/:id/approve  and  /deny
export async function approveRequest({ request, env, user, params }) { residenceOnly(request, env); return decide(env, user, params.id, 'approved'); }
export async function denyRequest({ request, env, user, params }) { residenceOnly(request, env); return decide(env, user, params.id, 'denied'); }

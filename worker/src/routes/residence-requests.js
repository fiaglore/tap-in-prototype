// Tap In Residence: approve / deny at the gate. A guard asks the residents of a house "may this person come in?" and the first resident
// to answer decides. Two cases:
//   visitor   : someone with no valid word, or a house whose words are locked. Allowed lets the guard admit them once.
//   headcount : a valid word, but more people came than the resident said. Allowed lets the guard admit up to that number (gateAdmit).
// Guards never see who answered, only the answer. Residents never see which guard asked.
import { HttpError, cleanText, newId, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { take } from '../lib/limits.js';
import { tell } from '../lib/inbox.js';
import { MAX_PENDING_REQUESTS_PER_HOUSE, REQUEST_TTL_SEC, REQUEST_USE_SEC, myIdentifiers, unitKey } from '../lib/residence.js';
import { readTicket } from '../lib/words.js';
import { guardEstate, myUnit } from './residence-visits.js';
import { residenceOnly } from './residence.js';

const ids = (user) => JSON.stringify(myIdentifiers(user));
const count = (v, label) => { const n = v === undefined || v === '' || v === null ? 1 : Number(v); if (!Number.isInteger(n) || n < 1 || n > 50) throw new HttpError(400, 'invalid_headcount', `${label} Enter a number from 1 to 50.`); return n; };

// What a request is right now: pending until it is answered or runs out.
const stateOf = (q, now) => (q.status === 'pending' && q.expires_at < now ? 'expired' : q.status === 'approved' && (q.decided_at || 0) < now - REQUEST_USE_SEC ? 'expired' : q.status);
const guardView = (q, house, now) => ({ id: q.id, kind: q.kind, house, name: q.name, note: q.note, headcount: q.headcount, expected: q.expected, state: stateOf(q, now), expires_at: q.expires_at, seconds_left: Math.max(0, q.expires_at - now) });

async function residentsOf(env, unitId) {
  return (await env.DB.prepare("SELECT DISTINCT user_id FROM estate_residents WHERE unit_id = ?1 AND status = 'active' AND user_id IS NOT NULL").bind(unitId).all()).results.map((r) => r.user_id);
}

// POST /api/residence/estates/:id/gate/ask { unit_id | house, name?, note?, headcount? }          (a visitor with no valid word)
//                                          { ticket, headcount }                                    (a valid word, a different number arrived)
export async function ask({ request, env, user, params, ctx }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  const b = await readJson(request);
  if (!(await take(env.DB, 'res:ask:' + user.id, 20, 600))) throw new HttpError(429, 'rate_limited', 'Too many requests. Wait a few minutes, or phone the resident.');
  const now = nowSec();
  let unit, kind = 'visitor', name = cleanText(b.name, 'name', { optional: true, max: 60 }), note = cleanText(b.note, 'note', { optional: true, max: 80 });
  let headcount = count(b.headcount, 'How many people are at the gate?'), expected = null, visitId = null;
  if (b.ticket) {
    const t = await readTicket(env, b.ticket, now);
    if (!t || t.guardId !== user.id || t.estateId !== e.id) throw new HttpError(400, 'ticket_expired', 'That check has expired. Check the word again.');
    const v = await env.DB.prepare('SELECT v.id, v.unit_id, v.name, v.headcount, u.label FROM visits v JOIN estate_units u ON u.id = v.unit_id WHERE v.id = ?1').bind(t.visitId).first();
    if (!v) throw new HttpError(400, 'ticket_expired', 'That check has expired. Check the word again.');
    if (headcount <= v.headcount) throw new HttpError(400, 'not_more', `The resident said ${v.headcount}. You only need to ask when more people arrive.`);
    kind = 'headcount'; expected = v.headcount; visitId = v.id; name = v.name; note = note || `Expected ${v.headcount}`;
    unit = { id: v.unit_id, label: v.label };
  } else {
    unit = b.unit_id ? await env.DB.prepare('SELECT id, label FROM estate_units WHERE id = ?1 AND estate_id = ?2').bind(String(b.unit_id).slice(0, 40), e.id).first()
      : unitKey(b.house) ? await env.DB.prepare('SELECT id, label FROM estate_units WHERE estate_id = ?1 AND label_key = ?2').bind(e.id, unitKey(b.house)).first() : null;
    if (!unit) throw new HttpError(404, 'house_not_found', 'That house is not on this estate. Check the name or number.');
    if (!name && !note) throw new HttpError(400, 'who_required', 'Say who is at the gate: a name, or what they came for.');
  }
  const residents = await residentsOf(env, unit.id);
  if (!residents.length) throw new HttpError(409, 'nobody_to_ask', `Nobody has signed in for ${unit.label} yet, so there is nobody to ask. Phone the resident.`);
  const open = (await env.DB.prepare("SELECT COUNT(*) AS n FROM gate_requests WHERE unit_id = ?1 AND status = 'pending' AND expires_at > ?2").bind(unit.id, now).first()).n;
  if (open >= MAX_PENDING_REQUESTS_PER_HOUSE) throw new HttpError(429, 'too_many_requests', `${unit.label} already has ${open} requests waiting. Wait for an answer, or phone the resident.`);
  const id = newId(12);
  await env.DB.prepare('INSERT INTO gate_requests (id, estate_id, unit_id, guard_user_id, kind, name, note, headcount, expected, visit_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)')
    .bind(id, e.id, unit.id, user.id, kind, name, note, headcount, expected, visitId, now, now + REQUEST_TTL_SEC).run();
  const who = name || note;
  await tell(env, ctx, residents, {
    area: 'app', topic: 'residence', kind: 'gate.ask',
    title: kind === 'headcount' ? `${headcount} people at the gate, you said ${expected}` : `${who} is at your gate`,
    body: kind === 'headcount' ? `${who ? who + ': ' : ''}Allow or deny.` : `${headcount} ${headcount === 1 ? 'person' : 'people'}${name && note ? ' · ' + note : ''}. Allow or deny.`,
    url: '/resident/#home', tag: 'ask:' + id
  });
  const q = await env.DB.prepare('SELECT * FROM gate_requests WHERE id = ?1').bind(id).first();
  return json({ request: guardView(q, unit.label, now) }, 201);
}

async function guardRequest(env, e, rid) {
  const q = await env.DB.prepare('SELECT q.*, u.label FROM gate_requests q JOIN estate_units u ON u.id = q.unit_id WHERE q.id = ?1 AND q.estate_id = ?2').bind(String(rid).slice(0, 40), e.id).first();
  if (!q) throw new HttpError(404, 'not_found', 'Request not found.');
  return q;
}

// GET /api/residence/estates/:id/gate/ask/:rid  (security) -> where the request stands
export async function askStatus({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  const q = await guardRequest(env, e, params.rid);
  return json({ request: guardView(q, q.label, nowSec()) }, 200, { 'Cache-Control': 'no-store' });
}

// POST /api/residence/estates/:id/gate/ask/:rid/cancel  (security) -> the guard no longer needs the answer
export async function askCancel({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  const q = await guardRequest(env, e, params.rid);
  await env.DB.prepare("UPDATE gate_requests SET status = 'cancelled' WHERE id = ?1 AND status = 'pending'").bind(q.id).run();
  return json({ ok: true });
}

// POST /api/residence/estates/:id/gate/ask/:rid/admit { headcount?, client_id? }  (security)
// Lets in the person a resident allowed (kind 'visitor'). A 'headcount' approval is used through gate/admit with request_id instead.
export async function askAdmit({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  const b = await readJson(request);
  const clientId = b.client_id === undefined ? null : String(b.client_id).slice(0, 60);
  if (clientId !== null && !/^[A-Za-z0-9_-]{8,60}$/.test(clientId)) throw new HttpError(400, 'invalid_client_id', 'Invalid request id.');
  if (clientId) {
    const prior = await env.DB.prepare('SELECT arrived FROM gate_events WHERE client_id = ?1 AND estate_id = ?2').bind(clientId, e.id).first();
    if (prior) return json({ ok: true, already_recorded: true, arrived: prior.arrived });
  }
  const q = await guardRequest(env, e, params.rid);
  if (q.kind !== 'visitor') throw new HttpError(400, 'use_gate_admit', 'This approval is for a visitor who already has a word. Let them in from the word check.');
  const now = nowSec();
  if (stateOf(q, now) !== 'approved') throw new HttpError(409, 'not_approved', q.status === 'denied' ? 'The resident said no.' : q.status === 'used' ? 'This approval was already used.' : 'There is no valid approval. Ask the resident.');
  const arrived = b.headcount === undefined ? q.headcount : count(b.headcount, 'How many people arrived?');
  if (arrived > q.headcount) throw new HttpError(409, 'more_than_approved', `The resident approved ${q.headcount}, not ${arrived}. Ask again for the new number.`);
  const claimed = await env.DB.prepare("UPDATE gate_requests SET status = 'used' WHERE id = ?1 AND status = 'approved'").bind(q.id).run();
  if (claimed.meta.changes !== 1) throw new HttpError(409, 'not_approved', 'This approval was already used.');
  await env.DB.prepare("INSERT INTO gate_events (id, estate_id, unit_id, guard_user_id, kind, expected, arrived, confirmed_by, client_id, at, request_id) VALUES (?1, ?2, ?3, ?4, 'entry', ?5, ?6, 'app', ?7, ?8, ?9)")
    .bind(newId(12), e.id, q.unit_id, user.id, q.headcount, arrived, clientId, now, q.id).run();
  return json({ ok: true, arrived, house: q.label });
}

// ---- Resident ---------------------------------------------------------------------------------------------------------------------
// GET /api/residence/requests -> what is waiting for me to answer, and what was answered in the last hour
export async function mine({ request, env, user }) {
  residenceOnly(request, env);
  const now = nowSec();
  const rows = (await env.DB.prepare(
    `SELECT q.*, u.label FROM gate_requests q JOIN estate_units u ON u.id = q.unit_id
     WHERE q.created_at > ?2 AND q.unit_id IN (SELECT unit_id FROM estate_residents WHERE status = 'active' AND identifier IN (SELECT value FROM json_each(?1)))
     ORDER BY q.created_at DESC LIMIT 30`
  ).bind(ids(user), now - 3600).all()).results;
  const shape = (q) => ({ id: q.id, kind: q.kind, house: q.label, name: q.name, note: q.note, headcount: q.headcount, expected: q.expected, asked_at: q.created_at, expires_at: q.expires_at, seconds_left: Math.max(0, q.expires_at - now), by_me: q.decided_by === user.id });
  const state = (q) => (q.status === 'pending' && q.expires_at < now ? 'expired' : q.status === 'used' ? 'approved' : q.status);
  return json({
    pending: rows.filter((q) => q.status === 'pending' && q.expires_at >= now).map(shape),
    answered: rows.filter((q) => ['approved', 'denied', 'used'].includes(q.status)).slice(0, 5).map((q) => ({ ...shape(q), answer: state(q), answered_at: q.decided_at }))
  }, 200, { 'Cache-Control': 'no-store' });
}

// POST /api/residence/requests/:id/decide { decision: 'allow' | 'deny' }  (the first answer wins)
export async function decide({ request, env, user, params, ctx }) {
  residenceOnly(request, env);
  const b = await readJson(request);
  if (b.decision !== 'allow' && b.decision !== 'deny') throw new HttpError(400, 'invalid_decision', 'Choose allow or deny.');
  const q = await env.DB.prepare('SELECT q.*, u.label FROM gate_requests q JOIN estate_units u ON u.id = q.unit_id WHERE q.id = ?1').bind(String(params.id).slice(0, 40)).first();
  if (!q) throw new HttpError(404, 'not_found', 'Request not found.');
  await myUnit(env, user, q.unit_id); // only a resident of that house may answer; anyone else gets 404
  const now = nowSec();
  const status = b.decision === 'allow' ? 'approved' : 'denied';
  const r = await env.DB.prepare("UPDATE gate_requests SET status = ?2, decided_at = ?3, decided_by = ?4 WHERE id = ?1 AND status = 'pending' AND expires_at >= ?3").bind(q.id, status, now, user.id).run();
  if (r.meta.changes !== 1) {
    const cur = await env.DB.prepare('SELECT status, expires_at, decided_by FROM gate_requests WHERE id = ?1').bind(q.id).first();
    if (cur.status === 'pending' || cur.status === 'cancelled') throw new HttpError(410, 'expired', cur.status === 'cancelled' ? 'The gate no longer needs an answer.' : 'This request has run out. The gate has been told to phone you.');
    throw new HttpError(409, 'already_answered', cur.decided_by === user.id ? 'You already answered this.' : 'Someone else in your house already answered.', { answer: cur.status === 'denied' ? 'deny' : 'allow' });
  }
  if (status === 'denied') {
    // A refusal is part of the gate's record, like a visitor the guard turned away.
    await env.DB.prepare("INSERT INTO gate_events (id, estate_id, unit_id, visit_id, guard_user_id, kind, expected, at, request_id) VALUES (?1, ?2, ?3, ?4, ?5, 'refused', ?6, ?7, ?8)")
      .bind(newId(12), q.estate_id, q.unit_id, q.visit_id, q.guard_user_id, q.headcount, now, q.id).run();
  }
  await tell(env, ctx, [q.guard_user_id], {
    area: 'console', topic: 'residence', kind: 'gate.answer', title: `${q.label}: ${status === 'approved' ? 'allowed' : 'denied'}`,
    body: `${q.name || q.note || 'The visitor'} · ${q.headcount} ${q.headcount === 1 ? 'person' : 'people'}`, url: '/security/#gate', tag: 'answer:' + q.id
  });
  return json({ ok: true, answer: b.decision });
}

// Erase answered requests after REQUEST_KEEP_DAYS (called by the daily clean-up).
export const requestCleanup = (env, now, keepDays) => env.DB.prepare('DELETE FROM gate_requests WHERE created_at < ?1').bind(now - keepDays * 86400);

// Tap In Residence, phase 2: a resident makes a visit and gets a word; the guard checks the word at the gate; the manager reads the
// record. See migrations/0025_visits.sql and src/lib/words.js for how words are kept. No route here ever gives a word to security or
// to a manager: only the resident who made the visit can read it.
import { HttpError, cleanText, newId, nowSec, parseWhen } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { take } from '../lib/limits.js';
import { tell, userIdByIdentifier } from '../lib/inbox.js';
import { parseSchedule, scheduleOut, withinSchedule } from '../lib/schedule.js';
import {
  ALERT_REPEAT_SEC, DEFAULT_DELIVERY_HOURS, ENTRY_MODES, ESTATE_FAILS_BEFORE_ALERT, MAX_ACTIVE_VISITS_PER_RESIDENT, MAX_VISIT_ADVANCE_DAYS,
  MAX_VISIT_DAYS, REGULAR_LABEL, VISIT_TYPES, WORD_COOLDOWN_DAYS, WRONG_TRIES_BEFORE_LOCK, WRONG_TRY_ESTATE_WINDOW_SEC, WRONG_TRY_WINDOW_SEC, myIdentifiers, listHouses, unitKey
} from '../lib/residence.js';
import { TICKET_SEC, checkCustomWord, compoundSuggestion, makeTicket, normaliseWord, openWord, pickSuggestions, readTicket, sealWord, wordHash, wordKey } from '../lib/words.js';
import { residenceOnly } from './residence.js';
import { approvedRequestFor, useApproval } from './residence-requests.js';

const ids = (user) => JSON.stringify(myIdentifiers(user));
const TYPE_LABEL = { guest: 'Guest', delivery: 'Delivery', contractor: 'Contractor' };

// ---- who may do what ----
// A resident's own place in a house, or 404.
export async function myUnit(env, user, unitId) {
  const r = await env.DB.prepare(
    `SELECT r.estate_id, r.unit_id, u.label, e.tz_offset_min FROM estate_residents r
     JOIN estate_units u ON u.id = r.unit_id JOIN estates e ON e.id = r.estate_id
     WHERE r.unit_id = ?1 AND r.status = 'active' AND r.identifier IN (SELECT value FROM json_each(?2))`
  ).bind(String(unitId ?? '').slice(0, 40), ids(user)).first();
  if (!r) throw new HttpError(404, 'not_found', 'House not found.');
  return r;
}
// The estate, if this user is one of its active security staff, or 404.
async function guardEstate(env, user, id) {
  const e = await env.DB.prepare(
    `SELECT e.* FROM estates e WHERE e.id = ?1 AND EXISTS (SELECT 1 FROM estate_staff s WHERE s.estate_id = e.id AND s.role = 'security' AND s.status = 'active' AND s.identifier IN (SELECT value FROM json_each(?2)))`
  ).bind(String(id).slice(0, 40), ids(user)).first();
  if (!e) throw new HttpError(404, 'not_found', 'Estate not found.');
  return e;
}
async function managerEstate(env, user, id) {
  const e = await env.DB.prepare(
    `SELECT e.* FROM estates e WHERE e.id = ?1 AND EXISTS (SELECT 1 FROM estate_staff s WHERE s.estate_id = e.id AND s.role = 'manager' AND s.status = 'active' AND s.identifier IN (SELECT value FROM json_each(?2)))`
  ).bind(String(id).slice(0, 40), ids(user)).first();
  if (!e) throw new HttpError(404, 'not_found', 'Estate not found.');
  return e;
}
async function staffUserIds(env, estateId, role) {
  const rows = (await env.DB.prepare("SELECT identifier FROM estate_staff WHERE estate_id = ?1 AND role = ?2 AND status = 'active'").bind(estateId, role).all()).results;
  return (await Promise.all(rows.map((r) => userIdByIdentifier(env, r.identifier)))).filter(Boolean);
}

// Visits whose window has passed are over: free their words and erase the sealed copy. Runs before a new word is taken and from the cron.
export async function endExpiredVisits(env, unitId = null) {
  const now = nowSec();
  await env.DB.prepare(
    `UPDATE visits SET status = 'ended', word_enc = NULL, ended_at = ?1
     WHERE status = 'active' AND valid_until IS NOT NULL AND valid_until < ?1 AND (?2 IS NULL OR unit_id = ?2)`
  ).bind(now, unitId).run();
  await releaseWords(env, now);
}

// A word that has been out of use for WORD_COOLDOWN_DAYS may be given out again: only then is its house-free key forgotten.
export async function releaseWords(env, now = nowSec()) {
  await env.DB.prepare("UPDATE visits SET word_key = NULL WHERE word_key IS NOT NULL AND status != 'active' AND COALESCE(ended_at, used_at, created_at) < ?1").bind(now - WORD_COOLDOWN_DAYS * 86400).run();
}

// Is this word held by any visit in any estate, active or still cooling down?
const wordHeld = async (env, word) => !!(await env.DB.prepare('SELECT 1 AS x FROM visits WHERE word_key = ?1 AND regular_id IS NULL').bind(await wordKey(env, word)).first());

const inWindow = (v, now) => now >= v.valid_from - 0 && (v.valid_until === null || now <= v.valid_until);
const onSchedule = (v, now, tz) => withinSchedule({ days_mask: v.days_mask, from_min: v.from_min, to_min: v.to_min }, now, tz);
// The regular behind a standing visit (see residence-regulars.js), or null for an ordinary visit. A visit whose regular is gone counts as paused.
const regularOf = async (env, v) => (v.regular_id ? (await env.DB.prepare('SELECT kind, paused FROM res_regulars WHERE id = ?1').bind(v.regular_id).first()) || { kind: 'other', paused: 1 } : null);

// ---- Resident: words and visits ----------------------------------------------------------------------------------------------
// GET /api/residence/words/suggest?unit_id=  -> three random words not in use in that house
export async function suggestWords({ request, env, user, url }) {
  residenceOnly(request, env);
  const u = await myUnit(env, user, url.searchParams.get('unit_id'));
  await endExpiredVisits(env, u.unit_id);
  // A suggestion must be free everywhere, not just in this house. Hashes cannot be reversed, so ask the database about each candidate.
  const out = [];
  for (const w of pickSuggestions(40)) {
    if (!(await wordHeld(env, w))) out.push(w);
    if (out.length === 3) break;
  }
  // Every single word taken (a busy week): fall back to two words run together, so there is always something free.
  for (let i = 0; out.length < 3 && i < 30; i++) { const w = compoundSuggestion(); if (!out.includes(w) && !(await wordHeld(env, w))) out.push(w); }
  return json({ words: out });
}

function visitOut(v, word, extra = {}) {
  const now = nowSec();
  const over = v.status !== 'active' || (v.valid_until !== null && v.valid_until < now);
  return {
    id: v.id, type: v.type, name: v.name, headcount: v.headcount, entry_mode: v.entry_mode, valid_from: v.valid_from, valid_until: v.valid_until,
    status: over && v.status === 'active' ? 'ended' : v.status, word: over ? null : word, house: v.label,
    ...(v.type === 'contractor' ? { plate: v.plate, company: v.company, schedule: scheduleOut(v) } : {}),
    created_at: v.created_at, ...extra
  };
}

// POST /api/residence/visits
// { unit_id, type, name?, headcount?, from?, until?, entry_mode?, word? (their own), plate?, company?, days?, hours_from?, hours_to? }
export async function createVisit({ request, env, user }) {
  residenceOnly(request, env);
  const b = await readJson(request);
  const u = await myUnit(env, user, b.unit_id);
  if (!VISIT_TYPES.includes(b.type)) throw new HttpError(400, 'invalid_type', 'Choose guest, delivery or contractor.');
  const name = cleanText(b.name, 'name', { optional: true, max: 60 });
  const headcount = b.headcount === undefined || b.headcount === '' ? 1 : Number(b.headcount);
  if (!Number.isInteger(headcount) || headcount < 1 || headcount > 50) throw new HttpError(400, 'invalid_headcount', 'How many people are coming? Enter a number from 1 to 50.');
  const mode = b.entry_mode === undefined ? 'single' : b.entry_mode;
  if (!ENTRY_MODES.includes(mode)) throw new HttpError(400, 'invalid_entry_mode', 'Choose single entry, re-entry or standing access.');

  // Plate, company and working days are for contractors only: nothing else is collected.
  let plate = null, company = null, sched = { days_mask: 127, from_min: 0, to_min: 1440 };
  if (b.type === 'contractor') {
    company = cleanText(b.company, 'company', { max: 60 });
    plate = cleanText(b.plate, 'plate', { optional: true, max: 12 });
    if (plate) { plate = plate.toUpperCase(); if (!/^[A-Z0-9 \-]{2,12}$/.test(plate)) throw new HttpError(400, 'invalid_plate', 'Enter the plate number with letters and numbers only.'); }
    if (b.days === undefined) throw new HttpError(400, 'invalid_days', 'Choose the days the contractor works.');
    sched = parseSchedule({ days: b.days, from: b.hours_from, to: b.hours_to }, 'the contractor');
  } else if (b.plate || b.company || b.days !== undefined) {
    throw new HttpError(400, 'contractor_only', 'Plate, company and working days are only for contractors.');
  }

  const now = nowSec();
  let from = b.from === undefined || b.from === null || b.from === '' ? now : parseWhen(b.from, 'start');
  if (from < now - 300) from = now; // a start a little in the past means "now"
  if (from > now + MAX_VISIT_ADVANCE_DAYS * 86400) throw new HttpError(400, 'start_too_far', `A visit can start up to ${MAX_VISIT_ADVANCE_DAYS} days ahead.`);
  let until = b.until === undefined || b.until === null || b.until === '' ? undefined : parseWhen(b.until, 'end');
  if (until === undefined) {
    if (mode === 'standing') until = null;
    else if (b.type === 'delivery') until = from + DEFAULT_DELIVERY_HOURS * 3600;
    else { // the rest of the day in the estate's time zone
      const local = from + u.tz_offset_min * 60;
      until = from + (86400 - (((local % 86400) + 86400) % 86400));
    }
  }
  if (until !== null && until <= from) throw new HttpError(400, 'invalid_window', 'The visit must end after it starts.');
  if (until !== null && mode !== 'standing' && until - from > MAX_VISIT_DAYS * 86400) throw new HttpError(400, 'window_too_long', `A visit lasts up to ${MAX_VISIT_DAYS} days. Use standing access for longer.`);
  if (until === null && mode !== 'standing') throw new HttpError(400, 'invalid_window', 'Give the visit an end time.');
  if (until !== null && until < now) throw new HttpError(400, 'invalid_window', 'That time has already passed.');

  if (!(await take(env.DB, 'res:visit:' + user.id, 60, 3600))) throw new HttpError(429, 'rate_limited', 'Too many visits in a short time. Try again in a few minutes.');
  await endExpiredVisits(env, u.unit_id);
  const live = (await env.DB.prepare("SELECT COUNT(*) AS n FROM visits WHERE created_by = ?1 AND status = 'active' AND regular_id IS NULL").bind(user.id).first()).n;
  if (live >= MAX_ACTIVE_VISITS_PER_RESIDENT) throw new HttpError(400, 'visit_limit', `You can have up to ${MAX_ACTIVE_VISITS_PER_RESIDENT} active visits. Cancel some first.`);

  // The word: their own (checked against the rules), or a suggestion the server picks.
  let word;
  if (b.word !== undefined && b.word !== null && String(b.word).trim() !== '') word = checkCustomWord(b.word);
  const id = newId(12);
  for (let attempt = 0; attempt < 6; attempt++) {
    const w = word || (await pickFree(env));
    try {
      await env.DB.prepare(
        `INSERT INTO visits (id, estate_id, unit_id, created_by, type, name, headcount, entry_mode, valid_from, valid_until, word_hash, word_enc, status, plate, company, days_mask, from_min, to_min, created_at, word_key)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'active', ?13, ?14, ?15, ?16, ?17, ?18, ?19)`
      ).bind(id, u.estate_id, u.unit_id, user.id, b.type, name, headcount, mode, from, until, await wordHash(env, u.unit_id, w), await sealWord(env, id, w), plate, company, sched.days_mask, sched.from_min, sched.to_min, now, await wordKey(env, w)).run();
      const v = await env.DB.prepare('SELECT v.*, u.label FROM visits v JOIN estate_units u ON u.id = v.unit_id WHERE v.id = ?1').bind(id).first();
      return json({ visit: visitOut(v, w) }, 201);
    } catch (err) {
      if (!/UNIQUE/i.test(String(err?.message))) throw err;
      if (word) throw new HttpError(409, 'word_taken', 'That word is already in use. Choose another.'); // settled by the database: no word is held by two visits anywhere
    }
  }
  throw new HttpError(503, 'try_again', 'Could not find a free word. Try again.');
}
export async function pickFree(env) {
  for (const w of pickSuggestions(30)) if (!(await wordHeld(env, w))) return w;
  for (let i = 0; i < 30; i++) { const w = compoundSuggestion(); if (!(await wordHeld(env, w))) return w; }
  throw new HttpError(503, 'try_again', 'Could not find a free word. Try again.');
}

// GET /api/residence/visits  -> my visits: current and upcoming first, then the last week
export async function myVisits({ request, env, user }) {
  residenceOnly(request, env);
  await endExpiredVisits(env);
  const rows = (await env.DB.prepare(
    `SELECT v.*, u.label,
            (SELECT COUNT(*) FROM gate_events g WHERE g.visit_id = v.id AND g.kind = 'entry') AS entries,
            (SELECT MAX(g.at) FROM gate_events g WHERE g.visit_id = v.id AND g.kind = 'entry') AS last_entry
     FROM visits v JOIN estate_units u ON u.id = v.unit_id
     WHERE v.created_by = ?1 AND v.regular_id IS NULL AND (v.status = 'active' OR COALESCE(v.ended_at, v.used_at, v.created_at) > ?2)
     ORDER BY (v.status = 'active') DESC, v.valid_from DESC LIMIT 100`
  ).bind(user.id, nowSec() - 7 * 86400).all()).results;
  const out = [];
  for (const v of rows) out.push(visitOut(v, await openWord(env, v.id, v.word_enc), { entries: v.entries, last_entry: v.last_entry }));
  return json({ visits: out }, 200, { 'Cache-Control': 'no-store' });
}

// POST /api/residence/visits/:id/cancel
export async function cancelVisit({ request, env, user, params }) {
  residenceOnly(request, env);
  const r = await env.DB.prepare("UPDATE visits SET status = 'cancelled', word_enc = NULL, ended_at = ?3 WHERE id = ?1 AND created_by = ?2 AND status = 'active' AND regular_id IS NULL").bind(String(params.id).slice(0, 40), user.id, nowSec()).run();
  if (r.meta.changes !== 1) throw new HttpError(404, 'not_found', 'Visit not found, or it is already over.');
  return json({ ok: true });
}

// ---- Security: the gate ---------------------------------------------------------------------------------------------------------
// GET /api/residence/estates/:id/gate/houses?q=  -> house names to pick from. Nothing about who lives there.
export async function gateHouses({ request, env, user, params, url }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  return json(await listHouses(env, e.id, url.searchParams.get('q')));
}

async function unitFor(env, estateId, b) {
  if (b.unit_id) return env.DB.prepare('SELECT id, label FROM estate_units WHERE id = ?1 AND estate_id = ?2').bind(String(b.unit_id).slice(0, 40), estateId).first();
  const key = unitKey(b.house);
  return key ? env.DB.prepare('SELECT id, label FROM estate_units WHERE estate_id = ?1 AND label_key = ?2').bind(estateId, key).first() : null;
}

// POST /api/residence/estates/:id/gate/check { unit_id | house, word }
// The guard types the house and what the visitor says. The answer is valid or not valid, with display information only.
export async function gateCheck({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  const b = await readJson(request);
  if (!(await take(env.DB, 'res:gate:' + user.id, 90, 60))) throw new HttpError(429, 'rate_limited', 'Too many checks in a minute. Wait a moment.');
  const unit = await unitFor(env, e.id, b);
  if (!unit) throw new HttpError(404, 'house_not_found', 'That house is not on this estate. Check the name or number.');
  const word = normaliseWord(b.word);
  if (!word) throw new HttpError(400, 'word_required', 'Type what the visitor says.');
  const now = nowSec();
  const failsHere = (await env.DB.prepare("SELECT COUNT(*) AS n FROM gate_events WHERE unit_id = ?1 AND kind = 'not_valid' AND at > ?2").bind(unit.id, now - WRONG_TRY_WINDOW_SEC).first()).n;
  // After too many wrong tries the house stops taking words, so the word cannot be guessed. Phase 3 turns this into a request to the resident.
  if (failsHere >= WRONG_TRIES_BEFORE_LOCK) return json({ result: 'locked', house: unit.label, message: 'Too many wrong words for this house. Ask the resident to confirm the visitor.' });

  await endExpiredVisits(env, unit.id);
  const v = await env.DB.prepare('SELECT v.*, u.label FROM visits v JOIN estate_units u ON u.id = v.unit_id WHERE v.unit_id = ?1 AND v.word_hash = ?2 AND v.status = \'active\'').bind(unit.id, await wordHash(env, unit.id, word)).first();
  if (v) {
    if (!inWindow(v, now) || !onSchedule(v, now, e.tz_offset_min)) {
      // The word is right but it is not the time. Not counted as a wrong try.
      return json({ result: 'not_valid', why: 'time', house: unit.label, message: 'Not valid at this time. Ask the resident.' });
    }
    const regular = await regularOf(env, v);
    // A paused regular keeps their word, but the resident has switched them off for now. Not counted as a wrong try.
    if (regular && regular.paused) return json({ result: 'not_valid', why: 'paused', house: unit.label, message: 'The resident has paused this regular. Ask the resident.' });
    const ticket = await makeTicket(env, { visitId: v.id, guardId: user.id, estateId: e.id, exp: now + TICKET_SEC });
    return json({
      result: 'valid', ticket, house: unit.label,
      visit: {
        type: v.type, type_label: regular ? 'Regular · ' + REGULAR_LABEL[regular.kind] : TYPE_LABEL[v.type], name: v.name, expected_headcount: v.headcount, entry_mode: v.entry_mode,
        ...(regular ? { regular: true } : {}), ...(v.type === 'contractor' ? { company: v.company, plate: v.plate } : regular && v.plate ? { plate: v.plate } : {})
      }
    });
  }

  // Wrong word. Record that it was wrong, never what was said.
  await env.DB.prepare("INSERT INTO gate_events (id, estate_id, unit_id, guard_user_id, kind, at) VALUES (?1, ?2, ?3, ?4, 'not_valid', ?5)").bind(newId(12), e.id, unit.id, user.id, now).run();
  const left = Math.max(0, WRONG_TRIES_BEFORE_LOCK - failsHere - 1);
  if (left === 0) await onLock(env, request, e, unit, now);
  else await maybeAlertEstate(env, e, now);
  return json({ result: 'not_valid', house: unit.label, tries_left: left });
}

// A house just ran out of tries: log it, tell the residents there and the managers.
async function onLock(env, request, e, unit, now) {
  await env.DB.prepare("INSERT INTO gate_events (id, estate_id, unit_id, kind, at) VALUES (?1, ?2, ?3, 'locked', ?4)").bind(newId(12), e.id, unit.id, now).run();
  const residents = (await env.DB.prepare("SELECT user_id FROM estate_residents WHERE unit_id = ?1 AND status = 'active' AND user_id IS NOT NULL").bind(unit.id).all()).results.map((r) => r.user_id);
  await tell(env, null, residents, { area: 'app', topic: 'residence', kind: 'gate.locked', title: 'Wrong word at your gate', body: `Someone gave the wrong word for ${unit.label} ${WRONG_TRIES_BEFORE_LOCK} times. The gate has stopped taking words for your house for a few minutes.`, url: '/resident/#home', tag: 'lock:' + unit.id, dedupe_secs: ALERT_REPEAT_SEC });
  const mgrs = await staffUserIds(env, e.id, 'manager');
  await tell(env, null, mgrs, { area: 'console', topic: 'residence', kind: 'gate.locked', title: `Repeated wrong words at ${unit.label}`, body: `${e.name}: ${WRONG_TRIES_BEFORE_LOCK} wrong tries at the gate for ${unit.label}.`, url: '/manager/#log', tag: 'lockm:' + unit.id, dedupe_secs: ALERT_REPEAT_SEC });
}
async function maybeAlertEstate(env, e, now) {
  const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM gate_events WHERE estate_id = ?1 AND kind = 'not_valid' AND at > ?2").bind(e.id, now - WRONG_TRY_ESTATE_WINDOW_SEC).first()).n;
  if (n < ESTATE_FAILS_BEFORE_ALERT) return;
  const mgrs = await staffUserIds(env, e.id, 'manager');
  await tell(env, null, mgrs, { area: 'console', topic: 'residence', kind: 'gate.failures', title: 'Many wrong words at the gate', body: `${e.name}: ${n} wrong words in the last ${WRONG_TRY_ESTATE_WINDOW_SEC / 60} minutes.`, url: '/manager/#log', tag: 'fails:' + e.id, dedupe_secs: ALERT_REPEAT_SEC });
}

async function readVisitTicket(env, user, e, ticket) {
  const t = await readTicket(env, ticket, nowSec());
  if (!t || t.guardId !== user.id || t.estateId !== e.id) throw new HttpError(400, 'ticket_expired', 'That check has expired. Check the word again.');
  const v = await env.DB.prepare('SELECT v.*, u.label FROM visits v JOIN estate_units u ON u.id = v.unit_id WHERE v.id = ?1').bind(t.visitId).first();
  if (!v) throw new HttpError(400, 'ticket_expired', 'That check has expired. Check the word again.');
  return v;
}

// POST /api/residence/estates/:id/gate/admit { ticket, headcount, confirmed?: "called", client_id? }
// Records the people let in. If the number differs from what the resident said, the guard must say the resident confirmed it by phone
// (or { request_id } once a resident approved it in the app; see residence-requests.js). client_id makes a retry after a dropped signal safe.
export async function gateAdmit({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  const b = await readJson(request);
  const clientId = b.client_id === undefined ? null : String(b.client_id).slice(0, 60);
  if (clientId !== null && !/^[A-Za-z0-9_-]{8,60}$/.test(clientId)) throw new HttpError(400, 'invalid_client_id', 'Invalid request id.');
  if (clientId) { // a repeat of an entry that already went through
    const prior = await env.DB.prepare('SELECT id, arrived, expected FROM gate_events WHERE client_id = ?1 AND estate_id = ?2').bind(clientId, e.id).first();
    if (prior) return json({ ok: true, already_recorded: true, arrived: prior.arrived, expected: prior.expected });
  }
  const arrived = Number(b.headcount);
  if (!Number.isInteger(arrived) || arrived < 1 || arrived > 50) throw new HttpError(400, 'invalid_headcount', 'Enter how many people arrived, from 1 to 50.');
  const requestId = b.request_id === undefined || b.request_id === null || b.request_id === '' ? null : String(b.request_id);
  const now = nowSec();

  // A visitor with no word, or a locked house, let in because a resident approved it in the app: there is no visit to check.
  if (requestId && !b.ticket) {
    const r = await approvedRequestFor(env, user, e, requestId, arrived, null);
    await useApproval(env, r.id);
    await env.DB.prepare("INSERT INTO gate_events (id, estate_id, unit_id, visit_id, guard_user_id, kind, expected, arrived, confirmed_by, client_id, at) VALUES (?1, ?2, ?3, NULL, ?4, 'entry', NULL, ?5, 'app', ?6, ?7)")
      .bind(newId(12), e.id, r.unit_id, user.id, arrived, clientId, now).run();
    return json({ ok: true, arrived, expected: null });
  }

  const v = await readVisitTicket(env, user, e, b.ticket);
  let confirmed = b.confirmed === 'called' ? 'called' : null;
  let approval = null;
  if (requestId) { approval = await approvedRequestFor(env, user, e, requestId, arrived, v.id); confirmed = 'app'; }
  if (arrived !== v.headcount && !confirmed) {
    throw new HttpError(409, 'headcount_differs', `The resident expected ${v.headcount}, not ${arrived}. Ask the resident in the app, or phone them and record that they confirmed.`, { expected: v.headcount, arrived });
  }
  if (v.status !== 'active' || !inWindow(v, now) || !onSchedule(v, now, e.tz_offset_min) || (await regularOf(env, v))?.paused) throw new HttpError(409, 'not_valid_now', 'This visit is not valid any more. Check the word again.');
  if (approval) await useApproval(env, approval.id);
  if (v.entry_mode === 'single') {
    // Only one request can flip the visit to used, so a single-entry word lets one group in once, even when two guards check at the same moment.
    const r = await env.DB.prepare("UPDATE visits SET status = 'used', used_at = ?2, word_enc = NULL WHERE id = ?1 AND status = 'active'").bind(v.id, now).run();
    if (r.meta.changes !== 1) throw new HttpError(409, 'already_used', 'This single-entry word has already been used.');
  }
  try {
    await env.DB.prepare("INSERT INTO gate_events (id, estate_id, unit_id, visit_id, guard_user_id, kind, expected, arrived, confirmed_by, client_id, at) VALUES (?1, ?2, ?3, ?4, ?5, 'entry', ?6, ?7, ?8, ?9, ?10)")
      .bind(newId(12), e.id, v.unit_id, v.id, user.id, v.headcount, arrived, confirmed, clientId, now).run();
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message))) return json({ ok: true, already_recorded: true, arrived, expected: v.headcount }); // the same entry arrived twice at once
    throw err;
  }
  const who = v.name || 'Your visitor';
  const body = `${arrived} ${arrived === 1 ? 'person' : 'people'} · ${TYPE_LABEL[v.type]}${confirmed === 'called' ? ' · the gate phoned you about the number' : ''}`;
  await tell(env, null, [v.created_by], { area: 'app', topic: 'residence', kind: 'visit.arrived', title: `${who} arrived at the gate`, body, url: '/resident/#home', tag: 'arrived:' + v.id, dedupe_secs: 300 });
  return json({ ok: true, arrived, expected: v.headcount, house: v.label });
}

// POST /api/residence/estates/:id/gate/refuse { ticket }  -> the guard turned a valid visitor away (logged)
export async function gateRefuse({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  const b = await readJson(request);
  const v = await readVisitTicket(env, user, e, b.ticket);
  await env.DB.prepare("INSERT INTO gate_events (id, estate_id, unit_id, visit_id, guard_user_id, kind, expected, at) VALUES (?1, ?2, ?3, ?4, ?5, 'refused', ?6, ?7)").bind(newId(12), e.id, v.unit_id, v.id, user.id, v.headcount, nowSec()).run();
  return json({ ok: true });
}

// ---- The log ----------------------------------------------------------------------------------------------------------------
const KIND_TEXT = { entry: 'Let in', not_valid: 'Wrong word', locked: 'House locked', alert: 'Alert', refused: 'Turned away' };
const CONFIRMED_TEXT = { called: 'phone', app: 'resident in the app', denied_by_resident: 'denied by the resident' };
// The same, as a phrase for the manager's log screen ("3 in · resident approved it in the app · by Musa").
const CONFIRMED_NOTE = { called: 'guard phoned the resident', app: 'resident approved it in the app', denied_by_resident: 'resident denied it in the app' };
async function logRows(env, estateId, { since, limit, guard }) {
  return (await env.DB.prepare(
    `SELECT g.id, g.at, g.kind, g.expected, g.arrived, g.confirmed_by, u.label AS house, v.type, v.name, v.entry_mode, (v.regular_id IS NOT NULL) AS regular,
            COALESCE(us.name, us.email, us.phone) AS guard
     FROM gate_events g LEFT JOIN estate_units u ON u.id = g.unit_id LEFT JOIN visits v ON v.id = g.visit_id LEFT JOIN users us ON us.id = g.guard_user_id
     WHERE g.estate_id = ?1 AND g.at > ?2 ORDER BY g.at DESC, g.id DESC LIMIT ?3`
  ).bind(estateId, since, limit).all()).results.map((r) => ({
    id: r.id, at: r.at, kind: r.kind, text: KIND_TEXT[r.kind], house: r.house, type: r.type, regular: !!r.regular, name: r.name, expected: r.expected, arrived: r.arrived,
    confirmed_by: r.confirmed_by, confirmed_text: CONFIRMED_TEXT[r.confirmed_by] || null, confirmed_note: CONFIRMED_NOTE[r.confirmed_by] || null, ...(guard ? {} : { guard: r.guard })
  }));
}

// GET /api/residence/estates/:id/gate/log  (security): the last day, display information only, no names of other guards
export async function gateLog({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await guardEstate(env, user, params.id);
  return json({ log: await logRows(env, e.id, { since: nowSec() - 86400, limit: 100, guard: true }) });
}

// GET /api/residence/estates/:id/log?days=7  (manager)
export async function managerLog({ request, env, user, params, url }) {
  residenceOnly(request, env);
  const e = await managerEstate(env, user, params.id);
  const days = Math.min(90, Math.max(1, Number.parseInt(url.searchParams.get('days'), 10) || 7));
  return json({ log: await logRows(env, e.id, { since: nowSec() - days * 86400, limit: 500, guard: false }), days });
}

const cell = (v) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
// GET /api/residence/estates/:id/log.csv?days=30  (manager)
export async function managerLogCsv({ request, env, user, params, url }) {
  residenceOnly(request, env);
  const e = await managerEstate(env, user, params.id);
  const days = Math.min(90, Math.max(1, Number.parseInt(url.searchParams.get('days'), 10) || 30));
  const rows = await logRows(env, e.id, { since: nowSec() - days * 86400, limit: 5000, guard: false });
  const iso = (t) => new Date(t * 1000).toISOString();
  const lines = [['Time (UTC)', 'What', 'House', 'Visitor', 'Type', 'Expected', 'Arrived', 'Confirmed by', 'Guard']]
    .concat(rows.map((r) => [iso(r.at), r.text, r.house, r.name, r.type, r.expected, r.arrived, r.confirmed_text, r.guard]));
  return new Response(lines.map((l) => l.map(cell).join(',')).join('\r\n') + '\r\n', { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="tap-in-residence-gate-log.csv"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

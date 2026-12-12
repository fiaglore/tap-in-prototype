// Tap In Residence: regulars. People a resident lets in again and again (house help, a driver, family) keep one word that does not
// expire, and a weekly schedule. The access is a standing row in `visits` (regular_id points back here), so the gate checks a regular
// exactly like any other word, with its days and hours. Only the resident who made a regular sees its word.
import { HttpError, cleanText, newId, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { take } from '../lib/limits.js';
import { MAX_REGULARS_PER_RESIDENT, REGULAR_KINDS, REGULAR_LABEL, myIdentifiers } from '../lib/residence.js';
import { parseSchedule, scheduleOut } from '../lib/schedule.js';
import { checkCustomWord, openWord, sealWord, wordHash } from '../lib/words.js';
import { myUnit, pickFree } from './residence-visits.js';
import { residenceOnly } from './residence.js';

const ids = (user) => JSON.stringify(myIdentifiers(user));
const WHAT = `SELECT r.id, r.name, r.kind, r.paused, r.created_at, r.unit_id, u.label AS house, v.id AS visit_id, v.word_enc, v.headcount, v.plate, v.days_mask, v.from_min, v.to_min,
  (SELECT COUNT(*) FROM gate_events g WHERE g.visit_id = v.id AND g.kind = 'entry') AS entries,
  (SELECT MAX(g.at) FROM gate_events g WHERE g.visit_id = v.id AND g.kind = 'entry') AS last_entry
  FROM res_regulars r JOIN estate_units u ON u.id = r.unit_id JOIN visits v ON v.regular_id = r.id AND v.status = 'active'`;

async function out(env, r) {
  return {
    id: r.id, name: r.name, kind: r.kind, kind_label: REGULAR_LABEL[r.kind], house: r.house, unit_id: r.unit_id, paused: !!r.paused, headcount: r.headcount, plate: r.plate,
    schedule: scheduleOut(r), word: await openWord(env, r.visit_id, r.word_enc), entries: r.entries, last_entry: r.last_entry, created_at: r.created_at
  };
}
const mine = async (env, user, id) => {
  const r = await env.DB.prepare(WHAT + ' WHERE r.id = ?1 AND r.user_id = ?2').bind(String(id).slice(0, 40), user.id).first();
  if (!r) throw new HttpError(404, 'not_found', 'Regular not found.');
  return r;
};
const cleanPlate = (v) => {
  const plate = cleanText(v, 'plate', { optional: true, max: 12 });
  if (!plate) return null;
  const p = plate.toUpperCase();
  if (!/^[A-Z0-9 \-]{2,12}$/.test(p)) throw new HttpError(400, 'invalid_plate', 'Enter the plate number with letters and numbers only.');
  return p;
};
const cleanKind = (v) => { if (!REGULAR_KINDS.includes(v)) throw new HttpError(400, 'invalid_kind', 'Choose family, house help, driver, regular delivery or other.'); return v; };
const cleanCount = (v) => { const n = v === undefined || v === '' || v === null ? 1 : Number(v); if (!Number.isInteger(n) || n < 1 || n > 20) throw new HttpError(400, 'invalid_headcount', 'How many people usually come? Enter a number from 1 to 20.'); return n; };

// GET /api/residence/regulars  -> my regulars, with their words
export async function list({ request, env, user }) {
  residenceOnly(request, env);
  const rows = (await env.DB.prepare(WHAT + ' WHERE r.user_id = ?1 ORDER BY r.paused, r.name LIMIT 100').bind(user.id).all()).results;
  return json({ regulars: await Promise.all(rows.map((r) => out(env, r))), max: MAX_REGULARS_PER_RESIDENT }, 200, { 'Cache-Control': 'no-store' });
}

// POST /api/residence/regulars { unit_id?, name, kind, headcount?, plate?, days?, hours_from?, hours_to?, word? }
export async function create({ request, env, user }) {
  residenceOnly(request, env);
  const b = await readJson(request);
  const first = b.unit_id ? null : await env.DB.prepare("SELECT unit_id FROM estate_residents WHERE status = 'active' AND identifier IN (SELECT value FROM json_each(?1)) ORDER BY created_at LIMIT 1").bind(ids(user)).first();
  const u = await myUnit(env, user, b.unit_id || first?.unit_id);
  const name = cleanText(b.name, 'name', { min: 2, max: 60 });
  const kind = cleanKind(b.kind ?? 'other');
  const headcount = cleanCount(b.headcount);
  const plate = cleanPlate(b.plate);
  const sched = parseSchedule({ days: b.days, from: b.hours_from, to: b.hours_to }, name);
  if (!(await take(env.DB, 'res:regular:' + user.id, 30, 3600))) throw new HttpError(429, 'rate_limited', 'Too many changes in a short time. Try again in a few minutes.');
  const have = (await env.DB.prepare('SELECT COUNT(*) AS n FROM res_regulars WHERE user_id = ?1').bind(user.id).first()).n;
  if (have >= MAX_REGULARS_PER_RESIDENT) throw new HttpError(400, 'regular_limit', `You can keep up to ${MAX_REGULARS_PER_RESIDENT} regulars. Remove one first.`);
  const custom = b.word !== undefined && b.word !== null && String(b.word).trim() !== '' ? checkCustomWord(b.word) : null;
  const id = newId(10), vid = newId(12), now = nowSec();
  for (let attempt = 0; attempt < 6; attempt++) {
    const w = custom || (await pickFree(env));
    try {
      // The regular and its standing access are made together or not at all. A regular's word is not part of the estate-wide word list (word_key stays empty).
      await env.DB.batch([
        env.DB.prepare('INSERT INTO res_regulars (id, estate_id, unit_id, user_id, name, kind, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(id, u.estate_id, u.unit_id, user.id, name, kind, now),
        env.DB.prepare(
          `INSERT INTO visits (id, estate_id, unit_id, created_by, type, name, headcount, entry_mode, valid_from, valid_until, word_hash, word_enc, status, plate, days_mask, from_min, to_min, created_at, regular_id)
           VALUES (?1, ?2, ?3, ?4, 'guest', ?5, ?6, 'standing', ?7, NULL, ?8, ?9, 'active', ?10, ?11, ?12, ?13, ?7, ?14)`
        ).bind(vid, u.estate_id, u.unit_id, user.id, name, headcount, now, await wordHash(env, u.unit_id, w), await sealWord(env, vid, w), plate, sched.days_mask, sched.from_min, sched.to_min, id)
      ]);
      return json({ regular: await out(env, await mine(env, user, id)) }, 201);
    } catch (err) {
      if (!/UNIQUE/i.test(String(err?.message))) throw err;
      if (custom) throw new HttpError(409, 'word_taken', 'That word is already in use at your house. Choose another.');
    }
  }
  throw new HttpError(503, 'try_again', 'Could not find a free word. Try again.');
}

// PATCH /api/residence/regulars/:id { name?, kind?, headcount?, plate?, days?, hours_from?, hours_to? }
export async function patch({ request, env, user, params }) {
  residenceOnly(request, env);
  const r = await mine(env, user, params.id);
  const b = await readJson(request);
  const name = b.name === undefined ? r.name : cleanText(b.name, 'name', { min: 2, max: 60 });
  const kind = b.kind === undefined ? r.kind : cleanKind(b.kind);
  const headcount = b.headcount === undefined ? r.headcount : cleanCount(b.headcount);
  const plate = b.plate === undefined ? r.plate : cleanPlate(b.plate);
  const sched = b.days === undefined && b.hours_from === undefined && b.hours_to === undefined
    ? { days_mask: r.days_mask, from_min: r.from_min, to_min: r.to_min }
    : parseSchedule({ days: b.days === undefined ? scheduleOut(r).days : b.days, from: b.hours_from === undefined ? scheduleOut(r).from : b.hours_from, to: b.hours_to === undefined ? scheduleOut(r).to : b.hours_to }, name);
  await env.DB.batch([
    env.DB.prepare('UPDATE res_regulars SET name = ?2, kind = ?3 WHERE id = ?1').bind(r.id, name, kind),
    env.DB.prepare("UPDATE visits SET name = ?2, headcount = ?3, plate = ?4, days_mask = ?5, from_min = ?6, to_min = ?7 WHERE id = ?1 AND status = 'active'").bind(r.visit_id, name, headcount, plate, sched.days_mask, sched.from_min, sched.to_min)
  ]);
  return json({ regular: await out(env, await mine(env, user, r.id)) });
}

// POST /api/residence/regulars/:id/pause { paused }  -> keep the word, but the gate says "paused" until it is switched back on
export async function pause({ request, env, user, params }) {
  residenceOnly(request, env);
  const r = await mine(env, user, params.id);
  const b = await readJson(request);
  await env.DB.prepare('UPDATE res_regulars SET paused = ?2 WHERE id = ?1').bind(r.id, b.paused ? 1 : 0).run();
  return json({ ok: true, paused: !!b.paused });
}

// POST /api/residence/regulars/:id/word { word? }  -> a new word (your own, or a suggestion); the old one stops working at once
export async function newWord({ request, env, user, params }) {
  residenceOnly(request, env);
  const r = await mine(env, user, params.id);
  const b = await readJson(request);
  const custom = b.word !== undefined && b.word !== null && String(b.word).trim() !== '' ? checkCustomWord(b.word) : null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const w = custom || (await pickFree(env));
    try {
      await env.DB.prepare("UPDATE visits SET word_hash = ?2, word_enc = ?3 WHERE id = ?1 AND status = 'active'").bind(r.visit_id, await wordHash(env, r.unit_id, w), await sealWord(env, r.visit_id, w)).run();
      return json({ regular: await out(env, await mine(env, user, r.id)) });
    } catch (err) {
      if (!/UNIQUE/i.test(String(err?.message))) throw err;
      if (custom) throw new HttpError(409, 'word_taken', 'That word is already in use at your house. Choose another.');
    }
  }
  throw new HttpError(503, 'try_again', 'Could not find a free word. Try again.');
}

// DELETE /api/residence/regulars/:id  -> the word stops working at once
export async function remove({ request, env, user, params }) {
  residenceOnly(request, env);
  const r = await mine(env, user, params.id);
  await env.DB.batch([
    env.DB.prepare("UPDATE visits SET status = 'cancelled', word_enc = NULL, ended_at = ?2 WHERE id = ?1").bind(r.visit_id, nowSec()),
    env.DB.prepare('DELETE FROM res_regulars WHERE id = ?1').bind(r.id)
  ]);
  return json({ ok: true });
}

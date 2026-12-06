// Case notes on people, and the log of data requests (see, correct or delete my data). Both are for the team's own use: nothing here is
// shown to the person. Notes are plain text, never edited; a data request has a 30-day due date and must say what was done when closed.
// Behind requireStaff and the tier rules (lib/tiers.js).

import { HttpError, cleanText, newId, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { audit } from '../lib/staff.js';
import { reasonOf } from './admin.js';
import { take } from '../lib/limits.js';

export const REQUEST_DAYS = 30;
export const CLOSED_KEEP_DAYS = 730;
const KINDS = ['access', 'delete', 'correct', 'other'];
const CHANNELS = ['email', 'call', 'message', 'in person', 'other'];
const STATUSES = ['open', 'in_progress', 'done', 'refused'];
const who = (s) => s.email || s.phone || s.id;

async function loadUser(env, id) {
  const u = await env.DB.prepare('SELECT id, phone, email, name FROM users WHERE id = ?1').bind(String(id).slice(0, 60)).first();
  if (!u) throw new HttpError(404, 'user_not_found', 'No such person.');
  return u;
}

// ---- notes ------------------------------------------------------------------------------------------------------------
// GET /api/admin/users/:id/notes
export async function listNotes({ env, params, user: staff }) {
  const u = await loadUser(env, params.id);
  const rows = (await env.DB.prepare('SELECT id, staff_id, staff_identifier, body, created_at FROM staff_notes WHERE user_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 50').bind(u.id).all()).results;
  return json({ notes: rows.map((n) => ({ id: n.id, by: n.staff_identifier, body: n.body, at: n.created_at, mine: n.staff_id === staff.id })) });
}

// POST /api/admin/users/:id/notes { body }
export async function addNote({ request, env, params, user: staff }) {
  const b = await readJson(request);
  const body = cleanText(b.body, 'note', { min: 2, max: 1000 });
  const u = await loadUser(env, params.id);
  if (!(await take(env.DB, 'admin:notes:' + staff.id, 60, 3600))) throw new HttpError(429, 'rate_limited', 'That is a lot of notes. Slow down for a moment.');
  const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM staff_notes WHERE user_id = ?1').bind(u.id).first()).n;
  if (n >= 100) throw new HttpError(409, 'too_many_notes', 'This person already has 100 notes. Delete old ones first.');
  const id = newId(12);
  await env.DB.prepare('INSERT INTO staff_notes (id, user_id, staff_id, staff_identifier, body, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(id, u.id, staff.id, who(staff), body, nowSec()).run();
  await audit(env, staff, 'user.note', { type: 'user', id: u.id, detail: { note_id: id } });   // the note itself is not copied into the audit log
  return json({ ok: true, id }, 201);
}

// POST /api/admin/users/:id/notes/:nid/delete { reason }   the author, or an owner
export async function deleteNote({ request, env, params, user: staff }) {
  const b = await readJson(request);
  const reason = reasonOf(b);
  const u = await loadUser(env, params.id);
  const note = await env.DB.prepare('SELECT id, staff_id FROM staff_notes WHERE id = ?1 AND user_id = ?2').bind(String(params.nid).slice(0, 40), u.id).first();
  if (!note) throw new HttpError(404, 'note_not_found', 'No such note.');
  if (note.staff_id !== staff.id && staff.staff_tier !== 'owner') throw new HttpError(403, 'not_yours', 'Only the person who wrote a note, or an owner, can delete it.');
  await env.DB.prepare('DELETE FROM staff_notes WHERE id = ?1').bind(note.id).run();
  await audit(env, staff, 'user.note_delete', { type: 'user', id: u.id, reason, detail: { note_id: note.id } });
  return json({ ok: true });
}

// ---- data requests -----------------------------------------------------------------------------------------------------
const shape = (r, now) => ({ id: r.id, kind: r.kind, contact: r.contact, user_id: r.user_id, channel: r.channel, details: r.details, received_at: r.received_at, due_at: r.due_at, status: r.status, resolution: r.resolution, logged_by: r.logged_by, closed_at: r.closed_at, closed_by: r.closed_by, overdue: (r.status === 'open' || r.status === 'in_progress') && r.due_at < now, days_left: (r.status === 'open' || r.status === 'in_progress') ? Math.ceil((r.due_at - now) / 86400) : null });

// GET /api/admin/data-requests?status=open|all
export async function listRequests({ env, url }) {
  const now = nowSec();
  const all = url.searchParams.get('status') === 'all';
  const rows = (await env.DB.prepare(`SELECT * FROM data_requests ${all ? '' : "WHERE status IN ('open', 'in_progress')"} ORDER BY (status IN ('open','in_progress')) DESC, due_at ASC LIMIT 100`).all()).results;
  return json({ requests: rows.map((r) => shape(r, now)), kinds: KINDS, channels: CHANNELS, days: REQUEST_DAYS });
}

// POST /api/admin/data-requests { kind, contact, channel, received_at?, details? }
export async function createRequest({ request, env, user: staff }) {
  const b = await readJson(request);
  if (!KINDS.includes(b.kind)) throw new HttpError(400, 'invalid_kind', 'Choose what they asked for.');
  if (!CHANNELS.includes(b.channel)) throw new HttpError(400, 'invalid_channel', 'Choose how it reached us.');
  const contact = cleanText(b.contact, 'contact', { min: 3, max: 120 });
  const details = cleanText(b.details, 'details', { optional: true, max: 600 });
  const now = nowSec();
  let received = now;
  if (b.received_at !== undefined && b.received_at !== null && b.received_at !== '') {
    received = Number(b.received_at);
    if (!Number.isInteger(received) || received > now + 3600 || received < now - 365 * 86400) throw new HttpError(400, 'invalid_date', 'The date it arrived must be within the last year, and not in the future.');
  }
  const low = contact.toLowerCase();
  const person = await env.DB.prepare('SELECT id FROM users WHERE lower(email) = ?1 OR phone = ?1 LIMIT 1').bind(low).first();
  const open = (await env.DB.prepare("SELECT COUNT(*) AS n FROM data_requests WHERE status IN ('open', 'in_progress')").first()).n;
  if (open >= 200) throw new HttpError(409, 'too_many_open', 'There are 200 open requests. Close some before logging more.');
  const id = newId(12);
  await env.DB.prepare('INSERT INTO data_requests (id, kind, contact, user_id, channel, details, received_at, due_at, status, logged_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)')
    .bind(id, b.kind, contact, person ? person.id : null, b.channel, details || null, received, received + REQUEST_DAYS * 86400, 'open', who(staff)).run();
  await audit(env, staff, 'request.create', { type: 'request', id, detail: { kind: b.kind } });
  return json({ ok: true, id, user_id: person ? person.id : null }, 201);
}

// POST /api/admin/data-requests/:id/update { status, resolution? }
export async function updateRequest({ request, env, params, user: staff }) {
  const b = await readJson(request);
  if (!STATUSES.includes(b.status)) throw new HttpError(400, 'invalid_status', 'Choose a status.');
  const r = await env.DB.prepare('SELECT * FROM data_requests WHERE id = ?1').bind(String(params.id).slice(0, 40)).first();
  if (!r) throw new HttpError(404, 'request_not_found', 'No such request.');
  if (r.status === 'done' || r.status === 'refused') throw new HttpError(409, 'closed', 'This request is already closed.');
  if (r.status === b.status) throw new HttpError(409, 'no_change', 'It is already ' + b.status.replace('_', ' ') + '.');
  const closing = b.status === 'done' || b.status === 'refused';
  const resolution = closing ? cleanText(b.resolution, 'what was done', { min: 5, max: 600 }) : null;
  const now = nowSec();
  if (closing) {
    // A deletion request is closed without keeping who asked: the record shows it was handled, not the person's details.
    const scrub = r.kind === 'delete' && b.status === 'done';
    await env.DB.prepare('UPDATE data_requests SET status = ?1, resolution = ?2, closed_at = ?3, closed_by = ?4, contact = CASE WHEN ?5 THEN \'(removed after deletion)\' ELSE contact END, details = CASE WHEN ?5 THEN NULL ELSE details END, user_id = CASE WHEN ?5 THEN NULL ELSE user_id END WHERE id = ?6')
      .bind(b.status, resolution, now, who(staff), scrub ? 1 : 0, r.id).run();
  } else {
    await env.DB.prepare('UPDATE data_requests SET status = ?1 WHERE id = ?2').bind(b.status, r.id).run();
  }
  await audit(env, staff, 'request.' + b.status, { type: 'request', id: r.id, detail: { kind: r.kind } });
  return json({ ok: true });
}

// For the overview: how many are open, and how many are late.
export async function requestCounts(env) {
  try {
    const now = nowSec();
    const row = await env.DB.prepare("SELECT COUNT(*) AS open, COALESCE(SUM(due_at < ?1), 0) AS overdue FROM data_requests WHERE status IN ('open', 'in_progress')").bind(now).first();
    return { open: row.open, overdue: row.overdue };
  } catch { return { open: 0, overdue: 0 }; }
}

// Daily clean-up (called from purge in index.js).
export async function purgeRequests(env) {
  await env.DB.prepare("DELETE FROM data_requests WHERE closed_at IS NOT NULL AND closed_at < ?1").bind(nowSec() - CLOSED_KEEP_DAYS * 86400).run();
}

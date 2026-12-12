// The Tap In team's support console for Tap In Office and Tap In Residence (the events side lives in admin.js).
// Same rules as the rest of /api/admin: signed-in team members only, every change needs a written reason and is audited,
// and nothing here reveals a secret: no visit words, no selfies, no gate keys.

import { HttpError, cleanText, newId, nowSec, parseIdentifier } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { audit } from '../lib/staff.js';
import { MAX_STAFF_PER_ESTATE, WRONG_TRY_WINDOW_SEC, WRONG_TRIES_BEFORE_LOCK } from '../lib/residence.js';

const reasonOf = (body) => {
  const r = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (r.length < 5 || r.length > 300) throw new HttpError(400, 'reason_required', 'Write a short reason (5 to 300 characters). It goes in the audit log.');
  return r;
};
const likeOf = (q) => '%' + q.toLowerCase().replace(/[\\%_]/g, '\\$&') + '%';
const needQuery = (url) => {
  const q = String(url.searchParams.get('q') || '').trim();
  if (q.length < 2) throw new HttpError(400, 'query_too_short', 'Type at least two characters.');
  return q.slice(0, 80);
};
const id40 = (v) => String(v || '').slice(0, 40);

// ---- Tap In Office ----------------------------------------------------------------------------------------------------
// GET /api/admin/offices?q=   by office name, id or the owner's email
export async function searchOffices({ env, url }) {
  const q = needQuery(url);
  const rows = (
    await env.DB.prepare(
      `SELECT e.id, e.name, e.city, e.checkin_enabled, e.created_at, u.id AS owner_id, u.name AS owner_name, u.email AS owner_email
       FROM events e JOIN users u ON u.id = e.owner_id
       WHERE e.kind = 'workplace' AND (lower(e.name) LIKE ?1 ESCAPE '\\' OR e.id = ?2 OR lower(COALESCE(u.email, '')) LIKE ?1 ESCAPE '\\')
       ORDER BY e.created_at DESC LIMIT 25`
    ).bind(likeOf(q), q).all()
  ).results;
  return json({ offices: rows.map((o) => ({ ...o, checkin_enabled: !!o.checkin_enabled })) });
}

// GET /api/admin/offices/:id
export async function getOffice({ env, params }) {
  const o = await env.DB.prepare(
    `SELECT e.id, e.name, e.city, e.venue, e.created_at, e.checkin_enabled, e.checkin_radius_m, e.checkin_max_accuracy_m, e.checkin_selfie_mode,
            e.checkin_lat IS NOT NULL AS has_location, e.absence_alerts, e.absence_delay_min, e.tz_offset_min,
            u.id AS owner_id, u.name AS owner_name, u.email AS owner_email, u.phone AS owner_phone
     FROM events e JOIN users u ON u.id = e.owner_id WHERE e.id = ?1 AND e.kind = 'workplace'`
  ).bind(id40(params.id)).first();
  if (!o) throw new HttpError(404, 'office_not_found', 'No such office.');
  const now = nowSec();
  const [passes, members, groups, recent, week] = await Promise.all([
    env.DB.prepare("SELECT COALESCE(SUM(status = 'active'), 0) AS active, COALESCE(SUM(status = 'revoked'), 0) AS revoked FROM passes WHERE event_id = ?1").bind(o.id).first(),
    env.DB.prepare('SELECT identifier, role FROM event_members WHERE event_id = ?1 ORDER BY role, identifier LIMIT 50').bind(o.id).all(),
    env.DB.prepare("SELECT t.name, (SELECT COUNT(*) FROM passes p WHERE p.tier_id = t.id AND p.status = 'active') AS people FROM tiers t WHERE t.event_id = ?1 ORDER BY t.sort, t.name").bind(o.id).all(),
    env.DB.prepare(
      `SELECT c.id, c.at, c.status, c.reason, c.distance_m, c.accuracy_m, c.flags, c.selfie_required, u.id AS user_id, u.name, u.email
       FROM checkins c JOIN users u ON u.id = c.user_id WHERE c.event_id = ?1 ORDER BY c.at DESC LIMIT 40`
    ).bind(o.id).all(),
    env.DB.prepare("SELECT COALESCE(SUM(status = 'ok'), 0) AS ok, COALESCE(SUM(status = 'rejected'), 0) AS rejected FROM checkins WHERE event_id = ?1 AND at > ?2").bind(o.id, now - 7 * 86400).first()
  ]);
  const reasons = (await env.DB.prepare("SELECT COALESCE(reason, 'unknown') AS reason, COUNT(*) AS n FROM checkins WHERE event_id = ?1 AND status = 'rejected' AND at > ?2 GROUP BY reason ORDER BY n DESC LIMIT 6").bind(o.id, now - 7 * 86400).all()).results;
  return json({
    office: { ...o, checkin_enabled: !!o.checkin_enabled, has_location: !!o.has_location, absence_alerts: !!o.absence_alerts },
    passes, groups: groups.results, members: members.results,
    checkins: { week, rejected_reasons: reasons, recent: recent.results.map((c) => ({ ...c, selfie_required: !!c.selfie_required })) }
  });
}

// POST /api/admin/offices/:id/checkin  { enabled, reason }   switch self check-in off (a wrong location is locking everyone out) or back on
export async function setOfficeCheckin({ request, env, params, user: staff }) {
  const body = await readJson(request);
  const reason = reasonOf(body);
  if (typeof body.enabled !== 'boolean') throw new HttpError(400, 'enabled_required', 'Say whether self check-in should be on.');
  const o = await env.DB.prepare("SELECT id, checkin_enabled FROM events WHERE id = ?1 AND kind = 'workplace'").bind(id40(params.id)).first();
  if (!o) throw new HttpError(404, 'office_not_found', 'No such office.');
  if (!!o.checkin_enabled === body.enabled) throw new HttpError(409, 'no_change', 'Self check-in is already ' + (body.enabled ? 'on' : 'off') + '.');
  await env.DB.prepare('UPDATE events SET checkin_enabled = ?1 WHERE id = ?2').bind(body.enabled ? 1 : 0, o.id).run();
  await audit(env, staff, body.enabled ? 'office.checkin_on' : 'office.checkin_off', { type: 'office', id: o.id, reason });
  return json({ ok: true, enabled: body.enabled });
}

// POST /api/admin/offices/:id/checkins/:cid/clear  { reason }   remove one accepted check-in so that person can check in again today
export async function clearOfficeCheckin({ request, env, params, user: staff }) {
  const body = await readJson(request);
  const reason = reasonOf(body);
  const c = await env.DB.prepare("SELECT id, user_id, day, status FROM checkins WHERE id = ?1 AND event_id = ?2").bind(id40(params.cid), id40(params.id)).first();
  if (!c) throw new HttpError(404, 'checkin_not_found', 'No such check-in.');
  if (c.status !== 'ok') throw new HttpError(409, 'no_change', 'Only an accepted check-in can be cleared. A refused one does not stop anyone trying again.');
  await env.DB.prepare('DELETE FROM checkins WHERE id = ?1').bind(c.id).run();
  await audit(env, staff, 'office.clear_checkin', { type: 'office', id: id40(params.id), reason, detail: { user_id: c.user_id, day: c.day } });
  return json({ ok: true });
}

// ---- Tap In Residence ---------------------------------------------------------------------------------------------------
// GET /api/admin/residences?q=   by estate name, city, id or the owner's email
export async function searchResidences({ env, url }) {
  const q = needQuery(url);
  const rows = (
    await env.DB.prepare(
      `SELECT s.id, s.name, s.city, s.created_at, s.join_enabled, u.id AS owner_id, u.name AS owner_name, u.email AS owner_email,
              (SELECT COUNT(*) FROM estate_units x WHERE x.estate_id = s.id) AS units
       FROM estates s JOIN users u ON u.id = s.owner_id
       WHERE lower(s.name) LIKE ?1 ESCAPE '\\' OR lower(COALESCE(s.city, '')) LIKE ?1 ESCAPE '\\' OR s.id = ?2 OR lower(COALESCE(u.email, '')) LIKE ?1 ESCAPE '\\'
       ORDER BY s.created_at DESC LIMIT 25`
    ).bind(likeOf(q), q).all()
  ).results;
  return json({ residences: rows.map((r) => ({ ...r, join_enabled: !!r.join_enabled })) });
}

// GET /api/admin/residences/:id
export async function getResidence({ env, params, user: staff }) {
  const s = await env.DB.prepare(
    `SELECT s.id, s.name, s.city, s.address, s.created_at, s.join_enabled, s.tz_offset_min, u.id AS owner_id, u.name AS owner_name, u.email AS owner_email, u.phone AS owner_phone
     FROM estates s JOIN users u ON u.id = s.owner_id WHERE s.id = ?1`
  ).bind(id40(params.id)).first();
  if (!s) throw new HttpError(404, 'residence_not_found', 'No such estate.');
  await audit(env, staff, 'residence.view', { type: 'residence', id: s.id }); // opening an estate's page is logged, like opening a person's
  const now = nowSec();
  const one = (sql, ...a) => env.DB.prepare(sql).bind(...a).first();
  const [units, residents, visits, pending, people, events, locked] = await Promise.all([
    one('SELECT COUNT(*) AS n FROM estate_units WHERE estate_id = ?1', s.id),
    one("SELECT COALESCE(SUM(status = 'active'), 0) AS active, COALESCE(SUM(status = 'active' AND user_id IS NULL), 0) AS unclaimed FROM estate_residents WHERE estate_id = ?1", s.id),
    one("SELECT COUNT(*) AS n FROM visits WHERE estate_id = ?1 AND status = 'active'", s.id),
    one("SELECT COUNT(*) AS n FROM estate_join_requests WHERE estate_id = ?1 AND status = 'pending'", s.id),
    env.DB.prepare('SELECT id, identifier, name, role, status, created_at FROM estate_staff WHERE estate_id = ?1 ORDER BY role, created_at LIMIT 60').bind(s.id).all(),
    env.DB.prepare(
      `SELECT g.id, g.kind, g.at, g.expected, g.arrived, x.label AS house FROM gate_events g LEFT JOIN estate_units x ON x.id = g.unit_id
       WHERE g.estate_id = ?1 ORDER BY g.at DESC LIMIT 40`
    ).bind(s.id).all(),
    env.DB.prepare(
      `SELECT x.id, x.label, COUNT(*) AS wrong FROM gate_events g JOIN estate_units x ON x.id = g.unit_id
       WHERE g.estate_id = ?1 AND g.kind = 'not_valid' AND g.at > ?2 GROUP BY x.id HAVING COUNT(*) >= ?3`
    ).bind(s.id, now - WRONG_TRY_WINDOW_SEC, WRONG_TRIES_BEFORE_LOCK).all()
  ]);
  const active = (
    await env.DB.prepare(
      `SELECT v.id, v.type, v.name, v.headcount, v.entry_mode, v.valid_from, v.valid_until, v.created_at, x.label AS house
       FROM visits v JOIN estate_units x ON x.id = v.unit_id WHERE v.estate_id = ?1 AND v.status = 'active' ORDER BY v.created_at DESC LIMIT 40`
    ).bind(s.id).all()
  ).results;
  return json({
    residence: { ...s, join_enabled: !!s.join_enabled },
    counts: { units: units.n, residents: residents.active, unclaimed: residents.unclaimed, active_visits: visits.n, pending_join_requests: pending.n },
    staff: people.results, locked_houses: locked.results, active_visits: active, gate: events.results
  });
}

// POST /api/admin/residences/:id/join  { enabled, reason }   close a leaked join link, or open it again
export async function setResidenceJoin({ request, env, params, user: staff }) {
  const body = await readJson(request);
  const reason = reasonOf(body);
  if (typeof body.enabled !== 'boolean') throw new HttpError(400, 'enabled_required', 'Say whether the join link should be on.');
  const s = await env.DB.prepare('SELECT id, join_enabled FROM estates WHERE id = ?1').bind(id40(params.id)).first();
  if (!s) throw new HttpError(404, 'residence_not_found', 'No such estate.');
  if (!!s.join_enabled === body.enabled) throw new HttpError(409, 'no_change', 'The join link is already ' + (body.enabled ? 'on' : 'off') + '.');
  await env.DB.prepare('UPDATE estates SET join_enabled = ?1 WHERE id = ?2').bind(body.enabled ? 1 : 0, s.id).run();
  await audit(env, staff, body.enabled ? 'residence.join_on' : 'residence.join_off', { type: 'residence', id: s.id, reason });
  return json({ ok: true, enabled: body.enabled });
}

// POST /api/admin/residences/:id/units/:uid/unlock  { reason }   a house locked by wrong words can take words again straight away
export async function unlockHouse({ request, env, params, user: staff }) {
  const body = await readJson(request);
  const reason = reasonOf(body);
  const x = await env.DB.prepare('SELECT id, label FROM estate_units WHERE id = ?1 AND estate_id = ?2').bind(id40(params.uid), id40(params.id)).first();
  if (!x) throw new HttpError(404, 'house_not_found', 'No such house on this estate.');
  const r = await env.DB.prepare("DELETE FROM gate_events WHERE unit_id = ?1 AND kind = 'not_valid' AND at > ?2").bind(x.id, nowSec() - WRONG_TRY_WINDOW_SEC).run();
  const n = r.meta?.changes ?? 0;
  if (!n) throw new HttpError(409, 'no_change', 'That house is not locked.');
  await audit(env, staff, 'residence.unlock', { type: 'residence', id: id40(params.id), reason, detail: { unit_id: x.id, house: x.label, wrong_tries_cleared: n } });
  return json({ ok: true, cleared: n });
}

// POST /api/admin/residences/:id/visits/:vid/cancel  { reason }   end a visit that should not be valid (a leaked word, a mistake)
export async function cancelVisit({ request, env, params, user: staff }) {
  const body = await readJson(request);
  const reason = reasonOf(body);
  const r = await env.DB.prepare("UPDATE visits SET status = 'cancelled', word_enc = NULL, ended_at = ?3 WHERE id = ?1 AND estate_id = ?2 AND status = 'active'").bind(id40(params.vid), id40(params.id), nowSec()).run();
  if (!(r.meta?.changes ?? 0)) throw new HttpError(409, 'no_change', 'That visit is not active.');
  await audit(env, staff, 'residence.cancel_visit', { type: 'residence', id: id40(params.id), reason, detail: { visit_id: id40(params.vid) } });
  return json({ ok: true });
}

// POST /api/admin/residences/:id/staff/:sid/status  { status: 'active' | 'removed', reason }   a manager or guard who left, or was removed by mistake
export async function setResidenceStaff({ request, env, params, user: staff }) {
  const body = await readJson(request);
  const reason = reasonOf(body);
  if (body.status !== 'active' && body.status !== 'removed') throw new HttpError(400, 'status_required', 'Say whether they should be active or removed.');
  const m = await env.DB.prepare('SELECT id, identifier, role, status FROM estate_staff WHERE id = ?1 AND estate_id = ?2').bind(id40(params.sid), id40(params.id)).first();
  if (!m) throw new HttpError(404, 'staff_not_found', 'No such person on this estate.');
  if (m.status === body.status) throw new HttpError(409, 'no_change', 'They are already ' + body.status + '.');
  await env.DB.prepare('UPDATE estate_staff SET status = ?1 WHERE id = ?2').bind(body.status, m.id).run();
  await audit(env, staff, body.status === 'removed' ? 'residence.remove_staff' : 'residence.restore_staff', { type: 'residence', id: id40(params.id), reason, detail: { role: m.role, identifier: m.identifier } });
  return json({ ok: true });
}

// POST /api/admin/residences/:id/manager  { contact, name?, reason }   an estate whose manager lost access gets one again: a new manager, or a removed one restored
export async function addResidenceManager({ request, env, params, user: staff }) {
  const body = await readJson(request);
  const reason = reasonOf(body);
  const s = await env.DB.prepare('SELECT id FROM estates WHERE id = ?1').bind(id40(params.id)).first();
  if (!s) throw new HttpError(404, 'residence_not_found', 'No such estate.');
  const who = parseIdentifier(body.contact);
  if (!who) throw new HttpError(400, 'invalid_identifier', 'Enter a valid phone number or email.');
  const name = cleanText(body.name, 'name', { optional: true, max: 80 });
  const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_staff WHERE estate_id = ?1 AND status = 'active'").bind(s.id).first()).n;
  if (n >= MAX_STAFF_PER_ESTATE) throw new HttpError(409, 'staff_limit', `An estate can have up to ${MAX_STAFF_PER_ESTATE} managers and guards.`);
  const prev = await env.DB.prepare("SELECT id, status FROM estate_staff WHERE estate_id = ?1 AND identifier = ?2 AND role = 'manager'").bind(s.id, who.value).first();
  if (prev && prev.status === 'active') throw new HttpError(409, 'already_there', 'That person is already a manager here.');
  if (prev) await env.DB.prepare("UPDATE estate_staff SET status = 'active', name = COALESCE(?2, name) WHERE id = ?1").bind(prev.id, name).run();
  else await env.DB.prepare("INSERT INTO estate_staff (id, estate_id, identifier, name, role, added_by, created_at) VALUES (?1, ?2, ?3, ?4, 'manager', ?5, ?6)").bind(newId(10), s.id, who.value, name, 'support:' + (staff.email || staff.phone || staff.id), nowSec()).run();
  await audit(env, staff, 'residence.add_manager', { type: 'residence', id: s.id, reason, detail: { contact: who.value, restored: !!prev } });
  return json({ ok: true, restored: !!prev });
}

// ---- the activity log ---------------------------------------------------------------------------------------------------------
// GET /api/admin/activity?product=residence|events|office&q=&before=<seq>   every change made in Residence, Events or Tap In Office, newest first.
// Office is events with kind = 'workplace', so "events" leaves those out and "office" is only those. A change with no event to look up counts as an event.
// q is an estate or event id, a person's email or phone, or words from the description.
export async function activityLog({ env, url }) {
  const product = url.searchParams.get('product');
  if (product !== null && !['residence', 'events', 'office'].includes(product)) throw new HttpError(400, 'invalid_product', 'Choose residence, events or office.');
  const office = product === 'office' ? 1 : product === 'events' ? 0 : null;
  const before = Number(url.searchParams.get('before')) || null;
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 80);
  const rows = (
    await env.DB.prepare(
      `SELECT rowid AS seq, at, product, actor_id, actor, summary, action, scope_id, target_id, status, detail FROM activity_log
       WHERE (?1 IS NULL OR product = ?1) AND (?2 IS NULL OR rowid < ?2)
         AND (?5 IS NULL OR (COALESCE((SELECT kind FROM events ev WHERE ev.id = COALESCE(scope_id, target_id)), 'event') = 'workplace') = ?5)
         AND (?3 = '' OR scope_id = ?3 OR target_id = ?3 OR actor_id = ?3 OR lower(COALESCE(actor, '')) LIKE ?4 ESCAPE '\\' OR lower(summary) LIKE ?4 ESCAPE '\\')
       ORDER BY rowid DESC LIMIT 51`
    ).bind(product === 'office' ? 'events' : product, before, q, likeOf(q), office).all()
  ).results;
  const page = rows.slice(0, 50).map((r) => ({ ...r, detail: r.detail ? JSON.parse(r.detail) : null }));
  return json({ entries: page, next: rows.length > 50 ? page[page.length - 1].seq : null });
}

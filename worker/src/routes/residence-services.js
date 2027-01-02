// Tap In Residence: service charges and amenity booking.
//  - Charges: the manager sets one for every house (or some); each house sees what it owes; the manager records payments.
//  - Amenities: the manager sets up a hall, pool or court with opening hours and slot length; residents book slots.
import { HttpError, cleanText, newId, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { take } from '../lib/limits.js';
import { tell } from '../lib/inbox.js';
import { myIdentifiers } from '../lib/residence.js';
import { managedEstate, residenceOnly } from './residence.js';

const ids = (user) => JSON.stringify(myIdentifiers(user));
const MAX_KOBO = 1_000_000_000; // 10 million naira
const METHODS = ['cash', 'transfer', 'other'];
export const CHARGE_KEEP_DAYS = 730;

// People who live in these houses and have the app.
async function residentsOfUnits(env, estateId, unitIds) {
  if (unitIds && !unitIds.length) return [];
  const rows = (await env.DB.prepare(
    `SELECT DISTINCT user_id FROM estate_residents WHERE estate_id = ?1 AND status = 'active' AND user_id IS NOT NULL ${unitIds ? 'AND unit_id IN (SELECT value FROM json_each(?2))' : ''} LIMIT 3000`
  ).bind(...(unitIds ? [estateId, JSON.stringify(unitIds)] : [estateId])).all()).results;
  return rows.map((r) => r.user_id);
}
const naira = (k) => '\u20A6' + (k / 100).toLocaleString('en-NG', { minimumFractionDigits: k % 100 ? 2 : 0 });
const dateText = (t) => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// =====================================================================================================================================
// Charges
// =====================================================================================================================================
const chargeOut = (c) => ({ id: c.id, title: c.title, details: c.details, amount_kobo: c.amount_kobo, due_at: c.due_at, created_at: c.created_at,
  houses: c.houses ?? undefined, paid: c.paid ?? undefined, waived: c.waived ?? undefined, outstanding: c.outstanding ?? undefined, collected_kobo: c.collected_kobo ?? undefined, owed_kobo: c.owed_kobo ?? undefined });

// POST /api/residence/estates/:id/charges { title, details?, amount_kobo, due_date (YYYY-MM-DD), unit_ids? }  (manager)
export async function createCharge({ request, env, user, params, ctx }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  if (!(await take(env.DB, 'res:charge:' + user.id, 20, 86400))) throw new HttpError(429, 'rate_limited', 'Too many charges today. Try again tomorrow.');
  const b = await readJson(request);
  const title = cleanText(b.title, 'title', { min: 2, max: 100 });
  const details = cleanText(b.details, 'details', { optional: true, max: 500 });
  const amount = Number(b.amount_kobo);
  if (!Number.isInteger(amount) || amount < 100 || amount > MAX_KOBO) throw new HttpError(400, 'invalid_amount', 'Enter an amount between \u20A61 and \u20A610,000,000.');
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(b.due_date || ''));
  if (!m) throw new HttpError(400, 'invalid_due_date', 'Choose the date it is due.');
  // Due at the end of that day in the estate's time.
  const due = Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3], 23, 59, 59) / 1000) - e.tz_offset_min * 60;
  const now = nowSec();
  if (due < now - 86400 || due > now + 3 * 365 * 86400) throw new HttpError(400, 'invalid_due_date', 'Choose a due date from today to three years ahead.');
  let unitIds = null;
  if (Array.isArray(b.unit_ids) && b.unit_ids.length) unitIds = [...new Set(b.unit_ids.map((x) => String(x).slice(0, 40)))].slice(0, 5000);
  const id = newId(10);
  await env.DB.prepare('INSERT INTO estate_charges (id, estate_id, title, details, amount_kobo, due_at, created_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)').bind(id, e.id, title, details, amount, due, user.email || user.phone || user.id, now).run();
  await env.DB.prepare(
    `INSERT INTO estate_charge_items (id, charge_id, estate_id, unit_id, unit_label)
     SELECT lower(hex(randomblob(8))), ?1, estate_id, id, label FROM estate_units WHERE estate_id = ?2 ${unitIds ? 'AND id IN (SELECT value FROM json_each(?3))' : ''}`
  ).bind(...(unitIds ? [id, e.id, JSON.stringify(unitIds)] : [id, e.id])).run();
  const houses = (await env.DB.prepare('SELECT COUNT(*) AS n FROM estate_charge_items WHERE charge_id = ?1').bind(id).first()).n;
  if (!houses) { await env.DB.prepare('DELETE FROM estate_charges WHERE id = ?1').bind(id).run(); throw new HttpError(400, 'no_houses', 'There are no houses to charge. Add houses first.'); }
  const targets = await residentsOfUnits(env, e.id, unitIds);
  await tell(env, ctx, targets, { area: 'app', topic: 'residence', kind: 'charge.new', title: `${e.name}: ${title}`.slice(0, 120), body: `${naira(amount)} per house, due ${dateText(due)}.`, url: '/resident/#estate', tag: 'charge:' + id });
  return json({ charge: chargeOut({ id, title, details, amount_kobo: amount, due_at: due, created_at: now, houses }), told: targets.length }, 201);
}

// GET /api/residence/estates/:id/charges  (manager)
export async function listCharges({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const rows = (await env.DB.prepare(
    `SELECT c.*, COUNT(i.id) AS houses, COALESCE(SUM(i.status = 'paid'), 0) AS paid, COALESCE(SUM(i.status = 'waived'), 0) AS waived, COALESCE(SUM(i.status = 'due'), 0) AS outstanding,
            COALESCE(SUM(CASE WHEN i.status = 'paid' THEN c.amount_kobo END), 0) AS collected_kobo, COALESCE(SUM(CASE WHEN i.status = 'due' THEN c.amount_kobo END), 0) AS owed_kobo
     FROM estate_charges c LEFT JOIN estate_charge_items i ON i.charge_id = c.id WHERE c.estate_id = ?1 GROUP BY c.id ORDER BY c.due_at DESC LIMIT 100`
  ).bind(e.id).all()).results;
  const totals = rows.reduce((a, c) => ({ collected_kobo: a.collected_kobo + c.collected_kobo, owed_kobo: a.owed_kobo + c.owed_kobo }), { collected_kobo: 0, owed_kobo: 0 });
  return json({ charges: rows.map(chargeOut), totals, now: nowSec() });
}

// GET /api/residence/estates/:id/charges/:cid  (manager): every house and where it stands
export async function chargeDetail({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const c = await env.DB.prepare('SELECT * FROM estate_charges WHERE id = ?1 AND estate_id = ?2').bind(String(params.cid).slice(0, 40), e.id).first();
  if (!c) throw new HttpError(404, 'not_found', 'Charge not found.');
  const items = (await env.DB.prepare(
    `SELECT i.id, i.unit_label, i.status, i.method, i.note, i.paid_at,
            (SELECT group_concat(r.name, ', ') FROM estate_residents r WHERE r.unit_id = i.unit_id AND r.status = 'active' AND r.name IS NOT NULL) AS people
     FROM estate_charge_items i WHERE i.charge_id = ?1 ORDER BY (i.status = 'due') DESC, i.unit_label LIMIT 2000`
  ).bind(c.id).all()).results;
  return json({ charge: chargeOut(c), items });
}

// POST /api/residence/estates/:id/charges/:cid/items/:iid { status: due|paid|waived, method?, note? }  (manager): record a payment
export async function setItem({ request, env, user, params, ctx }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const it = await env.DB.prepare('SELECT i.*, c.title, c.amount_kobo FROM estate_charge_items i JOIN estate_charges c ON c.id = i.charge_id WHERE i.id = ?1 AND i.charge_id = ?2 AND i.estate_id = ?3')
    .bind(String(params.iid).slice(0, 40), String(params.cid).slice(0, 40), e.id).first();
  if (!it) throw new HttpError(404, 'not_found', 'Not found.');
  const b = await readJson(request);
  if (!['due', 'paid', 'waived'].includes(b.status)) throw new HttpError(400, 'invalid_status', 'Choose due, paid or waived.');
  const method = b.status === 'paid' ? (METHODS.includes(b.method) ? b.method : 'cash') : null;
  const note = cleanText(b.note, 'note', { optional: true, max: 200 });
  const now = nowSec();
  await env.DB.prepare('UPDATE estate_charge_items SET status = ?2, method = ?3, note = ?4, paid_at = ?5 WHERE id = ?1').bind(it.id, b.status, method, note, b.status === 'due' ? null : now).run();
  if (b.status !== it.status && b.status !== 'due') {
    const targets = await residentsOfUnits(env, e.id, [it.unit_id]);
    await tell(env, ctx, targets, { area: 'app', topic: 'residence', kind: 'charge.paid', title: b.status === 'paid' ? `Payment recorded: ${it.title}` : `Waived: ${it.title}`, body: b.status === 'paid' ? `${naira(it.amount_kobo)} received for ${it.unit_label}. Thank you.` : `${it.unit_label} does not owe this.`, url: '/resident/#estate', tag: 'chargepaid:' + it.id + ':' + b.status, dedupe_secs: 3600, silent: false });
  }
  return json({ ok: true, status: b.status });
}

// POST /api/residence/estates/:id/charges/:cid/remind  (manager): nudge the houses that have not paid, once a day
export async function remind({ request, env, user, params, ctx }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const c = await env.DB.prepare('SELECT * FROM estate_charges WHERE id = ?1 AND estate_id = ?2').bind(String(params.cid).slice(0, 40), e.id).first();
  if (!c) throw new HttpError(404, 'not_found', 'Charge not found.');
  if (!(await take(env.DB, 'res:chargeremind:' + c.id, 1, 86400))) throw new HttpError(429, 'rate_limited', 'You already sent a reminder today.');
  const units = (await env.DB.prepare("SELECT unit_id FROM estate_charge_items WHERE charge_id = ?1 AND status = 'due'").bind(c.id).all()).results.map((r) => r.unit_id);
  const targets = await residentsOfUnits(env, e.id, units);
  await tell(env, ctx, targets, { area: 'app', topic: 'residence', kind: 'charge.remind', title: `Reminder: ${c.title}`.slice(0, 120), body: `${naira(c.amount_kobo)} is ${c.due_at < nowSec() ? 'overdue' : 'due ' + dateText(c.due_at)}.`, url: '/resident/#estate', tag: 'chargeremind:' + c.id + ':' + Math.floor(nowSec() / 86400) });
  return json({ reminded_houses: units.length, told: targets.length });
}

// DELETE /api/residence/estates/:id/charges/:cid  (manager): only while nothing has been paid
export async function deleteCharge({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const cid = String(params.cid).slice(0, 40);
  const paid = await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_charge_items WHERE charge_id = ?1 AND estate_id = ?2 AND status = 'paid'").bind(cid, e.id).first();
  if (paid.n) throw new HttpError(409, 'has_payments', 'Payments have been recorded against this charge, so it cannot be deleted.');
  const r = await env.DB.prepare('DELETE FROM estate_charges WHERE id = ?1 AND estate_id = ?2').bind(cid, e.id).run();
  if (r.meta.changes !== 1) throw new HttpError(404, 'not_found', 'Charge not found.');
  return json({ ok: true });
}

// GET /api/residence/charges  (resident): what my houses owe and have paid
export async function myCharges({ request, env, user }) {
  residenceOnly(request, env);
  const rows = (await env.DB.prepare(
    `SELECT i.id, i.status, i.paid_at, i.method, i.unit_label, c.title, c.details, c.amount_kobo, c.due_at, e.name AS estate
     FROM estate_charge_items i JOIN estate_charges c ON c.id = i.charge_id JOIN estates e ON e.id = c.estate_id
     WHERE i.unit_id IN (SELECT unit_id FROM estate_residents WHERE status = 'active' AND identifier IN (SELECT value FROM json_each(?1)))
     ORDER BY (i.status = 'due') DESC, c.due_at DESC LIMIT 100`
  ).bind(ids(user)).all()).results;
  const now = nowSec();
  const due = rows.filter((r) => r.status === 'due');
  return json({ charges: rows.map((r) => ({ ...r, overdue: r.status === 'due' && r.due_at < now })), owed_kobo: due.reduce((a, r) => a + r.amount_kobo, 0), owing: due.length, overdue: due.filter((r) => r.due_at < now).length, now });
}

// Every run: a gentle nudge three days before a charge is due and once after, for houses that have not paid.
export async function remindCharges(env, ctx, now = nowSec()) {
  for (const [col, cond] of [['reminded_soon', 'c.due_at > ?1 AND c.due_at <= ?1 + 3 * 86400'], ['reminded_over', 'c.due_at <= ?1']]) {
    const rows = (await env.DB.prepare(
      `SELECT i.id, i.estate_id, i.unit_id, i.unit_label, c.title, c.amount_kobo, c.due_at FROM estate_charge_items i JOIN estate_charges c ON c.id = i.charge_id
       WHERE i.status = 'due' AND i.${col} IS NULL AND ${cond} AND c.due_at > ?1 - 60 * 86400 LIMIT 500`
    ).bind(now).all()).results;
    for (const r of rows) {
      await env.DB.prepare(`UPDATE estate_charge_items SET ${col} = ?2 WHERE id = ?1`).bind(r.id, now).run();
      const targets = await residentsOfUnits(env, r.estate_id, [r.unit_id]);
      await tell(env, ctx, targets, { area: 'app', topic: 'residence', kind: col === 'reminded_soon' ? 'charge.soon' : 'charge.overdue', title: col === 'reminded_soon' ? `Due soon: ${r.title}` : `Overdue: ${r.title}`, body: `${naira(r.amount_kobo)} for ${r.unit_label}, due ${dateText(r.due_at)}.`, url: '/resident/#estate', tag: `charge:${col}:${r.id}` });
    }
  }
}

// =====================================================================================================================================
// Amenities
// =====================================================================================================================================
const amenityOut = (a) => ({ id: a.id, estate_id: a.estate_id, estate: a.estate_name, name: a.name, details: a.details, open_min: a.open_min, close_min: a.close_min, slot_min: a.slot_min, capacity: a.capacity, days_mask: a.days_mask, advance_days: a.advance_days, per_house_day: a.per_house_day, active: !!a.active });
const weekday = (d) => (d + 3) % 7; // 0 = Monday
const int = (v, field, lo, hi) => { const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new HttpError(400, 'invalid_' + field, `${field.replace(/_/g, ' ')} must be a whole number from ${lo} to ${hi}.`); return n; };

function amenityFields(b, cur = {}) {
  const f = {
    name: b.name === undefined ? cur.name : cleanText(b.name, 'name', { min: 2, max: 60 }),
    details: b.details === undefined ? cur.details ?? null : cleanText(b.details, 'details', { optional: true, max: 300 }),
    open_min: b.open_min === undefined ? cur.open_min ?? 480 : int(b.open_min, 'open_min', 0, 1439),
    close_min: b.close_min === undefined ? cur.close_min ?? 1200 : int(b.close_min, 'close_min', 1, 1440),
    slot_min: b.slot_min === undefined ? cur.slot_min ?? 60 : int(b.slot_min, 'slot_min', 15, 480),
    capacity: b.capacity === undefined ? cur.capacity ?? 1 : int(b.capacity, 'capacity', 1, 200),
    days_mask: b.days_mask === undefined ? cur.days_mask ?? 127 : int(b.days_mask, 'days_mask', 1, 127),
    advance_days: b.advance_days === undefined ? cur.advance_days ?? 14 : int(b.advance_days, 'advance_days', 1, 90),
    per_house_day: b.per_house_day === undefined ? cur.per_house_day ?? 1 : int(b.per_house_day, 'per_house_day', 1, 10)
  };
  if (f.close_min - f.open_min < f.slot_min) throw new HttpError(400, 'invalid_hours', 'The opening hours must fit at least one slot.');
  return f;
}

// GET /api/residence/estates/:id/amenities  (manager)
export async function listAmenities({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const rows = (await env.DB.prepare('SELECT a.*, ?2 AS estate_name FROM estate_amenities a WHERE a.estate_id = ?1 ORDER BY a.active DESC, a.name LIMIT 100').bind(e.id, e.name).all()).results;
  return json({ amenities: rows.map(amenityOut) });
}

// POST /api/residence/estates/:id/amenities { name, details?, open_min?, close_min?, slot_min?, capacity?, days_mask?, advance_days?, per_house_day? }  (manager)
export async function createAmenity({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const f = amenityFields(await readJson(request));
  const n = (await env.DB.prepare('SELECT COUNT(*) AS n FROM estate_amenities WHERE estate_id = ?1 AND active = 1').bind(e.id).first()).n;
  if (n >= 30) throw new HttpError(409, 'too_many', 'An estate can have up to 30 amenities.');
  const id = newId(10);
  await env.DB.prepare('INSERT INTO estate_amenities (id, estate_id, name, details, open_min, close_min, slot_min, capacity, days_mask, advance_days, per_house_day, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)')
    .bind(id, e.id, f.name, f.details, f.open_min, f.close_min, f.slot_min, f.capacity, f.days_mask, f.advance_days, f.per_house_day, nowSec()).run();
  return json({ amenity: amenityOut({ id, estate_id: e.id, estate_name: e.name, active: 1, ...f }) }, 201);
}

// PATCH /api/residence/estates/:id/amenities/:aid { ...fields, active? }  (manager)
export async function patchAmenity({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const a = await env.DB.prepare('SELECT * FROM estate_amenities WHERE id = ?1 AND estate_id = ?2').bind(String(params.aid).slice(0, 40), e.id).first();
  if (!a) throw new HttpError(404, 'not_found', 'Amenity not found.');
  const b = await readJson(request);
  const f = amenityFields(b, a);
  const active = b.active === undefined ? a.active : b.active ? 1 : 0;
  await env.DB.prepare('UPDATE estate_amenities SET name=?2, details=?3, open_min=?4, close_min=?5, slot_min=?6, capacity=?7, days_mask=?8, advance_days=?9, per_house_day=?10, active=?11 WHERE id=?1')
    .bind(a.id, f.name, f.details, f.open_min, f.close_min, f.slot_min, f.capacity, f.days_mask, f.advance_days, f.per_house_day, active).run();
  return json({ amenity: amenityOut({ ...a, estate_name: e.name, ...f, active }) });
}

// GET /api/residence/estates/:id/bookings  (manager): what is booked from today, for every amenity
export async function listBookings({ request, env, user, params }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const rows = (await env.DB.prepare(
    `SELECT b.id, b.unit_label, b.booked_by, b.starts_at, b.ends_at, b.status, a.name AS amenity, a.id AS amenity_id FROM amenity_bookings b JOIN estate_amenities a ON a.id = b.amenity_id
     WHERE b.estate_id = ?1 AND b.status = 'booked' AND b.ends_at > ?2 ORDER BY b.starts_at LIMIT 300`
  ).bind(e.id, nowSec()).all()).results;
  return json({ bookings: rows });
}

// POST /api/residence/estates/:id/bookings/:bid/cancel { reason? }  (manager)
export async function managerCancel({ request, env, user, params, ctx }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const b = await readJson(request);
  const reason = cleanText(b.reason, 'reason', { optional: true, max: 200 });
  const bk = await env.DB.prepare("SELECT b.*, a.name AS amenity FROM amenity_bookings b JOIN estate_amenities a ON a.id = b.amenity_id WHERE b.id = ?1 AND b.estate_id = ?2 AND b.status = 'booked'").bind(String(params.bid).slice(0, 40), e.id).first();
  if (!bk) throw new HttpError(404, 'not_found', 'Booking not found.');
  await env.DB.prepare("UPDATE amenity_bookings SET status = 'cancelled', cancelled_at = ?2, note = ?3 WHERE id = ?1").bind(bk.id, nowSec(), reason).run();
  await tell(env, ctx, await residentsOfUnits(env, e.id, [bk.unit_id]), { area: 'app', topic: 'residence', kind: 'booking.cancelled', title: `Booking cancelled: ${bk.amenity}`, body: `${whenText(bk.starts_at, e.tz_offset_min)}.${reason ? ' ' + reason : ''}`, url: '/resident/#estate', tag: 'bookingcx:' + bk.id });
  return json({ ok: true });
}

const whenText = (t, tz) => new Date((t + tz * 60) * 1000).toLocaleString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// Amenities open to this resident (every estate they live in), with a way to pick which house books.
async function myPlaces(env, user) {
  return (await env.DB.prepare(
    `SELECT r.unit_id, u.label, e.id AS estate_id, e.name AS estate_name, e.tz_offset_min, r.name FROM estate_residents r JOIN estate_units u ON u.id = r.unit_id JOIN estates e ON e.id = r.estate_id
     WHERE r.status = 'active' AND r.identifier IN (SELECT value FROM json_each(?1)) ORDER BY e.name, u.label`
  ).bind(ids(user)).all()).results;
}

// GET /api/residence/amenities  (resident): amenities of my estate(s), and my upcoming bookings
export async function myAmenities({ request, env, user }) {
  residenceOnly(request, env);
  const places = await myPlaces(env, user);
  const estateIds = [...new Set(places.map((p) => p.estate_id))];
  if (!estateIds.length) return json({ amenities: [], bookings: [], houses: [] });
  const amenities = (await env.DB.prepare('SELECT a.*, e.name AS estate_name FROM estate_amenities a JOIN estates e ON e.id = a.estate_id WHERE a.active = 1 AND a.estate_id IN (SELECT value FROM json_each(?1)) ORDER BY e.name, a.name').bind(JSON.stringify(estateIds)).all()).results;
  const bookings = (await env.DB.prepare(
    `SELECT b.id, b.unit_label, b.starts_at, b.ends_at, a.name AS amenity, a.estate_id FROM amenity_bookings b JOIN estate_amenities a ON a.id = b.amenity_id
     WHERE b.status = 'booked' AND b.ends_at > ?2 AND b.unit_id IN (SELECT value FROM json_each(?1)) ORDER BY b.starts_at LIMIT 50`
  ).bind(JSON.stringify(places.map((p) => p.unit_id)), nowSec()).all()).results;
  return json({ amenities: amenities.map(amenityOut), bookings, houses: places.map((p) => ({ unit_id: p.unit_id, label: p.label, estate_id: p.estate_id, estate: p.estate_name })) });
}

// The slots of one amenity on one local date, with how many places are left.
async function slotsFor(env, a, tz, dateStr, unitId, now) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
  if (!m) throw new HttpError(400, 'invalid_date', 'Choose a date.');
  const dayStart = Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 1000) - tz * 60;
  const localDay = Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000);
  const today = Math.floor((now + tz * 60) / 86400);
  if (localDay < today || localDay > today + a.advance_days) return { slots: [], reason: localDay < today ? 'That day has passed.' : `You can book up to ${a.advance_days} days ahead.`, dayStart };
  if (!(a.days_mask & (1 << weekday(localDay)))) return { slots: [], reason: 'Closed that day.', dayStart };
  const taken = (await env.DB.prepare("SELECT starts_at, COUNT(*) AS n, SUM(unit_id = ?4) AS mine FROM amenity_bookings WHERE amenity_id = ?1 AND status = 'booked' AND starts_at >= ?2 AND starts_at < ?3 GROUP BY starts_at").bind(a.id, dayStart, dayStart + 86400, unitId || '').all()).results;
  const byStart = new Map(taken.map((t) => [t.starts_at, t]));
  const slots = [];
  for (let s = a.open_min; s + a.slot_min <= a.close_min; s += a.slot_min) {
    const starts = dayStart + s * 60, t = byStart.get(starts);
    slots.push({ starts_at: starts, ends_at: starts + a.slot_min * 60, left: Math.max(0, a.capacity - (t ? t.n : 0)), mine: !!(t && t.mine), past: starts <= now });
  }
  const houseToday = taken.reduce((n, t) => n + (t.mine || 0), 0);
  return { slots, dayStart, house_today: houseToday, per_house_day: a.per_house_day };
}

// GET /api/residence/amenities/:id/slots?date=YYYY-MM-DD&unit=  (resident)
export async function slots({ request, env, user, params, url }) {
  residenceOnly(request, env);
  const a = await env.DB.prepare('SELECT a.*, e.tz_offset_min FROM estate_amenities a JOIN estates e ON e.id = a.estate_id WHERE a.id = ?1 AND a.active = 1').bind(String(params.id).slice(0, 40)).first();
  const place = a && (await myPlaces(env, user)).find((p) => p.estate_id === a.estate_id && (!url.searchParams.get('unit') || p.unit_id === url.searchParams.get('unit')));
  if (!a || !place) throw new HttpError(404, 'not_found', 'Amenity not found.');
  return json({ amenity: amenityOut(a), house: place.label, ...(await slotsFor(env, a, a.tz_offset_min, url.searchParams.get('date'), place.unit_id, nowSec())) });
}

// POST /api/residence/amenities/:id/book { starts_at, unit_id? }  (resident)
export async function book({ request, env, user, params, ctx }) {
  residenceOnly(request, env);
  const b = await readJson(request);
  const a = await env.DB.prepare('SELECT a.*, e.tz_offset_min FROM estate_amenities a JOIN estates e ON e.id = a.estate_id WHERE a.id = ?1 AND a.active = 1').bind(String(params.id).slice(0, 40)).first();
  const place = a && (await myPlaces(env, user)).find((p) => p.estate_id === a.estate_id && (!b.unit_id || p.unit_id === String(b.unit_id)));
  if (!a || !place) throw new HttpError(404, 'not_found', 'Amenity not found.');
  if (!(await take(env.DB, 'res:book:' + user.id, 20, 86400))) throw new HttpError(429, 'rate_limited', 'Too many bookings today. Try again tomorrow.');
  const startsAt = Number(b.starts_at), now = nowSec();
  if (!Number.isInteger(startsAt)) throw new HttpError(400, 'invalid_slot', 'Choose a time.');
  // It must be one of that day's real slots.
  const local = startsAt + a.tz_offset_min * 60;
  const dateStr = new Date(local * 1000).toISOString().slice(0, 10);
  const day = await slotsFor(env, a, a.tz_offset_min, dateStr, place.unit_id, now);
  const slot = day.slots.find((s) => s.starts_at === startsAt);
  if (!slot) throw new HttpError(409, 'slot_unavailable', day.reason || 'That time is not bookable.');
  if (slot.past) throw new HttpError(409, 'slot_past', 'That time has already started.');
  const dayStart = day.dayStart;
  const id = newId(10);
  // One statement: the place is taken only if the slot still has room and this house is under its daily limit, so two taps at once cannot both win.
  const r = await env.DB.prepare(
    `INSERT INTO amenity_bookings (id, amenity_id, estate_id, unit_id, unit_label, user_id, booked_by, starts_at, ends_at, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
     WHERE (SELECT COUNT(*) FROM amenity_bookings WHERE amenity_id = ?2 AND status = 'booked' AND starts_at = ?8) < ?11
       AND (SELECT COUNT(*) FROM amenity_bookings WHERE amenity_id = ?2 AND unit_id = ?4 AND status = 'booked' AND starts_at >= ?12 AND starts_at < ?12 + 86400) < ?13`
  ).bind(id, a.id, a.estate_id, place.unit_id, place.label, user.id, place.name || user.name || null, startsAt, slot.ends_at, now, a.capacity, dayStart, a.per_house_day).run();
  if (r.meta.changes !== 1) {
    const again = await slotsFor(env, a, a.tz_offset_min, dateStr, place.unit_id, now);
    if ((again.house_today || 0) >= a.per_house_day) throw new HttpError(409, 'house_limit', `Your house can book ${a.per_house_day} ${a.per_house_day === 1 ? 'slot' : 'slots'} a day here.`);
    throw new HttpError(409, 'slot_full', 'That slot was just taken. Pick another.');
  }
  const managers = (await env.DB.prepare("SELECT DISTINCT u.id FROM estate_staff s JOIN users u ON (u.email = s.identifier OR u.phone = s.identifier) WHERE s.estate_id = ?1 AND s.role = 'manager' AND s.status = 'active'").bind(a.estate_id).all()).results.map((x) => x.id);
  await tell(env, ctx, managers, { area: 'console', topic: 'residence', kind: 'booking.new', title: `${a.name} booked by ${place.label}`, body: whenText(startsAt, a.tz_offset_min), url: '/manager/#services', tag: 'booking:' + id, silent: true });
  return json({ booking: { id, amenity: a.name, house: place.label, starts_at: startsAt, ends_at: slot.ends_at } }, 201);
}

// POST /api/residence/bookings/:id/cancel  (resident): anyone in the house can cancel before it starts
export async function cancelMine({ request, env, user, params }) {
  residenceOnly(request, env);
  const bk = await env.DB.prepare(
    `SELECT b.id FROM amenity_bookings b WHERE b.id = ?1 AND b.status = 'booked' AND b.starts_at > ?3 AND b.unit_id IN (SELECT unit_id FROM estate_residents WHERE status = 'active' AND identifier IN (SELECT value FROM json_each(?2)))`
  ).bind(String(params.id).slice(0, 40), ids(user), nowSec()).first();
  if (!bk) throw new HttpError(404, 'not_found', 'That booking cannot be cancelled. It may have started already.');
  await env.DB.prepare("UPDATE amenity_bookings SET status = 'cancelled', cancelled_at = ?2 WHERE id = ?1").bind(bk.id, nowSec()).run();
  return json({ ok: true });
}

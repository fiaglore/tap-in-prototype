// Tap In Residence: resident reports. A resident tells the manager about a problem in the estate; the manager moves it along
// (open, in progress, resolved) and can leave a note. Each side is told when the other acts.
import { HttpError, cleanText, newId, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { take } from '../lib/limits.js';
import { tell, userIdByIdentifier } from '../lib/inbox.js';
import { myIdentifiers } from '../lib/residence.js';
import { managedEstate, residenceOnly } from './residence.js';

export const REPORT_KEEP_DAYS = 365;
export const CATEGORIES = { security: 'Security', power: 'Power', water: 'Water', roads: 'Roads and drainage', waste: 'Waste', noise: 'Noise and nuisance', other: 'Something else' };
const STATUSES = ['open', 'in_progress', 'resolved'];
const STATUS_TEXT = { open: 'Received', in_progress: 'Being handled', resolved: 'Resolved' };
const MAX_OPEN_PER_RESIDENT = 20;
const ids = (user) => JSON.stringify(myIdentifiers(user));

const out = (r) => ({ id: r.id, estate_id: r.estate_id, estate: r.estate_name, house: r.unit_label, reporter: r.reporter, category: r.category, category_label: CATEGORIES[r.category] || r.category,
  title: r.title, details: r.details, urgent: !!r.urgent, status: r.status, status_label: STATUS_TEXT[r.status], note: r.manager_note, created_at: r.created_at, updated_at: r.updated_at, resolved_at: r.resolved_at });

// The resident's place in an estate (their house), or null.
async function placeOf(env, user, estateId) {
  return env.DB.prepare(
    `SELECT r.unit_id, r.name, u.label, e.id AS estate_id, e.name AS estate_name FROM estate_residents r JOIN estate_units u ON u.id = r.unit_id JOIN estates e ON e.id = r.estate_id
     WHERE r.status = 'active' AND r.identifier IN (SELECT value FROM json_each(?1)) AND (?2 IS NULL OR r.estate_id = ?2) ORDER BY r.created_at LIMIT 1`
  ).bind(ids(user), estateId ? String(estateId).slice(0, 40) : null).first();
}
async function managerIds(env, estateId) {
  const m = (await env.DB.prepare("SELECT identifier FROM estate_staff WHERE estate_id = ?1 AND role = 'manager' AND status = 'active'").bind(estateId).all()).results;
  return (await Promise.all(m.map((x) => userIdByIdentifier(env, x.identifier)))).filter(Boolean);
}

// POST /api/residence/reports { estate_id?, category, title, details?, urgent? }  (resident)
export async function create({ request, env, user, ctx }) {
  residenceOnly(request, env);
  const b = await readJson(request);
  const place = await placeOf(env, user, b.estate_id);
  if (!place) throw new HttpError(404, 'not_a_resident', 'You are not a resident of an estate yet.');
  if (!CATEGORIES[b.category]) throw new HttpError(400, 'invalid_category', 'Choose what the report is about.');
  const title = cleanText(b.title, 'title', { min: 3, max: 100 });
  const details = cleanText(b.details, 'details', { optional: true, max: 1000 });
  if (!(await take(env.DB, 'res:report:' + user.id, 10, 86400))) throw new HttpError(429, 'rate_limited', 'You have sent a lot of reports today. Try again tomorrow, or message the gate.');
  const open = (await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_reports WHERE user_id = ?1 AND estate_id = ?2 AND status != 'resolved'").bind(user.id, place.estate_id).first()).n;
  if (open >= MAX_OPEN_PER_RESIDENT) throw new HttpError(409, 'too_many_open', 'You already have many open reports. Wait for some to be resolved.');
  const id = newId(10), now = nowSec(), urgent = b.urgent ? 1 : 0;
  const reporter = place.name || user.name || null;
  await env.DB.prepare('INSERT INTO estate_reports (id, estate_id, unit_id, unit_label, user_id, reporter, category, title, details, urgent, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)')
    .bind(id, place.estate_id, place.unit_id, place.label, user.id, reporter, b.category, title, details, urgent, now).run();
  await tell(env, ctx, await managerIds(env, place.estate_id), { area: 'console', topic: 'residence', kind: 'report.new', title: `${urgent ? 'Urgent report' : 'New report'} from ${place.label}: ${title}`.slice(0, 120),
    body: `${CATEGORIES[b.category]}${details ? '. ' + details.slice(0, 160) : ''}`, url: '/manager/#reports', tag: 'report:' + id });
  return json({ report: out({ id, estate_id: place.estate_id, estate_name: place.estate_name, unit_label: place.label, reporter, category: b.category, title, details, urgent, status: 'open', created_at: now, updated_at: now }) }, 201);
}

// GET /api/residence/reports  (resident): my reports, newest first
export async function mine({ request, env, user }) {
  residenceOnly(request, env);
  const rows = (await env.DB.prepare('SELECT r.*, e.name AS estate_name FROM estate_reports r JOIN estates e ON e.id = r.estate_id WHERE r.user_id = ?1 ORDER BY (r.status = \'resolved\'), r.created_at DESC LIMIT 100').bind(user.id).all()).results;
  return json({ reports: rows.map(out), categories: CATEGORIES });
}

// GET /api/residence/estates/:id/reports?status=  (manager)
export async function list({ request, env, user, params, url }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const status = url.searchParams.get('status');
  const rows = (await env.DB.prepare(
    `SELECT r.*, ?2 AS estate_name FROM estate_reports r WHERE r.estate_id = ?1 AND (?3 IS NULL OR r.status = ?3)
     ORDER BY (r.status = 'resolved'), r.urgent DESC, r.created_at DESC LIMIT 300`
  ).bind(e.id, e.name, STATUSES.includes(status) ? status : null).all()).results;
  const c = (await env.DB.prepare('SELECT status, COUNT(*) AS n FROM estate_reports WHERE estate_id = ?1 GROUP BY status').bind(e.id).all()).results;
  const counts = { open: 0, in_progress: 0, resolved: 0 };
  for (const r of c) counts[r.status] = r.n;
  return json({ reports: rows.map(out), counts, categories: CATEGORIES });
}

// POST /api/residence/estates/:id/reports/:rid { status?, note? }  (manager)
export async function update({ request, env, user, params, ctx }) {
  residenceOnly(request, env);
  const e = await managedEstate(env, user, params.id);
  const r = await env.DB.prepare('SELECT * FROM estate_reports WHERE id = ?1 AND estate_id = ?2').bind(String(params.rid).slice(0, 40), e.id).first();
  if (!r) throw new HttpError(404, 'not_found', 'Report not found.');
  const b = await readJson(request);
  const status = b.status === undefined ? r.status : b.status;
  if (!STATUSES.includes(status)) throw new HttpError(400, 'invalid_status', 'Choose open, in progress or resolved.');
  const note = b.note === undefined ? r.manager_note : cleanText(b.note, 'note', { optional: true, max: 500 });
  const now = nowSec();
  await env.DB.prepare('UPDATE estate_reports SET status = ?3, manager_note = ?4, updated_at = ?5, resolved_at = ?6 WHERE id = ?1 AND estate_id = ?2')
    .bind(r.id, e.id, status, note, now, status === 'resolved' ? (r.resolved_at || now) : null).run();
  if (r.user_id && (status !== r.status || note !== r.manager_note)) {
    await tell(env, ctx, [r.user_id], { area: 'app', topic: 'residence', kind: 'report.update', title: `${STATUS_TEXT[status]}: ${r.title}`.slice(0, 120), body: note || (status === 'resolved' ? 'Your estate manager marked this as resolved.' : null), url: '/resident/#reports', tag: 'report:' + r.id + ':' + status, dedupe_secs: 60 });
  }
  return json({ report: out({ ...r, estate_name: e.name, status, manager_note: note, updated_at: now, resolved_at: status === 'resolved' ? (r.resolved_at || now) : null }) });
}

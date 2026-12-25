// Waiting list for sold-out ticket types, and the "add to calendar" file for an event.
import { HttpError, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { ownedEvent } from './events.js';
import { salesState } from './public.js';

async function saleEvent(env, id) {
  const ev = await env.DB.prepare('SELECT id, name, venue, city, starts_at, sales_start, sales_end FROM events WHERE id = ?1 AND kind = \'event\'').bind(String(id).slice(0, 40)).first();
  if (!ev) throw new HttpError(404, 'not_found', 'Event not found.');
  return ev;
}

// GET /api/public/events/:id/waitlist  (signed in): the ticket types this person is waiting for
export async function mine({ env, user, params }) {
  const ev = await saleEvent(env, params.id);
  const rows = (await env.DB.prepare('SELECT tier_id FROM waitlist WHERE event_id = ?1 AND user_id = ?2').bind(ev.id, user.id).all()).results;
  return json({ tier_ids: rows.map((r) => r.tier_id) });
}

// POST /api/public/events/:id/waitlist { tier_id }   join, only while that type is sold out
export async function join({ request, env, user, params }) {
  const ev = await saleEvent(env, params.id);
  const b = await readJson(request);
  if (salesState(ev, nowSec()) === 'closed') throw new HttpError(409, 'sales_closed', 'Ticket sales for this event have closed.');
  const t = await env.DB.prepare('SELECT id, name, capacity, (SELECT COUNT(*) FROM invites i WHERE i.tier_id = tiers.id AND i.status != \'revoked\') AS issued FROM tiers WHERE id = ?1 AND event_id = ?2').bind(String(b.tier_id || '').slice(0, 40), ev.id).first();
  if (!t) throw new HttpError(400, 'invalid_tier', 'Choose a ticket type.');
  if (t.capacity === null || t.issued < t.capacity) throw new HttpError(409, 'not_sold_out', `"${t.name}" still has tickets. You can buy one now.`);
  await env.DB.prepare('INSERT OR IGNORE INTO waitlist (event_id, tier_id, user_id, created_at) VALUES (?1, ?2, ?3, ?4)').bind(ev.id, t.id, user.id, nowSec()).run();
  return json({ ok: true, waiting: true }, 201);
}

// DELETE /api/public/events/:id/waitlist { tier_id }   leave
export async function leave({ request, env, user, params }) {
  const ev = await saleEvent(env, params.id);
  let b = {}; try { b = await request.json(); } catch { /* tier_id may come in the query */ }
  const tier = String(b.tier_id || new URL(request.url).searchParams.get('tier_id') || '').slice(0, 40);
  await env.DB.prepare('DELETE FROM waitlist WHERE event_id = ?1 AND tier_id = ?2 AND user_id = ?3').bind(ev.id, tier, user.id).run();
  return json({ ok: true });
}

// GET /api/events/:id/waitlist  (owner): how many people are waiting for each ticket type
export async function summary({ env, user, params }) {
  const ev = await ownedEvent(env, user, params.id);
  const rows = (await env.DB.prepare(
    `SELECT t.id, t.name, COUNT(w.user_id) AS waiting, SUM(CASE WHEN w.notified_at IS NOT NULL THEN 1 ELSE 0 END) AS told
     FROM tiers t LEFT JOIN waitlist w ON w.tier_id = t.id WHERE t.event_id = ?1 GROUP BY t.id ORDER BY t.sort, t.name`
  ).bind(ev.id).all()).results;
  return json({ tiers: rows.map((r) => ({ id: r.id, name: r.name, waiting: r.waiting, told: r.told || 0 })), total: rows.reduce((n, r) => n + r.waiting, 0) });
}

// GET /api/public/events/:id/calendar.ics: a calendar file the phone offers to add. No end time is stored, so it is three hours long.
const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const stamp = (sec) => new Date(sec * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
const fold = (line) => { const out = []; let s = line; while (s.length > 74) { out.push(s.slice(0, 74)); s = ' ' + s.slice(74); } out.push(s); return out.join('\r\n'); };
export async function calendar({ env, request, params }) {
  const ev = await saleEvent(env, params.id);
  if (!ev.starts_at) throw new HttpError(404, 'no_date', 'This event does not have a date yet.');
  const origin = new URL(request.url).origin;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tap In//Events//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${ev.id}@tap-in`, `DTSTAMP:${stamp(nowSec())}`, `DTSTART:${stamp(ev.starts_at)}`, `DTEND:${stamp(ev.starts_at + 3 * 3600)}`,
    `SUMMARY:${esc(ev.name)}`, [ev.venue, ev.city].filter(Boolean).length ? `LOCATION:${esc([ev.venue, ev.city].filter(Boolean).join(', '))}` : null,
    `URL:${origin}/e/?id=${ev.id}`, `DESCRIPTION:${esc('Your pass is in the Tap In app.')}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(ev.name)} starts in 2 hours`, 'TRIGGER:-PT2H', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean);
  return new Response(lines.map(fold).join('\r\n') + '\r\n', { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="tap-in-event.ics"', 'Cache-Control': 'public, max-age=300' } });
}

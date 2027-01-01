// Post-event feedback. Attendees (scanned in) rate the event; the organiser sees averages, themes and comments, never names.
import { HttpError, cleanText, newId, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { accessibleEvent } from './events.js';

export const TAGS = { organisation: 'Well organised', venue: 'Great venue', queues: 'Long queues', entry: 'Smooth entry', sound: 'Sound and show', value: 'Good value', food: 'Food and drinks', safety: 'Felt safe' };
const NEGATIVE = new Set(['queues']);

// Did this user come to this event? (a granted scan on one of their passes)
async function attended(env, userId, eventId) {
  return env.DB.prepare("SELECT p.tier_id FROM passes p WHERE p.event_id = ?1 AND p.user_id = ?2 AND EXISTS (SELECT 1 FROM scans s WHERE s.pass_id = p.id AND s.result = 'granted') LIMIT 1").bind(eventId, userId).first();
}
const started = (ev, now) => ev.starts_at && ev.starts_at < now;

// GET /api/events/:id/my-feedback  (signed in): what to show on the feedback page
export async function mine({ env, user, params }) {
  const ev = await env.DB.prepare("SELECT id, name, kind, starts_at, venue, city, feedback_off FROM events WHERE id = ?1 AND kind = 'event'").bind(String(params.id).slice(0, 40)).first();
  if (!ev) throw new HttpError(404, 'not_found', 'Event not found.');
  const came = await attended(env, user.id, ev.id);
  const given = await env.DB.prepare('SELECT rating, tags, comment FROM event_feedback WHERE event_id = ?1 AND user_id = ?2').bind(ev.id, user.id).first();
  return json({ event: { id: ev.id, name: ev.name, venue: ev.venue, city: ev.city, starts_at: ev.starts_at }, can_rate: !!came && !ev.feedback_off && started(ev, nowSec()), attended: !!came, tags: TAGS,
    given: given ? { rating: given.rating, tags: given.tags ? given.tags.split(',') : [], comment: given.comment } : null });
}

// POST /api/events/:id/feedback { rating, tags?, comment? }  (signed in, attended): one answer, which can be changed
export async function give({ request, env, user, params }) {
  const ev = await env.DB.prepare("SELECT id, starts_at, feedback_off FROM events WHERE id = ?1 AND kind = 'event'").bind(String(params.id).slice(0, 40)).first();
  if (!ev) throw new HttpError(404, 'not_found', 'Event not found.');
  const came = await attended(env, user.id, ev.id);
  if (!came) throw new HttpError(403, 'not_attended', 'Feedback is for people who came to the event.');
  if (ev.feedback_off) throw new HttpError(403, 'feedback_off', 'The organiser is not collecting feedback for this event.');
  if (!started(ev, nowSec())) throw new HttpError(409, 'too_early', 'Feedback opens once the event has started.');
  const b = await readJson(request);
  const rating = Number(b.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'invalid_rating', 'Choose a rating from 1 to 5.');
  const tags = [...new Set((Array.isArray(b.tags) ? b.tags : []).map(String).filter((t) => TAGS[t]))].slice(0, 8);
  const comment = cleanText(b.comment, 'comment', { optional: true, max: 600 });
  await env.DB.prepare(
    `INSERT INTO event_feedback (id, event_id, user_id, tier_id, rating, tags, comment, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
     ON CONFLICT (event_id, user_id) DO UPDATE SET rating = excluded.rating, tags = excluded.tags, comment = excluded.comment, created_at = excluded.created_at`
  ).bind(newId(12), ev.id, user.id, came.tier_id, rating, tags.join(',') || null, comment, nowSec()).run();
  return json({ ok: true }, 201);
}

// GET /api/events/:id/feedback  (owner or team): the results, with no names
export async function results({ env, user, params }) {
  const ev = await accessibleEvent(env, user, params.id, ['viewer']);
  if (ev.kind !== 'event') throw new HttpError(400, 'not_an_event', 'Feedback is for events.');
  const fb = (await env.DB.prepare('SELECT f.rating, f.tags, f.comment, f.created_at, t.name AS tier FROM event_feedback f LEFT JOIN tiers t ON t.id = f.tier_id WHERE f.event_id = ?1 ORDER BY f.created_at DESC LIMIT 2000').bind(ev.id).all()).results;
  const att = (await env.DB.prepare("SELECT COUNT(DISTINCT p.user_id) AS n FROM passes p WHERE p.event_id = ?1 AND EXISTS (SELECT 1 FROM scans s WHERE s.pass_id = p.id AND s.result = 'granted')").bind(ev.id).first()).n;
  const off = (await env.DB.prepare('SELECT feedback_off FROM events WHERE id = ?1').bind(ev.id).first()).feedback_off;
  const dist = [0, 0, 0, 0, 0]; const tagN = {}; const tierAgg = {};
  for (const f of fb) {
    dist[f.rating - 1]++;
    for (const t of (f.tags || '').split(',').filter(Boolean)) tagN[t] = (tagN[t] || 0) + 1;
    const k = f.tier || 'Other'; (tierAgg[k] ||= { sum: 0, n: 0 }); tierAgg[k].sum += f.rating; tierAgg[k].n++;
  }
  const n = fb.length;
  const avg = n ? Math.round((fb.reduce((a, f) => a + f.rating, 0) / n) * 10) / 10 : null;
  const promoters = dist[4], detractors = dist[0] + dist[1] + dist[2];
  return json({
    on: !off, attended: att, count: n, response_rate: att ? Math.round((n / att) * 100) : null, average: avg, distribution: dist,
    happy_pct: n ? Math.round((promoters / n) * 100) : null, unhappy_pct: n ? Math.round((detractors / n) * 100) : null,
    tags: Object.entries(tagN).sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, label: TAGS[key], count, negative: NEGATIVE.has(key) })),
    tiers: Object.entries(tierAgg).map(([name, v]) => ({ name, count: v.n, average: Math.round((v.sum / v.n) * 10) / 10 })).sort((a, b) => b.count - a.count),
    comments: fb.filter((f) => f.comment).slice(0, 100).map((f) => ({ rating: f.rating, text: f.comment, at: f.created_at, group: f.tier }))
  });
}

// PATCH /api/events/:id/feedback { on }  (owner): turn the ask on or off
export async function setting({ request, env, user, params }) {
  const ev = await accessibleEvent(env, user, params.id, []);
  if (ev.role !== 'owner') throw new HttpError(404, 'not_found', 'Not found.');
  const b = await readJson(request);
  if (typeof b.on !== 'boolean') throw new HttpError(400, 'invalid_on', 'on must be true or false.');
  await env.DB.prepare('UPDATE events SET feedback_off = ?2 WHERE id = ?1').bind(ev.id, b.on ? 0 : 1).run();
  return json({ on: b.on });
}

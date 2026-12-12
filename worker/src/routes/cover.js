// An event's cover picture. The organiser sets or removes it; anyone can see it for an event that is listed publicly.

import { HttpError, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { checkCover } from '../lib/photo.js';
import { take } from '../lib/limits.js';
import { ownedEvent } from './events.js';

// PUT /api/events/:id/cover  { image }   (a JPEG as a data URL or bare base64)
export async function putCover({ request, env, user, params }) {
  const ev = await ownedEvent(env, user, params.id);
  if (ev.kind !== 'event') throw new HttpError(400, 'not_an_event', 'Only events have a cover picture.');
  const body = await readJson(request, 400_000);
  const p = checkCover(body.image);
  if (!(await take(env.DB, 'cover:' + user.id, 30, 86400))) throw new HttpError(429, 'rate_limited', 'You have changed cover pictures a lot today. Try again tomorrow.');
  const at = nowSec();
  await env.DB.prepare(
    `INSERT INTO event_covers (event_id, jpeg_b64, bytes, updated_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT (event_id) DO UPDATE SET jpeg_b64 = ?2, bytes = ?3, updated_at = ?4`
  ).bind(ev.id, p.b64, p.bytes, at).run();
  return json({ ok: true, updated_at: at });
}

// DELETE /api/events/:id/cover
export async function deleteCover({ env, user, params }) {
  const ev = await ownedEvent(env, user, params.id);
  await env.DB.prepare('DELETE FROM event_covers WHERE event_id = ?1').bind(ev.id).run();
  return json({ ok: true });
}

// GET /api/public/events/:id/cover   the picture itself (image/jpeg). Only for events listed on the public Play page.
export async function getCover({ env, params }) {
  const row = await env.DB.prepare(
    `SELECT c.jpeg_b64, c.updated_at FROM event_covers c JOIN events e ON e.id = c.event_id
     WHERE c.event_id = ?1 AND e.kind = 'event' AND e.listed = 1`
  ).bind(String(params.id).slice(0, 40)).first();
  if (!row) throw new HttpError(404, 'not_found', 'No picture.');
  const bin = atob(row.jpeg_b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=3600', ETag: '"c' + row.updated_at + '"', 'X-Content-Type-Options': 'nosniff' } });
}

// Buying protection for an event: require a verified phone number, and see buyers who paid with the same card.
import { HttpError } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { smsConfigured, isDemo } from '../lib/otp-delivery.js';
import { accessibleEvent } from './events.js';

// Called before tickets are taken (paid or free): refuses if the event needs a verified phone and this account has none.
export async function assertPhoneIfRequired(env, userId, eventId) {
  const r = await env.DB.prepare('SELECT e.require_phone, u.phone FROM events e, users u WHERE e.id = ?1 AND u.id = ?2').bind(eventId, userId).first();
  if (r && r.require_phone && !r.phone) throw new HttpError(403, 'phone_required', 'This event needs a verified phone number to get tickets. Add yours to continue.');
}

// GET /api/events/:id/buying-rules  (owner or team)
export async function get({ env, user, params }) {
  const ev = await accessibleEvent(env, user, params.id, ['viewer']);
  const r = await env.DB.prepare('SELECT require_phone FROM events WHERE id = ?1').bind(ev.id).first();
  // People who paid with the same card from different accounts, grouped by card. Names are shown because the organiser needs to act on them.
  const rows = (await env.DB.prepare(
    `SELECT o.card_fp, o.id AS order_id, o.qty, o.refunded_qty, o.status, o.created_at, u.name, u.email, u.phone
     FROM orders o JOIN users u ON u.id = o.user_id
     WHERE o.event_id = ?1 AND o.card_fp IS NOT NULL AND o.status IN ('paid', 'fulfilled')
       AND o.card_fp IN (SELECT card_fp FROM orders WHERE event_id = ?1 AND card_fp IS NOT NULL AND status IN ('paid', 'fulfilled') GROUP BY card_fp HAVING COUNT(DISTINCT user_id) > 1)
     ORDER BY o.card_fp, o.created_at LIMIT 300`
  ).bind(ev.id).all()).results;
  const groups = new Map();
  for (const x of rows) {
    if (!groups.has(x.card_fp)) groups.set(x.card_fp, { orders: [], tickets: 0 });
    const g = groups.get(x.card_fp);
    g.orders.push({ order_id: x.order_id, buyer: x.name || x.email || x.phone || 'Unnamed', contact: x.email || x.phone, qty: x.qty - x.refunded_qty, status: x.status, at: x.created_at });
    g.tickets += x.qty - x.refunded_qty;
  }
  return json({ require_phone: !!r.require_phone, sms_ready: smsConfigured(env) || isDemo(env), shared_cards: [...groups.values()].map((g, i) => ({ n: i + 1, accounts: new Set(g.orders.map((o) => o.contact)).size, tickets: g.tickets, orders: g.orders })) });
}

// PATCH /api/events/:id/buying-rules { require_phone }  (owner)
export async function patch({ request, env, user, params }) {
  const ev = await accessibleEvent(env, user, params.id, []);
  if (ev.role !== 'owner') throw new HttpError(404, 'not_found', 'Not found.');
  const b = await readJson(request);
  if (typeof b.require_phone !== 'boolean') throw new HttpError(400, 'invalid_require_phone', 'require_phone must be true or false.');
  if (b.require_phone && !(smsConfigured(env) || isDemo(env))) throw new HttpError(409, 'sms_not_set_up', 'Text messages are not set up on Tap In yet, so people cannot verify a phone number. This unlocks once they are.');
  await env.DB.prepare('UPDATE events SET require_phone = ?2 WHERE id = ?1').bind(ev.id, b.require_phone ? 1 : 0).run();
  return json({ require_phone: b.require_phone });
}

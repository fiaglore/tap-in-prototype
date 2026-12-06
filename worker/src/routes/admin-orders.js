// The support console's view of ticket orders and payments: find an order, see what the buyer paid and where it stands, spot the ones that
// need a person (waiting for review, refund owed, a dispute, paid but not fulfilled). READ ONLY on purpose: money moves only through the
// existing provider-confirmed paths (organiser refunds, the payment webhook). Behind requireStaff and the tier rules: reading needs the
// 'orders' capability (owners, finance, customer care, auditors). Nothing here shows a card number, a provider secret or a webhook body.

import { HttpError, nowSec } from '../lib/util.js';
import { json } from '../lib/http.js';
import { audit } from '../lib/staff.js';
import { paymentsOff } from '../lib/money.js';

const likeOf = (q) => '%' + q.toLowerCase().replace(/[\\%_]/g, '\\$&') + '%';
const isDeleted = (e) => !!e && e.endsWith('@deleted.invalid');
export const STUCK_PAID_SEC = 900;           // paid for 15 minutes and still not fulfilled
const ATTENTION = "(o.status IN ('review', 'refund_due', 'refunding') OR o.dispute_status = 'open' OR (o.status = 'paid' AND o.paid_at < ?1))";

const why = (o, now) => {
  if (o.dispute_status === 'open') return 'The buyer disputed this payment (chargeback open).';
  if (o.status === 'review') return 'Held for review: the payment and the stock did not line up.';
  if (o.status === 'refund_due') return 'A refund is owed and has not been started.';
  if (o.status === 'refunding') return 'A refund is in progress.';
  if (o.status === 'paid' && o.paid_at && o.paid_at < now - STUCK_PAID_SEC) return 'Paid but tickets were not issued yet.';
  return null;
};
const row = (o, now) => ({
  id: o.id, status: o.status, dispute: o.dispute_status || null, total_kobo: o.total_kobo, qty: o.qty, created_at: o.created_at, paid_at: o.paid_at,
  event: { id: o.event_id, name: o.event_name }, buyer: { id: o.user_id, name: o.buyer_name || null, identifier: isDeleted(o.buyer_email) ? 'Deleted account' : (o.buyer_email || o.buyer_phone || null) },
  attention: why(o, now)
});
const SELECT = `SELECT o.id, o.status, o.dispute_status, o.total_kobo, o.qty, o.created_at, o.paid_at, o.event_id, o.user_id, e.name AS event_name, u.name AS buyer_name, u.email AS buyer_email, u.phone AS buyer_phone
                FROM orders o JOIN events e ON e.id = o.event_id JOIN users u ON u.id = o.user_id`;

// GET /api/admin/orders?q=&status=   by order id, provider reference, or the buyer's name, email or phone
export async function searchOrders({ env, url }) {
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 80);
  const status = String(url.searchParams.get('status') || '');
  if (q && q.length < 3) throw new HttpError(400, 'query_too_short', 'Type at least three characters.');
  const like = likeOf(q);
  const rows = (await env.DB.prepare(
    `${SELECT} WHERE (?1 = '' OR o.id = ?1 OR o.provider_ref = ?1 OR lower(u.email) LIKE ?2 ESCAPE '\\' OR u.phone LIKE ?2 ESCAPE '\\' OR lower(COALESCE(u.name, '')) LIKE ?2 ESCAPE '\\')
       AND (?3 = '' OR o.status = ?3) ORDER BY o.created_at DESC LIMIT 30`
  ).bind(q, like, status).all()).results;
  const now = nowSec();
  return json({ orders: rows.map((o) => row(o, now)), payments_off: paymentsOff(env) });
}

// GET /api/admin/orders/attention   the ones that need a person, oldest first
export async function attention({ env }) {
  const now = nowSec();
  const rows = (await env.DB.prepare(`${SELECT} WHERE ${ATTENTION} ORDER BY COALESCE(o.paid_at, o.created_at) ASC LIMIT 50`).bind(now - STUCK_PAID_SEC).all()).results;
  return json({ orders: rows.map((o) => row(o, now)), payments_off: paymentsOff(env) });
}

// For the overview.
export async function attentionCount(env) {
  try { return (await env.DB.prepare(`SELECT COUNT(*) AS n FROM orders o WHERE ${ATTENTION}`).bind(nowSec() - STUCK_PAID_SEC).first()).n; } catch { return 0; }
}

// GET /api/admin/orders/:id
export async function getOrder({ env, params, user: staff }) {
  const now = nowSec();
  const o = await env.DB.prepare(
    `SELECT o.*, e.name AS event_name, t.name AS tier_name, u.name AS buyer_name, u.email AS buyer_email, u.phone AS buyer_phone
     FROM orders o JOIN events e ON e.id = o.event_id JOIN tiers t ON t.id = o.tier_id JOIN users u ON u.id = o.user_id WHERE o.id = ?1`
  ).bind(String(params.id).slice(0, 60)).first();
  if (!o) throw new HttpError(404, 'order_not_found', 'No such order.');
  const ledger = (await env.DB.prepare('SELECT kind, amount_kobo, reason, created_at FROM order_ledger WHERE order_id = ?1 ORDER BY created_at, rowid').bind(o.id).all()).results;
  const events = (await env.DB.prepare('SELECT type, outcome, received_at FROM payment_events WHERE provider_ref = ?1 ORDER BY received_at').bind(o.provider_ref).all()).results;
  const passes = (await env.DB.prepare("SELECT COUNT(*) AS issued, COALESCE(SUM(status = 'active'), 0) AS active FROM passes WHERE order_id = ?1").bind(o.id).first());
  const sum = (kind) => ledger.filter((l) => l.kind === kind).reduce((a, l) => a + l.amount_kobo, 0);
  await audit(env, staff, 'order.view', { type: 'order', id: o.id });
  return json({
    order: {
      id: o.id, status: o.status, dispute: o.dispute_status || null, qty: o.qty, tier: o.tier_name, provider: o.provider, currency: o.currency,
      created_at: o.created_at, expires_at: o.expires_at, paid_at: o.paid_at, refunded_at: o.refunded_at, fee_mode: o.fee_mode,
      money: { unit_kobo: o.unit_kobo, subtotal_kobo: o.subtotal_kobo, buyer_fee_kobo: o.buyer_fee_kobo, total_kobo: o.total_kobo, commission_kobo: o.commission_kobo, processor_fee_kobo: o.processor_fee_kobo, refunded_kobo: o.refunded_kobo || 0, refunded_qty: o.refunded_qty || 0 }
    },
    event: { id: o.event_id, name: o.event_name },
    buyer: { id: o.user_id, name: o.buyer_name || null, identifier: isDeleted(o.buyer_email) ? 'Deleted account' : (o.buyer_email || o.buyer_phone || null) },
    passes: { issued: passes.issued, active: passes.active },
    ledger: ledger.map((l) => ({ kind: l.kind, amount_kobo: l.amount_kobo, reason: l.reason, at: l.created_at })),
    books_add_up: ledger.length ? sum('gross') === sum('organiser_payable') + sum('commission') : null,
    payment_events: events.map((e) => ({ type: e.type, outcome: e.outcome, at: e.received_at })),
    attention: why(o, now), payments_off: paymentsOff(env)
  });
}

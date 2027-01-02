// Ticket resale (Events). The price can never be above what the ticket cost. Money goes through the normal checkout; only a
// verified payment moves the ticket. The seller's ticket stays theirs (and is locked from transfer) until then.
import { HttpError, newId, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { hashInvite, inviteHint, makeInviteCode, tierCode } from '../lib/codes.js';
import { checkoutMode, getProvider } from '../lib/payments/provider.js';
import { priceOrder } from '../lib/fees.js';
import { tell } from '../lib/inbox.js';
import * as limits from '../lib/limits.js';
import { salesState } from './public.js';
import { verifyTurnstile } from '../lib/turnstile.js';
import { assertPhoneIfRequired } from './buying-rules.js';
import { audit } from '../lib/staff.js';

const HOLD_SEC = 30 * 60;
const CLOSE_BEFORE = 60 * 60; // no resale in the last hour before the event
const naira = (k) => '\u20A6' + (k / 100).toLocaleString('en-NG', { minimumFractionDigits: k % 100 ? 2 : 0 });

// Why this ticket cannot be listed, or null.
async function ineligible(env, p, now) {
  if (p.kind !== 'event') return 'Only event tickets can be resold.';
  if (!p.allow_resale) return 'The organiser has not turned on resale for this event.';
  if (!p.allow_transfers) return 'The organiser has turned off ticket transfers for this event.';
  if (p.status !== 'active') return 'This ticket is no longer active.';
  if (!(p.face_kobo > 0)) return 'Free tickets cannot be resold.';
  if (p.starts_at && p.starts_at - CLOSE_BEFORE < now) return 'Resale closes one hour before the event starts.';
  const used = await env.DB.prepare(`SELECT COUNT(*) AS n FROM scans WHERE pass_id = ?1 AND result = 'granted'`).bind(p.id).first();
  if (used.n > 0) return 'This ticket has already been used.';
  return null;
}
const loadPass = (env, id, userId) => env.DB.prepare(
  `SELECT p.id, p.event_id, p.tier_id, p.status, p.order_id, e.name AS event_name, e.kind, e.allow_resale, e.allow_transfers, e.starts_at, t.name AS tier_name, t.price_kobo AS face_kobo
   FROM passes p JOIN events e ON e.id = p.event_id JOIN tiers t ON t.id = p.tier_id WHERE p.id = ?1 AND p.user_id = ?2`
).bind(String(id).slice(0, 40), userId).first();
const liveListing = (env, passId) => env.DB.prepare(`SELECT * FROM resale_listings WHERE pass_id = ?1 AND status IN ('active', 'reserved')`).bind(passId).first();

// GET /api/me/passes/:id/resale
export async function passResale({ env, user, params }) {
  const p = await loadPass(env, params.id, user.id);
  if (!p) throw new HttpError(404, 'not_found', 'Ticket not found.');
  const listing = await liveListing(env, p.id);
  const why = listing ? null : await ineligible(env, p, nowSec());
  return json({ eligible: !why, reason: why, face_kobo: p.face_kobo, listing: listing ? { id: listing.id, price_kobo: listing.price_kobo, status: listing.status } : null });
}

// POST /api/me/passes/:id/resale { price_kobo }
export async function list({ request, env, user, params }) {
  const p = await loadPass(env, params.id, user.id);
  if (!p) throw new HttpError(404, 'not_found', 'Ticket not found.');
  const why = await ineligible(env, p, nowSec());
  if (why) throw new HttpError(409, 'not_resellable', why);
  if (await limits.isFull(env.DB, 'resale:list:' + user.id, 20, 86400)) throw new HttpError(429, 'rate_limited', 'Too many listings today. Try again tomorrow.');
  const b = await readJson(request);
  const price = Number(b.price_kobo);
  if (!Number.isInteger(price) || price < 100) throw new HttpError(400, 'invalid_price', 'Enter a price of at least \u20A61.');
  if (price > p.face_kobo) throw new HttpError(400, 'price_too_high', `You cannot sell a ticket for more than it cost (${naira(p.face_kobo)}).`);
  const id = newId(10);
  try {
    await env.DB.prepare('INSERT INTO resale_listings (id, event_id, tier_id, pass_id, seller_id, price_kobo, face_kobo, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)').bind(id, p.event_id, p.tier_id, p.id, user.id, price, p.face_kobo, nowSec()).run();
  } catch { throw new HttpError(409, 'already_listed', 'This ticket is already for sale.'); }
  await limits.record(env.DB, 'resale:list:' + user.id);
  return json({ listing: { id, price_kobo: price, status: 'active' } }, 201);
}

// DELETE /api/me/resale/:id  (not while a buyer is paying for it)
export async function cancel({ env, user, params }) {
  const now = nowSec();
  const r = await env.DB.prepare(`UPDATE resale_listings SET status = 'cancelled' WHERE id = ?1 AND seller_id = ?2 AND (status = 'active' OR (status = 'reserved' AND reserved_until < ?3))`).bind(String(params.id).slice(0, 40), user.id, now).run();
  if (r.meta.changes !== 1) {
    const l = await env.DB.prepare('SELECT status FROM resale_listings WHERE id = ?1 AND seller_id = ?2').bind(String(params.id).slice(0, 40), user.id).first();
    if (!l) throw new HttpError(404, 'not_found', 'Listing not found.');
    throw new HttpError(409, l.status === 'reserved' ? 'buyer_paying' : 'not_cancellable', l.status === 'reserved' ? 'A buyer is paying for this ticket right now. Try again in a few minutes.' : 'This listing is already closed.');
  }
  return json({ ok: true });
}

// GET /api/me/resale: my listings and what I am owed
export async function mine({ env, user }) {
  const rows = (await env.DB.prepare(
    `SELECT l.id, l.price_kobo, l.status, l.created_at, l.sold_at, e.name AS event_name, e.id AS event_id, t.name AS tier, po.status AS payout
     FROM resale_listings l JOIN events e ON e.id = l.event_id JOIN tiers t ON t.id = l.tier_id LEFT JOIN resale_payouts po ON po.listing_id = l.id
     WHERE l.seller_id = ?1 ORDER BY l.created_at DESC LIMIT 50`).bind(user.id).all()).results;
  return json({ listings: rows, owed_kobo: rows.filter((r) => r.payout === 'owed').reduce((a, r) => a + r.price_kobo, 0) });
}

// GET /api/public/events/:id/resale
export async function browse({ env, params }) {
  const ev = await env.DB.prepare(`SELECT id, fee_mode, allow_resale, starts_at, sales_start, sales_end FROM events WHERE id = ?1 AND kind = 'event'`).bind(String(params.id).slice(0, 40)).first();
  if (!ev) throw new HttpError(404, 'not_found', 'Event not found.');
  if (!ev.allow_resale) return json({ enabled: false, listings: [] });
  const now = nowSec();
  const rows = (await env.DB.prepare(
    `SELECT l.id, l.price_kobo, l.face_kobo, t.name AS tier FROM resale_listings l JOIN tiers t ON t.id = l.tier_id
     WHERE l.event_id = ?1 AND (l.status = 'active' OR (l.status = 'reserved' AND l.reserved_until < ?2)) ORDER BY l.price_kobo, l.created_at LIMIT 50`
  ).bind(ev.id, now).all()).results;
  const out = [];
  for (const r of rows) {
    let q = null;
    try { q = priceOrder(env, { unitKobo: r.price_kobo, qty: 1, feeMode: 'pass' }); } catch { /* fees not configured */ }
    out.push({ id: r.id, tier: r.tier, price_kobo: r.price_kobo, face_kobo: r.face_kobo, fee_kobo: q ? q.buyer_fee_kobo : null, total_kobo: q ? q.total_kobo : null });
  }
  return json({ enabled: true, listings: out });
}

// POST /api/public/events/:id/resale/:lid/checkout
export async function checkout({ request, env, user, params }) {
  if (checkoutMode(env) === 'off' || checkoutMode(env) === 'demo') throw new HttpError(503, 'payment_not_connected', 'Online payment is not open yet.');
  const provider = getProvider(env);
  const b = await readJson(request).catch(() => ({}));
  const now = nowSec();
  const l = await env.DB.prepare(
    `SELECT l.*, e.owner_id, e.allow_resale, e.starts_at, e.kind, e.sales_end FROM resale_listings l JOIN events e ON e.id = l.event_id WHERE l.id = ?1 AND l.event_id = ?2`
  ).bind(String(params.lid).slice(0, 40), String(params.id).slice(0, 40)).first();
  if (!l || !l.allow_resale) throw new HttpError(404, 'not_found', 'That ticket is no longer for sale.');
  if (l.seller_id === user.id) throw new HttpError(400, 'own_listing', 'This is your own ticket.');
  if (l.starts_at && l.starts_at - CLOSE_BEFORE < now) throw new HttpError(409, 'resale_closed', 'Resale has closed for this event.');
  await verifyTurnstile(env, request, b.turnstile_token);
  await assertPhoneIfRequired(env, user.id, l.event_id);
  if (await limits.isFull(env.DB, 'checkout:' + user.id, 10, 3600)) throw new HttpError(429, 'rate_limited', 'Too many checkouts. Try again later.');
  let split = null;
  if (provider.splits) {
    // The seller is paid by Tap In afterwards, so the money must reach Tap In rather than split to the organiser.
    split = null;
  }
  const price = priceOrder(env, { unitKobo: l.price_kobo, qty: 1, feeMode: 'pass' });
  const id = newId(12), ref = 'TI-' + newId(16);
  // Take the listing first; only one buyer can hold it at a time.
  const hold = await env.DB.prepare(
    `UPDATE resale_listings SET status = 'reserved', reserved_order_id = ?2, reserved_until = ?3 WHERE id = ?1 AND (status = 'active' OR (status = 'reserved' AND reserved_until < ?4))`
  ).bind(l.id, id, now + HOLD_SEC, now).run();
  if (hold.meta.changes !== 1) throw new HttpError(409, 'just_sold', 'Someone else just took that ticket.');
  try {
    await env.DB.prepare(
      `INSERT INTO orders (id, event_id, tier_id, user_id, qty, unit_kobo, subtotal_kobo, commission_kobo, fee_mode, buyer_fee_kobo, total_kobo, status, provider, provider_ref, created_at, expires_at, discount_kobo, resale_listing_id)
       VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, ?7, 'pass', ?8, ?9, 'pending', ?10, ?11, ?12, ?13, 0, ?14)`
    ).bind(id, l.event_id, l.tier_id, user.id, l.price_kobo, price.subtotal_kobo, price.commission_kobo, price.buyer_fee_kobo, price.total_kobo, provider.name, ref, now, now + HOLD_SEC, l.id).run();
    await limits.record(env.DB, 'checkout:' + user.id);
    const order = await env.DB.prepare('SELECT * FROM orders WHERE id = ?1').bind(id).first();
    const init = await provider.initialize(env, { order, email: user.email || null, callbackUrl: new URL(`/e/?id=${encodeURIComponent(l.event_id)}&order=${encodeURIComponent(id)}`, request.url).toString(), split });
    return json({ order: { id, status: 'pending', total_kobo: price.total_kobo }, checkout_url: init.checkout_url }, 201);
  } catch (e) {
    await env.DB.prepare(`UPDATE orders SET status = 'failed' WHERE id = ?1 AND status = 'pending'`).bind(id).run();
    await env.DB.prepare(`UPDATE resale_listings SET status = 'active', reserved_order_id = NULL, reserved_until = NULL WHERE id = ?1 AND reserved_order_id = ?2`).bind(l.id, id).run();
    throw e;
  }
}

// Called once a resale order is paid (from ensureTickets, which holds the lock). Moves the ticket from seller to buyer, or marks the order
// for a refund if the ticket can no longer be handed over. Safe to repeat.
export async function completeResale(env, ctx, order) {
  const now = nowSec();
  const done = (status) => env.DB.prepare(`UPDATE orders SET status = ?2, fulfil_lock = NULL WHERE id = ?1 AND status = 'paid'`).bind(order.id, status).run();
  if ((await env.DB.prepare('SELECT COUNT(*) AS n FROM passes WHERE order_id = ?1').bind(order.id).first()).n) return done('fulfilled');
  const l = await env.DB.prepare('SELECT * FROM resale_listings WHERE id = ?1').bind(order.resale_listing_id).first();
  const claim = l && await env.DB.prepare(
    `UPDATE resale_listings SET status = 'sold', sold_order_id = ?2, sold_at = ?3 WHERE id = ?1 AND ((status = 'reserved' AND reserved_order_id = ?2) OR status = 'active' OR (status = 'reserved' AND reserved_until < ?3))`
  ).bind(l.id, order.id, now).run();
  const back = async (why) => { await done('refund_due'); if (l) await tell(env, ctx, [order.user_id], { area: 'app', topic: 'events', kind: 'resale.failed', event_id: order.event_id, title: 'Ticket not available', body: why + ' You will be refunded.', url: '/app/' }); };
  if (!l || claim.meta.changes !== 1) return back('That ticket was sold or taken off sale before your payment arrived.');
  const sp = await env.DB.prepare(`SELECT p.id, p.invite_id, p.expires_at, e.prefix, e.starts_at, e.name AS event_name, t.name AS tier_name FROM passes p JOIN events e ON e.id = p.event_id JOIN tiers t ON t.id = p.tier_id WHERE p.id = ?1`).bind(l.pass_id).first();
  const used = await env.DB.prepare(`SELECT COUNT(*) AS n FROM scans WHERE pass_id = ?1 AND result = 'granted'`).bind(l.pass_id).first();
  const rev = used.n === 0 ? await env.DB.prepare(`UPDATE passes SET status = 'revoked' WHERE id = ?1 AND status = 'active' AND user_id = ?2`).bind(l.pass_id, l.seller_id).run() : { meta: { changes: 0 } };
  if (rev.meta.changes !== 1) {
    await env.DB.prepare(`UPDATE resale_listings SET status = 'cancelled' WHERE id = ?1`).bind(l.id).run();
    return back('The seller can no longer hand this ticket over.');
  }
  const code = makeInviteCode({ prefix: sp.prefix, year2: String(new Date((sp.starts_at || now) * 1000).getUTCFullYear()).slice(-2), tier: tierCode(sp.tier_name) });
  const inviteId = newId(12);
  await env.DB.batch([
    env.DB.prepare(`UPDATE invites SET status = 'revoked' WHERE id = ?1`).bind(sp.invite_id),
    env.DB.prepare(`INSERT INTO invites (id, event_id, tier_id, code_hash, code_hint, label, status, claimed_by, claimed_at, order_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 'Resale', 'claimed', ?6, ?7, ?8, ?7)`)
      .bind(inviteId, order.event_id, order.tier_id, await hashInvite(env.SECRET_PEPPER, code), inviteHint(code), order.user_id, now, order.id),
    env.DB.prepare(`INSERT INTO passes (id, event_id, tier_id, user_id, invite_id, status, created_at, expires_at, order_id, order_seq) VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6, ?7, ?8, 1)`)
      .bind(newId(10), order.event_id, order.tier_id, order.user_id, inviteId, now, sp.expires_at ?? null, order.id),
    env.DB.prepare(`INSERT INTO resale_payouts (id, listing_id, order_id, seller_id, amount_kobo, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`).bind(newId(12), l.id, order.id, l.seller_id, l.price_kobo, now),
    env.DB.prepare(`UPDATE orders SET status = 'fulfilled', fulfil_lock = NULL WHERE id = ?1 AND status = 'paid'`).bind(order.id)
  ]);
  await tell(env, ctx, [l.seller_id], { area: 'app', topic: 'events', kind: 'resale.sold', event_id: order.event_id, title: 'Your ticket sold', body: `${sp.event_name}: ${naira(l.price_kobo)} is on its way to you. Your ticket no longer works.`, url: '/app/' });
}

// Staff: what sellers are owed, and marking it paid once the bank transfer is done.
export async function adminPayouts({ env, url }) {
  const status = ['owed', 'paid', 'reversed'].includes(url.searchParams.get('status')) ? url.searchParams.get('status') : 'owed';
  const rows = (await env.DB.prepare(
    `SELECT po.id, po.amount_kobo, po.status, po.created_at, po.paid_at, po.note, u.name, u.email, u.phone, e.name AS event_name
     FROM resale_payouts po JOIN users u ON u.id = po.seller_id JOIN resale_listings l ON l.id = po.listing_id JOIN events e ON e.id = l.event_id
     WHERE po.status = ?1 ORDER BY po.created_at LIMIT 200`).bind(status).all()).results;
  return json({ payouts: rows });
}
export async function adminMarkPaid({ request, env, user, params }) {
  const b = await readJson(request);
  const note = typeof b.note === 'string' ? b.note.slice(0, 200) : null;
  const r = await env.DB.prepare(`UPDATE resale_payouts SET status = 'paid', paid_at = ?2, note = ?3 WHERE id = ?1 AND status = 'owed'`).bind(String(params.id).slice(0, 40), nowSec(), note).run();
  if (r.meta.changes !== 1) throw new HttpError(404, 'not_found', 'No owed payout with that id.');
  await audit(env, user, 'resale.payout_paid', { type: 'resale_payout', id: params.id });
  return json({ ok: true });
}

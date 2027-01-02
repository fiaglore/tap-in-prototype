// Ticket resale. Run with: node test/resale.mjs
import assert from 'node:assert/strict';
import { client, makeEnv, signIn } from './harness.mjs';
import { hmacHex } from '../src/lib/util.js';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 5).join('\n       ')); } }
const SECRET = 'webhook-secret-0123456789';
const env = makeEnv({ TICKET_CHECKOUT: 'mock', PAYMENT_WEBHOOK_SECRET: SECRET, PLATFORM_COMMISSION_BPS: '500', PLATFORM_FLAT_KOBO: '10000' });
const db = env.DB.raw;
const org = await signIn(env, 'o@resale.test', '10.80.0.1', 'Org');
const anon = client(env, '10.80.0.9');
let n = 0; const fresh = (name) => signIn(env, `p${++n}@resale.test`, '10.81.0.' + (n % 250 + 1), name);
const hook = async (body) => { const raw = JSON.stringify(body); return anon.call('POST', '/api/webhooks/payments/mock', { body: raw, raw: true, headers: { 'Content-Type': 'application/json', 'x-mock-signature': await hmacHex(SECRET, raw) } }); };
const pay = async (orderId) => { const o = db.prepare('SELECT provider_ref, total_kobo FROM orders WHERE id = ?').get(orderId); return hook({ id: 'evt_' + Math.random(), type: 'charge.success', ref: o.provider_ref, amount_kobo: o.total_kobo, currency: 'NGN', processor_fee_kobo: 5000 }); };
const mk = async () => (await org.post('/api/events', { name: 'Resale Fest', zones: ['Gate'], tiers: [{ name: 'GA', zones: ['Gate'], price_kobo: 500000 }], starts_at: Math.floor(Date.now() / 1000) + 10 * 86400 })).body;
const E = await mk();
const buyTicket = async (who) => {
  const r = await who.post(`/api/public/events/${E.event.id}/checkout`, { tier_id: E.tiers[0].id }); assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal((await pay(r.body.order.id)).status, 200);
  return (await who.get('/api/me')).body.passes.find((p) => p.status === 'active');
};
const seller = await fresh('Seller'), buyer = await fresh('Buyer'), other = await fresh('Other');
let pass, listing;

await test('resale is off until the organiser turns it on; free and unused rules apply', async () => {
  pass = await buyTicket(seller);
  assert.equal((await seller.post(`/api/me/passes/${pass.id}/resale`, { price_kobo: 400000 })).body.error.code, 'not_resellable');
  assert.equal((await org.patch('/api/events/' + E.event.id, { allow_resale: true })).status, 200);
  const g = (await seller.get(`/api/me/passes/${pass.id}/resale`)).body; assert.equal(g.eligible, true); assert.equal(g.face_kobo, 500000);
});
await test('the price can never be above what the ticket cost', async () => {
  assert.equal((await seller.post(`/api/me/passes/${pass.id}/resale`, { price_kobo: 500001 })).body.error.code, 'price_too_high');
  assert.equal((await seller.post(`/api/me/passes/${pass.id}/resale`, { price_kobo: 50 })).status, 400);
  assert.equal((await buyer.post(`/api/me/passes/${pass.id}/resale`, { price_kobo: 400000 })).status, 404, 'not your ticket');
  const r = await seller.post(`/api/me/passes/${pass.id}/resale`, { price_kobo: 450000 }); assert.equal(r.status, 201); listing = r.body.listing;
  assert.equal((await seller.post(`/api/me/passes/${pass.id}/resale`, { price_kobo: 450000 })).body.error.code, 'already_listed');
});
await test('a listed ticket cannot also be transferred; listings show to everyone without the seller', async () => {
  assert.equal((await seller.post(`/api/me/passes/${pass.id}/transfer`, { to: 'x@resale.test' })).body.error.code, 'listed_for_resale');
  const b = (await anon.get(`/api/public/events/${E.event.id}/resale`)).body;
  assert.equal(b.listings.length, 1); assert.equal(b.listings[0].price_kobo, 450000); assert.ok(b.listings[0].fee_kobo > 0); assert.equal(b.listings[0].total_kobo, 450000 + b.listings[0].fee_kobo);
  assert.ok(!JSON.stringify(b).includes('Seller'));
});
let order;
await test('a buyer starts checkout; the ticket is held so nobody else can buy it; the seller cannot buy their own', async () => {
  assert.equal((await seller.post(`/api/public/events/${E.event.id}/resale/${listing.id}/checkout`, {})).body.error.code, 'own_listing');
  const r = await buyer.post(`/api/public/events/${E.event.id}/resale/${listing.id}/checkout`, {}); assert.equal(r.status, 201, JSON.stringify(r.body)); order = r.body.order;
  assert.equal((await other.post(`/api/public/events/${E.event.id}/resale/${listing.id}/checkout`, {})).body.error.code, 'just_sold');
  assert.equal((await anon.get(`/api/public/events/${E.event.id}/resale`)).body.listings.length, 0, 'held listings are hidden');
  assert.equal((await seller.del('/api/me/resale/' + listing.id)).body.error.code, 'buyer_paying');
});
await test('payment moves the ticket: seller revoked, buyer gets a working one, seller is owed the price', async () => {
  assert.equal(db.prepare('SELECT status FROM passes WHERE id = ?').get(pass.id).status, 'active', 'unchanged until paid');
  assert.equal((await pay(order.id)).status, 200);
  assert.equal(db.prepare('SELECT status FROM passes WHERE id = ?').get(pass.id).status, 'revoked');
  const mine = (await buyer.get('/api/me')).body.passes.filter((p) => p.status === 'active'); assert.equal(mine.length, 1);
  assert.equal((await seller.get('/api/me')).body.passes.filter((p) => p.status === 'active').length, 0);
  assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get(order.id).status, 'fulfilled');
  const m = (await seller.get('/api/me/resale')).body; assert.equal(m.owed_kobo, 450000); assert.equal(m.listings[0].status, 'sold');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM order_ledger WHERE order_id = ?").get(order.id).n, 0, 'not an organiser sale');
  assert.equal((await pay(order.id)).status, 200); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM passes WHERE order_id = ?').get(order.id).n, 1, 'a repeat webhook issues nothing more');
});
await test('the organiser cannot refund a resale purchase; the seller payout is recorded as owed', async () => {
  assert.equal((await org.post(`/api/events/${E.event.id}/orders/${order.id}/refund`, {})).body.error.code, 'resale_order');
  const po = db.prepare('SELECT id, status FROM resale_payouts').get(); assert.equal(po.status, 'owed');
});
await test('a seller can take a listing down; it can be listed again', async () => {
  const p2 = await buyTicket(other);
  const l = (await other.post(`/api/me/passes/${p2.id}/resale`, { price_kobo: 300000 })).body.listing;
  assert.equal((await seller.del('/api/me/resale/' + l.id)).status, 404);
  assert.equal((await other.del('/api/me/resale/' + l.id)).status, 200);
  assert.equal((await anon.get(`/api/public/events/${E.event.id}/resale`)).body.listings.length, 0);
  assert.equal((await other.post(`/api/me/passes/${p2.id}/resale`, { price_kobo: 300000 })).status, 201);
});
await test('an unpaid hold frees up after it expires', async () => {
  const lst = db.prepare("SELECT id FROM resale_listings WHERE status = 'active'").get();
  const third = await fresh('Third'); const r = await third.post(`/api/public/events/${E.event.id}/resale/${lst.id}/checkout`, {}); assert.equal(r.status, 201);
  db.prepare('UPDATE resale_listings SET reserved_until = 1 WHERE id = ?').run(lst.id);
  assert.equal((await anon.get(`/api/public/events/${E.event.id}/resale`)).body.listings.length, 1);
  const fourth = await fresh('Fourth'); assert.equal((await fourth.post(`/api/public/events/${E.event.id}/resale/${lst.id}/checkout`, {})).status, 201);
});
await test('if the ticket was used before payment arrives, the buyer is marked for a refund', async () => {
  const lst = db.prepare("SELECT id, pass_id, reserved_order_id FROM resale_listings WHERE status = 'reserved'").get();
  const sc = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'scans'").get();
  db.prepare("INSERT INTO scans (id, event_id, pass_id, zone_id, result, at) SELECT 'sc1', event_id, id, NULL, 'granted', 1 FROM passes WHERE id = ?").run(lst.pass_id);
  assert.equal((await pay(lst.reserved_order_id)).status, 200);
  assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get(lst.reserved_order_id).status, 'refund_due');
});
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

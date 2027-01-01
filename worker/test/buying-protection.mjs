// Buying protection: verified phone, shared-card flag, Turnstile. Run with: node test/buying-protection.mjs
import assert from 'node:assert/strict';
import { client, makeEnv, signIn } from './harness.mjs';
import { hmacHex } from '../src/lib/util.js';
import { verifyTurnstile } from '../src/lib/turnstile.js';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); } }
const SECRET = 'webhook-secret-0123456789';
const env = makeEnv({ TICKET_CHECKOUT: 'mock', PAYMENT_WEBHOOK_SECRET: SECRET, PLATFORM_COMMISSION_BPS: '500', PLATFORM_FLAT_KOBO: '10000' });
const db = env.DB.raw;
let ipN = 1; const freshIp = () => '10.181.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const org = await signIn(env, 'org@bp.test', freshIp(), 'Organiser');
const anon = client(env, freshIp());
const ev = (await org.post('/api/events', { name: 'Big Night', zones: ['Gate'], tiers: [{ name: 'GA', zones: ['Gate'], price_kobo: 500000, max_per_buyer: 2 }] })).body;
const id = ev.event.id, tier = ev.tiers[0];
const pay = async (buyer, card) => {
  const r = await buyer.post(`/api/public/events/${id}/checkout`, { tier_id: tier.id, qty: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const row = db.prepare('SELECT provider_ref, total_kobo FROM orders WHERE id = ?').get(r.body.order.id);
  const raw = JSON.stringify({ id: 'e' + Math.random(), type: 'charge.success', ref: row.provider_ref, amount_kobo: row.total_kobo, currency: 'NGN', processor_fee_kobo: 0, card_sig: card });
  return anon.call('POST', '/api/webhooks/payments/mock', { body: raw, raw: true, headers: { 'Content-Type': 'application/json', 'x-mock-signature': await hmacHex(SECRET, raw) } });
};

console.log('\nShared card');
const a = await signIn(env, 'a@bp.test', freshIp(), 'Ann'), b = await signIn(env, 'b@bp.test', freshIp(), 'Ben'), c = await signIn(env, 'c@bp.test', freshIp(), 'Cy');
await test('different accounts paying with one card are listed and the organiser is told once', async () => {
  await pay(a, 'SIG_SAME'); await pay(c, 'SIG_OTHER');
  assert.equal((await org.get(`/api/events/${id}/buying-rules`)).body.shared_cards.length, 0, 'one account per card is normal');
  await pay(b, 'SIG_SAME');
  const r = (await org.get(`/api/events/${id}/buying-rules`)).body;
  assert.equal(r.shared_cards.length, 1); assert.equal(r.shared_cards[0].accounts, 2); assert.equal(r.shared_cards[0].tickets, 2);
  assert.deepEqual(r.shared_cards[0].orders.map((o) => o.buyer).sort(), ['Ann', 'Ben']);
  const stored = db.prepare('SELECT card_fp FROM orders WHERE card_fp IS NOT NULL').all();
  assert.ok(stored.every((x) => !x.card_fp.includes('SIG_')), 'only a keyed hash is stored');
  await org.post('/api/auth/console/link', {});
  const bell = (await org.get('/api/me/notifications', { headers: { 'X-Tap-In-Area': 'console', 'X-Tap-In-Product': 'business' } })).body.notifications.filter((n) => n.kind === 'orders.shared_card');
  assert.equal(bell.length, 1, 'told once for this card');
  assert.equal((await a.get(`/api/events/${id}/buying-rules`)).status, 404, 'buyers cannot see it');
});
await test('the same account paying twice with one card is not a flag', async () => {
  const d = await signIn(env, 'd@bp.test', freshIp(), 'Dee');
  await pay(d, 'SIG_D'); await pay(d, 'SIG_D');
  assert.equal((await org.get(`/api/events/${id}/buying-rules`)).body.shared_cards.length, 1, 'still only the Ann and Ben card');
});

console.log('\nVerified phone');
const demoEnv = makeEnv({ TICKET_CHECKOUT: 'mock', PAYMENT_WEBHOOK_SECRET: SECRET, PLATFORM_COMMISSION_BPS: '500', PLATFORM_FLAT_KOBO: '10000' });
await test('turning it on is refused while text messages are not set up', async () => {
  const liveEnv = makeEnv();
  const o = await signIn(liveEnv, 'o2@bp.test', freshIp(), 'Org2');
  liveEnv.OTP_MODE = 'live'; // text messages are not set up
  const mk = await o.post('/api/events', { name: 'Small Event', zones: ['G'], tiers: [{ name: 'GA', zones: ['G'], price_kobo: 0 }] }); assert.equal(mk.status, 201, JSON.stringify(mk.body)); const e = mk.body;
  const r = await o.patch(`/api/events/${e.event.id}/buying-rules`, { require_phone: true });
  assert.equal(r.status, 409); assert.equal(r.body.error.code, 'sms_not_set_up');
});
await test('with it on, an account with no phone is stopped, verifies one, then can buy; a number belongs to one account', async () => {
  assert.equal((await org.patch(`/api/events/${id}/buying-rules`, { require_phone: 'yes' })).status, 400);
  assert.equal((await org.patch(`/api/events/${id}/buying-rules`, { require_phone: true })).status, 200);
  const e = await signIn(env, 'e@bp.test', freshIp(), 'Eve');
  const blocked = await e.post(`/api/public/events/${id}/checkout`, { tier_id: tier.id, qty: 1 });
  assert.equal(blocked.status, 403); assert.equal(blocked.body.error.code, 'phone_required');
  assert.equal((await e.post('/api/me/phone/request', { phone: 'nope' })).status, 400);
  const rq = await e.post('/api/me/phone/request', { phone: '08031234567' });
  assert.equal(rq.status, 200, JSON.stringify(rq.body));
  assert.equal((await e.post('/api/me/phone/verify', { phone: '08031234567', code: '000000' })).status, 400);
  const ok = await e.post('/api/me/phone/verify', { phone: '08031234567', code: rq.body.dev_code });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await e.post(`/api/public/events/${id}/checkout`, { tier_id: tier.id, qty: 1 })).status, 201);
  const f = await signIn(env, 'f@bp.test', freshIp(), 'Fay');
  const dup = await f.post('/api/me/phone/request', { phone: '08031234567' });
  assert.equal(dup.status, 409); assert.equal(dup.body.error.code, 'phone_in_use');
  assert.equal((await e.post('/api/me/phone/request', { phone: '08039999999' })).status, 409, 'already has a phone');
  assert.equal((await org.patch(`/api/events/${id}/buying-rules`, { require_phone: false })).status, 200);
  assert.equal((await f.post(`/api/public/events/${id}/checkout`, { tier_id: tier.id, qty: 1 })).status, 201, 'off again');
  assert.equal((await f.patch(`/api/events/${id}/buying-rules`, { require_phone: true })).status, 404, 'only the owner sets it');
});

console.log('\nTurnstile');
const fetchReal = globalThis.fetch;
await test('off without keys; with keys a missing or failing token is refused and a passing one is let through', async () => {
  const req = new Request('https://x.test/', { headers: { 'CF-Connecting-IP': '1.2.3.4' } });
  await verifyTurnstile({}, req, undefined);
  const on = { TURNSTILE_SECRET: 's', TURNSTILE_SITE_KEY: 'k' };
  await assert.rejects(() => verifyTurnstile(on, req, ''), (e) => e.code === 'challenge_required');
  globalThis.fetch = async () => new Response(JSON.stringify({ success: false }));
  await assert.rejects(() => verifyTurnstile(on, req, 'tok'), (e) => e.code === 'challenge_failed');
  globalThis.fetch = async () => new Response(JSON.stringify({ success: true }));
  await verifyTurnstile(on, req, 'tok');
  globalThis.fetch = async () => { throw new Error('down'); };
  await assert.rejects(() => verifyTurnstile(on, req, 'tok'), (e) => e.code === 'challenge_unavailable');
  globalThis.fetch = fetchReal;
});
await test('sign-in codes and checkout ask for the token once Turnstile is on, and the site key is published', async () => {
  const on = makeEnv({ TURNSTILE_SECRET: 's', TURNSTILE_SITE_KEY: 'site-key', TICKET_CHECKOUT: 'mock', PAYMENT_WEBHOOK_SECRET: SECRET, PLATFORM_COMMISSION_BPS: '500', PLATFORM_FLAT_KOBO: '10000' });
  const c = client(on, freshIp());
  assert.equal((await c.get('/api/config')).body.turnstile_site_key, 'site-key');
  assert.equal((await client(env, freshIp()).get('/api/config')).body.turnstile_site_key, null);
  const r = await c.post('/api/auth/otp/request', { identifier: 'z@bp.test' });
  assert.equal(r.status, 400); assert.equal(r.body.error.code, 'challenge_required');
  globalThis.fetch = async () => new Response(JSON.stringify({ success: true }));
  const ok = await c.post('/api/auth/otp/request', { identifier: 'z@bp.test', turnstile_token: 'tok' });
  globalThis.fetch = fetchReal;
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

// Orders and payments in the support console (read only). Run with: node test/admin-orders.mjs
import assert from 'node:assert/strict';
import { makeEnv, client } from './harness.mjs';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); } }
const group = (t) => console.log('\n' + t);

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (!u.startsWith('https://identitytoolkit.googleapis.com/')) return realFetch(url, init);
  const body = JSON.parse(init.body);
  if (u.includes(':sendOobCode')) return new Response('{}', { status: 200 });
  if (/^CODE-/.test(body.oobCode || '')) return new Response(JSON.stringify({ email: body.email }), { status: 200 });
  return new Response(JSON.stringify({ error: { message: 'INVALID_OOB_CODE' } }), { status: 400 });
};
const env = makeEnv({ OTP_MODE: 'firebase', FIREBASE_API_KEY: 'k', STAFF_IDENTIFIERS: 'owner@tap-in.test', STAFF_MFA: 'off' });
let n = 0; const ip = () => '10.75.' + Math.floor(n / 250) + '.' + (n++ % 250 + 1);
const signIn = async (email, name) => { const c = client(env, ip()); const r = await c.post('/api/auth/email-link/complete', { email, oobCode: 'CODE-x' }); assert.equal(r.status, 200); if (name) await c.patch('/api/me', { name }); c.id = r.body.user.id; return c; };
const A = '/api/admin';
const q = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);
const now = () => Math.floor(Date.now() / 1000);

const owner = await signIn('owner@tap-in.test', 'Olu Owner');
const T = {};
for (const t of ['engineer', 'care', 'finance', 'auditor']) { T[t] = await signIn(`${t}@tap-in.test`, t); assert.equal((await owner.post(A + '/team', { email: `${t}@tap-in.test`, tier: t, reason: 'Adding the team for this test' })).status, 200); }
const host = await signIn('host@example.com', 'Hope Host');
const ev = (await host.post('/api/events', { name: 'Gala Night', venue: 'Eko Hall', city: 'Lagos', zones: ['Gate'], tiers: [{ name: 'VIP', zones: ['Gate'], price_kobo: 500000, capacity: 50 }] })).body;
const tier = ev.tiers[0].id;
const ada = await signIn('ada@example.com', 'Ada Obi');
const bola = await signIn('bola@example.com', 'Bola Bello');
let k = 0;
const order = (buyer, status, extra = {}) => {
  const id = 'ord' + (++k) + 'x'.repeat(8);
  env.DB.raw.prepare(`INSERT INTO orders (id, event_id, tier_id, user_id, qty, unit_kobo, subtotal_kobo, commission_kobo, fee_mode, buyer_fee_kobo, total_kobo, status, provider, provider_ref, created_at, expires_at, paid_at, dispute_status, refunded_kobo)
    VALUES (?1, ?2, ?3, ?4, 2, 500000, 1000000, 50000, 'pass', 20000, 1020000, ?5, 'mock', ?6, ?7, ?8, ?9, ?10, ?11)`).run(id, ev.event.id, tier, buyer.id, status, 'ref_' + id, extra.created ?? now() - 7200, now() + 600, extra.paid === undefined ? now() - 7000 : extra.paid, extra.dispute ?? null, extra.refunded ?? 0);
  return id;
};
const ledger = (id, rows) => rows.forEach(([kind, amt, reason = 'sale']) => env.DB.raw.prepare('INSERT INTO order_ledger (id, order_id, event_id, kind, amount_kobo, reason, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').run(id + kind + reason, id, ev.event.id, kind, amt, reason, now() - 7000));
const fine = order(ada, 'fulfilled'); ledger(fine, [['gross', 1020000], ['organiser_payable', 950000], ['commission', 70000]]);
const stuck = order(ada, 'paid', { paid: now() - 3600 });
const fresh = order(bola, 'paid', { paid: now() - 60 });
const review = order(bola, 'review');
const owed = order(ada, 'refund_due');
const disputed = order(bola, 'fulfilled', { dispute: 'open' });
const pending = order(bola, 'pending', { paid: null });
env.DB.raw.prepare("INSERT INTO payment_events (id, provider, event_key, type, provider_ref, outcome, received_at) VALUES ('pe1', 'mock', 'k1', 'charge.success', ?1, 'applied', ?2)").run('ref_' + fine, now() - 7000);

group('Finding orders');
await test('search by order id, provider reference, or the buyer\'s email, name or phone', async () => {
  assert.deepEqual((await T.finance.get(A + `/orders?q=${fine}`)).body.orders.map((o) => o.id), [fine]);
  assert.deepEqual((await T.finance.get(A + `/orders?q=ref_${fine}`)).body.orders.map((o) => o.id), [fine]);
  const byBuyer = (await T.care.get(A + '/orders?q=ada@exam')).body.orders; assert.ok(byBuyer.length === 3 && byBuyer.every((o) => o.buyer.identifier === 'ada@example.com'));
  assert.equal((await T.care.get(A + '/orders?q=Bola')).body.orders.length, 4);
  assert.equal((await T.care.get(A + '/orders?q=zz')).status, 400, 'too short');
  assert.equal((await T.care.get(A + '/orders?status=review')).body.orders.length, 1);
});
await test('what needs a person: review, refund owed, a dispute, and paid but not fulfilled', async () => {
  const r = (await T.finance.get(A + '/orders/attention')).body.orders;
  assert.deepEqual(r.map((o) => o.id).sort(), [review, owed, disputed, stuck].sort());
  const by = Object.fromEntries(r.map((o) => [o.id, o.attention]));
  assert.match(by[review], /review/); assert.match(by[owed], /refund is owed/); assert.match(by[disputed], /disputed/); assert.match(by[stuck], /not issued yet/);
  assert.ok(!r.some((o) => o.id === fresh || o.id === fine || o.id === pending), 'a payment from a minute ago is not stuck yet');
});
await test('the overview carries the count', async () => { assert.equal((await owner.get(A + '/overview')).body.orders_attention, 4); });

group('One order');
await test('the whole picture: amounts, buyer, event, tickets, ledger and provider events', async () => {
  const r = (await T.finance.get(A + `/orders/${fine}`)).body;
  assert.equal(r.order.status, 'fulfilled'); assert.equal(r.order.money.total_kobo, 1020000); assert.equal(r.order.money.commission_kobo, 50000); assert.equal(r.order.qty, 2); assert.equal(r.order.tier, 'VIP');
  assert.equal(r.buyer.identifier, 'ada@example.com'); assert.equal(r.event.name, 'Gala Night');
  assert.equal(r.books_add_up, true); assert.equal(r.ledger.length, 3); assert.equal(r.payment_events[0].type, 'charge.success');
  assert.equal(r.payments_off, false);
  assert.equal(q("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'order.view'").n, 1);
});
await test('books that do not add up are flagged', async () => {
  const bad = order(ada, 'fulfilled'); ledger(bad, [['gross', 1000], ['organiser_payable', 500], ['commission', 100]]);
  assert.equal((await T.finance.get(A + `/orders/${bad}`)).body.books_add_up, false);
  assert.equal((await T.finance.get(A + `/orders/${stuck}`)).body.books_add_up, null, 'no ledger yet: nothing to check');
});
await test('a deleted buyer is shown as such, and an unknown order is not found', async () => {
  env.DB.raw.prepare("UPDATE users SET email = 'deleted-x@deleted.invalid', phone = NULL, name = NULL WHERE id = ?1").run(bola.id);
  assert.equal((await T.care.get(A + `/orders/${review}`)).body.buyer.identifier, 'Deleted account');
  assert.equal((await T.care.get(A + '/orders/nope')).status, 404);
});
await test('no secret, card detail or provider body is in any answer', async () => {
  const all = JSON.stringify([(await owner.get(A + `/orders/${fine}`)).body, (await owner.get(A + '/orders/attention')).body, (await owner.get(A + '/orders')).body]);
  assert.ok(!/secret|authorization|card|pan|webhook|signature|token/i.test(all.replace(/provider_ref/g, '')), 'nothing sensitive');
});

group('Who may');
await test('read: owner, finance, customer care, auditor. Engineers cannot. Nobody can change an order from here', async () => {
  for (const t of ['finance', 'care', 'auditor']) { assert.equal((await T[t].get(A + `/orders/${fine}`)).status, 200, t); assert.equal((await T[t].get(A + '/orders/attention')).status, 200, t); }
  assert.equal((await T.engineer.get(A + `/orders/${fine}`)).status, 403); assert.equal((await T.engineer.get(A + '/orders')).status, 403);
  for (const t of ['owner', 'finance', 'care', 'auditor', 'engineer']) for (const [m, p] of [['POST', `/orders/${fine}/refund`], ['PATCH', `/orders/${fine}`], ['DELETE', `/orders/${fine}`]]) assert.notEqual((await (t === 'owner' ? owner : T[t]).call(m, A + p, { body: { reason: 'try it' } })).status, 200, `${t} ${m} ${p}`);
  assert.equal(q('SELECT status FROM orders WHERE id = ?1', fine).status, 'fulfilled');
  assert.equal((await ada.get(A + '/orders')).status, 404, 'a customer gets not found');
});

group('The pages');
await test('there is an Orders page for the tiers that may read it, with no way to change an order', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../public/admin/admin.js', import.meta.url), 'utf8');
  for (const w of ["['orders', 'Orders']", "k !== 'orders' || allowed('orders')", 'viewOrders', 'Needs a person', 'ordTile(o.orders_attention)']) assert.ok(js.includes(w), w);
  const view = js.slice(js.indexOf('async function viewOrder(id)'), js.indexOf('// ---- data requests ----'));
  assert.ok(!/adm\('POST'|adm\('PATCH'|adm\('DELETE'|change\(/.test(view), 'the order page makes no changes');
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

// Paystack adapter and organiser splits, against a stubbed Paystack. Run with: node test/paystack.mjs
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { client, makeEnv, signIn } from './harness.mjs';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 5).join('\n       ')); }
}
const KEY = 'sk_test_abcdefghijklmnop1234';
const realFetch = globalThis.fetch;
let calls = [], respond = null;
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (!u.startsWith('https://api.paystack.co')) return realFetch(url, init);
  calls.push({ method: init.method || 'GET', path: u.replace('https://api.paystack.co', ''), auth: init.headers && init.headers.Authorization, body: init.body ? JSON.parse(init.body) : null });
  return respond(calls[calls.length - 1]);
};
const ok = (data) => new Response(JSON.stringify({ status: true, message: 'ok', data }), { status: 200 });
const bad = (message, status = 400) => new Response(JSON.stringify({ status: false, message }), { status });
const live = (extra = {}) => makeEnv({ TICKET_CHECKOUT: 'live', PAYMENT_PROVIDER: 'paystack', PAYSTACK_SECRET_KEY: KEY, PLATFORM_COMMISSION_BPS: '500', PLATFORM_FLAT_KOBO: '10000', ...extra });
const env = live();
let n = 1; const ip = () => '10.40.' + Math.floor(n / 250) + '.' + (n++ % 250 + 1);
const org = await signIn(env, 'org@pay.test', ip(), 'Org Anizer');
const db = env.DB.raw;
const sign = (raw, key = KEY) => createHmac('sha512', key).update(raw).digest('hex');
const hook = (body, { key = KEY, sig } = {}) => {
  const raw = JSON.stringify(body);
  return client(env, ip()).call('POST', '/api/webhooks/payments/paystack', { body: raw, raw: true, headers: { 'Content-Type': 'application/json', ...(sig === null ? {} : { 'x-paystack-signature': sig || sign(raw, key) }) } });
};
const mkEvent = async (feeMode = 'pass', price = 500000) => {
  const r = await org.post('/api/events', { name: 'Split Fest', zones: ['Gate'], fee_mode: feeMode, tiers: [{ name: 'GA', zones: ['Gate'], price_kobo: price }] });
  assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body;
};
const buy = async (e, qty = 1) => {
  const fan = await signIn(env, `fan${n}@pay.test`, ip(), 'Fan');
  const r = await fan.post(`/api/public/events/${e.event.id}/checkout`, { tier_id: e.tiers[0].id, qty });
  return { fan, r };
};
const setUpPayout = async () => {
  respond = (c) => c.path.startsWith('/subaccount') ? ok({ subaccount_code: 'ACCT_org123', account_name: 'ORG ANIZER LTD', settlement_bank: 'Test Bank' }) : bad('?');
  return org.call('PUT', '/api/payout-account', { body: { bank_code: '058', account_number: '0123456789', business_name: 'Organiser Ltd' } });
};

console.log('\nConfiguration');
await test('a key that is not a Paystack secret key means checkout is closed, and the key is never shown', async () => {
  const e0 = makeEnv({ TICKET_CHECKOUT: 'live', PAYMENT_PROVIDER: 'paystack', PAYSTACK_SECRET_KEY: 'pk_live_publickeynotsecret', PLATFORM_COMMISSION_BPS: '500' });
  const o = await signIn(e0, 'o@x.test', ip(), 'O'); const f = await signIn(e0, 'f@x.test', ip(), 'F');
  const evr = await o.post('/api/events', { name: 'Key Fest', zones: ['Gate'], tiers: [{ name: 'GA', zones: ['Gate'], price_kobo: 1000 }] });
  const ev = evr.body;
  const r = await f.post(`/api/public/events/${ev.event.id}/checkout`, { tier_id: ev.tiers[0].id });
  assert.equal(r.status, 503); assert.ok(!JSON.stringify(r.body).includes('pk_live'));
});

console.log('\nPayout account');
await test('nothing to set up until Paystack is connected', async () => {
  const off = makeEnv(); const c = await signIn(off, 'o@off.test', ip(), 'O');
  assert.equal((await c.get('/api/payout-account')).body.available, false);
  assert.equal((await c.call('PUT', '/api/payout-account', { body: { bank_code: '058', account_number: '0123456789', business_name: 'X Co' } })).status, 503);
});
await test('banks, name check, then save: the sub-account is made with a 0% share and only the last four digits are kept', async () => {
  calls = [];
  respond = (c) => c.path.startsWith('/bank?') ? ok([{ code: '058', name: 'GTBank', active: true }, { code: '999', name: 'Closed Bank', active: false }])
    : c.path.startsWith('/bank/resolve') ? ok({ account_name: 'ORG ANIZER LTD', account_number: '0123456789' }) : bad('?');
  const banks = await org.get('/api/payout-account/banks');
  assert.deepEqual(banks.body.banks, [{ code: '058', name: 'GTBank' }]);
  const r = await org.post('/api/payout-account/resolve', { bank_code: '058', account_number: '0123 456 789' });
  assert.equal(r.body.account_name, 'ORG ANIZER LTD'); assert.match(calls.at(-1).path, /account_number=0123456789&bank_code=058/); assert.equal(calls.at(-1).auth, 'Bearer ' + KEY);
  assert.equal((await org.post('/api/payout-account/resolve', { bank_code: '058', account_number: '12345' })).body.error.code, 'invalid_account_number');
  calls = [];
  const s = await setUpPayout();
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.deepEqual(calls[0].body, { business_name: 'Organiser Ltd', settlement_bank: '058', account_number: '0123456789', percentage_charge: 0 });
  assert.equal(s.body.account.account_last4, '6789'); assert.equal(s.body.account.account_name, 'ORG ANIZER LTD');
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM payout_accounts').all()).includes('0123456789'), 'the full number is not stored');
  assert.ok(!JSON.stringify(s.body).includes('0123456789'));
  const again = await setUpPayout(); assert.equal(again.status, 200); assert.equal(calls.at(-1).method, 'PUT', 'a second save updates the same sub-account');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM payout_accounts').get().n, 1);
});
await test('a bank refusing the account is a plain message, and nothing is saved', async () => {
  const other = await signIn(env, 'o2@pay.test', ip(), 'O2');
  respond = () => bad('Could not resolve account name');
  const r = await other.call('PUT', '/api/payout-account', { body: { bank_code: '058', account_number: '0000000000', business_name: 'Nope Ltd' } });
  assert.equal(r.status, 400); assert.equal(r.body.error.code, 'provider_error');
  assert.equal((await other.get('/api/payout-account')).body.account, null);
});

console.log('\nCheckout with a split');
await test('an organiser with no payout account cannot take payments yet', async () => {
  const fresh = await signIn(env, 'new@pay.test', ip(), 'New'); const e = (await fresh.post('/api/events', { name: 'No Payout', zones: ['Gate'], tiers: [{ name: 'GA', zones: ['Gate'], price_kobo: 100000 }] })).body;
  const fan = await signIn(env, 'f9@pay.test', ip(), 'F');
  const r = await fan.post(`/api/public/events/${e.event.id}/checkout`, { tier_id: e.tiers[0].id });
  assert.equal(r.status, 409); assert.equal(r.body.error.code, 'organiser_not_paid_out');
});
await test('"pass": the buyer pays price + commission, Paystack pays the commission to Tap In and the rest to the organiser', async () => {
  const e = await mkEvent('pass'); calls = [];
  respond = (c) => ok({ authorization_url: 'https://checkout.paystack.com/abc', reference: c.body.reference });
  const { r } = await buy(e, 2);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.checkout_url, 'https://checkout.paystack.com/abc');
  const b = calls.find((c) => c.path === '/transaction/initialize').body;
  // 2 x 5,000 = 1,000,000 kobo; commission 5% = 50,000 + 2 x 10,000 = 70,000; the buyer pays 1,070,000
  assert.equal(b.amount, 1070000); assert.equal(b.transaction_charge, 70000); assert.equal(b.subaccount, 'ACCT_org123'); assert.equal(b.bearer, 'account');
  assert.equal(b.currency, 'NGN'); assert.match(b.reference, /^TI-/); assert.match(b.email, /@pay\.test$/); assert.equal(b.metadata.event_id, e.event.id);
  assert.equal(b.amount - b.transaction_charge, 1000000, 'the organiser is paid the full ticket price');
  assert.equal(db.prepare('SELECT split_subaccount FROM orders WHERE id = ?').get(r.body.order.id).split_subaccount, 'ACCT_org123');
});
await test('"absorb": the buyer pays the price, and the organiser is paid the price less the commission', async () => {
  const e = await mkEvent('absorb'); calls = [];
  respond = (c) => ok({ authorization_url: 'https://checkout.paystack.com/x', reference: c.body.reference });
  const { r } = await buy(e, 1);
  const b = calls.find((c) => c.path === '/transaction/initialize').body;
  assert.equal(b.amount, 500000); assert.equal(b.transaction_charge, 35000); assert.equal(b.amount - b.transaction_charge, 465000);
});
await test('if Paystack is down the order is marked failed and the buyer gets a plain message', async () => {
  const e = await mkEvent('pass');
  respond = () => { throw new Error('network'); };
  const { r } = await buy(e, 1);
  assert.equal(r.status, 502); assert.equal(r.body.error.code, 'provider_unreachable');
  assert.equal(db.prepare("SELECT status FROM orders ORDER BY created_at DESC, rowid DESC LIMIT 1").get().status, 'failed');
});

console.log('\nWebhooks');
const paid = (ref, amount, extra = {}) => ({ event: 'charge.success', data: { id: 9000 + Math.floor(Math.random() * 1e6), reference: ref, amount, currency: 'NGN', fees: 8500, status: 'success', ...extra } });
let lastOrder;
await test('a webhook with a wrong or missing signature is refused and issues nothing', async () => {
  const e = await mkEvent('pass'); respond = (c) => ok({ authorization_url: 'https://x', reference: c.body.reference });
  const { r } = await buy(e, 1); lastOrder = r.body.order;
  const row = db.prepare('SELECT provider_ref, total_kobo FROM orders WHERE id = ?').get(lastOrder.id);
  const body = paid(row.provider_ref, row.total_kobo);
  assert.equal((await hook(body, { sig: 'a'.repeat(128) })).status, 401);
  assert.equal((await hook(body, { sig: null })).status, 401);
  assert.equal((await hook(body, { key: 'sk_test_someoneelseskey000' })).status, 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM passes WHERE order_id = ?').get(lastOrder.id).n, 0);
});
await test('a correctly signed charge.success pays the order once, issues the tickets, and records Paystack\'s fee; a replay does nothing', async () => {
  const row = db.prepare('SELECT provider_ref, total_kobo FROM orders WHERE id = ?').get(lastOrder.id);
  const body = paid(row.provider_ref, row.total_kobo);
  const a = await hook(body); assert.equal(a.status, 200); assert.equal(a.body.outcome, 'paid');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM passes WHERE order_id = ?').get(lastOrder.id).n, 1);
  assert.equal(db.prepare('SELECT processor_fee_kobo FROM orders WHERE id = ?').get(lastOrder.id).processor_fee_kobo, 8500);
  assert.equal((await hook(body)).body.outcome, 'duplicate');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM passes WHERE order_id = ?').get(lastOrder.id).n, 1);
  const f = (await org.get(`/api/events/${db.prepare('SELECT event_id FROM orders WHERE id = ?').get(lastOrder.id).event_id}/finance`)).body;
  assert.equal(f.reconciled, true); assert.equal(f.processor_fees_kobo, 8500);
});
await test('a payment for the wrong amount is held for review, never fulfilled', async () => {
  const e = await mkEvent('pass'); respond = (c) => ok({ authorization_url: 'https://x', reference: c.body.reference });
  const { r } = await buy(e, 1);
  const row = db.prepare('SELECT provider_ref, total_kobo FROM orders WHERE id = ?').get(r.body.order.id);
  assert.equal((await hook(paid(row.provider_ref, row.total_kobo - 1))).body.outcome, 'amount_mismatch');
  assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get(r.body.order.id).status, 'review');
});
await test('a payment Tap In never asked for, and an abandoned attempt, are ignored', async () => {
  assert.equal((await hook(paid('SOMEONE-ELSES-REF', 1000))).body.outcome, 'unknown_order');
  assert.equal((await hook({ event: 'transfer.success', data: { id: 5, reference: 'x' } })).body.outcome, 'unknown_order');
});
await test('a dispute opens and, if the bank decides against us, the order is reversed', async () => {
  const row = db.prepare('SELECT provider_ref FROM orders WHERE id = ?').get(lastOrder.id);
  await hook({ event: 'charge.dispute.create', data: { id: 77, transaction: { reference: row.provider_ref } } });
  assert.equal(db.prepare('SELECT dispute_status FROM orders WHERE id = ?').get(lastOrder.id).dispute_status, 'open');
  await hook({ event: 'charge.dispute.resolve', data: { id: 77, resolution: 'merchant-accepted', transaction: { reference: row.provider_ref } } });
  const o = db.prepare('SELECT status, dispute_status FROM orders WHERE id = ?').get(lastOrder.id);
  assert.deepEqual({ ...o }, { status: 'refunded', dispute_status: 'lost' });
});

console.log('\nRefunds');
await test('an organiser refund asks Paystack to refund the transaction by reference, and the books reverse', async () => {
  const e = await mkEvent('pass'); respond = (c) => ok({ authorization_url: 'https://x', reference: c.body.reference });
  const { r } = await buy(e, 1);
  const row = db.prepare('SELECT provider_ref, total_kobo FROM orders WHERE id = ?').get(r.body.order.id);
  await hook(paid(row.provider_ref, row.total_kobo)); calls = [];
  respond = () => ok({ id: 4242, status: 'pending' });
  const rf = await org.post(`/api/events/${e.event.id}/orders/${r.body.order.id}/refund`, {});
  assert.equal(rf.status, 200, JSON.stringify(rf.body));
  assert.deepEqual(calls[0].body, { transaction: row.provider_ref, amount: row.total_kobo, currency: 'NGN' });
  assert.equal((await org.get(`/api/events/${e.event.id}/finance`)).body.gross_kobo, 0);
  respond = () => bad('Transaction has already been fully reversed');
  const e2 = await mkEvent('pass'); respond = (c) => ok({ authorization_url: 'https://x', reference: c.body.reference });
  const { r: r2 } = await buy(e2, 1);
  const row2 = db.prepare('SELECT provider_ref, total_kobo FROM orders WHERE id = ?').get(r2.body.order.id);
  await hook(paid(row2.provider_ref, row2.total_kobo));
  respond = () => bad('declined', 400);
  const fail = await org.post(`/api/events/${e2.event.id}/orders/${r2.body.order.id}/refund`, {});
  assert.equal(fail.status >= 400, true);
  assert.equal(db.prepare('SELECT status FROM orders WHERE id = ?').get(r2.body.order.id).status, 'fulfilled', 'a refused refund leaves the order as it was');
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);

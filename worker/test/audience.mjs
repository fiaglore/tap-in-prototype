// Tap In and Tap In for Business are separate: the main app shows no office passes, the Business app shows only office passes.
// Run with: node test/audience.mjs
import assert from 'node:assert/strict';
import { client, makeEnv, signIn } from './harness.mjs';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);

const MAIN = 'www.tapin.test', BIZ = 'business.tapin.test';
const env = makeEnv({ MAIN_HOST: MAIN, BUSINESS_HOST: BIZ });
let ipN = 1;
const freshIp = () => '10.55.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);

// The same person signs in on each host (cookies are per host).
async function on(host, email, name) { return signIn(env, email, freshIp(), name, host); }

const boss = await signIn(env, 'boss@aud.test', freshIp(), 'Boss');
const office = (await boss.post('/api/events', { kind: 'workplace', name: 'Acme HQ', require_photo: false, zones: ['Door'], tiers: [{ name: 'Staff', zones: ['Door'] }] })).body;
const fest = (await boss.post('/api/events', { name: 'Palm Fest', zones: ['Gate'], tiers: [{ name: 'GA', zones: ['Gate'] }] })).body;
const officeCode = async () => (await boss.post(`/api/events/${office.event.id}/invites`, { tier_id: office.tiers[0].id, count: 1 })).body.codes[0];
const festCode = async () => (await boss.post(`/api/events/${fest.event.id}/invites`, { tier_id: fest.tiers[0].id, count: 1 })).body.codes[0];

group('Which product is asking');
await test('the config says which product the hostname belongs to', async () => {
  assert.equal((await client(env, freshIp(), MAIN).get('/api/config')).body.audience, 'main');
  assert.equal((await client(env, freshIp(), 'tap-in.test').get('/api/config')).body.audience, null, 'an unknown host is neither');
  assert.equal((await client(env, freshIp(), BIZ).get('/api/config')).body.audience, 'business');
  const bare = makeEnv();
  assert.equal((await client(bare, freshIp()).get('/api/config')).body.audience, null, 'with no hostnames set up nothing is separated');
});

group('Passes');
let mainC, bizC;
await test('setup: one person holds an office pass and an event ticket', async () => {
  mainC = await on(MAIN, 'sam@aud.test', 'Sam Staff');
  bizC = await on(BIZ, 'sam@aud.test', 'Sam Staff');
  // A ticket, added in the main app.
  assert.equal((await mainC.post('/api/claim', { code: await festCode() })).status, 201);
  // Office access added by the admin to Sam's email, then added in the Business app.
  await boss.post(`/api/events/${office.event.id}/people`, { tier_id: office.tiers[0].id, people: [{ contact: 'sam@aud.test', name: 'Sam Staff' }] });
});
await test('the main app waiting list and passes show no office access, and say it moved', async () => {
  const r = (await mainC.get('/api/me')).body;
  assert.equal(r.waiting.length, 0);
  assert.deepEqual(r.passes.map((p) => p.event.kind), ['event']);
  assert.equal(r.office_moved, 1, 'one office invite is waiting in Tap In Business');
});
await test('the Business app shows only the office access', async () => {
  const r = (await bizC.get('/api/me')).body;
  assert.equal(r.waiting.length, 1);
  assert.equal(r.waiting[0].event.kind, 'workplace');
  assert.equal(r.passes.length, 0);
  assert.equal(r.office_moved, 0);
  const id = r.waiting[0].id;
  assert.equal((await bizC.post('/api/claim', { invite_id: id })).status, 201);
  const after = (await bizC.get('/api/me')).body;
  assert.deepEqual(after.passes.map((p) => p.event.kind), ['workplace']);
  assert.equal(after.waiting.length, 0);
});
await test('after claiming, the main app counts it as moved and still shows the ticket only', async () => {
  const r = (await mainC.get('/api/me')).body;
  assert.deepEqual(r.passes.map((p) => p.event.kind), ['event']);
  assert.equal(r.office_moved, 1, 'the active office pass');
});

group('Adding passes');
await test('an office invite code is refused in the main app, and a ticket code in the Business app, without being used up', async () => {
  const oc = await officeCode(), fc = await festCode();
  const a = await mainC.post('/api/claim', { code: oc });
  assert.equal(a.status, 409); assert.equal(a.body.error.code, 'use_business_app');
  assert.match(a.body.error.message, /Tap In Business/);
  const b = await bizC.post('/api/claim', { code: fc });
  assert.equal(b.status, 409); assert.equal(b.body.error.code, 'use_main_app');
  // Neither code was spent: each works in the right app.
  const other = await on(BIZ, 'tina@aud.test', 'Tina');
  assert.equal((await other.post('/api/claim', { code: oc })).status, 201);
  const other2 = await on(MAIN, 'uma@aud.test', 'Uma');
  assert.equal((await other2.post('/api/claim', { code: fc })).status, 201);
});

group('History');
await test('history follows the same split', async () => {
  const mainPass = (await mainC.get('/api/me')).body.passes[0];
  const bizPass = (await bizC.get('/api/me')).body.passes[0];
  env.DB.raw.prepare("INSERT INTO scans (id, event_id, pass_id, result, once, at) VALUES ('H1', ?, ?, 'granted', 0, ?), ('H2', ?, ?, 'granted', 0, ?)").run(fest.event.id, mainPass.id, 1000, office.event.id, bizPass.id, 2000);
  assert.deepEqual((await mainC.get('/api/me/history')).body.scans.map((s) => s.event_name), ['Palm Fest']);
  assert.deepEqual((await bizC.get('/api/me/history')).body.scans.map((s) => s.event_name), ['Acme HQ']);
});

group('Staff and Admin are one person');
const CON = { headers: { 'X-Tap-In-Area': 'console' } };
async function consoleOnly(host, email) {
  const c = client(env, freshIp(), host);
  const r = await c.post('/api/auth/otp/request', { identifier: email }, CON);
  assert.equal((await c.post('/api/auth/otp/verify', { identifier: email, code: r.body.dev_code }, CON)).status, 200);
  return c;
}
await test('an Admin sign-in on the Business host can be reused for Staff, with no new email link', async () => {
  const c = await consoleOnly(BIZ, 'both@aud.test');
  assert.equal((await c.get('/api/me')).status, 401, 'no Staff session yet');
  const r = await c.post('/api/auth/app/link', {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.user.email, 'both@aud.test');
  const me = await c.get('/api/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, 'both@aud.test');
  assert.deepEqual(Object.keys(c.cookies()).sort(), ['tapin_console', 'tapin_session']);
});
await test('linking needs an Admin sign-in, and does not exist on the main app', async () => {
  assert.equal((await client(env, freshIp(), BIZ).post('/api/auth/app/link', {})).status, 401);
  const staffOnly = await on(BIZ, 'staffonly@aud.test', 'Staff Only');
  assert.equal((await staffOnly.post('/api/auth/app/link', {})).status, 401, 'a Staff session cannot make itself an Admin one this way');
  const c = await consoleOnly(MAIN, 'main-console@aud.test');
  const r = await c.post('/api/auth/app/link', {});
  assert.equal(r.status, 403); assert.equal(r.body.error.code, 'not_business');
  assert.equal((await c.get('/api/me')).status, 401, 'the main app stays a separate sign-in');
});
await test('a different email can be used for Staff while Admin keeps the first', async () => {
  const c = await consoleOnly(BIZ, 'admin@aud.test');
  const v = await c.post('/api/auth/otp/request', { identifier: 'staff@aud.test' });
  assert.equal((await c.post('/api/auth/otp/verify', { identifier: 'staff@aud.test', code: v.body.dev_code })).status, 200);
  assert.equal((await c.get('/api/me')).body.user.email, 'staff@aud.test');
  assert.equal((await c.get('/api/me', CON)).body.user.email, 'admin@aud.test');
});

group('Where hostnames are not set up');
await test('nothing is hidden or refused (workers.dev, localhost, other tests)', async () => {
  const bare = makeEnv();
  const adm = await signIn(bare, 'a@bare.test', freshIp(), 'A');
  const o = (await adm.post('/api/events', { kind: 'workplace', name: 'Bare HQ', require_photo: false, zones: ['D'], tiers: [{ name: 'S', zones: ['D'] }] })).body;
  const code = (await adm.post(`/api/events/${o.event.id}/invites`, { tier_id: o.tiers[0].id, count: 1 })).body.codes[0];
  const p = await signIn(bare, 'p@bare.test', freshIp(), 'P');
  assert.equal((await p.post('/api/claim', { code })).status, 201);
  assert.equal((await p.get('/api/me')).body.passes.length, 1);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

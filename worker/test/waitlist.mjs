// Waiting list and add-to-calendar. Run with: node test/waitlist.mjs
import assert from 'node:assert/strict';
import { makeEnv, signIn } from './harness.mjs';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); } }
const group = (t) => console.log('\n' + t);
const env = makeEnv();
let ipN = 1; const freshIp = () => '10.151.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const bell = async (c) => (await c.get('/api/me/notifications')).body;
const start = Math.floor(Date.now() / 1000) + 5 * 86400;

group('Add to calendar');
const org = await signIn(env, 'org@wl.test', freshIp(), 'Organiser');
const ev = (await org.post('/api/events', { name: 'Small Show, Lagos', venue: 'The Hall; Main', city: 'Lagos', starts_at: start, zones: ['Main'], tiers: [{ name: 'GA', zones: ['Main'], price_kobo: 0, capacity: 2 }] })).body;
const id = ev.event.id; const tier = ev.tiers[0].id;
await test('the calendar file has the name, place and time, escaped, and an alarm', async () => {
  const r = await org.get(`/api/public/events/${id}/calendar.ics`);
  assert.equal(r.status, 200);
  const t = typeof r.body === 'string' ? r.body : r.text;
  assert.match(t, /BEGIN:VCALENDAR/); assert.match(t, /SUMMARY:Small Show\\, Lagos/); assert.match(t, /LOCATION:The Hall\\; Main\\, Lagos/);
  assert.match(t, new RegExp('DTSTART:' + new Date(start * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, ''))); assert.match(t, /TRIGGER:-PT2H/);
});
await test('an event with no date has no calendar file', async () => {
  const e2 = (await org.post('/api/events', { name: 'Undated', zones: ['Main'], tiers: [{ name: 'GA', zones: ['Main'] }] })).body;
  assert.equal((await org.get(`/api/public/events/${e2.event.id}/calendar.ics`)).status, 404);
});

group('Waiting list');
const claim = async (email) => { const f = await signIn(env, email, freshIp(), email.split('@')[0]); const c = (await org.post(`/api/events/${id}/invites`, { tier_id: tier, count: 1 })).body.codes[0]; const r = await f.post('/api/claim', { code: c }); assert.equal(r.status, 201); return f; };
await test('you cannot join while tickets are left', async () => {
  const w = await signIn(env, 'w1@wl.test', freshIp(), 'W1');
  const r = await w.post(`/api/public/events/${id}/waitlist`, { tier_id: tier });
  assert.equal(r.status, 409); assert.equal(r.body.error.code, 'not_sold_out');
});
await claim('a@wl.test');
await org.post(`/api/events/${id}/invites`, { tier_id: tier, count: 1 });   // an unused invite holds the other place
const w1 = await signIn(env, 'w1@wl.test', freshIp(), 'W1'), w2 = await signIn(env, 'w2@wl.test', freshIp(), 'W2'), w3 = await signIn(env, 'w3@wl.test', freshIp(), 'W3');
await test('once sold out you can join, once; and see that you are on it', async () => {
  assert.equal((await w1.post(`/api/public/events/${id}/waitlist`, { tier_id: tier })).status, 201);
  assert.equal((await w1.post(`/api/public/events/${id}/waitlist`, { tier_id: tier })).status, 201);
  await w2.post(`/api/public/events/${id}/waitlist`, { tier_id: tier }); await w3.post(`/api/public/events/${id}/waitlist`, { tier_id: tier });
  assert.deepEqual((await w1.get(`/api/public/events/${id}/waitlist`)).body.tier_ids, [tier]);
  const s = (await org.get(`/api/events/${id}/waitlist`)).body;
  assert.equal(s.total, 3); assert.equal(s.tiers[0].waiting, 3);
  assert.equal((await w1.get(`/api/events/${id}/waitlist`)).status, 404, 'only the owner sees the list');
});
await test('a cancelled invite tells the first person waiting, only one, and only once', async () => {
  const inv = (await org.get(`/api/events/${id}/invites`)).body.invites.find((i) => i.status === 'unused');
  assert.equal((await org.post(`/api/events/${id}/invites/${inv.id}/revoke`)).status, 200);
  const told = async (c) => (await bell(c)).notifications.filter((n) => n.kind === 'waitlist.open').length;
  assert.equal(await told(w1), 1); assert.equal(await told(w2), 0); assert.equal(await told(w3), 0);
});
await test('raising the limit tells as many people as there are new places', async () => {
  assert.match((await bell(w1)).notifications.find((n) => n.kind === 'waitlist.open').title, /Small Show/);
  assert.equal((await org.patch(`/api/events/${id}/tiers/${tier}`, { capacity: 2 })).status, 200);
  assert.equal((await bell(w2)).notifications.filter((n) => n.kind === 'waitlist.open').length, 0, 'the same place is not offered twice');
  const t = await org.patch(`/api/events/${id}/tiers/${tier}`, { capacity: 3 });
  assert.equal(t.status, 200, JSON.stringify(t.body));
  assert.equal((await bell(w2)).notifications.filter((n) => n.kind === 'waitlist.open').length, 1, 'a new place goes to the next person');
  assert.equal((await bell(w3)).notifications.filter((n) => n.kind === 'waitlist.open').length, 0);
  await org.patch(`/api/events/${id}/tiers/${tier}`, { capacity: 4 });
  assert.equal((await bell(w3)).notifications.filter((n) => n.kind === 'waitlist.open').length, 1);
});
await test('buying takes you off the list; leaving does too', async () => {
  assert.equal((await w1.post(`/api/public/events/${id}/buy`, { tier_id: tier, qty: 1 })).status, 201);
  assert.deepEqual((await w1.get(`/api/public/events/${id}/waitlist`)).body.tier_ids, []);
  assert.equal((await w3.del(`/api/public/events/${id}/waitlist?tier_id=${tier}`)).status, 200);
  assert.deepEqual((await w3.get(`/api/public/events/${id}/waitlist`)).body.tier_ids, []);
  assert.equal((await org.get(`/api/events/${id}/waitlist`)).body.total, 1);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

// Tap In Residence: service charges and amenity booking. Run with: node test/residence-services.mjs
import assert from 'node:assert/strict';
import { makeEnv, signIn } from './harness.mjs';
import { purge } from '../src/index.js';
import { remindCharges } from '../src/routes/residence-services.js';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 5).join('\n       ')); } }
const group = (t) => console.log('\n' + t);
const env = makeEnv();
let ipN = 1; const freshIp = () => '10.191.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const on = (email, name) => signIn(env, email, freshIp(), name);
const R = '/api/residence';
const ctx = { waitUntil() {} };
const inbox = async (c) => (await c.get('/api/me/notifications', { headers: { 'X-Tap-In-Area': 'app', 'X-Tap-In-Product': 'residence' } })).body.notifications;
const db = env.DB.raw;

const mgr = await on('mgr@svc.test', 'Mary');
const estate = (await mgr.post(R + '/estates', { name: 'Service Court', city: 'Lagos' })).body.estate;
const E = R + '/estates/' + estate.id;
await mgr.post(E + '/units', { labels: ['1', '2', '3'] });
await mgr.post(E + '/residents/import', { text: 'ada@svc.test, 1, Ada\ntola@svc.test, 2, Tola' });
const ada = await on('ada@svc.test', 'Ada'), tola = await on('tola@svc.test', 'Tola'), out = await on('out@svc.test', 'Olu');
for (const c of [ada, tola, mgr]) await c.get(R + '/me');
const ymd = (secFromNow) => new Date(Date.now() + secFromNow * 1000).toISOString().slice(0, 10);
let charge, itemAda;

group('Service charges');
await test('the manager sets a charge for every house; residents are told and see what they owe', async () => {
  const r = await mgr.post(E + '/charges', { title: 'Security levy, Q1', amount_kobo: 2500000, due_date: ymd(10 * 86400) });
  assert.equal(r.status, 201, JSON.stringify(r.body)); charge = r.body.charge; assert.equal(charge.houses, 3); assert.equal(r.body.told, 2);
  assert.ok((await inbox(ada)).some((n) => n.kind === 'charge.new' && /Security levy/.test(n.title)));
  const mine = (await ada.get(R + '/charges')).body;
  assert.equal(mine.owed_kobo, 2500000); assert.equal(mine.owing, 1); assert.equal(mine.charges[0].unit_label, '1');
  assert.equal((await out.get(R + '/charges')).body.charges.length, 0);
});
await test('bad input and non-managers are refused', async () => {
  assert.equal((await mgr.post(E + '/charges', { title: 'x', amount_kobo: 5000, due_date: ymd(86400) })).status, 400);
  assert.equal((await mgr.post(E + '/charges', { title: 'Levy', amount_kobo: 0, due_date: ymd(86400) })).status, 400);
  assert.equal((await mgr.post(E + '/charges', { title: 'Levy', amount_kobo: 5000, due_date: 'soon' })).status, 400);
  assert.equal((await ada.post(E + '/charges', { title: 'Levy', amount_kobo: 5000, due_date: ymd(86400) })).status, 404);
  assert.equal((await ada.get(E + '/charges')).status, 404);
});
await test('recording a payment tells the house and updates the totals', async () => {
  const d = (await mgr.get(E + '/charges/' + charge.id)).body;
  assert.equal(d.items.length, 3); itemAda = d.items.find((i) => i.unit_label === '1');
  assert.equal(itemAda.people, 'Ada');
  assert.equal((await ada.post(`${E}/charges/${charge.id}/items/${itemAda.id}`, { status: 'paid' })).status, 404);
  assert.equal((await mgr.post(`${E}/charges/${charge.id}/items/${itemAda.id}`, { status: 'lost' })).status, 400);
  assert.equal((await mgr.post(`${E}/charges/${charge.id}/items/${itemAda.id}`, { status: 'paid', method: 'transfer', note: 'GTB ref 123' })).status, 200);
  assert.ok((await inbox(ada)).some((n) => n.kind === 'charge.paid'));
  const l = (await mgr.get(E + '/charges')).body;
  assert.equal(l.charges[0].paid, 1); assert.equal(l.charges[0].outstanding, 2); assert.equal(l.totals.collected_kobo, 2500000); assert.equal(l.totals.owed_kobo, 5000000);
  assert.equal((await ada.get(R + '/charges')).body.owing, 0);
  assert.equal((await mgr.del(E + '/charges/' + charge.id)).status, 409, 'cannot delete once a payment is recorded');
});
await test('a reminder goes only to houses that have not paid, and only once a day', async () => {
  const r = await mgr.post(E + `/charges/${charge.id}/remind`, {});
  assert.equal(r.status, 200); assert.equal(r.body.reminded_houses, 2); assert.equal(r.body.told, 1, 'only Tola has the app among unpaid');
  assert.equal((await mgr.post(E + `/charges/${charge.id}/remind`, {})).status, 429);
  assert.equal((await inbox(ada)).filter((n) => n.kind === 'charge.remind').length, 0);
});
await test('due-soon and overdue nudges go out once each to unpaid houses', async () => {
  db.prepare('DELETE FROM notifications').run();
  const soon = (await mgr.post(E + '/charges', { title: 'Water levy', amount_kobo: 100000, due_date: ymd(86400) })).body.charge;
  db.prepare('DELETE FROM notifications').run();
  await remindCharges(env, ctx); await remindCharges(env, ctx);
  assert.equal((await inbox(tola)).filter((n) => n.kind === 'charge.soon' && /Water levy/.test(n.title)).length, 1);
  db.prepare('UPDATE estate_charges SET due_at = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - 86400, soon.id);
  await remindCharges(env, ctx); await remindCharges(env, ctx);
  assert.equal((await inbox(tola)).filter((n) => n.kind === 'charge.overdue' && /Water levy/.test(n.title)).length, 1);
  const mine = (await tola.get(R + '/charges')).body; assert.ok(mine.overdue >= 1);
  assert.equal((await mgr.del(E + '/charges/' + soon.id)).status, 200, 'unpaid charge can be deleted');
});
await test('a charge for chosen houses only reaches those houses', async () => {
  const units = (await mgr.get(E + '/charges/' + charge.id)).body.items;
  const three = units.find((i) => i.unit_label === '3');
  const u3 = db.prepare("SELECT unit_id FROM estate_charge_items WHERE id = ?").get(three.id).unit_id;
  const r = await mgr.post(E + '/charges', { title: 'House 3 repair', amount_kobo: 50000, due_date: ymd(5 * 86400), unit_ids: [u3] });
  assert.equal(r.body.charge.houses, 1); assert.equal(r.body.told, 0, 'nobody has the app in house 3');
});

group('Amenity booking');
let hall, slot, booking;
const tomorrow = () => ymd(86400);
await test('the manager sets up an amenity; residents see it; strangers do not', async () => {
  assert.equal((await ada.post(E + '/amenities', { name: 'Hall' })).status, 404);
  assert.equal((await mgr.post(E + '/amenities', { name: 'Hall', open_min: 600, close_min: 600 })).status, 400);
  const r = await mgr.post(E + '/amenities', { name: 'Clubhouse', details: 'Seats 40', open_min: 480, close_min: 1200, slot_min: 120, capacity: 1, per_house_day: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.body)); hall = r.body.amenity;
  const mine = (await ada.get(R + '/amenities')).body;
  assert.equal(mine.amenities.length, 1); assert.equal(mine.houses[0].label, '1');
  assert.equal((await out.get(R + '/amenities')).body.amenities.length, 0);
});
await test('slots follow the opening hours and slot length, with places left', async () => {
  const s = (await ada.get(`${R}/amenities/${hall.id}/slots?date=${tomorrow()}`)).body;
  assert.equal(s.slots.length, 6, '08:00 to 20:00 in 2-hour slots'); assert.ok(s.slots.every((x) => x.left === 1));
  slot = s.slots[2];
  assert.equal((await out.get(`${R}/amenities/${hall.id}/slots?date=${tomorrow()}`)).status, 404);
  assert.equal((await ada.get(`${R}/amenities/${hall.id}/slots?date=${ymd(-2 * 86400)}`)).body.slots.length, 0, 'the past');
  assert.equal((await ada.get(`${R}/amenities/${hall.id}/slots?date=${ymd(60 * 86400)}`)).body.slots.length, 0, 'too far ahead');
});
await test('a resident books a slot; the manager is told; the slot is then full for others', async () => {
  const r = await ada.post(`${R}/amenities/${hall.id}/book`, { starts_at: slot.starts_at });
  assert.equal(r.status, 201, JSON.stringify(r.body)); booking = r.body.booking;
  assert.equal((await tola.post(`${R}/amenities/${hall.id}/book`, { starts_at: slot.starts_at })).body.error.code, 'slot_full');
  assert.equal((await ada.get(`${R}/amenities/${hall.id}/slots?date=${tomorrow()}`)).body.slots[2].mine, true);
  assert.equal((await ada.get(R + '/amenities')).body.bookings.length, 1);
  assert.equal((await mgr.get(E + '/bookings')).body.bookings[0].unit_label, '1');
});
await test('each house is held to its daily limit; odd times and outsiders are refused', async () => {
  const s = (await ada.get(`${R}/amenities/${hall.id}/slots?date=${tomorrow()}`)).body.slots;
  assert.equal((await ada.post(`${R}/amenities/${hall.id}/book`, { starts_at: s[4].starts_at })).body.error.code, 'house_limit');
  assert.equal((await tola.post(`${R}/amenities/${hall.id}/book`, { starts_at: slot.starts_at + 1800 })).status, 409, 'not a real slot');
  assert.equal((await out.post(`${R}/amenities/${hall.id}/book`, { starts_at: s[4].starts_at })).status, 404);
  assert.equal((await tola.post(`${R}/amenities/${hall.id}/book`, { starts_at: s[4].starts_at })).status, 201);
});
await test('a slot with room for several takes several houses, then stops', async () => {
  const court = (await mgr.post(E + '/amenities', { name: 'Court', slot_min: 60, capacity: 2, per_house_day: 3 })).body.amenity;
  const s = (await ada.get(`${R}/amenities/${court.id}/slots?date=${tomorrow()}`)).body.slots[1];
  assert.equal((await ada.post(`${R}/amenities/${court.id}/book`, { starts_at: s.starts_at })).status, 201);
  assert.equal((await tola.post(`${R}/amenities/${court.id}/book`, { starts_at: s.starts_at })).status, 201);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM amenity_bookings WHERE amenity_id = ? AND status = 'booked'").get(court.id).n, 2);
  const mgrBook = await mgr.post(`${R}/amenities/${court.id}/book`, { starts_at: s.starts_at });
  assert.equal(mgrBook.status, 404, 'a manager who is not a resident cannot book');
});
await test('residents cancel their own house\'s booking; the manager can cancel and tells the house why', async () => {
  assert.equal((await out.post(`${R}/bookings/${booking.id}/cancel`, {})).status, 404);
  assert.equal((await tola.post(`${R}/bookings/${booking.id}/cancel`, {})).status, 404, 'another house');
  assert.equal((await ada.post(`${R}/bookings/${booking.id}/cancel`, {})).status, 200);
  const again = (await ada.post(`${R}/amenities/${hall.id}/book`, { starts_at: slot.starts_at }));
  assert.equal(again.status, 201, 'the slot is free again'); 
  db.prepare('DELETE FROM notifications').run();
  assert.equal((await mgr.post(`${E}/bookings/${again.body.booking.id}/cancel`, { reason: 'Floor being polished' })).status, 200);
  assert.ok((await inbox(ada)).some((n) => n.kind === 'booking.cancelled' && /polished/.test(n.body)));
  assert.equal((await ada.post(`${E}/bookings/${again.body.booking.id}/cancel`, {})).status, 404);
});
await test('a switched-off amenity disappears; old bookings are cleaned up', async () => {
  assert.equal((await mgr.patch(`${E}/amenities/${hall.id}`, { active: false })).status, 200);
  assert.equal((await ada.get(`${R}/amenities/${hall.id}/slots?date=${tomorrow()}`)).status, 404);
  assert.ok(!(await ada.get(R + '/amenities')).body.amenities.some((a) => a.id === hall.id));
  db.prepare('UPDATE amenity_bookings SET ends_at = 1, starts_at = 0').run();
  await purge(env);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM amenity_bookings').get().n, 0);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

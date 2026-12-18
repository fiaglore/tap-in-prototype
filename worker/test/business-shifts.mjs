// Tap In for Business: overnight shifts and exit scans. Run with: node test/business-shifts.mjs
import assert from 'node:assert/strict';
import { client, makeEnv, signIn } from './harness.mjs';
import { minuteInShift, parseSchedule, shiftDay, withinSchedule } from '../src/lib/schedule.js';
import { buildAttendance } from '../src/routes/attendance.js';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);
const utc = (d, h, m = 0) => Date.UTC(2026, 9, d, h, m) / 1000; // 2026-10-12 is a Monday
const TZ = 0;

group('Overnight schedules');
const night = parseSchedule({ days: [0, 1, 2, 3, 4], from: '22:00', to: '06:00' }, 'Night');
await test('22:00 to 06:00 is accepted; equal start and end is not', () => {
  assert.deepEqual([night.from_min, night.to_min], [1320, 360]);
  assert.throws(() => parseSchedule({ from: '08:00', to: '08:00' }, 'x'), /different time/);
});
await test('the evening part is valid on the shift day and the morning part on the next day', () => {
  assert.equal(withinSchedule(night, utc(12, 23), TZ), true, 'Monday 23:00');
  assert.equal(withinSchedule(night, utc(13, 2), TZ), true, 'Tuesday 02:00 belongs to Monday\'s shift');
  assert.equal(withinSchedule(night, utc(13, 6), TZ), false, '06:00 is the end');
  assert.equal(withinSchedule(night, utc(13, 12), TZ), false, 'midday');
  assert.equal(withinSchedule(night, utc(17, 23), TZ), false, 'Saturday 23:00, not a shift day');
  assert.equal(withinSchedule(night, utc(18, 2), TZ), false, 'Sunday 02:00 follows Saturday, not a shift day');
  assert.equal(withinSchedule(night, utc(17, 2), TZ), true, 'Saturday 02:00 follows Friday\'s shift');
});
await test('early-morning hours count towards the day the shift began; minutes carry on past 24:00', () => {
  const mon = Math.floor(utc(12, 0) / 86400);
  assert.equal(shiftDay(night, utc(13, 2), TZ), mon);
  assert.equal(shiftDay(night, utc(12, 23), TZ), mon);
  assert.equal(shiftDay(parseSchedule({ from: '08:00', to: '18:00' }, 'Day'), utc(13, 2), TZ), mon + 1, 'a day shift does not move');
  assert.equal(minuteInShift(night, 10), 1450);
  assert.equal(minuteInShift(night, 1350), 1350);
});
await test('attendance: a night worker who arrives at 00:10 is late for 22:00 only by their clock, and the day is the day it began', () => {
  const people = [{ id: 'P1', name: 'Nia', status: 'active', group: 'Night', days_mask: night.days_mask, from_min: night.from_min, to_min: night.to_min }];
  const mon = Math.floor(utc(12, 0) / 86400);
  const r = buildAttendance({
    fromDay: mon, toDay: mon + 1, tz: TZ, grace: 15, people, visitors: [],
    scans: [{ at: utc(12, 21, 55), pass_id: 'P1' }, { at: utc(13, 2), pass_id: 'P1' }],
    exits: [{ at: utc(13, 6, 5), pass_id: 'P1' }]
  });
  const nia = r.people[0];
  assert.equal(nia.days_present, 1, 'one shift, not two days');
  const day = nia.days['2026-10-12'];
  assert.equal(day.first, '21:55');
  assert.equal(day.late, false);
  assert.equal(day.left, '06:05');
  assert.equal(day.hours, 8.2);
  assert.equal(nia.days['2026-10-13'], undefined);
  const late = buildAttendance({ fromDay: mon, toDay: mon, tz: TZ, grace: 15, people, visitors: [], scans: [{ at: utc(13, 0, 10), pass_id: 'P1' }] });
  assert.equal(late.people[0].days['2026-10-12'].late, true, '00:10 is 2h10 after a 22:00 start');
  assert.equal(late.people[0].avg_arrival, '00:10');
});

group('Exit scans');
const env = makeEnv();
let ipN = 1;
const freshIp = () => '10.131.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const org = await signIn(env, 'owner@shifts.test', freshIp(), 'Owner');
const off = (await org.post('/api/events', { kind: 'workplace', name: 'Night Plant', require_photo: false, zones: ['Gate'], tiers: [{ name: 'Staff', zones: ['Gate'] }] })).body;
const id = off.event.id;
const gate = off.zones[0].id;
const staffTier = off.tiers[0].id;
const desk = (await org.post(`/api/events/${id}/stewards`, { name: 'Exit desk' })).body;
const scan = (token, extra = {}) => client(env, freshIp()).post('/api/gate/scan', { token, zone_id: gate, ...extra }, { headers: { Authorization: 'Bearer ' + desk.key } });
let ada, adaToken;
await test('setup: one person with a pass', async () => {
  ada = await signIn(env, 'ada@shifts.test', freshIp(), 'Ada Obi');
  await org.post(`/api/events/${id}/people`, { tier_id: staffTier, people: [{ contact: 'ada@shifts.test', name: 'Ada Obi' }] });
  const w = (await ada.get('/api/me')).body.waiting[0];
  adaToken = (await ada.post('/api/claim', { invite_id: w.id })).body.pass.token;
  assert.ok(adaToken);
});
await test('on site until an exit scan; the exit is its own record and does not count as an entry', async () => {
  assert.equal((await scan(adaToken)).body.result, 'granted');
  let site = (await org.get(`/api/events/${id}/on-site`)).body;
  assert.equal(site.staff.find((s) => s.name === 'Ada Obi').left, false);
  const out = await scan(adaToken, { direction: 'out' });
  assert.equal(out.body.result, 'granted'); assert.equal(out.body.direction, 'out');
  site = (await org.get(`/api/events/${id}/on-site`)).body;
  assert.equal(site.staff.find((s) => s.name === 'Ada Obi').left, true);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM scans WHERE result = 'granted'").get().n, 1);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM exits').get().n, 1);
});
await test('an exit scan of something that is not a pass is refused, and exits are for offices only', async () => {
  assert.equal((await scan('nonsense', { direction: 'out' })).body.result, 'denied');
  const ev2 = (await org.post('/api/events', { name: 'Party', zones: ['Door'], tiers: [{ name: 'GA', zones: ['Door'], price_kobo: 0 }] })).body;
  const k = (await org.post(`/api/events/${ev2.event.id}/stewards`, { name: 'D' })).body.key;
  const r = await client(env, freshIp()).post('/api/gate/scan', { token: adaToken, zone_id: ev2.zones[0].id, direction: 'out' }, { headers: { Authorization: 'Bearer ' + k } });
  assert.equal(r.status, 400);
});
await test('the attendance report shows when they left and the hours, and the daily CSV carries both', async () => {
  // Fixed times, so the test does not depend on the hour it runs: in at 10:00 UTC yesterday, out at 19:00. (The office's day is
  // not UTC, so "now plus 9 hours" falls on another day whenever the test runs late in the evening.)
  const base = Math.floor(Date.now() / 86400000) * 86400 - 86400 + 10 * 3600;
  const day = new Date(base * 1000).toISOString().slice(0, 10);
  env.DB.raw.prepare("UPDATE scans SET at = ?").run(base);
  env.DB.raw.prepare("UPDATE exits SET at = ?").run(base + 9 * 3600);
  const r = (await org.get(`/api/events/${id}/attendance?from=${day}&to=${day}`)).body;
  const a = r.people.find((p) => p.name === 'Ada Obi');
  const d = a.days[day];
  assert.ok(d && d.hours >= 8.9 && d.hours <= 9.1, JSON.stringify(d));
  assert.match(d.left, /^\d\d:\d\d$/);
  const csv = (await org.get(`/api/events/${id}/attendance.csv?type=daily&from=${day}&to=${day}`)).body.split('\r\n');
  assert.match(csv[0], /Last exit scan,Hours$/);
  assert.match(csv[1], /,9(\.\d)?$/);
});

group('Self check-out');
const o2 = await signIn(env, 'owner2@shifts.test', freshIp(), 'Owner Two');
const off2 = (await o2.post('/api/events', { kind: 'workplace', name: 'Day Office', require_photo: false, zones: ['Front'], tiers: [{ name: 'Staff', zones: ['Front'] }] })).body;
const id2 = off2.event.id;
const HERE = { lat: 6.5244, lng: 3.3792 };
const near = { lat: HERE.lat + 0.0003, lng: HERE.lng, accuracy: 12 };
await o2.patch(`/api/events/${id2}/checkin/settings`, { ...HERE, radius_m: 150, selfie_mode: 'off', enabled: true, owner_ack: true });
const bola = await signIn(env, 'bola@shifts.test', freshIp(), 'Bola Ade');
await o2.post(`/api/events/${id2}/people`, { tier_id: off2.tiers[0].id, people: [{ contact: 'bola@shifts.test', name: 'Bola Ade' }] });
await bola.post('/api/claim', { invite_id: (await bola.get('/api/me')).body.waiting[0].id });
const code2 = async () => (await o2.get(`/api/events/${id2}/checkin/code`)).body.token;
await test('cannot check out before checking in; then check-in and check-out work, and the place is not stored for the exit', async () => {
  const t = await code2();
  assert.equal((await bola.post('/api/checkin/out', { token: t, ...near })).body.error.code, 'not_checked_in');
  const first = await bola.post('/api/checkin', { token: t, ...near });
  await bola.post('/api/checkin/consent', { token: t, notice_id: first.body.notice.id });
  assert.equal((await bola.post('/api/checkin', { token: t, ...near })).body.recorded, true);
  assert.equal((await bola.post('/api/checkin/out', { token: t, lat: 7, lng: 4, accuracy: 10 })).body.error.code, 'outside_location', 'check out from the office, not from home');
  const out = await bola.post('/api/checkin/out', { token: t, ...near });
  assert.equal(out.status, 201, JSON.stringify(out.body));
  assert.equal((await bola.post('/api/checkin/out', { token: t, ...near })).body.error.code, 'not_checked_in', 'already out');
  const cols = Object.keys(env.DB.raw.prepare('SELECT * FROM exits LIMIT 1').get());
  assert.ok(!cols.includes('lat') && !cols.includes('selfie_b64'));
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

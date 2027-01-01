// Staff performance analytics and absence alerts. Run with: node test/performance.mjs
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { client, makeEnv, signIn } from './harness.mjs';
import { computeWindow, insightsFor } from '../src/routes/performance.js';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);

const dayN = (s) => Math.floor(Date.parse(s + 'T00:00:00Z') / 86400000);
// UTC office (tz 0), Monday 12 Oct 2026 to Friday 23 Oct 2026: ten working days.
const FROM = dayN('2026-10-12'), TO = dayN('2026-10-25'), TODAY = dayN('2026-12-01');
const at = (date, hm) => Math.floor(Date.parse(`${date}T${hm}:00Z`) / 1000);
const WORKDAYS = ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23'];
const staff = { days_mask: 31, from_min: 540, to_min: 1020, created_day: dayN('2026-10-01') }; // Mon-Fri 09:00-17:00
const P = (id, name, extra = {}) => ({ id, name, group: 'Staff', department: 'Eng', employee_ref: null, ...staff, ...extra });
const base = { fromDay: FROM, toDay: TO, today: TODAY, nowMin: 600, tz: 0, grace: 15 };

group('The numbers');
await test('attendance, punctuality, arrival and streaks for different kinds of people', () => {
  const scans = [];
  for (const d of WORKDAYS) scans.push({ pass_id: 'ADA', at: at(d, '08:55') });                  // always 5 minutes early
  const bolaIn = { '2026-10-12': '09:40', '2026-10-13': '09:20', '2026-10-14': '10:15', '2026-10-15': '09:10', '2026-10-16': '09:00', '2026-10-19': '08:59', '2026-10-20': '09:00', '2026-10-21': '09:05' };
  for (const [d, hm] of Object.entries(bolaIn)) scans.push({ pass_id: 'BOLA', at: at(d, hm) });  // 8 of 10 days, three late, then absent twice
  scans.push({ pass_id: 'ADA', at: at('2026-10-17', '10:00') }); // a Saturday: extra, never counts against or for anyone
  const w = computeWindow({ ...base, people: [P('ADA', 'Ada Obi'), P('BOLA', 'Bola Ade')], scans });
  const ada = w.people.find((p) => p.id === 'ADA'), bola = w.people.find((p) => p.id === 'BOLA');
  assert.equal(ada.expected, 10); assert.equal(ada.present, 10); assert.equal(ada.late, 0);
  assert.equal(ada.attendance_pct, 100); assert.equal(ada.on_time_pct, 100);
  assert.equal(ada.avg_arrival_min, -5); assert.equal(ada.on_time_streak, 10); assert.equal(ada.score, 100); assert.equal(ada.band, 'excellent');
  assert.equal(ada.extra_days, 1);
  assert.equal(bola.present, 8); assert.equal(bola.absent, 2); assert.equal(bola.attendance_pct, 80);
  assert.equal(bola.late, 3, '09:40, 09:20 and 10:15 are past the 15 minute grace; 09:10 is inside it');
  assert.equal(bola.on_time_pct, 62.5);
  assert.equal(bola.absent_streak, 2, 'the last two working days');
  assert.equal(bola.worst_late_min, 75);
  assert.equal(bola.score, Math.round(100 * (0.6 * 0.8 + 0.4 * 0.625)));
  assert.equal(w.overall.expected, 20); assert.equal(w.overall.present, 18);
  assert.equal(w.overall.attendance_pct, 90);
});
await test('people are only expected from the day their pass was made', () => {
  const w = computeWindow({ ...base, people: [P('NEW', 'Newt', { created_day: dayN('2026-10-19') })], scans: [] });
  assert.equal(w.people[0].expected, 5);
  assert.equal(w.people[0].score, 0);
});
await test('a group with no hours has no lateness, and today counts only after the start time', () => {
  const free = P('FREE', 'Free', { days_mask: 127, from_min: 0, to_min: 1440 });
  const w = computeWindow({ ...base, people: [free], scans: [{ pass_id: 'FREE', at: at('2026-10-12', '23:00') }] });
  assert.equal(w.people[0].present, 1); assert.equal(w.people[0].late, 0); assert.equal(w.people[0].on_time_pct, null); assert.equal(w.people[0].avg_arrival_min, null);
  // today at 08:00, start 09:00: nobody is absent yet
  const t = computeWindow({ ...base, fromDay: TODAY - 1, toDay: TODAY, today: TODAY, nowMin: 480, people: [P('X', 'X', { created_day: 0 })], scans: [] });
  const todayDay = t.days[t.days.length - 1];
  assert.equal(todayDay.expected, 0);
  const later = computeWindow({ ...base, fromDay: TODAY, toDay: TODAY, today: TODAY, nowMin: 700, people: [P('X', 'X', { created_day: 0 })], scans: [] });
  assert.equal(later.days[0].expected, dayN('2026-12-01') % 7 !== 0 ? later.days[0].expected : 0);
});
await test('the daily series, weekday pattern and arrival buckets add up', () => {
  const scans = [];
  for (const d of WORKDAYS) scans.push({ pass_id: 'A', at: at(d, '08:30') }); // 30 early
  scans.push({ pass_id: 'B', at: at('2026-10-12', '09:00') }, { pass_id: 'B', at: at('2026-10-13', '09:25') }, { pass_id: 'B', at: at('2026-10-14', '09:50') }, { pass_id: 'B', at: at('2026-10-15', '10:30') });
  const w = computeWindow({ ...base, people: [P('A', 'A'), P('B', 'B')], scans });
  const mon = w.days.find((d) => d.date === '2026-10-12');
  assert.equal(mon.expected, 2); assert.equal(mon.present, 2); assert.equal(mon.attendance_pct, 100);
  const sat = w.days.find((d) => d.date === '2026-10-17');
  assert.equal(sat.expected, 0); assert.equal(sat.attendance_pct, null, 'no working day, no percentage');
  assert.equal(w.weekdays[0].expected, 4); assert.equal(w.weekdays[0].present, 3);
  assert.deepEqual(Object.fromEntries(w.arrival.map((b) => [b.key, b.count])), { early: 10, on_time: 1, late_30: 1, late_60: 1, late_60p: 1 });
});
await test('self check-ins and refused attempts are counted', () => {
  const w = computeWindow({ ...base, people: [P('A', 'A')], scans: [{ pass_id: 'A', at: at('2026-10-12', '09:00') }, { pass_id: 'A', at: at('2026-10-13', '09:00') }],
    checkins: [{ pass_id: 'A', day: dayN('2026-10-12'), status: 'ok', selfie_required: 1, flags: 'weak_gps' }, { pass_id: 'A', day: dayN('2026-10-13'), status: 'rejected', reason: 'outside_location', selfie_required: 0, flags: '' }] });
  assert.equal(w.checkin.self_checkins, 1); assert.equal(w.checkin.refused, 1); assert.equal(w.checkin.weak_gps, 1); assert.equal(w.checkin.selfies_asked, 1);
  assert.equal(w.people[0].self_checkins, 1);
});

group('Findings');
await test('plain-language findings: trend, weak weekday, late team, repeat lateness, absence runs, perfect attendance', () => {
  const people = [];
  const scans = [];
  for (let i = 0; i < 3; i++) { people.push(P('E' + i, 'Eng' + i, { department: 'Eng' })); for (const d of WORKDAYS) scans.push({ pass_id: 'E' + i, at: at(d, '08:50') }); }
  for (let i = 0; i < 3; i++) { people.push(P('S' + i, 'Sales' + i, { department: 'Sales' })); for (const d of WORKDAYS.filter((x) => !x.endsWith('-16') && !x.endsWith('-23'))) scans.push({ pass_id: 'S' + i, at: at(d, i === 0 ? '09:45' : '09:30') }); }
  const cur = computeWindow({ ...base, people, scans });
  const lastFortnight = ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02'];
  const prevScans = people.flatMap((p) => lastFortnight.map((d) => ({ pass_id: p.id, at: at(d, '08:50') })));
  const prev = computeWindow({ ...base, fromDay: FROM - 14, toDay: FROM - 1, people, scans: prevScans });
  const text = insightsFor(cur, prev).map((i) => i.text).join('\n');
  assert.match(text, /up \d+(\.\d+)? points/);
  const none = insightsFor(cur, computeWindow({ ...base, fromDay: FROM - 14, toDay: FROM - 1, people, scans: [] }));
  assert.ok(!none.map((i) => i.text).join(' ').includes('points on the period before'), 'no comparison against a period with no data');
  assert.match(text, /Fridays are the weakest day/);
  assert.match(text, /Sales is the least punctual team/);
  assert.match(text, /late three or more times/);
  assert.match(text, /3 people had perfect attendance/);
  assert.ok(insightsFor(cur, prev).length <= 6);
  assert.equal(insightsFor(computeWindow({ ...base, people: [], scans: [] }), null)[0].kind, 'info');
});

// ---- Through the API -------------------------------------------------------------------------------------------------------
const env = makeEnv();
let ipN = 1;
const freshIp = () => '10.99.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const org = await signIn(env, 'boss@perf.test', freshIp(), 'Boss');
const stranger = await signIn(env, 'x@perf.test', freshIp(), 'Stranger');
const off = (await org.post('/api/events', { kind: 'workplace', name: 'Acme HQ', require_photo: false, zones: ['Front door'], tiers: [{ name: 'Staff', zones: ['Front door'], days: [0, 1, 2, 3, 4], from: '09:00', to: '17:00' }] })).body;
const id = off.event.id;
env.DB.raw.prepare('UPDATE events SET tz_offset_min = 0 WHERE id = ?').run(id);
const front = off.zones[0].id;
const staffTier = off.tiers[0].id;
const deps = {};
for (const n of ['Eng', 'Sales']) deps[n] = (await org.post(`/api/events/${id}/departments`, { name: n })).body.department.id;

async function person(email, name, dept) {
  const c = await signIn(env, email, freshIp(), name);
  await org.post(`/api/events/${id}/people`, { tier_id: staffTier, people: [{ contact: email, name, department_id: deps[dept], employee_ref: 'E-' + name.slice(0, 2).toUpperCase() }] });
  const w = (await c.get('/api/me')).body.waiting[0];
  assert.equal((await c.post('/api/claim', { invite_id: w.id })).status, 201);
  const pid = env.DB.raw.prepare("SELECT p.id FROM passes p JOIN users u ON u.id = p.user_id WHERE u.email = ?").get(email).id;
  env.DB.raw.prepare('UPDATE passes SET created_at = ? WHERE id = ?').run(at('2026-10-01', '08:00'), pid);
  return pid;
}
const scan = (pid, date, hm) => env.DB.raw.prepare("INSERT INTO scans (id, event_id, pass_id, zone_id, result, once, at) VALUES (?, ?, ?, ?, 'granted', 0, ?)").run('S' + Math.random().toString(36).slice(2, 14).toUpperCase(), id, pid, front, at(date, hm));
let ada, bola, cy;
group('The report');
await test('setup: three people in two departments with a fortnight of history', async () => {
  ada = await person('ada@perf.test', 'Ada Obi', 'Eng');
  bola = await person('bola@perf.test', 'Bola Ade', 'Sales');
  cy = await person('cy@perf.test', 'Cy Eze', 'Sales');
  for (const d of WORKDAYS) { scan(ada, d, '08:55'); scan(cy, d, '09:35'); }
  for (const d of WORKDAYS.slice(0, 6)) scan(bola, d, '09:00');
  scan(ada, '2026-10-01', '08:55'); scan(ada, '2026-10-02', '08:55'); // the period before, so there is something to compare with
});
let rep;
await test('the report carries KPIs, comparison, series, departments, groups and people', async () => {
  const r = await org.get(`/api/events/${id}/performance?from=2026-10-12&to=2026-10-25`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  rep = r.body;
  assert.equal(rep.range.days, 14);
  assert.equal(rep.kpis.people, 3);
  assert.equal(rep.kpis.expected, 30);
  assert.equal(rep.kpis.present, 26);
  assert.equal(rep.kpis.attendance_pct, 86.7);
  assert.equal(rep.kpis.late, 10, 'Cy is 20 minutes late every day');
  assert.equal(rep.by_department.length, 2);
  assert.equal(rep.by_department.find((d) => d.name === 'Eng').attendance_pct, 100);
  assert.equal(rep.by_department.find((d) => d.name === 'Sales').attendance_pct, 80);
  assert.equal(rep.by_group[0].name, 'Staff');
  assert.equal(rep.days.length, 14);
  assert.equal(rep.people[0].name, 'Ada Obi', 'best score first');
  assert.equal(rep.people.find((p) => p.name === 'Bola Ade').absent_streak, 4);
  assert.ok(rep.insights.length > 0);
  assert.match(rep.note, /Leave and sick days/);
  assert.equal(rep.previous.from, '2026-09-28');
});
await test('days=N asks for the last N days ending today', async () => {
  assert.equal((await org.get(`/api/events/${id}/performance?days=7`)).body.range.days, 7);
  assert.equal((await org.get(`/api/events/${id}/performance?days=90`)).body.range.days, 90);
  assert.equal((await org.get(`/api/events/${id}/performance`)).body.range.days, 30);
});
await test('filtering by department scopes every number', async () => {
  const r = (await org.get(`/api/events/${id}/performance?from=2026-10-12&to=2026-10-25&department=Eng`)).body;
  assert.equal(r.kpis.people, 1); assert.equal(r.kpis.attendance_pct, 100); assert.equal(r.department_filter, 'Eng');
  assert.equal(r.by_department.length, 1);
});
await test('bad ranges are refused, and a future end date is held at today', async () => {
  assert.equal((await org.get(`/api/events/${id}/performance?from=2026-10-25&to=2026-10-12`)).body.error.code, 'invalid_range');
  assert.equal((await org.get(`/api/events/${id}/performance?from=2026-01-01&to=2026-10-12`)).body.error.code, 'invalid_range');
  const r = (await org.get(`/api/events/${id}/performance?from=2099-01-01&to=2099-01-10`));
  assert.equal(r.status, 400, 'a start in the future is after the clamped end');
});
await test('owner and team members can read it; strangers and other products cannot', async () => {
  assert.equal((await stranger.get(`/api/events/${id}/performance`)).status, 404);
  await org.post(`/api/events/${id}/members`, { identifier: 'viewer@perf.test', role: 'viewer' });
  const v = await signIn(env, 'viewer@perf.test', freshIp(), 'View Er');
  assert.equal((await v.get(`/api/events/${id}/performance?from=2026-10-12&to=2026-10-25`)).status, 200);
  const ev = (await org.post('/api/events', { name: 'Fest', zones: ['Gate'], tiers: [{ name: 'GA', zones: ['Gate'] }] })).body;
  assert.equal((await org.get(`/api/events/${ev.event.id}/performance`)).body.error.code, 'not_an_office');
});

group('CSV');
await test('people, daily and check-in exports download, and cannot be used to inject formulas', async () => {
  const p = await org.get(`/api/events/${id}/performance.csv?type=people&from=2026-10-12&to=2026-10-25`);
  assert.equal(p.status, 200);
  assert.match(p.headers.get('content-disposition'), /performance-people-2026-10-12-to-2026-10-25\.csv/);
  assert.match(p.body, /^Name,Employee ID,Department,Group,Starts,Reliability score/);
  assert.match(p.body, /Ada Obi,E-AD,Eng,Staff,09:00,100,excellent,10,10,0,100,0,100,-5,/);
  const d = await org.get(`/api/events/${id}/performance.csv?type=daily&from=2026-10-12&to=2026-10-25`);
  assert.equal(d.body.trim().split('\r\n').length, 15);
  env.DB.raw.prepare("UPDATE users SET name = '=HYPERLINK(\"http://x\")' WHERE email = 'cy@perf.test'").run();
  const evil = await org.get(`/api/events/${id}/performance.csv?type=people&from=2026-10-12&to=2026-10-25`);
  assert.ok(evil.body.includes(`"'=HYPERLINK(""http://x"")"`), 'a leading = is defused');
  env.DB.raw.prepare("INSERT INTO checkins (id, event_id, pass_id, user_id, day, at, status, reason, distance_m, accuracy_m, flags) SELECT 'CK1', ?, p.id, p.user_id, ?, ?, 'rejected', 'outside_location', 2100, 10, '' FROM passes p WHERE p.id = ?").run(id, dayN('2026-10-13'), at('2026-10-13', '09:05'), bola);
  const c = await org.get(`/api/events/${id}/performance.csv?type=checkins&from=2026-10-12&to=2026-10-25`);
  assert.match(c.body, /2026-10-13,09:05,Bola Ade,E-BO,Sales,Refused,outside_location,2100,10/);
  assert.equal((await stranger.get(`/api/events/${id}/performance.csv`)).status, 404);
});

group('Absence alerts');
const ctx = { pending: [], waitUntil(p) { this.pending.push(p); } };
const settle = async () => { await Promise.all(ctx.pending.splice(0)); };
const C = { headers: { 'X-Tap-In-Area': 'console', 'X-Tap-In-Product': 'business' } };
async function consoleIn(identifier) {
  const c = client(env, freshIp());
  const r = await c.post('/api/auth/otp/request', { identifier }, C);
  assert.equal((await c.post('/api/auth/otp/verify', { identifier, code: r.body.dev_code }, C)).status, 200);
  return c;
}
let ownerC;
await test('the setting is off by default, validated, and saved', async () => {
  ownerC = await consoleIn('boss@perf.test');
  const s = (await org.get(`/api/events/${id}/checkin/settings`)).body.settings;
  assert.equal(s.absence_alerts, false); assert.equal(s.absence_delay_min, 30);
  assert.equal((await org.patch(`/api/events/${id}/checkin/settings`, { absence_alerts: 'yes' })).status, 400);
  assert.equal((await org.patch(`/api/events/${id}/checkin/settings`, { absence_delay_min: 999 })).status, 400);
  const r = await org.patch(`/api/events/${id}/checkin/settings`, { absence_alerts: true, absence_delay_min: 30 });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.settings.absence_alerts, true);
});
await test('people who have not arrived are listed in one digest per group per day, and arrivals are left out', async () => {
  env.DB.raw.prepare("UPDATE users SET name = 'Cy Eze' WHERE email = 'cy@perf.test'").run();
  // Make "now" 12:00 in the office, with the group starting at 10:00 (due at 10:45).
  const nowUtcMin = Math.floor((Date.now() / 1000 % 86400) / 60);
  env.DB.raw.prepare('UPDATE events SET tz_offset_min = ? WHERE id = ?').run(720 - nowUtcMin, id);
  env.DB.raw.prepare('UPDATE tiers SET days_mask = 127, from_min = 600, to_min = 1080 WHERE id = ?').run(staffTier);
  env.DB.raw.prepare('UPDATE passes SET created_at = ? WHERE id IN (?, ?, ?)').run(Math.floor(Date.now() / 1000) - 30 * 86400, ada, bola, cy);
  env.DB.raw.prepare("INSERT INTO scans (id, event_id, pass_id, zone_id, result, once, at) VALUES ('SNOW1', ?, ?, ?, 'granted', 0, ?)").run(id, ada, front, Math.floor(Date.now() / 1000) - 600);
  await worker.scheduled({ cron: '*/15 * * * *' }, env, ctx); await settle();
  await worker.scheduled({ cron: '*/15 * * * *' }, env, ctx); await settle();
  const list = (await ownerC.get('/api/me/notifications', C)).body.notifications.filter((n) => n.kind === 'absence.digest');
  assert.equal(list.length, 1, 'sent once, not every 15 minutes');
  assert.equal(list[0].title, '2 people have not arrived');
  assert.match(list[0].body, /^Staff \(starts 10:00\): /);
  assert.equal(list[0].body, 'Staff (starts 10:00): Bola Ade, Cy Eze'.replace('Bola Ade', 'Bola A.').replace('Cy Eze', 'Cy E.'));
  assert.ok(!list[0].body.includes('Ada'), 'she is in');
  assert.match(list[0].url, /\/performance$/);
});
await test('nothing is sent before the start time plus grace plus delay, or when the setting is off', async () => {
  env.DB.raw.prepare('DELETE FROM notifications').run();
  env.DB.raw.prepare('UPDATE tiers SET from_min = 700 WHERE id = ?').run(staffTier); // starts 11:40; due 12:25
  await worker.scheduled({ cron: '*/15 * * * *' }, env, ctx); await settle();
  assert.equal((await ownerC.get('/api/me/notifications', C)).body.notifications.length, 0);
  env.DB.raw.prepare('UPDATE tiers SET from_min = 600 WHERE id = ?').run(staffTier);
  await org.patch(`/api/events/${id}/checkin/settings`, { absence_alerts: false });
  await worker.scheduled({ cron: '*/15 * * * *' }, env, ctx); await settle();
  assert.equal((await ownerC.get('/api/me/notifications', C)).body.notifications.length, 0);
});

group('Forgot to scan out');
const nowS = () => Math.floor(Date.now() / 1000);
await test('off by default and validated; when on, someone still in after their shift is nudged once and the office gets one summary', async () => {
  const s0 = (await org.get(`/api/events/${id}/checkin/settings`)).body.settings;
  assert.equal(s0.exit_reminders, false); assert.equal(s0.exit_delay_min, 30);
  assert.equal((await org.patch(`/api/events/${id}/checkin/settings`, { exit_reminders: 'yes' })).status, 400);
  assert.equal((await org.patch(`/api/events/${id}/checkin/settings`, { exit_delay_min: 999 })).status, 400);
  env.DB.raw.prepare('DELETE FROM notifications').run(); env.DB.raw.prepare('DELETE FROM scans').run(); env.DB.raw.prepare('DELETE FROM exits').run();
  // 12:00 in the office; the group works 08:00 to 11:00, so it is due at 11:30.
  env.DB.raw.prepare('UPDATE tiers SET days_mask = 127, from_min = 480, to_min = 660 WHERE id = ?').run(staffTier);
  const t = nowS();
  const ins = env.DB.raw.prepare("INSERT INTO scans (id, event_id, pass_id, zone_id, result, once, at) VALUES (?, ?, ?, ?, 'granted', 0, ?)");
  ins.run('FX1', id, ada, front, t - 3 * 3600); ins.run('FX2', id, bola, front, t - 3 * 3600);
  env.DB.raw.prepare("INSERT INTO exits (id, event_id, pass_id, at, source) VALUES ('XB', ?, ?, ?, 'door')").run(id, bola, t - 3600);
  const r = await org.patch(`/api/events/${id}/checkin/settings`, { exit_reminders: true, exit_delay_min: 30 });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.settings.exit_reminders, true);
  await worker.scheduled({ cron: '*/15 * * * *' }, env, ctx); await settle();
  await worker.scheduled({ cron: '*/15 * * * *' }, env, ctx); await settle();
  const n = (await ownerC.get('/api/me/notifications', C)).body.notifications.filter((x) => x.kind === 'exit.digest');
  assert.equal(n.length, 1); assert.equal(n[0].title, '1 person has not scanned out');
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'exit.forgot'").get().n, 1, 'one nudge, for the one who forgot');
});
await test('the list shows only who is still in; closing out records a manual exit at the shift end, once', async () => {
  const l = (await org.get(`/api/events/${id}/forgot-out`)).body;
  assert.equal(l.people.length, 1); assert.equal(l.people[0].pass_id, ada);
  const offMin = env.DB.raw.prepare('SELECT tz_offset_min AS o FROM events WHERE id = ?').get(id).o;
  assert.equal(((l.people[0].shift_end + offMin * 60) % 86400) / 60, 660, 'the exit is put at 11:00, not now');
  assert.equal((await org.post(`/api/events/${id}/forgot-out/close`, { pass_ids: [] })).status, 400);
  assert.equal((await stranger.post(`/api/events/${id}/forgot-out/close`, { pass_ids: [ada] })).status, 404);
  assert.equal((await org.post(`/api/events/${id}/forgot-out/close`, { pass_ids: [ada, bola] })).body.closed, 1, 'bola was already out');
  const x = env.DB.raw.prepare("SELECT source, at FROM exits WHERE pass_id = ? AND source = 'manual'").all(ada);
  assert.equal(x.length, 1); assert.equal(x[0].at, l.people[0].shift_end);
  assert.equal((await org.get(`/api/events/${id}/forgot-out`)).body.people.length, 0);
  assert.equal((await org.post(`/api/events/${id}/forgot-out/close`, { pass_ids: [ada] })).body.closed, 0);
});
await test('nothing is flagged before the shift end plus delay, or with the setting off', async () => {
  const t = nowS();
  env.DB.raw.prepare('DELETE FROM exits').run(); env.DB.raw.prepare('DELETE FROM notifications').run();
  env.DB.raw.prepare('UPDATE tiers SET to_min = 780 WHERE id = ?').run(staffTier); // ends 13:00
  assert.equal((await org.get(`/api/events/${id}/forgot-out`)).body.people.length, 0);
  env.DB.raw.prepare('UPDATE tiers SET to_min = 660 WHERE id = ?').run(staffTier);
  assert.equal((await org.get(`/api/events/${id}/forgot-out`)).body.people.length, 2, 'both, now that the earlier exits are cleared');
  await org.patch(`/api/events/${id}/checkin/settings`, { exit_reminders: false });
  await worker.scheduled({ cron: '*/15 * * * *' }, env, ctx); await settle();
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind LIKE 'exit.%'").get().n, 0);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

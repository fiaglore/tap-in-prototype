// Tap In Residence: resident reports. Run with: node test/residence-reports.mjs
import assert from 'node:assert/strict';
import { makeEnv, signIn } from './harness.mjs';
import { purge } from '../src/index.js';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 5).join('\n       ')); } }
const group = (t) => console.log('\n' + t);
const env = makeEnv();
let ipN = 1; const freshIp = () => '10.161.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const on = (email, name) => signIn(env, email, freshIp(), name);
const R = '/api/residence';
const inbox = async (c, area = 'app') => { if (area === 'console') await c.post('/api/auth/console/link', {}); return (await c.get('/api/me/notifications', { headers: { 'X-Tap-In-Area': area, 'X-Tap-In-Product': 'residence' } })).body; };

const mgr = await on('mgr@rep.test', 'Mary Manager');
const estate = (await mgr.post(R + '/estates', { name: 'Report Court', city: 'Lagos' })).body.estate;
const E = R + '/estates/' + estate.id;
await mgr.post(E + '/units', { labels: ['1', '2'] });
await mgr.post(E + '/residents/import', { text: 'ada@rep.test, 1, Ada\ntola@rep.test, 2, Tola' });
const ada = await on('ada@rep.test', 'Ada'), tola = await on('tola@rep.test', 'Tola');
await ada.get(R + '/me'); await tola.get(R + '/me');
const outsider = await on('out@rep.test', 'Olu');
let rid;

group('Reporting a problem');
await test('a resident reports a problem; the manager is told and sees it with the house', async () => {
  const r = await ada.post(R + '/reports', { category: 'water', title: 'No water since morning', details: 'The whole block', urgent: true });
  assert.equal(r.status, 201, JSON.stringify(r.body)); rid = r.body.report.id;
  assert.equal(r.body.report.status, 'open'); assert.equal(r.body.report.house, '1');
  const l = (await mgr.get(E + '/reports')).body;
  assert.equal(l.reports.length, 1); assert.equal(l.reports[0].reporter, 'Ada'); assert.equal(l.reports[0].category_label, 'Water'); assert.equal(l.reports[0].urgent, true); assert.equal(l.counts.open, 1);
});
await test('the manager gets an alert on the console bell', async () => {
  const b = await inbox(mgr, 'console');
  assert.ok(b.notifications.some((n) => n.kind === 'report.new' && /Urgent report from 1/.test(n.title)), JSON.stringify(b.notifications.map((n) => n.title)));
});
await test('each resident sees only their own reports', async () => {
  assert.equal((await ada.get(R + '/reports')).body.reports.length, 1);
  assert.equal((await tola.get(R + '/reports')).body.reports.length, 0);
});
await test('bad input and non-residents are refused', async () => {
  assert.equal((await outsider.post(R + '/reports', { category: 'water', title: 'Hello there' })).status, 404);
  assert.equal((await ada.post(R + '/reports', { category: 'nonsense', title: 'Hello there' })).status, 400);
  assert.equal((await ada.post(R + '/reports', { category: 'power', title: 'x' })).status, 400);
});

group('The manager moves it along');
await test('a resident or outsider cannot read or change the manager side', async () => {
  assert.equal((await ada.get(E + '/reports')).status, 404);
  assert.equal((await outsider.get(E + '/reports')).status, 404);
  assert.equal((await ada.post(E + '/reports/' + rid, { status: 'resolved' })).status, 404);
});
await test('status and a note go to the resident, who is told', async () => {
  const r = await mgr.post(E + '/reports/' + rid, { status: 'in_progress', note: 'Plumber coming at 2 pm' });
  assert.equal(r.status, 200); assert.equal(r.body.report.status_label, 'Being handled');
  const mine = (await ada.get(R + '/reports')).body.reports[0];
  assert.equal(mine.status, 'in_progress'); assert.equal(mine.note, 'Plumber coming at 2 pm');
  const b = await inbox(ada);
  assert.ok(b.notifications.some((n) => n.kind === 'report.update' && /Being handled: No water/.test(n.title)));
  assert.equal((await mgr.post(E + '/reports/' + rid, { status: 'lost' })).status, 400);
});
await test('resolving it stamps the time; resolved reports list last and filter by status', async () => {
  await ada.post(R + '/reports', { category: 'roads', title: 'Pothole at the gate' });
  await mgr.post(E + '/reports/' + rid, { status: 'resolved' });
  const l = (await mgr.get(E + '/reports')).body;
  assert.deepEqual(l.reports.map((x) => x.status), ['open', 'resolved']); assert.ok(l.reports[1].resolved_at);
  assert.equal((await mgr.get(E + '/reports?status=resolved')).body.reports.length, 1);
  assert.deepEqual(l.counts, { open: 1, in_progress: 0, resolved: 1 });
});
await test('ten reports a day at most', async () => {
  let last;
  for (let i = 0; i < 9; i++) last = await ada.post(R + '/reports', { category: 'other', title: 'Report number ' + i });
  assert.equal(last.status === 201 || last.status === 429, true);
  const over = await ada.post(R + '/reports', { category: 'other', title: 'One too many' });
  assert.equal(over.status, 429);
});
await test('resolved reports are erased after a year', async () => {
  env.DB.raw.prepare("UPDATE estate_reports SET resolved_at = 1 WHERE status = 'resolved'").run();
  await purge(env);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM estate_reports WHERE status = 'resolved'").get().n, 0);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

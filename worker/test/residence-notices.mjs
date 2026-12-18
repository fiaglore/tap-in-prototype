// Tap In Residence: manager edits (estate details, moving a resident) and the notice board. Run with: node test/residence-notices.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeEnv, signIn } from './harness.mjs';
import { purge } from '../src/index.js';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 5).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);

const env = makeEnv();
let ipN = 1;
const freshIp = () => '10.93.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const on = (email, name) => signIn(env, email, freshIp(), name);
const R = '/api/residence';
const inbox = async (c, area = 'app') => { if (area === 'console') await c.post('/api/auth/console/link', {}); return (await c.get('/api/me/notifications', { headers: { 'X-Tap-In-Area': area, 'X-Tap-In-Product': 'residence' } })).body.notifications; };

const mgr = await on('mgr@notice.test', 'Mary Manager');
const estate = (await mgr.post(R + '/estates', { name: 'Notice Court', city: 'Lagos' })).body.estate;
const E = R + '/estates/' + estate.id;
await mgr.post(E + '/units', { labels: ['1', '2', '3'] });
await mgr.post(E + '/residents/import', { text: 'ada@notice.test, 1, Ada\ntola@notice.test, 2, Tola' });
await mgr.post(E + '/staff', { contact: 'guard@notice.test', role: 'security' });
const ada = await on('ada@notice.test', 'Ada'), tola = await on('tola@notice.test', 'Tola'), guard = await on('guard@notice.test', 'Guard');
await ada.get(R + '/me'); await tola.get(R + '/me'); await guard.get(R + '/me');
const outsider = await on('outsider@notice.test', 'Olu');

group('Editing the estate');
await test('the manager renames the estate and the new name shows to residents', async () => {
  const r = await mgr.patch(E, { name: 'Palm Gardens', city: 'Abuja', address: '5 Cedar Road' });
  assert.equal(r.status, 200); assert.equal(r.body.estate.name, 'Palm Gardens'); assert.equal(r.body.estate.city, 'Abuja');
  assert.equal((await ada.get(R + '/me')).body.resident[0].estate.name, 'Palm Gardens');
  assert.equal((await mgr.patch(E, { name: '' })).status, 400);
  assert.equal((await outsider.patch(E, { name: 'Mine' })).status, 404);
  assert.equal((await ada.patch(E, { name: 'Mine' })).status, 404, 'a resident cannot rename the estate');
});

group('Moving a resident');
const units = Object.fromEntries((await mgr.get(E + '/units')).body.units.map((u) => [u.label, u.id]));
const rid = async (who) => (await mgr.get(E + '/residents?q=' + who)).body.residents[0];
await test('moving puts the person in the other house and cancels their visitors for the old one', async () => {
  const v = await ada.post(R + '/visits', { unit_id: units['1'], type: 'guest', name: 'Bayo' });
  assert.equal(v.status, 201, JSON.stringify(v.body));
  const a = await rid('ada');
  const r = await mgr.patch(E + '/residents/' + a.id, { house: '3' });
  assert.equal(r.status, 200); assert.equal(r.body.moved, true);
  assert.equal((await rid('ada')).unit.label, '3');
  const mine = (await ada.get(R + '/visits')).body.visits;
  assert.ok(mine.every((x) => x.status !== 'active'), 'the old house visit no longer works');
  assert.equal((await ada.get(R + '/me')).body.resident[0].unit.label, '3');
});
await test('moving to a house that does not exist, or one the person is already in, is refused; a plain rename still works', async () => {
  const a = await rid('ada');
  assert.equal((await mgr.patch(E + '/residents/' + a.id, { house: 'Nowhere' })).status, 404);
  const t = await rid('tola');
  assert.equal((await mgr.patch(E + '/residents/' + t.id, { house: '2' })).body.moved, false, 'same house: nothing moves');
  assert.equal((await mgr.patch(E + '/residents/' + t.id, { name: 'Tola T' })).status, 200);
  assert.equal((await rid('tola')).name, 'Tola T');
  assert.equal((await outsider.patch(E + '/residents/' + a.id, { house: '1' })).status, 404);
});

group('The notice board');
let notice;
await test('a manager posts a notice; residents and the gate read it and are alerted', async () => {
  const r = await mgr.post(E + '/notices', { title: 'Water off Saturday', body: '9am to 1pm', pinned: true });
  assert.equal(r.status, 201); notice = r.body.notice;
  for (const who of [ada, tola, guard]) {
    const n = (await who.get(R + '/notices')).body.notices;
    assert.equal(n.length, 1); assert.equal(n[0].title, 'Water off Saturday'); assert.equal(n[0].estate, 'Palm Gardens'); assert.equal(n[0].pinned, true);
  }
  assert.ok((await inbox(ada)).some((n) => n.kind === 'notice.posted' && /Water off/.test(n.title)));
  assert.ok((await inbox(guard, 'console')).some((n) => n.kind === 'notice.posted'));
});
await test('a residents-only notice is not shown to the gate', async () => {
  assert.equal((await mgr.post(E + '/notices', { title: 'Levy reminder', audience: 'residents' })).status, 201);
  assert.equal((await tola.get(R + '/notices')).body.notices.length, 2);
  assert.equal((await guard.get(R + '/notices')).body.notices.length, 1);
  assert.equal((await mgr.get(E + '/notices')).body.notices.length, 2);
});
await test('strangers see nothing, only managers post, and bad input is refused', async () => {
  assert.equal((await outsider.get(R + '/notices')).body.notices.length, 0);
  assert.equal((await ada.post(E + '/notices', { title: 'Hello everyone' })).status, 404);
  assert.equal((await guard.post(E + '/notices', { title: 'Hello everyone' })).status, 404);
  assert.equal((await outsider.get(E + '/notices')).status, 404);
  assert.equal((await mgr.post(E + '/notices', { title: '' })).status, 400);
  assert.equal((await mgr.post(E + '/notices', { title: 'Fine', days: 9999 })).status, 400);
});
await test('a manager edits a notice in place without alerting anyone again', async () => {
  const before = (await inbox(ada)).filter((n) => n.kind === 'notice.posted').length;
  const r = await mgr.patch(E + '/notices/' + notice.id, { title: 'Water off Sunday', body: '10am to 2pm', audience: 'residents', days: 7 });
  assert.equal(r.status, 200); assert.equal(r.body.notice.title, 'Water off Sunday'); assert.ok(r.body.notice.expires_at > Date.now() / 1000);
  assert.equal((await ada.get(R + '/notices')).body.notices.find((n) => n.id === notice.id).body, '10am to 2pm');
  assert.ok(!(await guard.get(R + '/notices')).body.notices.some((n) => n.id === notice.id), 'now residents-only');
  assert.equal((await mgr.patch(E + '/notices/' + notice.id, { days: null })).body.notice.expires_at, null, 'days: null clears the end date');
  assert.equal((await mgr.patch(E + '/notices/' + notice.id, { pinned: true })).body.notice.title, 'Water off Sunday', 'omitted fields stay');
  assert.equal((await inbox(ada)).filter((n) => n.kind === 'notice.posted').length, before);
  assert.equal((await mgr.patch(E + '/notices/' + notice.id, { title: '' })).status, 400);
  assert.equal((await mgr.patch(E + '/notices/' + notice.id, { days: 999 })).status, 400);
  assert.equal((await ada.patch(E + '/notices/' + notice.id, { title: 'Hijack' })).status, 404);
  assert.equal((await mgr.patch(E + '/notices/nope', { title: 'Hello' })).status, 404);
  await mgr.patch(E + '/notices/' + notice.id, { audience: 'all', pinned: false, title: 'Water off Saturday' });
});
await test('a notice can be unpinned, expires, and is deleted by the manager only', async () => {
  assert.equal((await mgr.post(E + '/notices/' + notice.id + '/pin', { pinned: false })).status, 200);
  assert.equal((await ada.get(R + '/notices')).body.notices.find((n) => n.id === notice.id).pinned, false);
  const short = (await mgr.post(E + '/notices', { title: 'Today only', days: 1 })).body.notice;
  await env.DB.prepare('UPDATE estate_notices SET expires_at = ?2 WHERE id = ?1').bind(short.id, Math.floor(Date.now() / 1000) - 5).run();
  assert.ok(!(await ada.get(R + '/notices')).body.notices.some((n) => n.id === short.id), 'expired notices are hidden');
  assert.equal((await ada.del(E + '/notices/' + notice.id)).status, 404);
  assert.equal((await mgr.del(E + '/notices/' + notice.id)).status, 200);
  assert.equal((await mgr.del(E + '/notices/' + notice.id)).status, 404);
  await purge(env);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM estate_notices WHERE id = ?1').bind(short.id).first()).n, 0, 'the daily clean-up erases expired notices');
});

group('The activity log');
await test('posting, editing and deleting a notice are logged by field name, never by what was written', async () => {
  const rows = (await env.DB.prepare("SELECT summary, detail FROM activity_log WHERE action LIKE '%/notices%' ORDER BY at").all()).results;
  const said = rows.map((r) => r.summary);
  for (const w of ['Posted a notice', 'Edited a notice', 'Deleted a notice']) assert.ok(said.includes(w), w);
  assert.ok(!JSON.stringify(rows).includes('Water off'), 'the notice text is not in the log');
});

group('The pages');
await test('the manager page has the edit form, notices and move; resident and security have a Notices tab', () => {
  const m = readFileSync(new URL('../public/manager/manager.js', import.meta.url), 'utf8');
  for (const w of ['Edit estate details', 'Post and alert residents', "label: 'Notices'", "{ house }", '/notices', 'Edit notice']) assert.ok(m.includes(w), w);
  assert.match(readFileSync(new URL('../public/resident/resident.js', import.meta.url), 'utf8'), /label: 'Notices'/);
  assert.match(readFileSync(new URL('../public/security/security.js', import.meta.url), 'utf8'), /label: 'Notices'/);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

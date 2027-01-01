// Tap In Residence: the parcel log. Run with: node test/residence-parcels.mjs
import assert from 'node:assert/strict';
import { makeEnv, signIn } from './harness.mjs';
import { purge } from '../src/index.js';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 5).join('\n       ')); } }
const env = makeEnv();
let ipN = 1; const freshIp = () => '10.171.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const on = (email, name) => signIn(env, email, freshIp(), name);
const R = '/api/residence';
const inbox = async (c) => (await c.get('/api/me/notifications', { headers: { 'X-Tap-In-Area': 'app', 'X-Tap-In-Product': 'residence' } })).body.notifications;

const mgr = await on('mgr@parcel.test', 'Mary');
const estate = (await mgr.post(R + '/estates', { name: 'Parcel Court', city: 'Lagos' })).body.estate;
const E = R + '/estates/' + estate.id;
const units = (await mgr.post(E + '/units', { labels: ['1', '2'] })).body;
await mgr.post(E + '/residents/import', { text: 'ada@parcel.test, 1, Ada\ntola@parcel.test, 2, Tola' });
await mgr.post(E + '/staff', { contact: 'guard@parcel.test', role: 'security' });
const ada = await on('ada@parcel.test', 'Ada'), tola = await on('tola@parcel.test', 'Tola'), guard = await on('guard@parcel.test', 'Guard'), out = await on('out@parcel.test', 'Olu');
for (const c of [ada, tola, guard, mgr]) await c.get(R + '/me');
let pid;

await test('the guard logs a parcel for a house; only that house is told', async () => {
  const r = await guard.post(E + '/parcels', { house: '1', courier: 'DHL', description: 'Brown box' });
  assert.equal(r.status, 201, JSON.stringify(r.body)); pid = r.body.parcel.id; assert.equal(r.body.told, 1); assert.equal(r.body.parcel.house, '1');
  assert.ok((await inbox(ada)).some((n) => n.kind === 'parcel.arrived' && /from DHL/.test(n.title)));
  assert.equal((await inbox(tola)).filter((n) => n.kind === 'parcel.arrived').length, 0);
});
await test('the resident sees their own parcels, not the neighbour\'s', async () => {
  await guard.post(E + '/parcels', { house: '2', description: 'Envelope' });
  const a = (await ada.get(R + '/parcels')).body; assert.equal(a.waiting, 1); assert.equal(a.parcels[0].courier, 'DHL');
  assert.equal((await tola.get(R + '/parcels')).body.parcels.length, 1);
  assert.equal((await out.get(R + '/parcels')).body.parcels.length, 0);
});
await test('only security logs; security and the manager read; strangers and residents are refused', async () => {
  assert.equal((await ada.post(E + '/parcels', { house: '1' })).status, 404);
  assert.equal((await mgr.post(E + '/parcels', { house: '1' })).status, 404);
  assert.equal((await out.get(E + '/parcels')).status, 404);
  assert.equal((await ada.get(E + '/parcels')).status, 404);
  assert.equal((await guard.get(E + '/parcels')).body.waiting, 2);
  assert.equal((await mgr.get(E + '/parcels')).body.waiting, 2);
  assert.equal((await guard.post(E + '/parcels', { house: '99' })).status, 404);
});
await test('collecting marks it done once, and tells the house', async () => {
  assert.equal((await ada.post(E + '/parcels/' + pid + '/collect', {})).status, 404);
  const r = await guard.post(E + '/parcels/' + pid + '/collect', { by: 'Ada herself' });
  assert.equal(r.status, 200);
  assert.equal((await guard.post(E + '/parcels/' + pid + '/collect', {})).status, 409);
  const a = (await ada.get(R + '/parcels')).body; assert.equal(a.waiting, 0); assert.equal(a.parcels[0].status, 'collected'); assert.equal(a.parcels[0].collected_by, 'Ada herself');
  assert.ok((await inbox(ada)).some((n) => n.kind === 'parcel.collected'));
});
await test('collected parcels are erased after 30 days, waiting ones are kept', async () => {
  env.DB.raw.prepare("UPDATE estate_parcels SET collected_at = 1 WHERE status = 'collected'").run();
  await purge(env);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM estate_parcels WHERE status = 'collected'").get().n, 0);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM estate_parcels WHERE status = 'waiting'").get().n, 1);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

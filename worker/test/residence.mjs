// Tap In for Residence, phase 1: estates, houses, residents, staff, and the three sides. Run with: node test/residence.mjs
import assert from 'node:assert/strict';
import { client, makeEnv, signIn } from './harness.mjs';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);

const env = makeEnv();
let ipN = 1;
const freshIp = () => '10.77.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const on = (email, name) => signIn(env, email, freshIp(), name);
const R = '/api/residence';

const mgr = await on('manager@palm.test', 'Mary Manager');
let estate;

group('Setting up an estate');
await test('a manager creates an estate and becomes its first manager', async () => {
  const r = await mgr.post(R + '/estates', { name: 'Palm Court Estate', city: 'Lagos', address: 'Lekki Phase 1' });
  assert.equal(r.status, 201);
  estate = r.body.estate;
  assert.equal(estate.name, 'Palm Court Estate');
  assert.deepEqual(estate.counts, { units: 0, residents: 0, claimed: 0, security: 0, managers: 1 });
  const me = (await mgr.get(R + '/me')).body;
  assert.deepEqual(me.sides, { resident: false, security: false, manager: true });
  assert.equal(me.manager[0].id, estate.id);
});
await test('names are validated, and an estate needs a name', async () => {
  assert.equal((await mgr.post(R + '/estates', { name: '' })).status, 400);
  assert.equal((await mgr.post(R + '/estates', { name: 'x'.repeat(200) })).status, 400);
});
await test('a signed-out visitor gets 401, and nobody else can see or change the estate (404, like one that does not exist)', async () => {
  assert.equal((await client(env, freshIp()).get(R + '/me')).status, 401);
  const other = await on('other@elsewhere.test', 'Olu Other');
  for (const [m, p, b] of [['get', ''], ['patch', '', { name: 'Mine now' }], ['get', '/units'], ['post', '/units', { labels: ['1'] }], ['get', '/residents'], ['post', '/residents/import', { text: 'a@b.co, 1' }], ['get', '/staff'], ['post', '/staff', { contact: 'g@guard.test', role: 'security' }]]) {
    const r = await other[m](R + '/estates/' + estate.id + p, b);
    assert.equal(r.status, 404, m + ' ' + p);
  }
  assert.deepEqual((await other.get(R + '/estates')).body.estates, []);
});
await test('the estate can be renamed by its manager', async () => {
  const r = await mgr.patch(R + '/estates/' + estate.id, { city: 'Victoria Island' });
  assert.equal(r.status, 200);
  assert.equal(r.body.estate.city, 'Victoria Island');
  assert.equal(r.body.estate.name, 'Palm Court Estate');
});
await test('creating estates is rate limited and capped per person', async () => {
  const busy = await on('busy@palm.test', 'Busy');
  let last;
  for (let i = 0; i < 6; i++) last = await busy.post(R + '/estates', { name: 'Estate ' + i });
  assert.equal(last.status, 400);
  assert.equal(last.body.error.code, 'estate_limit');
});
await test('an allow-list can limit who may set up estates', async () => {
  const strict = makeEnv({ ESTATE_CREATOR_IDENTIFIERS: 'ok@palm.test' });
  const a = await signIn(strict, 'nope@palm.test', freshIp(), 'No');
  assert.equal((await a.post(R + '/estates', { name: 'Not allowed' })).body.error.code, 'not_allowed');
  const b = await signIn(strict, 'ok@palm.test', freshIp(), 'Yes');
  assert.equal((await b.post(R + '/estates', { name: 'Allowed estate' })).status, 201);
});

group('Houses');
await test('houses are added in bulk, duplicates and bad lines are reported', async () => {
  const r = await mgr.post(R + `/estates/${estate.id}/units`, { text: '1\n2\n12 Palm Close\n12  palm close.\nFlat 3B\n\n' });
  assert.equal(r.status, 201);
  assert.equal(r.body.added, 4);
  assert.equal(r.body.skipped.length, 1, '"12  palm close." is the same house as "12 Palm Close"');
  const l = (await mgr.get(R + `/estates/${estate.id}/units`)).body.units;
  assert.deepEqual(l.map((u) => u.label).sort(), ['1', '12 Palm Close', '2', 'Flat 3B'].sort());
});
await test('1/2 and 12 are different houses', async () => {
  const r = await mgr.post(R + `/estates/${estate.id}/units`, { labels: ['1/2', '12'] });
  assert.equal(r.body.added, 2);
});
await test('a house can be renamed, and not to another house\'s name', async () => {
  const u = (await mgr.get(R + `/estates/${estate.id}/units`)).body.units.find((x) => x.label === '2');
  assert.equal((await mgr.patch(R + `/estates/${estate.id}/units/${u.id}`, { label: '1' })).status, 409);
  assert.equal((await mgr.patch(R + `/estates/${estate.id}/units/${u.id}`, { label: '2A' })).status, 200);
});

group('Residents');
await test('a pasted list adds residents, creating houses, and reports bad rows without failing', async () => {
  const text = [
    'contact,house,name,role',
    'ada@home.test, 12 Palm Close, Ada Obi, owner',
    '0803 412 7790, 12 Palm Close, Chidi Obi, member',
    'tenant@home.test, Flat 3B, Tola Tenant, tenant',
    'not-a-contact, 1, Nobody',
    'bola@home.test, , No House',
    'dup@home.test, 4 New Road, Dupe',
    'dup@home.test, 4 New Road, Dupe again',
    'role@home.test, 1, Role Wrong, king'
  ].join('\n');
  const dry = await mgr.post(R + `/estates/${estate.id}/residents/import`, { text, dry_run: true });
  assert.equal(dry.status, 200);
  assert.equal(dry.body.added, 4);
  assert.equal((await mgr.get(R + `/estates/${estate.id}/residents`)).body.residents.length, 0, 'a preview writes nothing');
  const r = await mgr.post(R + `/estates/${estate.id}/residents/import`, { text });
  assert.equal(r.status, 201);
  assert.equal(r.body.added, 4);
  assert.equal(r.body.houses_created, 1, '4 New Road did not exist');
  assert.equal(r.body.errors.length, 3);
  assert.equal(r.body.skipped.length, 1);
  assert.deepEqual(r.body.errors.map((e) => e.line).sort(), [5, 6, 9], 'line numbers count the header');
  const list = (await mgr.get(R + `/estates/${estate.id}/residents`)).body.residents;
  assert.equal(list.length, 4);
  assert.ok(list.some((x) => x.contact === '+2348034127790' && x.role === 'member'), 'Nigerian numbers are normalised');
});
await test('a spreadsheet paste (tab separated, no header) works, and re-importing skips people already there', async () => {
  const r = await mgr.post(R + `/estates/${estate.id}/residents/import`, { text: 'sam@home.test\t2A\tSam Two\nada@home.test\t12 Palm Close\tAda Obi' });
  assert.equal(r.body.added, 1);
  assert.equal(r.body.skipped.length, 1);
  assert.match(r.body.skipped[0].reason, /Already/);
});
await test('a house holds at most 12 people', async () => {
  const lines = Array.from({ length: 14 }, (_, i) => `p${i}@crowd.test, Crowded, P${i}`).join('\n');
  const r = await mgr.post(R + `/estates/${estate.id}/residents/import`, { text: lines });
  assert.equal(r.body.added, 12);
  assert.equal(r.body.errors.length, 2);
});
await test('one person can be listed in more than one house', async () => {
  const r = await mgr.post(R + `/estates/${estate.id}/residents`, { contact: 'ada@home.test', house: 'Flat 3B', name: 'Ada Obi', role: 'owner' });
  assert.equal(r.status, 201);
  assert.equal((await mgr.post(R + `/estates/${estate.id}/residents`, { contact: 'ada@home.test', house: 'Flat 3B' })).status, 409);
  assert.equal((await mgr.post(R + `/estates/${estate.id}/residents`, { contact: 'bad', house: '1' })).status, 400);
});
await test('the manager can search residents', async () => {
  const r = (await mgr.get(R + `/estates/${estate.id}/residents?q=palm`)).body.residents;
  assert.ok(r.length >= 2 && r.every((x) => /palm/i.test(x.unit.label)));
  assert.equal((await mgr.get(R + `/estates/${estate.id}/residents?q=${encodeURIComponent('%')}`)).body.residents.length, 0, 'wildcards are text');
});
await test('an occupied house cannot be deleted; an empty one can', async () => {
  const units = (await mgr.get(R + `/estates/${estate.id}/units`)).body.units;
  const busy = units.find((u) => u.label === '12 Palm Close');
  assert.equal((await mgr.del(R + `/estates/${estate.id}/units/${busy.id}`)).body.error.code, 'unit_occupied');
  const empty = units.find((u) => u.label === '12');
  assert.equal((await mgr.del(R + `/estates/${estate.id}/units/${empty.id}`)).status, 200);
});

group('Each person lands on their own side');
let ada, tola;
await test('a resident signs in with the phone or email they were listed under and sees only their own homes', async () => {
  ada = await on('ada@home.test', 'Ada Obi');
  const me = (await ada.get(R + '/me')).body;
  assert.deepEqual(me.sides, { resident: true, security: false, manager: false });
  assert.deepEqual(me.resident.map((r) => r.unit.label).sort(), ['12 Palm Close', 'Flat 3B']);
  assert.equal(me.resident[0].estate.name, 'Palm Court Estate');
  assert.equal(JSON.stringify(me).includes('Chidi'), false, 'never the other people in the house');
  assert.equal(JSON.stringify(me).includes('tenant@home.test'), false);
  const list = (await mgr.get(R + `/estates/${estate.id}/residents?q=ada`)).body.residents;
  assert.ok(list.every((r) => r.claimed), 'the manager sees who has claimed their place');
});
await test('a resident has no manager rights and no view of the estate', async () => {
  for (const p of ['', '/units', '/residents', '/staff']) assert.equal((await ada.get(R + '/estates/' + estate.id + p)).status, 404, p);
  assert.equal((await ada.post(R + `/estates/${estate.id}/residents/import`, { text: 'x@y.co, 1' })).status, 404);
  assert.deepEqual((await ada.get(R + '/estates')).body.estates, []);
});
await test('someone nobody added has no side at all', async () => {
  const stranger = await on('stranger@nowhere.test', 'Stan Stranger');
  assert.deepEqual((await stranger.get(R + '/me')).body.sides, { resident: false, security: false, manager: false });
});
await test('security and managers are added by phone or email; the last manager cannot be removed', async () => {
  const g = await mgr.post(R + `/estates/${estate.id}/staff`, { contact: 'guard@palm.test', role: 'security', name: 'Gate Guard' });
  assert.equal(g.status, 201);
  assert.equal((await mgr.post(R + `/estates/${estate.id}/staff`, { contact: 'guard@palm.test', role: 'security' })).status, 409);
  assert.equal((await mgr.post(R + `/estates/${estate.id}/staff`, { contact: 'nope', role: 'security' })).status, 400);
  assert.equal((await mgr.post(R + `/estates/${estate.id}/staff`, { contact: 'x@palm.test', role: 'resident' })).status, 400);
  const guard = await on('guard@palm.test', 'Gate Guard');
  const me = (await guard.get(R + '/me')).body;
  assert.deepEqual(me.sides, { resident: false, security: true, manager: false });
  assert.equal(me.security[0].name, 'Palm Court Estate');
  assert.equal((await guard.get(R + `/estates/${estate.id}/staff`)).status, 404, 'a guard is not a manager');
  const staff = (await mgr.get(R + `/estates/${estate.id}/staff`)).body.staff;
  const me1 = staff.find((s) => s.role === 'manager');
  assert.equal((await mgr.post(R + `/estates/${estate.id}/staff/${me1.id}/remove`, {})).body.error.code, 'last_manager');
  // a second manager makes removing the first possible
  await mgr.post(R + `/estates/${estate.id}/staff`, { contact: 'deputy@palm.test', role: 'manager' });
  assert.equal((await mgr.post(R + `/estates/${estate.id}/staff/${me1.id}/remove`, {})).status, 200);
  assert.equal((await mgr.get(R + `/estates/${estate.id}`)).status, 404, 'a removed manager loses the console at once');
  const deputy = await on('deputy@palm.test', 'Deputy');
  assert.equal((await deputy.get(R + `/estates/${estate.id}`)).status, 200);
  await deputy.post(R + `/estates/${estate.id}/staff`, { contact: 'manager@palm.test', role: 'manager' }); // put the first manager back
});
await test('one person can hold several sides at once', async () => {
  await mgr.post(R + `/estates/${estate.id}/staff`, { contact: 'ada@home.test', role: 'security' });
  const me = (await ada.get(R + '/me')).body;
  assert.deepEqual(me.sides, { resident: true, security: true, manager: false });
});
await test('removing a resident ends their access and the place can be re-added', async () => {
  tola = await on('tenant@home.test', 'Tola Tenant');
  assert.equal((await tola.get(R + '/me')).body.sides.resident, true);
  const row = (await mgr.get(R + `/estates/${estate.id}/residents?q=tenant@home`)).body.residents[0];
  assert.equal((await mgr.post(R + `/estates/${estate.id}/residents/${row.id}/remove`, {})).status, 200);
  assert.equal((await tola.get(R + '/me')).body.sides.resident, false);
  const back = await mgr.post(R + `/estates/${estate.id}/residents/import`, { text: 'tenant@home.test, Flat 3B, Tola Tenant, tenant' });
  assert.equal(back.body.added, 0); assert.equal(back.body.returned, 1);
  assert.equal((await tola.get(R + '/me')).body.sides.resident, true);
  assert.equal((await mgr.patch(R + `/estates/${estate.id}/residents/${row.id}`, { role: 'member' })).status, 200);
  assert.equal((await mgr.patch(R + `/estates/${estate.id}/residents/${row.id}`, { role: 'boss' })).status, 400);
});
await test('importing is rate limited', async () => {
  const m = await on('limit@palm.test', 'Lim');
  const e = (await m.post(R + '/estates', { name: 'Rate Estate' })).body.estate;
  let last;
  for (let i = 0; i < 41; i++) last = await m.post(R + `/estates/${e.id}/residents/import`, { text: `r${i}@rate.test, ${i + 1}` });
  assert.equal(last.status, 429);
});
await test('an import of more than 1000 lines is refused', async () => {
  const text = Array.from({ length: 1002 }, (_, i) => `a${i}@big.test, ${i}`).join('\n');
  assert.equal((await mgr.post(R + `/estates/${estate.id}/residents/import`, { text })).body.error.code, 'too_many_rows');
});

group('Accounts and clean-up');
await test('someone who set up an estate is asked to settle it before deleting their account', async () => {
  const r = await mgr.del('/api/me', { body: { confirm: 'DELETE' } });
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'runs_estates');
});
await test('deleting a resident\'s account frees their place: it cannot be claimed by the next person with that address', async () => {
  const bola = await mgr.post(R + `/estates/${estate.id}/residents`, { contact: 'leaver@home.test', house: '1', name: 'Leaver' });
  assert.equal(bola.status, 201);
  const leaver = await on('leaver@home.test', 'Leaver');
  assert.equal((await leaver.get(R + '/me')).body.sides.resident, true);
  assert.equal((await leaver.del('/api/me', { body: { confirm: 'DELETE' } })).status, 200);
  const again = await on('leaver@home.test', 'Someone else');
  assert.equal((await again.get(R + '/me')).body.sides.resident, false);
});
await test('removed residents are erased by the daily clean-up after the retention period', async () => {
  const { purge } = await import('../src/index.js');
  const old = Math.floor(Date.now() / 1000) - 31 * 86400;
  await env.DB.prepare("UPDATE estate_residents SET removed_at = ?1 WHERE status = 'removed'").bind(old).run();
  const before = (await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_residents WHERE status = 'removed'").first()).n;
  assert.ok(before > 0);
  await purge(env);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_residents WHERE status = 'removed'").first()).n, 0);
  assert.ok((await env.DB.prepare("SELECT COUNT(*) AS n FROM estate_residents WHERE status = 'active'").first()).n > 0, 'active people stay');
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

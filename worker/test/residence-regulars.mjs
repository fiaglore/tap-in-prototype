// Tap In Residence: regulars (people a resident lets in again and again). Run with: node test/residence-regulars.mjs
import assert from 'node:assert/strict';
import { client, makeEnv, signIn } from './harness.mjs';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 5).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);

const env = makeEnv();
let ipN = 1;
const freshIp = () => '10.95.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const on = (email, name) => signIn(env, email, freshIp(), name);
const R = '/api/residence';
const all = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).all()).results;
const inbox = async (c) => (await c.get('/api/me/notifications', { headers: { 'X-Tap-In-Area': 'app', 'X-Tap-In-Product': 'residence' } })).body.notifications;

const mgr = await on('mgr@reg.test', 'Mary Manager');
const estate = (await mgr.post(R + '/estates', { name: 'Regular Court' })).body.estate;
const E = R + '/estates/' + estate.id;
await mgr.post(E + '/residents/import', { text: 'ada@reg.test, 12 Palm Close, Ada Obi\ntola@reg.test, Flat 3B, Tola T' });
await mgr.post(E + '/staff', { contact: 'guard@reg.test', role: 'security' });
const ada = await on('ada@reg.test', 'Ada'), tola = await on('tola@reg.test', 'Tola'), guard = await on('guard@reg.test', 'Guard');
for (const c of [ada, tola, guard]) await c.get(R + '/me');
const check = (house, word) => guard.post(E + '/gate/check', { house, word });
// A day of the week that is not today in the estate's zone (Monday = 0), to test schedules without waiting for a day.
const today = (Math.floor((Date.now() / 1000 + 3600) / 86400) + 3) % 7;
const notToday = (today + 3) % 7;

let maid, word;
group('Adding a regular');
await test('a resident adds a regular and gets a word that stays', async () => {
  const r = await ada.post(R + '/regulars', { name: 'Mama Ngozi', kind: 'help', headcount: 1, plate: 'abc 123 de' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  maid = r.body.regular; word = maid.word;
  assert.equal(maid.name, 'Mama Ngozi'); assert.equal(maid.kind_label, 'House help'); assert.equal(maid.house, '12 Palm Close'); assert.equal(maid.paused, false); assert.equal(maid.plate, 'ABC 123 DE');
  assert.ok(word && word.length >= 6); assert.deepEqual(maid.schedule.days, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal((await ada.get(R + '/regulars')).body.regulars[0].word, word, 'the same word every time');
});
await test('a regular is not a visit: it does not clutter Your visitors, and cannot be cancelled as one', async () => {
  assert.equal((await ada.get(R + '/visits')).body.visits.length, 0);
  const v = await env.DB.prepare('SELECT id FROM visits WHERE regular_id = ?1').bind(maid.id).first();
  assert.equal((await ada.post(R + '/visits/' + v.id + '/cancel', {})).status, 404);
});
await test('names, kinds, numbers and plates are validated, and words follow the same rules as visits', async () => {
  for (const body of [{ name: '', kind: 'help' }, { name: 'Bayo', kind: 'cousin' }, { name: 'Bayo', kind: 'driver', headcount: 99 }, { name: 'Bayo', kind: 'driver', plate: '!!' }, { name: 'Bayo', kind: 'driver', days: [] }, { name: 'Bayo', kind: 'driver', days: [9] }, { name: 'Bayo', kind: 'driver', word: 'abc' }]) {
    // (An overnight window such as 17:00 to 08:00 is allowed: schedules gained overnight shifts on main after this test was first written.)
    assert.equal((await ada.post(R + '/regulars', body)).status, 400, JSON.stringify(body));
  }
});
await test('a word already in use at the house is refused for a custom word', async () => {
  assert.equal((await ada.post(R + '/regulars', { name: 'Twin', kind: 'other', word: word })).status, 409);
});

group('At the gate');
await test('the guard sees a valid regular with their kind, and never the word', async () => {
  const r = await check('12 Palm Close', word);
  assert.equal(r.body.result, 'valid'); assert.equal(r.body.visit.regular, true); assert.equal(r.body.visit.type_label, 'Regular · House help'); assert.equal(r.body.visit.name, 'Mama Ngozi'); assert.equal(r.body.visit.plate, 'ABC 123 DE');
  assert.ok(!JSON.stringify(r.body).includes(word));
});
await test('a regular comes and goes again and again, and the resident is told each arrival', async () => {
  for (let i = 0; i < 3; i++) {
    const c = await check('12 Palm Close', word);
    assert.equal((await guard.post(E + '/gate/admit', { ticket: c.body.ticket, headcount: 1 })).status, 200);
  }
  assert.equal((await ada.get(R + '/regulars')).body.regulars[0].entries, 3);
  assert.ok((await inbox(ada)).some((n) => n.kind === 'visit.arrived' && /Mama Ngozi/.test(n.title)));
});
await test('the word only works at their own house', async () => {
  assert.equal((await check('Flat 3B', word)).body.result, 'not_valid');
});

group('Schedule, pause and new words');
await test('outside the regular\'s days the gate says not valid now, without counting a wrong try', async () => {
  assert.equal((await ada.patch(R + '/regulars/' + maid.id, { days: [notToday] })).status, 200);
  const before = (await all("SELECT COUNT(*) AS n FROM gate_events WHERE kind = 'not_valid'"))[0].n;
  const r = await check('12 Palm Close', word);
  assert.equal(r.body.result, 'not_valid'); assert.equal(r.body.why, 'time');
  assert.equal((await all("SELECT COUNT(*) AS n FROM gate_events WHERE kind = 'not_valid'"))[0].n, before);
  assert.equal((await ada.patch(R + '/regulars/' + maid.id, { days: [0, 1, 2, 3, 4, 5, 6], name: 'Mama Ngozi K', headcount: 2 })).body.regular.name, 'Mama Ngozi K');
  assert.equal((await check('12 Palm Close', word)).body.visit.expected_headcount, 2);
});
await test('pausing keeps the word but the gate says paused; resuming switches it back on', async () => {
  assert.equal((await ada.post(R + '/regulars/' + maid.id + '/pause', { paused: true })).body.paused, true);
  const r = await check('12 Palm Close', word);
  assert.equal(r.body.result, 'not_valid'); assert.equal(r.body.why, 'paused');
  assert.equal((await ada.get(R + '/regulars')).body.regulars[0].word, word, 'the resident still has the word');
  await ada.post(R + '/regulars/' + maid.id + '/pause', { paused: false });
  assert.equal((await check('12 Palm Close', word)).body.result, 'valid');
});
await test('a new word replaces the old one at once', async () => {
  const r = await ada.post(R + '/regulars/' + maid.id + '/word', {});
  assert.equal(r.status, 200); const fresh = r.body.regular.word; assert.notEqual(fresh, word);
  assert.equal((await check('12 Palm Close', word)).body.result, 'not_valid');
  assert.equal((await check('12 Palm Close', fresh)).body.result, 'valid');
  assert.equal((await ada.post(R + '/regulars/' + maid.id + '/word', { word: 'abc' })).status, 400);
  word = fresh;
});

group('Who can do what');
await test('regulars are private to the resident who made them', async () => {
  assert.equal((await tola.get(R + '/regulars')).body.regulars.length, 0);
  for (const [m, p, b] of [['patch', '', { name: 'Hijack' }], ['post', '/pause', { paused: true }], ['post', '/word', {}], ['del', '']]) assert.equal((await tola[m](R + '/regulars/' + maid.id + p, b)).status, 404, m + p);
  assert.equal((await guard.get(R + '/regulars')).body.regulars.length, 0, 'a guard is not shown anyone\'s regulars');
  assert.equal((await client(env, freshIp()).get(R + '/regulars')).status, 401);
  assert.equal((await (await on('stranger@reg.test', 'S')).post(R + '/regulars', { name: 'Nobody', kind: 'other' })).status, 404, 'not a resident');
});
await test('no response to the guard or manager contains the regular\'s word', async () => {
  const seen = JSON.stringify([(await guard.get(E + '/gate/log')).body, (await mgr.get(E + '/log?days=7')).body, (await mgr.get(E + '/log.csv?days=7')).body]);
  assert.ok(!seen.includes(word));
  assert.ok(seen.includes('Mama Ngozi'), 'the log names who came');
});

group('With approve / deny at the gate');
await test('more people than a regular usually brings goes through the resident approving it in the app', async () => {
  const c = await check('12 Palm Close', word);
  assert.equal(c.body.visit.expected_headcount, 2);
  const q = await guard.post(E + '/gate/requests', { reason: 'headcount', ticket: c.body.ticket, headcount: 4 });
  assert.equal(q.status, 201, JSON.stringify(q.body));
  assert.equal((await ada.post(R + '/requests/' + q.body.request.id + '/approve', {})).status, 200);
  const a = await guard.post(E + '/gate/admit', { ticket: c.body.ticket, headcount: 4, request_id: q.body.request.id });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  const row = (await all("SELECT confirmed_by, arrived FROM gate_events WHERE kind = 'entry' ORDER BY at DESC, rowid DESC LIMIT 1"))[0];
  assert.equal(row.confirmed_by, 'app'); assert.equal(row.arrived, 4);
});
await test('a regular paused after the word was checked cannot then be let in', async () => {
  const c = await check('12 Palm Close', word);
  await ada.post(R + '/regulars/' + maid.id + '/pause', { paused: true });
  const a = await guard.post(E + '/gate/admit', { ticket: c.body.ticket, headcount: 2 });
  assert.equal(a.status, 409); assert.equal(a.body.error.code, 'not_valid_now');
  await ada.post(R + '/regulars/' + maid.id + '/pause', { paused: false });
});
await test('the manager log marks a regular\'s entries', async () => {
  const log = (await mgr.get(E + '/log?days=7')).body.log;
  assert.ok(log.some((r) => r.kind === 'entry' && r.regular === true));
});

group('Removing');
await test('removing a regular stops the word at once', async () => {
  assert.equal((await ada.del(R + '/regulars/' + maid.id)).status, 200);
  assert.equal((await check('12 Palm Close', word)).body.result, 'not_valid');
  assert.equal((await ada.get(R + '/regulars')).body.regulars.length, 0);
  assert.equal((await ada.del(R + '/regulars/' + maid.id)).status, 404);
});
await test('there is a limit, and removing a resident from the estate removes their regulars', async () => {
  let last;
  for (let i = 0; i < 21; i++) last = await tola.post(R + '/regulars', { name: 'Person ' + (i + 10), kind: 'other' });
  assert.equal(last.status, 400); assert.equal(last.body.error.code, 'regular_limit');
  assert.equal((await tola.get(R + '/regulars')).body.regulars.length, 20);
  const t = (await mgr.get(E + '/residents?q=tola')).body.residents[0];
  await mgr.post(E + '/residents/' + t.id + '/remove', {});
  assert.equal((await all('SELECT COUNT(*) AS n FROM res_regulars'))[0].n, 0);
  assert.equal((await all("SELECT COUNT(*) AS n FROM visits WHERE regular_id IS NOT NULL AND status = 'active'"))[0].n, 0);
});
await test('moving a resident to another house takes their regulars off the old house', async () => {
  const r = (await ada.post(R + '/regulars', { name: 'Driver Dayo', kind: 'driver' })).body.regular;
  await mgr.post(E + '/units', { labels: ['Flat 9'] });
  const a = (await mgr.get(E + '/residents?q=ada')).body.residents[0];
  assert.equal((await mgr.patch(E + '/residents/' + a.id, { house: 'Flat 9' })).body.moved, true);
  assert.equal((await check('12 Palm Close', r.word)).body.result, 'not_valid');
  assert.equal((await ada.get(R + '/regulars')).body.regulars.length, 0);
});

await test('deleting their account erases their regulars and stops the words', async () => {
  const r = (await ada.post(R + '/regulars', { name: 'Aunty Bisi', kind: 'family' })).body.regular;
  assert.equal((await check('Flat 9', r.word)).body.result, 'valid');
  assert.equal((await ada.call('DELETE', '/api/me', { body: { confirm: 'DELETE' } })).status, 200);
  assert.equal((await all('SELECT COUNT(*) AS n FROM res_regulars WHERE id = ?1', r.id))[0].n, 0);
  assert.equal((await check('Flat 9', r.word)).body.result, 'not_valid');
});

group('The activity log');
await test('regular changes are logged by what they are, never by the word', async () => {
  const rows = await all("SELECT summary, detail FROM activity_log WHERE action LIKE '%/regulars%'");
  const said = rows.map((r) => r.summary);
  for (const w of ['Added a regular', 'Changed a regular', 'Paused or resumed a regular', 'Gave a regular a new word', 'Removed a regular']) assert.ok(said.includes(w), w);
  assert.ok(!JSON.stringify(rows).includes(word));
});

group('The pages');
await test('the resident has a Regulars tab with add, pause, new word and remove', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../public/resident/resident.js', import.meta.url), 'utf8');
  for (const w of ["label: 'Regulars'", 'Add a regular', "'Pause'", "'New word'", "'Remove'", '/residence/regulars']) assert.ok(src.includes(w), w);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

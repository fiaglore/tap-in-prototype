// Tap In Residence: approve / deny at the gate. Run with: node test/residence-requests.mjs
import assert from 'node:assert/strict';
import { client, makeEnv, signIn } from './harness.mjs';
import { purge } from '../src/index.js';
import { REQUEST_TTL_SEC, APPROVAL_USE_SEC, REQUEST_KEEP_DAYS } from '../src/lib/residence.js';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 5).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);

const env = makeEnv();
let ipN = 1;
const ip = () => '10.91.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const on = (email, name) => signIn(env, email, ip(), name);
const R = '/api/residence';
const now = () => Math.floor(Date.now() / 1000);
const one = async (sql, ...b) => env.DB.prepare(sql).bind(...b).first();
const all = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).all()).results;

const mgr = await on('mgr@req.test', 'Mary Manager');
const estate = (await mgr.post(R + '/estates', { name: 'Request Court' })).body.estate;
const E = R + '/estates/' + estate.id;
await mgr.post(E + '/residents/import', { text: ['ada@req.test, 12 Palm Close, Ada Obi, owner', 'ben@req.test, 12 Palm Close, Ben Obi, member', 'tola@req.test, Flat 3B, Tola Tenant, tenant', 'ghost@req.test, 7 Empty Lane, No App'].join('\n') });
await mgr.post(E + '/staff', { contact: 'guard@req.test', role: 'security', name: 'Gate Guard' });
await mgr.post(E + '/staff', { contact: 'guard2@req.test', role: 'security', name: 'Night Guard' });
const units = Object.fromEntries((await mgr.get(E + '/units')).body.units.map((u) => [u.label, u.id]));
const ada = await on('ada@req.test', 'Ada Obi'), ben = await on('ben@req.test', 'Ben Obi'), tola = await on('tola@req.test', 'Tola Tenant');
const guard = await on('guard@req.test', 'Gate Guard'), guard2 = await on('guard2@req.test', 'Night Guard');
for (const c of [ada, ben, tola]) await c.get(R + '/me');
const A = units['12 Palm Close'], T = units['Flat 3B'];
const visit = async (who, unit, extra = {}) => (await who.post(R + '/visits', { unit_id: unit, type: 'guest', headcount: 2, entry_mode: 'single', ...extra })).body.visit;
const check = (g, unit, word) => g.post(E + '/gate/check', { unit_id: unit, word });
const ask = (g, body) => g.post(E + '/gate/requests', body);
const approve = (c, id) => c.post(R + '/requests/' + id + '/approve', {});
const deny = (c, id) => c.post(R + '/requests/' + id + '/deny', {});
const bell = async (c) => (await c.get('/api/me/notifications', { headers: { 'X-Tap-In-Area': 'app', 'X-Tap-In-Product': 'residence' } })).body.notifications.filter((n) => n.kind === 'gate.request');

group('More people than the resident said');
await test('the guard asks, every resident of the house is told, and one approval lets exactly that number in once', async () => {
  const v = await visit(ada, A);
  const t = (await check(guard, A, v.word)).body.ticket;
  assert.equal((await guard.post(E + '/gate/admit', { ticket: t, headcount: 4 })).body.error.code, 'headcount_differs');
  const q = await ask(guard, { reason: 'headcount', ticket: t, headcount: 4 });
  assert.equal(q.status, 201); assert.equal(q.body.request.residents_notified, 2);
  assert.equal((await bell(ada)).length, 1); assert.equal((await bell(ben)).length, 1); assert.equal((await bell(tola)).length, 0, 'another house is not told');
  const id = q.body.request.id;
  assert.equal((await guard.get(E + '/gate/requests/' + id)).body.request.status, 'pending');
  // not approved yet
  assert.equal((await guard.post(E + '/gate/admit', { ticket: t, headcount: 4, request_id: id })).body.error.code, 'not_approved');
  const mine = (await ada.get(R + '/requests')).body.requests;
  assert.equal(mine.length, 1); assert.equal(mine[0].arrived, 4); assert.equal(mine[0].expected, 2); assert.match(mine[0].text, /expected 2, 4/);
  assert.equal(JSON.stringify(mine).includes(v.word), false, 'the word is never in a request');
  assert.equal((await tola.get(R + '/requests')).body.requests.length, 0);
  assert.equal((await approve(ada, id)).status, 200);
  assert.equal((await guard.get(E + '/gate/requests/' + id)).body.request.status, 'approved');
  assert.equal((await guard.post(E + '/gate/admit', { ticket: t, headcount: 3, request_id: id })).body.error.code, 'approval_differs', 'only the number the resident saw');
  const ok = await guard.post(E + '/gate/admit', { ticket: t, headcount: 4, request_id: id });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const ev = await one("SELECT expected, arrived, confirmed_by FROM gate_events WHERE visit_id = ?1 AND kind = 'entry'", v.id);
  assert.deepEqual({ ...ev }, { expected: 2, arrived: 4, confirmed_by: 'app' });
  assert.equal((await one('SELECT status FROM gate_requests WHERE id = ?1', id)).status, 'used');
  assert.equal((await guard.post(E + '/gate/admit', { ticket: t, headcount: 4, request_id: id })).status, 409, 'an approval is spent once');
});
await test('a request is only for a different number, and needs a ticket from this guard', async () => {
  const v = await visit(ada, A);
  const t = (await check(guard, A, v.word)).body.ticket;
  assert.equal((await ask(guard, { reason: 'headcount', ticket: t, headcount: 2 })).body.error.code, 'headcount_matches');
  assert.equal((await ask(guard2, { reason: 'headcount', ticket: t, headcount: 3 })).body.error.code, 'ticket_expired', 'another guard cannot use it');
  assert.equal((await ask(guard, { reason: 'headcount', headcount: 3 })).status, 400);
});
await test('an approval cannot be used for another visit', async () => {
  const v1 = await visit(ada, A), v2 = await visit(ada, A);
  const t1 = (await check(guard, A, v1.word)).body.ticket, t2 = (await check(guard, A, v2.word)).body.ticket;
  const id = (await ask(guard, { reason: 'headcount', ticket: t1, headcount: 5 })).body.request.id;
  await approve(ben, id);
  assert.equal((await guard.post(E + '/gate/admit', { ticket: t2, headcount: 5, request_id: id })).body.error.code, 'not_approved');
  assert.equal((await guard.post(E + '/gate/admit', { ticket: t1, headcount: 5, request_id: id })).status, 200);
});

group('Denying');
await test('a denial is logged as turned away without the guard doing anything, and nothing can be admitted on it', async () => {
  const v = await visit(tola, T, { name: 'Stranger' });
  const t = (await check(guard, T, v.word)).body.ticket;
  const id = (await ask(guard, { reason: 'headcount', ticket: t, headcount: 6 })).body.request.id;
  assert.equal((await deny(tola, id)).status, 200);
  assert.equal((await guard.get(E + '/gate/requests/' + id)).body.request.status, 'denied');
  const ref = await one("SELECT confirmed_by, arrived FROM gate_events WHERE visit_id = ?1 AND kind = 'refused'", v.id);
  assert.deepEqual({ ...ref }, { confirmed_by: 'denied_by_resident', arrived: 6 });
  assert.equal((await guard.post(E + '/gate/admit', { ticket: t, headcount: 6, request_id: id })).body.error.code, 'not_approved');
  const log = (await mgr.get(E + '/log')).body.log;
  assert.ok(log.some((r) => r.kind === 'refused' && r.confirmed_text === 'denied by the resident'));
});
await test('the first answer wins; the second resident is told so', async () => {
  const v = await visit(ada, A);
  const t = (await check(guard, A, v.word)).body.ticket;
  const id = (await ask(guard, { reason: 'headcount', ticket: t, headcount: 3 })).body.request.id;
  const [a, b] = await Promise.all([approve(ada, id), deny(ben, id)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.equal((await approve(ben, id)).body.error.code, 'already_answered');
});
await test('only a resident of that house can answer, and strangers get a plain not found', async () => {
  const v = await visit(ada, A);
  const t = (await check(guard, A, v.word)).body.ticket;
  const id = (await ask(guard, { reason: 'headcount', ticket: t, headcount: 3 })).body.request.id;
  for (const who of [tola, guard, mgr]) assert.equal((await approve(who, id)).status, 404);
  assert.equal((await one('SELECT status FROM gate_requests WHERE id = ?1', id)).status, 'pending');
  assert.equal((await tola.get(E + '/gate/requests/' + id)).status, 404);
  assert.equal((await guard2.get(E + '/gate/requests/' + id)).status, 404, 'another guard cannot read it');
  await guard.post(E + '/gate/requests/' + id + '/cancel', {});
  assert.equal((await approve(ada, id)).body.error.code, 'already_answered');
});

group('A visitor with no word, and a locked house');
await test('an unannounced visitor needs a note, the resident approves, and the entry has no visit', async () => {
  assert.equal((await ask(guard, { reason: 'no_word', unit_id: A, headcount: 1 })).status, 400, 'a note says who they are');
  const q = await ask(guard, { reason: 'no_word', house: '12 palm close', headcount: 1, note: 'Man in a grey car, says he is Ada\'s brother' });
  assert.equal(q.status, 201, JSON.stringify(q.body));
  const seen = (await ada.get(R + '/requests')).body.requests.find((r) => r.id === q.body.request.id);
  assert.match(seen.note, /grey car/); assert.equal(seen.visitor, null);
  await approve(ada, q.body.request.id);
  const ok = await guard.post(E + '/gate/admit', { headcount: 1, request_id: q.body.request.id, client_id: 'novisit-0001' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const ev = await one("SELECT visit_id, expected, arrived, confirmed_by FROM gate_events WHERE client_id = 'novisit-0001'");
  assert.deepEqual({ ...ev }, { visit_id: null, expected: null, arrived: 1, confirmed_by: 'app' });
  assert.equal((await guard.post(E + '/gate/admit', { headcount: 1, request_id: q.body.request.id, client_id: 'novisit-0001' })).body.already_recorded, true, 'a retry is safe');
  assert.equal((await guard.post(E + '/gate/admit', { headcount: 1, request_id: q.body.request.id, client_id: 'novisit-0002' })).status, 409, 'but a second person is not');
});
await test('a locked house can be asked, an unlocked one cannot', async () => {
  assert.equal((await ask(guard, { reason: 'locked', unit_id: T, headcount: 1 })).body.error.code, 'not_locked');
  const v = await visit(tola, T);
  for (let i = 0; i < 3; i++) await check(guard, T, 'zzzwrongword' + i);
  assert.equal((await check(guard, T, v.word)).body.result, 'locked');
  const q = await ask(guard, { reason: 'locked', unit_id: T, headcount: 2 });
  assert.equal(q.status, 201, JSON.stringify(q.body));
  await approve(tola, q.body.request.id);
  assert.equal((await guard.post(E + '/gate/admit', { headcount: 2, request_id: q.body.request.id })).status, 200);
});
await test('if nobody in the house has the app, the guard is told at once to phone', async () => {
  const q = await ask(guard, { reason: 'no_word', unit_id: units['7 Empty Lane'], headcount: 1, note: 'Courier with a parcel' });
  assert.equal(q.status, 409); assert.equal(q.body.error.code, 'no_resident_reachable');
});

group('Time and limits');
await test('a request that nobody answers runs out; an approval that is not used runs out', async () => {
  const q = await ask(guard, { reason: 'no_word', unit_id: T, headcount: 1, note: 'Someone at the gate' });
  const id = q.body.request.id;
  await env.DB.prepare('UPDATE gate_requests SET expires_at = ?2 WHERE id = ?1').bind(id, now() - 1).run();
  assert.equal((await guard.get(E + '/gate/requests/' + id)).body.request.status, 'expired');
  assert.equal((await approve(tola, id)).body.error.code, 'already_answered');
  const q2 = await ask(guard, { reason: 'no_word', unit_id: T, headcount: 1, note: 'Someone else at the gate' });
  await approve(tola, q2.body.request.id);
  await env.DB.prepare('UPDATE gate_requests SET decided_at = ?2 WHERE id = ?1').bind(q2.body.request.id, now() - APPROVAL_USE_SEC - 5).run();
  assert.equal((await guard.get(E + '/gate/requests/' + q2.body.request.id)).body.request.status, 'expired');
  assert.equal((await guard.post(E + '/gate/admit', { headcount: 1, request_id: q2.body.request.id })).body.error.code, 'not_approved');
  assert.ok(REQUEST_TTL_SEC >= 60 && REQUEST_TTL_SEC <= 600);
});
await test('a house cannot be flooded with requests', async () => {
  await env.DB.prepare("UPDATE gate_requests SET status = 'cancelled' WHERE unit_id = ?1").bind(A).run();
  let last;
  for (let i = 0; i < 4; i++) last = await ask(guard, { reason: 'no_word', unit_id: A, headcount: 1, note: 'Person ' + i });
  assert.equal(last.status, 429); assert.equal(last.body.error.code, 'too_many_requests');
});
await test('only security of that estate can ask, and the daily purge erases old requests', async () => {
  assert.equal((await ask(ada, { reason: 'no_word', unit_id: A, headcount: 1, note: 'Anyone at all' })).status, 404);
  assert.equal((await ask(mgr, { reason: 'no_word', unit_id: A, headcount: 1, note: 'Anyone at all' })).status, 404);
  await env.DB.prepare('UPDATE gate_requests SET created_at = ?1').bind(now() - (REQUEST_KEEP_DAYS + 1) * 86400).run();
  await purge(env);
  assert.equal((await one('SELECT COUNT(*) AS n FROM gate_requests')).n, 0);
});
await test('the manager can read the log and CSV, which say how each entry was confirmed', async () => {
  const csv = await mgr.get(E + '/log.csv?days=7');
  assert.equal(csv.status, 200); assert.match(csv.body, /Confirmed by/); assert.match(csv.body, /resident in the app/);
});
await test('the manager\'s log screen says who confirmed each entry: the guard by phone, or the resident in the app', async () => {
  const v = await visit(ada, A);
  const t = (await check(guard, A, v.word)).body.ticket;
  assert.equal((await guard.post(E + '/gate/admit', { ticket: t, headcount: 3, confirmed: 'called' })).status, 200);
  const log = (await mgr.get(E + '/log?days=7')).body.log;
  const note = (by) => log.find((r) => r.confirmed_by === by)?.confirmed_note;
  assert.equal(note('called'), 'guard phoned the resident');
  assert.equal(note('app'), 'resident approved it in the app');
  assert.equal(note('denied_by_resident'), 'resident denied it in the app');
  assert.ok(log.filter((r) => !r.confirmed_by).every((r) => r.confirmed_note === null));
  const { readFileSync } = await import('node:fs');
  const page = readFileSync(new URL('../public/manager/manager.js', import.meta.url), 'utf8');
  assert.ok(page.includes('r.confirmed_note'), 'the log screen shows the server\'s wording');
  assert.ok(!page.includes("'guard phoned the resident'"), 'and no longer says the guard phoned for every confirmed entry');
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);

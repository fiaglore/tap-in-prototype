// Tap In Residence: approve / deny at the gate. Run with: node test/residence-requests.mjs
import assert from 'node:assert/strict';
import { client, makeEnv, signIn } from './harness.mjs';
import { purge } from '../src/index.js';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 6).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);

const env = makeEnv();
let ipN = 1;
const freshIp = () => '10.96.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const on = (email, name) => signIn(env, email, freshIp(), name);
const R = '/api/residence';
const all = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).all()).results;
const inbox = async (c, area = 'app') => { if (area === 'console') await c.post('/api/auth/console/link', {}); return (await c.get('/api/me/notifications', { headers: { 'X-Tap-In-Area': area } })).body.notifications; };

const mgr = await on('mgr@ask.test', 'Mary Manager');
const estate = (await mgr.post(R + '/estates', { name: 'Ask Court' })).body.estate;
const E = R + '/estates/' + estate.id;
await mgr.post(E + '/residents/import', { text: ['ada@ask.test, 12 Palm Close, Ada Obi', 'ben@ask.test, 12 Palm Close, Ben Obi, member', 'tola@ask.test, Flat 3B, Tola T', 'ghost@ask.test, Flat 9, Not Signed In'].join('\n') });
await mgr.post(E + '/staff', { contact: 'guard@ask.test', role: 'security' });
const ada = await on('ada@ask.test', 'Ada'), ben = await on('ben@ask.test', 'Ben'), tola = await on('tola@ask.test', 'Tola'), guard = await on('guard@ask.test', 'Guard');
for (const c of [ada, ben, tola, guard]) await c.get(R + '/me');
const ask = (body, who = guard) => who.post(E + '/gate/ask', body);
const status = async (id) => (await guard.get(E + '/gate/ask/' + id)).body.request;

group('Asking the resident about a visitor with no word');
let q1;
await test('the guard asks; every resident of that house is alerted, nobody else', async () => {
  const r = await ask({ house: '12 Palm Close', name: 'Mr Bello', note: 'says he is Ada\'s cousin', headcount: 2 });
  assert.equal(r.status, 201, JSON.stringify(r.body)); q1 = r.body.request;
  assert.equal(q1.state, 'pending'); assert.equal(q1.house, '12 Palm Close'); assert.ok(q1.seconds_left > 250);
  for (const c of [ada, ben]) assert.ok((await inbox(c)).some((n) => n.kind === 'gate.ask' && /Mr Bello/.test(n.title)), 'both residents');
  assert.ok(!(await inbox(tola)).some((n) => n.kind === 'gate.ask'));
});
await test('the resident sees it waiting, without knowing which guard asked', async () => {
  const p = (await ada.get(R + '/requests')).body.pending;
  assert.equal(p.length, 1); assert.equal(p[0].name, 'Mr Bello'); assert.equal(p[0].headcount, 2); assert.equal(p[0].house, '12 Palm Close');
  assert.ok(!JSON.stringify(p).includes('guard'), 'no guard details');
  assert.equal((await tola.get(R + '/requests')).body.pending.length, 0, 'another house sees nothing');
  assert.equal((await ada.get(R + '/chat/unread')).body.requests, 1, 'it lights the Home tab');
});
await test('only a resident of that house can answer it', async () => {
  assert.equal((await tola.post(R + '/requests/' + q1.id + '/decide', { decision: 'allow' })).status, 404);
  assert.equal((await guard.post(R + '/requests/' + q1.id + '/decide', { decision: 'allow' })).status, 404);
  assert.equal((await mgr.post(R + '/requests/' + q1.id + '/decide', { decision: 'allow' })).status, 404);
  assert.equal((await ada.post(R + '/requests/' + q1.id + '/decide', { decision: 'maybe' })).status, 400);
  assert.equal((await status(q1.id)).state, 'pending');
});
await test('the first resident to answer decides; the other is told it was answered', async () => {
  const r = await ada.post(R + '/requests/' + q1.id + '/decide', { decision: 'allow' });
  assert.equal(r.status, 200); assert.equal(r.body.answer, 'allow');
  const late = await ben.post(R + '/requests/' + q1.id + '/decide', { decision: 'deny' });
  assert.equal(late.status, 409); assert.equal(late.body.error.code, 'already_answered');
  assert.equal((await status(q1.id)).state, 'approved');
  assert.ok((await inbox(guard, 'console')).some((n) => n.kind === 'gate.answer' && /allowed/.test(n.title)));
  assert.equal((await ben.get(R + '/chat/unread')).body.requests, 0, 'no longer waiting for anyone');
});
await test('the guard lets in up to the approved number, once, and the log says the resident approved', async () => {
  assert.equal((await guard.post(E + '/gate/ask/' + q1.id + '/admit', { headcount: 3 })).body.error.code, 'more_than_approved');
  const r = await guard.post(E + '/gate/ask/' + q1.id + '/admit', { headcount: 2, client_id: 'client-abc-123' });
  assert.equal(r.status, 200); assert.equal(r.body.arrived, 2);
  assert.equal((await guard.post(E + '/gate/ask/' + q1.id + '/admit', { headcount: 1 })).body.error.code, 'not_approved', 'an approval works once');
  assert.equal((await guard.post(E + '/gate/ask/' + q1.id + '/admit', { headcount: 2, client_id: 'client-abc-123' })).body.already_recorded, true, 'a retry after a dropped signal is safe');
  const log = (await mgr.get(E + '/log?days=1')).body.log.filter((r) => r.kind === 'entry');
  assert.equal(log.length, 1); assert.equal(log[0].name, 'Mr Bello'); assert.equal(log[0].confirmed_by, 'app'); assert.equal(log[0].arrived, 2);
  assert.match((await mgr.get(E + '/log.csv?days=1')).body, /resident in the app/);
});
let q2;
await test('a denied request is logged as turned away and cannot be used', async () => {
  q2 = (await ask({ house: '12 Palm Close', name: 'Unknown Man' })).body.request;
  assert.equal((await ben.post(R + '/requests/' + q2.id + '/decide', { decision: 'deny' })).status, 200);
  assert.equal((await status(q2.id)).state, 'denied');
  assert.equal((await guard.post(E + '/gate/ask/' + q2.id + '/admit', {})).status, 409);
  assert.ok((await mgr.get(E + '/log?days=1')).body.log.some((r) => r.kind === 'refused' && r.name === 'Unknown Man'));
});

group('Rules');
await test('a request needs a house that exists, a resident who has signed in, and to say who is there', async () => {
  assert.equal((await ask({ house: 'Nowhere', name: 'X' })).status, 404);
  assert.equal((await ask({ house: '12 Palm Close' })).status, 400, 'say who');
  assert.equal((await ask({ house: 'Flat 9', name: 'X' })).body.error.code, 'nobody_to_ask');
  assert.equal((await ask({ house: '12 Palm Close', name: 'X', headcount: 99 })).status, 400);
});
await test('only a guard of the estate can ask, read or withdraw', async () => {
  for (const who of [ada, mgr, tola]) {
    assert.equal((await ask({ house: '12 Palm Close', name: 'X' }, who)).status, 404);
    assert.equal((await who.get(E + '/gate/ask/' + q1.id)).status, 404);
    assert.equal((await who.post(E + '/gate/ask/' + q1.id + '/cancel', {})).status, 404);
  }
  assert.equal((await client(env, freshIp()).get(R + '/requests')).status, 401);
});
await test('a house cannot be flooded: three waiting requests at most', async () => {
  const made = [];
  for (let i = 0; i < 3; i++) made.push((await ask({ house: 'Flat 3B', name: 'Caller ' + i })).status);
  assert.deepEqual(made, [201, 201, 201]);
  const r = await ask({ house: 'Flat 3B', name: 'One too many' });
  assert.equal(r.status, 429); assert.equal(r.body.error.code, 'too_many_requests');
});
await test('the guard can withdraw a request, and a withdrawn one cannot be answered', async () => {
  const p = (await tola.get(R + '/requests')).body.pending;
  assert.equal(p.length, 3);
  assert.equal((await guard.post(E + '/gate/ask/' + p[0].id + '/cancel', {})).status, 200);
  const r = await tola.post(R + '/requests/' + p[0].id + '/decide', { decision: 'allow' });
  assert.equal(r.status, 410);
});
await test('a request nobody answers runs out, and an approval left unused runs out too', async () => {
  const p = (await tola.get(R + '/requests')).body.pending[0];
  await env.DB.prepare('UPDATE gate_requests SET expires_at = ?2 WHERE id = ?1').bind(p.id, Math.floor(Date.now() / 1000) - 5).run();
  assert.equal((await status(p.id)).state, 'expired');
  assert.equal((await tola.post(R + '/requests/' + p.id + '/decide', { decision: 'allow' })).status, 410);
  assert.ok(!(await tola.get(R + '/requests')).body.pending.some((x) => x.id === p.id));
  const fresh = (await tola.get(R + '/requests')).body.pending[0];
  await tola.post(R + '/requests/' + fresh.id + '/decide', { decision: 'allow' });
  await env.DB.prepare('UPDATE gate_requests SET decided_at = decided_at - 700 WHERE id = ?1').bind(fresh.id).run();
  assert.equal((await status(fresh.id)).state, 'expired');
  assert.equal((await guard.post(E + '/gate/ask/' + fresh.id + '/admit', {})).body.error.code, 'not_approved');
});

group('When more people come than the resident said');
let visit, ticket;
await test('the guard asks the resident to approve the bigger number, and the approved number is let in once', async () => {
  const v = (await ada.post(R + '/visits', { unit_id: (await mgr.get(E + '/units')).body.units.find((u) => u.label === '12 Palm Close').id, type: 'guest', name: 'Uncle Emeka', headcount: 2 })).body.visit;
  visit = v;
  const c = await guard.post(E + '/gate/check', { house: '12 Palm Close', word: v.word });
  ticket = c.body.ticket;
  assert.equal((await guard.post(E + '/gate/admit', { ticket, headcount: 4 })).body.error.code, 'headcount_differs');
  assert.equal((await ask({ ticket, headcount: 2 })).status, 400, 'no need to ask when the number is not more');
  const r = await ask({ ticket, headcount: 4 });
  assert.equal(r.status, 201); const q = r.body.request;
  assert.equal(q.kind, 'headcount'); assert.equal(q.expected, 2); assert.equal(q.headcount, 4); assert.equal(q.name, 'Uncle Emeka');
  assert.ok((await inbox(ben)).some((n) => n.kind === 'gate.ask' && /4 people at the gate, you said 2/.test(n.title)));
  assert.equal((await guard.post(E + '/gate/ask/' + q.id + '/admit', {})).status, 400, 'a headcount approval is used from the word check');
  assert.equal((await guard.post(E + '/gate/admit', { ticket, headcount: 4, request_id: q.id })).body.error.code, 'approval_invalid', 'not answered yet');
  await ben.post(R + '/requests/' + q.id + '/decide', { decision: 'allow' });
  assert.equal((await guard.post(E + '/gate/admit', { ticket, headcount: 5, request_id: q.id })).body.error.code, 'more_than_approved');
  const ok = await guard.post(E + '/gate/admit', { ticket, headcount: 4, request_id: q.id });
  assert.equal(ok.status, 200); assert.equal(ok.body.arrived, 4);
  assert.equal((await guard.post(E + '/gate/admit', { ticket, headcount: 4, request_id: q.id })).status, 409, 'once');
  const ev = (await all("SELECT expected, arrived, confirmed_by, request_id FROM gate_events WHERE visit_id = ?1 AND kind = 'entry'", visit.id))[0];
  assert.deepEqual({ ...ev }, { expected: 2, arrived: 4, confirmed_by: 'app', request_id: q.id });
  assert.ok((await inbox(ada)).some((n) => n.kind === 'visit.arrived' && /you approved the number/.test(n.body)));
});
await test('an approval cannot be used for a different visit', async () => {
  const tid = (await mgr.get(E + '/units')).body.units.find((u) => u.label === '12 Palm Close').id;
  const a = (await ada.post(R + '/visits', { unit_id: tid, type: 'guest', name: 'Two', headcount: 1 })).body.visit;
  const b = (await ada.post(R + '/visits', { unit_id: tid, type: 'guest', name: 'Three', headcount: 1 })).body.visit;
  const ta = (await guard.post(E + '/gate/check', { house: '12 Palm Close', word: a.word })).body.ticket;
  const tb = (await guard.post(E + '/gate/check', { house: '12 Palm Close', word: b.word })).body.ticket;
  const q = (await ask({ ticket: ta, headcount: 3 })).body.request;
  await ada.post(R + '/requests/' + q.id + '/decide', { decision: 'allow' });
  assert.equal((await guard.post(E + '/gate/admit', { ticket: tb, headcount: 3, request_id: q.id })).body.error.code, 'approval_invalid');
});

group('Clean-up and the activity log');
await test('answered requests are erased after 30 days', async () => {
  await env.DB.prepare('UPDATE gate_requests SET created_at = created_at - ?1').bind(31 * 86400).run();
  await purge(env);
  assert.equal((await all('SELECT COUNT(*) AS n FROM gate_requests'))[0].n, 0);
});
await test('asking and answering are logged by what they are, never by what was typed', async () => {
  const rows = await all("SELECT summary, detail FROM activity_log WHERE action LIKE '%/gate/ask%' OR action LIKE '%/requests/%'");
  const said = rows.map((r) => r.summary);
  for (const w of ['Asked a resident to approve a visitor', 'Answered a gate request', 'Let in a visitor a resident approved', 'Withdrew a gate request']) assert.ok(said.includes(w), w);
  assert.ok(!JSON.stringify(rows).includes('cousin') && !JSON.stringify(rows).includes('Unknown Man'), 'the note and who was at the gate are not in the log');
});

group('The pages');
await test('the gate can ask, wait and let in; the resident can allow or deny', async () => {
  const { readFileSync } = await import('node:fs');
  const g = readFileSync(new URL('../public/security/security.js', import.meta.url), 'utf8');
  for (const w of ['Ask the resident', 'No word? Ask the resident', '/gate/ask', 'request_id', 'Ask the resident to approve', 'Withdraw', 'No answer']) assert.ok(g.includes(w), w);
  const r = readFileSync(new URL('../public/resident/resident.js', import.meta.url), 'utf8');
  for (const w of ['requestsPanel', '/residence/requests', "'Allow'", "'Deny'"]) assert.ok(r.includes(w), w);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

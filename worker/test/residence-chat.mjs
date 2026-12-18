// Tap In Residence: resident to security messages. Run with: node test/residence-chat.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { client, makeEnv, signIn } from './harness.mjs';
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
const freshIp = () => '10.94.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const on = (email, name) => signIn(env, email, freshIp(), name);
const R = '/api/residence';
const inbox = async (c, area = 'app') => { if (area === 'console') await c.post('/api/auth/console/link', {}); return (await c.get('/api/me/notifications', { headers: { 'X-Tap-In-Area': area, 'X-Tap-In-Product': 'residence' } })).body.notifications; };

const mgr = await on('mgr@chat.test', 'Mary Manager');
const estate = (await mgr.post(R + '/estates', { name: 'Chat Court', city: 'Lagos' })).body.estate;
const E = R + '/estates/' + estate.id;
await mgr.post(E + '/units', { labels: ['1', '2'] });
await mgr.post(E + '/residents/import', { text: 'ada@chat.test, 1, Ada Obi\ntola@chat.test, 2, Tola T' });
await mgr.post(E + '/staff', { contact: 'g1@chat.test', role: 'security' });
await mgr.post(E + '/staff', { contact: 'g2@chat.test', role: 'security' });
const ada = await on('ada@chat.test', 'Ada'), tola = await on('tola@chat.test', 'Tola'), g1 = await on('g1@chat.test', 'Guard One'), g2 = await on('g2@chat.test', 'Guard Two');
const outsider = await on('out@chat.test', 'Olu');
for (const c of [ada, tola, g1, g2]) await c.get(R + '/me');

group('Resident to security');
let tid;
await test('a resident has an empty conversation, then sends a message the gate is alerted about', async () => {
  const e = await ada.get(R + '/chat');
  assert.equal(e.status, 200); assert.deepEqual(e.body.messages, []); assert.equal(e.body.house, '1'); assert.equal(e.body.estate.name, 'Chat Court');
  const r = await ada.post(R + '/chat', { body: 'Please let my cousin in' });
  assert.equal(r.status, 201); assert.equal(r.body.message.from, 'me');
  const m = (await ada.get(R + '/chat')).body.messages;
  assert.equal(m.length, 1); assert.equal(m[0].from, 'me'); assert.equal(m[0].body, 'Please let my cousin in');
  assert.ok((await inbox(g1, 'console')).some((n) => n.kind === 'chat.resident' && /^1:/.test(n.title)));
  assert.ok((await inbox(g2, 'console')).some((n) => n.kind === 'chat.resident'), 'every guard is told');
  assert.ok(!(await inbox(mgr, 'console')).some((n) => n.kind === 'chat.resident'), 'managers are not in these threads');
});
await test('every guard sees the thread, unread until opened, and sees who it is from', async () => {
  const l = (await g1.get(E + '/chat')).body.threads;
  assert.equal(l.length, 1); assert.equal(l[0].house, '1'); assert.equal(l[0].name, 'Ada Obi'); assert.equal(l[0].unread, true); assert.equal(l[0].last, 'Please let my cousin in');
  tid = l[0].id;
  const t = (await g2.get(E + '/chat/' + tid)).body;
  assert.equal(t.messages[0].from, 'resident'); assert.equal(t.thread.house, '1');
  assert.equal((await g1.get(E + '/chat')).body.threads[0].unread, false, 'opened by any guard counts as read for the gate');
});
await test('a guard replies; the resident is alerted and sees "security", not a name; the other guard sees a colleague', async () => {
  const r = await g1.post(E + '/chat/' + tid, { body: 'Done. He is in.' });
  assert.equal(r.status, 201);
  const mine = (await ada.get(R + '/chat')).body.messages;
  assert.deepEqual(mine.map((m) => m.from), ['me', 'security']);
  assert.ok(!JSON.stringify(mine).includes('Guard'), 'the guard is not named');
  assert.ok((await inbox(ada)).some((n) => n.kind === 'chat.security'));
  assert.equal((await g1.get(E + '/chat/' + tid)).body.messages[1].from, 'me');
  assert.equal((await g2.get(E + '/chat/' + tid)).body.messages[1].from, 'security');
  assert.equal((await g1.get(E + '/chat')).body.threads[0].last_from, 'security');
});
await test('conversations are private to the resident: another resident has their own, empty one', async () => {
  assert.deepEqual((await tola.get(R + '/chat')).body.messages, []);
  assert.equal((await g1.get(E + '/chat')).body.threads.length, 1);
});

group('Unread counts (the dot on the app tab)');
await test('a reply waiting for the resident and a message nobody at the gate has opened are counted, and clear when read', async () => {
  const u = async (c) => (await c.get(R + '/chat/unread')).body;
  assert.deepEqual(await u(ada), { resident: 0, security: 0 });
  await env.DB.prepare('UPDATE res_threads SET resident_read_at = resident_read_at - 10, security_read_at = security_read_at - 10').run(); // in real life a reply comes later than the read
  await g1.post(E + '/chat/' + tid, { body: 'Another note' });
  assert.equal((await u(ada)).resident, 1);
  await ada.get(R + '/chat');
  assert.equal((await u(ada)).resident, 0, 'opening the conversation clears it');
  await tola.post(R + '/chat', { body: 'Gate please' });
  assert.equal((await u(g1)).security, 1); assert.equal((await u(g2)).security, 1);
  assert.equal((await u(ada)).security, 0, 'a resident is not counted as a guard');
  assert.equal((await u(mgr)).security, 0, 'nor is a manager');
  const t2 = (await g1.get(E + '/chat')).body.threads.find((t) => t.house === '2');
  await g2.get(E + '/chat/' + t2.id);
  assert.equal((await u(g1)).security, 0, 'opened by any guard counts for the whole gate');
  assert.equal((await client(env, freshIp()).get(R + '/chat/unread')).status, 401);
});

group('Who can do what');
await test('only that estate\'s guards read or answer; managers, residents and strangers cannot', async () => {
  for (const who of [mgr, ada, outsider]) {
    assert.equal((await who.get(E + '/chat')).status, 404);
    assert.equal((await who.get(E + '/chat/' + tid)).status, 404);
    assert.equal((await who.post(E + '/chat/' + tid, { body: 'hi' })).status, 404);
  }
  assert.equal((await outsider.get(R + '/chat')).status, 404, 'not a resident');
  assert.equal((await outsider.post(R + '/chat', { body: 'hi' })).status, 404);
  assert.equal((await g1.get(E + '/chat/nope')).status, 404);
  assert.equal((await client(env, freshIp()).get(R + '/chat')).status, 401);
});
await test('a removed resident can no longer write', async () => {
  const t = (await mgr.get(E + '/residents?q=tola')).body.residents[0];
  await tola.post(R + '/chat', { body: 'before' });
  await mgr.post(E + '/residents/' + t.id + '/remove', {});
  assert.equal((await tola.post(R + '/chat', { body: 'after' })).status, 404);
});
await test('empty or oversized messages are refused, and sending is rate limited', async () => {
  assert.equal((await ada.post(R + '/chat', { body: '   ' })).status, 400);
  assert.equal((await ada.post(R + '/chat', { body: 'x'.repeat(501) })).status, 400);
  assert.equal((await g1.post(E + '/chat/' + tid, { body: '' })).status, 400);
  let limited = false;
  for (let i = 0; i < 25 && !limited; i++) limited = (await ada.post(R + '/chat', { body: 'spam ' + i })).status === 429;
  assert.ok(limited, 'twenty a minute is the most');
});

group('The activity log');
await test('messages are not copied into the activity log', async () => {
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action LIKE '%/chat%'").first();
  assert.equal(n.n, 0);
  assert.ok(!JSON.stringify(await env.DB.prepare('SELECT detail FROM activity_log').all()).includes('cousin'), 'what was typed is never kept');
});

group('Clean-up and pages');
await test('old messages are erased after 30 days and empty threads go with them', async () => {
  await env.DB.prepare('UPDATE res_messages SET created_at = created_at - ?1').bind(31 * 86400).run();
  await purge(env);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM res_messages').first()).n, 0);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM res_threads').first()).n, 0);
});
await test('the resident has a Security tab and the gate a Messages tab', () => {
  assert.match(readFileSync(new URL('../public/resident/resident.js', import.meta.url), 'utf8'), /label: 'Security'/);
  assert.match(readFileSync(new URL('../public/security/security.js', import.meta.url), 'utf8'), /label: 'Messages'/);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

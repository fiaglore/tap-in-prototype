// Post-event feedback. Run with: node test/feedback.mjs
import assert from 'node:assert/strict';
import { client, makeEnv, signIn } from './harness.mjs';
import worker from '../src/index.js';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); } }
const env = makeEnv();
let ipN = 1; const freshIp = () => '10.151.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const ctx = { pending: [], waitUntil(p) { this.pending.push(p); } };
const settle = async () => { await Promise.all(ctx.pending.splice(0)); };
const bell = async (c) => (await c.get('/api/me/notifications')).body.notifications;

const org = await signIn(env, 'org@fb.test', freshIp(), 'Organiser');
const ev = (await org.post('/api/events', { name: 'Jazz Night', zones: ['Main'], tiers: [{ name: 'VIP', zones: ['Main'], price_kobo: 0 }, { name: 'General', zones: ['Main'], price_kobo: 0 }] })).body;
const id = ev.event.id; const [vip, gen] = ev.tiers;
const gate = (await org.post(`/api/events/${id}/stewards`, { name: 'Door' })).body;
const fans = [];
for (const [email, tier] of [['a@fb.test', vip], ['b@fb.test', gen], ['c@fb.test', gen]]) {
  const f = await signIn(env, email, freshIp(), email.split('@')[0]);
  const code = (await org.post(`/api/events/${id}/invites`, { tier_id: tier.id, count: 1 })).body.codes[0];
  fans.push({ c: f, pass: (await f.post('/api/claim', { code })).body.pass });
}
const arrive = async (f) => assert.equal((await client(env, freshIp()).post('/api/gate/scan', { token: f.pass.token, zone_id: ev.zones[0].id }, { headers: { Authorization: 'Bearer ' + gate.key } })).body.result, 'granted');
const start = (secAgo) => env.DB.raw.prepare('UPDATE events SET starts_at = ? WHERE id = ?').run(Math.floor(Date.now() / 1000) - secAgo, id);
const stranger = await signIn(env, 'x@fb.test', freshIp(), 'Nobody');

await test('only people who came can rate, and only once the event has started', async () => {
  await arrive(fans[0]); await arrive(fans[1]);
  start(-3600);
  assert.equal((await fans[0].c.post(`/api/events/${id}/feedback`, { rating: 5 })).status, 409, 'not started');
  start(6 * 3600);
  assert.equal((await fans[2].c.get(`/api/events/${id}/my-feedback`)).body.can_rate, false);
  assert.equal((await fans[2].c.post(`/api/events/${id}/feedback`, { rating: 5 })).status, 403, 'had a pass but did not come');
  assert.equal((await stranger.post(`/api/events/${id}/feedback`, { rating: 5 })).status, 403);
  assert.equal((await fans[0].c.get(`/api/events/${id}/my-feedback`)).body.can_rate, true);
  assert.equal((await fans[0].c.post(`/api/events/${id}/feedback`, { rating: 9 })).status, 400);
});
await test('one answer each, and it can be changed; junk tags are dropped', async () => {
  assert.equal((await fans[0].c.post(`/api/events/${id}/feedback`, { rating: 3, tags: ['queues', 'nonsense'], comment: 'Long wait' })).status, 201);
  assert.equal((await fans[0].c.post(`/api/events/${id}/feedback`, { rating: 5, tags: ['organisation', 'venue', 'queues', 'nonsense'], comment: 'Brilliant night' })).status, 201);
  assert.equal((await fans[1].c.post(`/api/events/${id}/feedback`, { rating: 2, tags: ['queues'], comment: 'Queued 40 minutes' })).status, 201);
  const mine = (await fans[0].c.get(`/api/events/${id}/my-feedback`)).body.given;
  assert.equal(mine.rating, 5); assert.deepEqual(mine.tags, ['organisation', 'venue', 'queues']);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM event_feedback').get().n, 2);
});
await test('the organiser sees averages, themes and comments with no names; strangers see nothing', async () => {
  const r = (await org.get(`/api/events/${id}/feedback`)).body;
  assert.equal(r.count, 2); assert.equal(r.attended, 2); assert.equal(r.response_rate, 100); assert.equal(r.average, 3.5);
  assert.deepEqual(r.distribution, [0, 1, 0, 0, 1]);
  assert.equal(r.tags[0].key, 'queues'); assert.equal(r.tags[0].count, 2); assert.equal(r.tags[0].negative, true);
  assert.deepEqual(r.tiers.map((t) => [t.name, t.average]).sort(), [['General', 2], ['VIP', 5]]);
  assert.equal(r.comments.length, 2);
  assert.ok(!JSON.stringify(r).includes('@fb.test'), 'no names or emails');
  assert.equal((await stranger.get(`/api/events/${id}/feedback`)).status, 404);
  assert.equal((await fans[0].c.get(`/api/events/${id}/feedback`)).status, 404);
});
await test('people who came and have not answered are asked once; the organiser can turn it off', async () => {
  env.DB.raw.prepare('DELETE FROM notifications').run();
  await arrive(fans[2]);
  await worker.scheduled({ cron: '*/15 * * * *' }, env, ctx); await settle();
  await worker.scheduled({ cron: '*/15 * * * *' }, env, ctx); await settle();
  const a = (await bell(fans[2].c)).filter((n) => n.kind === 'event.feedback');
  assert.equal(a.length, 1); assert.equal(a[0].title, 'How was Jazz Night?'); assert.equal(a[0].url, '/feedback/#' + id);
  assert.equal((await bell(fans[0].c)).filter((n) => n.kind === 'event.feedback').length, 0, 'already answered');
  assert.equal((await fans[0].c.patch(`/api/events/${id}/feedback`, { on: false })).status, 404, 'only the owner');
  assert.equal((await org.patch(`/api/events/${id}/feedback`, { on: false })).body.on, false);
  assert.equal((await fans[2].c.post(`/api/events/${id}/feedback`, { rating: 4 })).status, 403);
  env.DB.raw.prepare('DELETE FROM notifications').run();
  await org.patch(`/api/events/${id}/feedback`, { on: true });
  start(10 * 86400);
  await worker.scheduled({ cron: '*/15 * * * *' }, env, ctx); await settle();
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 'event.feedback'").get().n, 0, 'too long ago');
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

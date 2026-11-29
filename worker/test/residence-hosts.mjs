// Tap In for Residence on its own hostname, and kept apart from Tap In and Tap In for Business. Run with: node test/residence-hosts.mjs
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { client, makeEnv, signIn } from './harness.mjs';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);

const MAIN = 'www.tapin.test', BIZ = 'business.tapin.test', RES = 'residence.tapin.test';
const assets = { fetch: async (req) => new Response('asset:' + new URL(req.url).pathname, { status: 200 }) };
const env = makeEnv({ MAIN_HOST: MAIN, BUSINESS_HOST: BIZ, RESIDENCE_HOST: RES, ASSETS: assets });
const get = (url) => worker.fetch(new Request(url, { redirect: 'manual' }), env, {});
const where = (r) => r.headers.get('Location');
let ipN = 1;
const freshIp = () => '10.66.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);

group('Pages on the residence host');
await test('the root, the front door and the side chooser are the Residence pages, served in place', async () => {
  assert.equal(await (await get(`https://${RES}/`)).text(), 'asset:/residence/');
  assert.equal(await (await get(`https://${RES}/enter/?source=residenceapp`)).text(), 'asset:/residence/enter/');
  assert.equal(await (await get(`https://${RES}/start/`)).text(), 'asset:/residence/start/');
});
await test('/residence/ goes back to the root; the three sides and the shared pages are served here', async () => {
  assert.equal(where(await get(`https://${RES}/residence/`)), `https://${RES}/`);
  for (const p of ['/resident/', '/security/', '/manager/', '/signin/', '/privacy/', '/css/tapin.css', '/residence/residence.css']) assert.equal((await get(`https://${RES}${p}`)).status, 200, p);
});
await test('event and office pages send people to their own products', async () => {
  assert.equal(where(await get(`https://${RES}/play/`)), `https://${MAIN}/play/`);
  assert.equal(where(await get(`https://${RES}/organiser/`)), `https://${MAIN}/organiser/`);
  assert.equal(where(await get(`https://${RES}/offices/`)), `https://${BIZ}/offices/`);
  assert.equal(where(await get(`https://${RES}/business/`)), `https://${BIZ}/`);
});

group('The other hosts send Residence pages to the residence host');
await test('the main and business hosts redirect Residence pages, keeping the query', async () => {
  for (const host of [MAIN, BIZ]) {
    assert.equal(where(await get(`https://${host}/residence/`)), `https://${RES}/`, host);
    assert.equal(where(await get(`https://${host}/manager/?x=1`)), `https://${RES}/manager/?x=1`, host);
    assert.equal(where(await get(`https://${host}/resident/`)), `https://${RES}/resident/`, host);
    assert.equal(where(await get(`https://${host}/security/`)), `https://${RES}/security/`, host);
  }
});
await test('the main and business hosts are unchanged otherwise', async () => {
  assert.equal(await (await get(`https://${BIZ}/`)).text(), 'asset:/business/');
  assert.equal(await (await get(`https://${MAIN}/`)).text(), 'asset:/');
  assert.equal(where(await get(`https://${MAIN}/offices/`)), `https://${BIZ}/offices/`);
  assert.equal((await get(`https://${MAIN}/enter/`)).status, 200);
  assert.equal(await (await get(`https://${BIZ}/enter/`)).text(), 'asset:/enter/', 'Business keeps the shared front door');
});
await test('with no residence host set, nothing about Residence redirects (workers.dev, localhost, Business-only setups)', async () => {
  const bizOnly = makeEnv({ MAIN_HOST: MAIN, BUSINESS_HOST: BIZ, ASSETS: assets });
  const r = await worker.fetch(new Request(`https://${MAIN}/manager/`, { redirect: 'manual' }), bizOnly, {});
  assert.equal(r.status, 200);
  const bare = makeEnv({ ASSETS: assets });
  assert.equal((await worker.fetch(new Request('https://x.workers.dev/residence/'), bare, {})).status, 200);
});

group('Which product is asking');
await test('/api/config reports the audience', async () => {
  assert.equal((await client(env, freshIp(), RES).get('/api/config')).body.audience, 'residence');
  assert.equal((await client(env, freshIp(), MAIN).get('/api/config')).body.audience, 'main');
  assert.equal((await client(env, freshIp(), BIZ).get('/api/config')).body.audience, 'business');
  assert.match((await client(env, freshIp(), RES).get('/api/config')).body.residence_url, /^https:\/\/residence\.tapin\.test\/start\/$/);
});

group('Estates stay in Residence');
const mgr = await signIn(env, 'mgr@sep.test', freshIp(), 'Mgr', RES);
let estate;
await test('estate routes answer on the residence host and nowhere else', async () => {
  const r = await mgr.post('/api/residence/estates', { name: 'Separate Estate' });
  assert.equal(r.status, 201);
  estate = r.body.estate;
  for (const host of [MAIN, BIZ]) {
    const c = await signIn(env, 'mgr@sep.test', freshIp(), 'Mgr', host);
    for (const [m, p] of [['get', '/api/residence/me'], ['get', '/api/residence/estates'], ['get', '/api/residence/estates/' + estate.id], ['post', '/api/residence/estates']]) {
      const x = await c[m](p, m === 'post' ? { name: 'Sneaky' } : undefined);
      assert.equal(x.status, 404, host + ' ' + p);
      assert.equal(x.body.error.code, 'use_residence_app');
    }
  }
  assert.equal((await mgr.get('/api/residence/estates')).body.estates.length, 1, 'nothing was created on the other hosts');
});

group('Estate passes never appear in Tap In or Tap In for Business');
const boss = await signIn(env, 'boss@sep.test', freshIp(), 'Boss');
const mk = async (body) => (await boss.post('/api/events', body)).body;
const fest = await mk({ name: 'Palm Fest', zones: ['Gate'], tiers: [{ name: 'GA', zones: ['Gate'] }] });
const office = await mk({ kind: 'workplace', name: 'Acme HQ', require_photo: false, zones: ['Door'], tiers: [{ name: 'Staff', zones: ['Door'] }] });
const party = await mk({ name: 'Ada\'s house party', zones: ['Gate'], tiers: [{ name: 'Guest', zones: ['Gate'] }] });
const code = async (ev) => (await boss.post(`/api/events/${ev.event.id}/invites`, { tier_id: ev.tiers[0].id, count: 1 })).body.codes[0];
// What the later "home party" phase will do: link an event to an estate.
await env.DB.prepare('INSERT INTO estate_events (event_id, estate_id, created_at) VALUES (?1, ?2, 1)').bind(party.event.id, estate.id).run();
let main, biz, res;
await test('setup: one person on each host', async () => {
  main = await signIn(env, 'sue@sep.test', freshIp(), 'Sue', MAIN);
  biz = await signIn(env, 'sue@sep.test', freshIp(), 'Sue', BIZ);
  res = await signIn(env, 'sue@sep.test', freshIp(), 'Sue', RES);
});
await test('an estate invite code is refused in Tap In and in Business, and not used up', async () => {
  const c = await code(party);
  for (const x of [main, biz]) {
    const r = await x.post('/api/claim', { code: c });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'use_residence_app');
  }
  assert.equal((await res.post('/api/claim', { code: c })).status, 201, 'it still works in Residence');
});
await test('Residence refuses ticket and office codes, and does not use them up', async () => {
  const a = await res.post('/api/claim', { code: await code(fest) });
  assert.equal(a.status, 409); assert.equal(a.body.error.code, 'use_main_app');
  const b = await res.post('/api/claim', { code: await code(office) });
  assert.equal(b.status, 409); assert.equal(b.body.error.code, 'use_business_app');
});
await test('each host shows only its own passes', async () => {
  assert.equal((await main.post('/api/claim', { code: await code(fest) })).status, 201);
  assert.equal((await biz.post('/api/claim', { code: await code(office) })).status, 201);
  const kinds = async (c) => (await c.get('/api/me')).body.passes.map((p) => p.event.name).sort();
  assert.deepEqual(await kinds(main), ['Palm Fest']);
  assert.deepEqual(await kinds(biz), ['Acme HQ']);
  assert.deepEqual(await kinds(res), ['Ada\'s house party']);
  assert.deepEqual((await main.get('/api/me/history')).body.scans, []);
});
await test('an estate invite waiting for someone shows only in Residence', async () => {
  const made = await boss.post(`/api/events/${party.event.id}/invites`, { tier_id: party.tiers[0].id, count: 1, bound_to: 'wait@sep.test' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const waiting = async (host) => (await (await signIn(env, 'wait@sep.test', freshIp(), 'Wait', host)).get('/api/me')).body.waiting.length;
  assert.equal(await waiting(MAIN), 0);
  assert.equal(await waiting(BIZ), 0);
  assert.equal(await waiting(RES), 1);
});

group('Switching sides reuses the signed-in account');
await test('the Resident side can reuse the Manager/Security session on the residence host, and only there', async () => {
  const m = client(env, freshIp(), RES);
  await m.post('/api/auth/otp/request', { identifier: 'both@sep.test' }).then(async (r) => {
    const v = await m.post('/api/auth/otp/verify', { identifier: 'both@sep.test', code: r.body.dev_code }, { headers: { 'X-Tap-In-Area': 'console' } });
    assert.equal(v.status, 200);
  });
  // The console session signs in to the app side without another email.
  assert.equal((await m.post('/api/auth/app/link', {}, { headers: { 'X-Tap-In-Area': 'console' } })).status, 200);
  assert.equal((await m.get('/api/residence/me')).status, 200, 'the Resident side is now signed in');
  const other = client(env, freshIp(), MAIN);
  assert.equal((await other.post('/api/auth/app/link', {})).status, 403, 'the main host stays separate');
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

// Tap In Residence: residents register themselves from a link their manager shares. Run with: node test/residence-join.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join as pjoin } from 'node:path';
import worker from '../src/index.js';
import { client, makeEnv, signIn } from './harness.mjs';
import { areaFor, returnPath } from '../public/js/signin-return.js';
import { purge } from '../src/index.js';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 5).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);
const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (p) => readFileSync(pjoin(root, p), 'utf8');

const env = makeEnv();
let ipN = 1;
const freshIp = () => '10.91.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const on = (email, name) => signIn(env, email, freshIp(), name);
const R = '/api/residence';
const one = async (sql, ...b) => env.DB.prepare(sql).bind(...b).first();
const inbox = async (c, area = 'app') => { if (area === 'console') await c.post('/api/auth/console/link', {}); return (await c.get('/api/me/notifications', { headers: { 'X-Tap-In-Area': area, 'X-Tap-In-Product': 'residence' } })).body.notifications; };

const mgr = await on('mgr@join.test', 'Mary Manager');
const estate = (await mgr.post(R + '/estates', { name: 'Join Court', city: 'Lagos' })).body.estate;
const E = R + '/estates/' + estate.id;
await mgr.post(E + '/units', { labels: ['1', '2', '12 Palm Close', 'Flat 3B'] });
await mgr.post(E + '/residents/import', { text: 'known@join.test, 2, Known Person' });
const units = Object.fromEntries((await mgr.get(E + '/units')).body.units.map((u) => [u.label, u.id]));
let token;

group('The link');
await test('the manager gets a link code that is worked out, never stored', async () => {
  const r = await mgr.get(E + '/join');
  assert.equal(r.status, 200); assert.equal(r.body.enabled, true); assert.match(r.body.token, /^[0-9A-Z]{22}$/); assert.equal(r.body.token.slice(0, 10), estate.id); assert.equal(r.body.pending, 0);
  token = r.body.token;
  assert.equal((await mgr.get(E + '/join')).body.token, token, 'the same link every time');
  assert.ok(!JSON.stringify(await env.DB.prepare('SELECT * FROM estates').all()).includes(token.slice(10)), 'no working link in the database');
});
await test('only a manager of the estate can see or change it', async () => {
  const other = await on('other@join.test', 'Olu');
  for (const [m, p, b] of [['get', '/join'], ['post', '/join', { enabled: false }], ['post', '/join/rotate', {}], ['get', '/join/requests']]) assert.equal((await other[m](E + p, b)).status, 404, m + p);
  const guard = await on('guard@join.test', 'G'); await mgr.post(E + '/staff', { contact: 'guard@join.test', role: 'security' });
  assert.equal((await guard.get(E + '/join')).status, 404, 'security is not a manager');
});
await test('anyone can see which estate a link is for (its name), and a wrong link looks like no link', async () => {
  const anon = client(env, freshIp());
  const r = await anon.post(R + '/join/info', { token });
  assert.equal(r.status, 200); assert.deepEqual(r.body.estate, { name: 'Join Court', city: 'Lagos' });
  assert.ok(!JSON.stringify(r.body).includes(estate.id));
  for (const bad of ['', 'nope', token.slice(0, 21) + (token.endsWith('A') ? 'B' : 'A'), estate.id + 'AAAAAAAAAAAA', token.toLowerCase().slice(1)]) {
    const x = await anon.post(R + '/join/info', { token: bad });
    assert.equal(x.status, 404, bad); assert.equal(x.body.error.code, 'join_invalid');
  }
});
await test('the link is limited per network so it cannot be probed', async () => {
  const anon = client(env, '10.91.250.250');
  let last; for (let i = 0; i < 61; i++) last = await anon.post(R + '/join/info', { token: 'x' + i });
  assert.equal(last.status, 429);
});

group('Asking to join');
let ben, req;
await test('someone signs in from the link, finds their house by name, and asks; the manager is told', async () => {
  ben = await on('ben@join.test', 'Ben Obi');
  const found = await ben.post(R + '/join/houses', { token, q: 'palm' });
  assert.deepEqual(found.body.houses.map((h) => h.label), ['12 Palm Close']); assert.deepEqual(Object.keys(found.body.houses[0]).sort(), ['id', 'label']);
  assert.equal((await ben.post(R + '/join/houses', { token, unit_id: units['Flat 3B'] })).body.houses[0].label, 'Flat 3B', 'a link can name one house');
  const r = await ben.post(R + '/join/request', { token, unit_id: units['12 Palm Close'], role: 'tenant' });
  assert.equal(r.status, 201); assert.equal(r.body.request.status, 'pending'); req = r.body.request;
  assert.ok((await inbox(mgr, 'console')).some((n) => n.kind === 'join.request' && /Ben Obi asked to join 12 Palm Close/.test(n.title)));
  assert.equal((await mgr.get(E + '/join')).body.pending, 1);
});
await test('the link alone gives no access: until approved there is no resident side and no visits', async () => {
  const me = (await ben.get(R + '/me')).body;
  assert.deepEqual(me.sides, { resident: false, security: false, manager: false });
  assert.deepEqual(me.requests, [{ status: 'pending', estate: 'Join Court', house: '12 Palm Close' }]);
  assert.equal((await ben.post(R + '/visits', { unit_id: units['12 Palm Close'], type: 'guest' })).status, 404);
  assert.equal((await ben.get(R + '/estates/' + estate.id)).status, 404);
});
await test('the request is checked on the server: bad role, unknown house, a house from another estate, no name, signed out, wrong link', async () => {
  assert.equal((await ben.post(R + '/join/request', { token, unit_id: units['1'], role: 'king' })).body.error.code, 'invalid_role');
  assert.equal((await ben.post(R + '/join/request', { token, unit_id: 'NOPE' })).body.error.code, 'house_not_found');
  assert.equal((await ben.post(R + '/join/request', { token: 'wrong', unit_id: units['1'] })).status, 404);
  assert.equal((await client(env, freshIp()).post(R + '/join/request', { token, unit_id: units['1'] })).status, 401);
  assert.equal((await client(env, freshIp()).post(R + '/join/houses', { token, q: '1' })).status, 401, 'the house list needs a sign-in');
  const e2 = (await (await on('mgr2@join.test', 'M2')).post(R + '/estates', { name: 'Elsewhere' })).body.estate;
  assert.equal((await ben.post(R + '/join/request', { token, unit_id: (await (await on('mgr2@join.test', 'M2')).get(R + `/estates/${e2.id}/units`)).body.units?.[0]?.id || 'X' })).status, 404);
  const nameless = client(env, freshIp()); const rq = await nameless.post('/api/auth/otp/request', { identifier: 'noname@join.test' }); await nameless.post('/api/auth/otp/verify', { identifier: 'noname@join.test', code: rq.body.dev_code });
  assert.equal((await nameless.post(R + '/join/request', { token, unit_id: units['1'] })).body.error.code, 'name_required');
});
await test('asking twice for the same house is refused, and someone already in the house is told so', async () => {
  const again = await ben.post(R + '/join/request', { token, unit_id: units['12 Palm Close'] });
  assert.equal(again.status, 409); assert.equal(again.body.error.code, 'already_requested');
  const known = await on('known@join.test', 'Known Person'); await known.get(R + '/me');
  const r = await known.post(R + '/join/request', { token, unit_id: units['2'] });
  assert.equal(r.status, 409); assert.equal(r.body.error.code, 'already_there');
});
await test('a person can ask for at most five houses a day, and an estate holds at most 300 waiting requests', async () => {
  const eager = await on('eager@join.test', 'Eager');
  await mgr.post(E + '/units', { labels: ['A1', 'A2', 'A3', 'A4', 'A5', 'A6'] });
  const us = (await mgr.get(E + '/units')).body.units.filter((u) => /^A\d/.test(u.label));
  let last; for (const u of us) last = await eager.post(R + '/join/request', { token, unit_id: u.id });
  assert.equal(last.status, 429);
  // and an estate holds at most 300 waiting requests, so a forwarded link cannot bury the manager
  const uid = (await one("SELECT id FROM users WHERE email = 'ben@join.test'")).id;
  await env.DB.batch(Array.from({ length: 300 }, (_, i) => env.DB.prepare("INSERT INTO estate_join_requests (id, estate_id, unit_id, user_id, identifier, name, role, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 'x', 'owner', ?6)").bind('FILL' + i, estate.id, units['1'], uid, 'fill' + i + '@x.test', Math.floor(Date.now() / 1000))));
  const late = await on('late@join.test', 'Late');
  assert.equal((await late.post(R + '/join/request', { token, unit_id: units['1'] })).body.error.code, 'too_many_requests');
  await env.DB.prepare("DELETE FROM estate_join_requests WHERE id LIKE 'FILL%'").run();
});

group('The manager decides');
await test('waiting requests are listed with who and where; approving makes them a resident straight away and tells them', async () => {
  const list = (await mgr.get(E + '/join/requests')).body.requests;
  const mine = list.find((r) => r.id === req.id);
  assert.deepEqual({ name: mine.name, contact: mine.contact, role: mine.role, house: mine.house.label }, { name: 'Ben Obi', contact: 'ben@join.test', role: 'tenant', house: '12 Palm Close' });
  const ok = await mgr.post(E + `/join/requests/${req.id}/approve`, { role: 'member' });
  assert.equal(ok.status, 200); assert.equal(ok.body.house, '12 Palm Close');
  const me = (await ben.get(R + '/me')).body;
  assert.deepEqual(me.sides, { resident: true, security: false, manager: false }); assert.equal(me.resident[0].unit.label, '12 Palm Close'); assert.equal(me.resident[0].role, 'member', 'the manager can correct the role');
  assert.deepEqual(me.requests, []);
  assert.ok((await inbox(ben)).some((n) => n.kind === 'join.approved' && /12 Palm Close/.test(n.title)));
  const row = (await mgr.get(E + '/residents?q=ben@join')).body.residents[0];
  assert.equal(row.claimed, true, 'their phone or email was verified when they signed in');
  assert.equal((await ben.post(R + '/visits', { unit_id: units['12 Palm Close'], type: 'guest', name: 'First visitor' })).status, 201);
});
await test('a request can only be decided once, even by two managers at the same moment', async () => {
  const carl = await on('carl@join.test', 'Carl'); const r = (await carl.post(R + '/join/request', { token, unit_id: units['1'] })).body.request;
  await mgr.post(E + '/staff', { contact: 'mgr-b@join.test', role: 'manager' }); const mgrB = await on('mgr-b@join.test', 'Mgr B');
  const both = await Promise.all([mgr.post(E + `/join/requests/${r.id}/approve`, {}), mgrB.post(E + `/join/requests/${r.id}/approve`, {})]);
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 404]);
  assert.equal((await one("SELECT COUNT(*) AS n FROM estate_residents WHERE identifier = 'carl@join.test'")).n, 1);
  assert.equal((await mgr.post(E + `/join/requests/${r.id}/decline`, {})).status, 404);
});
await test('declining gives no access, and the person is told for a week; they can ask again', async () => {
  const dee = await on('dee@join.test', 'Dee'); const r = (await dee.post(R + '/join/request', { token, unit_id: units['Flat 3B'] })).body.request;
  assert.equal((await mgr.post(E + `/join/requests/${r.id}/decline`, {})).status, 200);
  const me = (await dee.get(R + '/me')).body;
  assert.equal(me.sides.resident, false); assert.deepEqual(me.requests, [{ status: 'declined', estate: 'Join Court', house: 'Flat 3B' }]);
  assert.equal((await dee.post(R + '/join/request', { token, unit_id: units['Flat 3B'] })).status, 201, 'a declined person may ask again');
});
await test('approval is refused when the house already has 12 people; the request stays waiting', async () => {
  const full = await mgr.post(E + '/residents/import', { text: Array.from({ length: 12 }, (_, i) => `p${i}@full.test, Crowded`).join('\n') });
  assert.equal(full.body.added, 12);
  const gus = await on('gus@join.test', 'Gus'); const crowded = (await mgr.get(E + '/units')).body.units.find((u) => u.label === 'Crowded');
  const r = (await gus.post(R + '/join/request', { token, unit_id: crowded.id })).body.request;
  assert.equal((await mgr.post(E + `/join/requests/${r.id}/approve`, {})).body.error.code, 'unit_full');
  assert.equal((await one('SELECT status FROM estate_join_requests WHERE id = ?1', r.id)).status, 'pending');
});
await test('a person removed from a house can be approved again', async () => {
  const row = (await mgr.get(E + '/residents?q=ben@join')).body.residents[0];
  await mgr.post(E + `/residents/${row.id}/remove`, {});
  const r = (await ben.post(R + '/join/request', { token, unit_id: units['12 Palm Close'] })).body.request;
  assert.equal((await mgr.post(E + `/join/requests/${r.id}/approve`, {})).status, 200);
  assert.equal((await ben.get(R + '/me')).body.sides.resident, true);
  assert.equal((await one("SELECT COUNT(*) AS n FROM estate_residents WHERE identifier = 'ben@join.test' AND unit_id = ?1", units['12 Palm Close'])).n, 1, 'the same place, brought back');
});

group('Switching the link off and on');
await test('turning it off, or making a new link, stops the old one at once', async () => {
  assert.equal((await mgr.post(E + '/join', { enabled: false })).body.enabled, false);
  const anon = client(env, freshIp());
  assert.equal((await anon.post(R + '/join/info', { token })).status, 404);
  assert.equal((await ben.post(R + '/join/request', { token, unit_id: units['1'] })).status, 404);
  assert.equal((await mgr.post(E + '/join', { enabled: 'yes' })).status, 400);
  const fresh = (await mgr.post(E + '/join/rotate', {})).body;
  assert.equal(fresh.enabled, true); assert.notEqual(fresh.token, token); assert.equal(fresh.token, (await mgr.get(E + '/join')).body.token);
  assert.equal((await anon.post(R + '/join/info', { token })).status, 404, 'the old link is dead');
  assert.equal((await anon.post(R + '/join/info', { token: fresh.token })).status, 200);
});

group('Clean-up and separation');
await test('old requests are erased by the daily clean-up, and deleting an account removes the person\'s requests', async () => {
  const ed = await on('ed@join.test', 'Ed'); const t = (await mgr.get(E + '/join')).body.token;
  const r = (await ed.post(R + '/join/request', { token: t, unit_id: units['1'] })).body.request;
  await env.DB.prepare('UPDATE estate_join_requests SET created_at = ?1 WHERE id = ?2').bind(Math.floor(Date.now() / 1000) - 31 * 86400, r.id).run();
  await purge(env);
  assert.equal(await one('SELECT id FROM estate_join_requests WHERE id = ?1', r.id), null, 'unanswered requests are erased after 30 days');
  const fi = await on('fi@join.test', 'Fi'); await fi.post(R + '/join/request', { token: t, unit_id: units['1'] });
  assert.equal((await fi.del('/api/me', { body: { confirm: 'DELETE' } })).status, 200);
  assert.equal((await one("SELECT COUNT(*) AS n FROM estate_join_requests WHERE identifier = 'fi@join.test'")).n, 0);
});
await test('join routes answer only on the Residence host, and /join/ is a Residence page', async () => {
  const sep = makeEnv({ MAIN_HOST: 'www.j.test', OFFICE_HOST: 'office.j.test', RESIDENCE_HOST: 'residence.j.test', ASSETS: { fetch: async (r) => new Response('asset:' + new URL(r.url).pathname) } });
  const c = client(sep, freshIp(), 'www.j.test');
  const x = await c.post(R + '/join/info', { token: 'AAAAAAAAAAAAAAAAAAAAAA' });
  assert.equal(x.status, 404); assert.equal(x.body.error.code, 'use_residence_app');
  const get = (u) => worker.fetch(new Request(u, { redirect: 'manual' }), sep, {});
  assert.equal(await (await get('https://residence.j.test/join/')).text(), 'asset:/residence/join/');
  assert.equal((await get('https://www.j.test/join/?x=1')).headers.get('location'), 'https://residence.j.test/join/?x=1');
});

group('Coming back from an emailed sign-in link');
await test('the sign-in link returns the person to the page they started from, into the right kind of session', () => {
  assert.equal(returnPath({ ret: '/join/#ABCDEFGHJKMNPQRSTVWXYZ' }), '/join/#ABCDEFGHJKMNPQRSTVWXYZ');
  assert.equal(returnPath({ ret: '/manager/#people' }), '/manager/#people'); assert.equal(returnPath({ ret: '/security/' }), '/security/'); assert.equal(returnPath({ ret: '/resident/#new' }), '/resident/#new');
  assert.equal(returnPath({ ret: '/residence/join/#ABC' }), '/residence/join/#ABC'); assert.equal(returnPath({ ret: '/offices/' }), '/offices/'); assert.equal(returnPath({ ret: '/app/' }), '/app/');
  for (const bad of ['https://evil.test/', '//evil.test/', '/evil/', '/join/#a/b', '/join/#<script>', 'javascript:alert(1)', undefined, 5]) assert.equal(returnPath({ ret: bad }), '/app/', String(bad));
  assert.equal(returnPath(null), '/app/');
  assert.equal(returnPath({ ret: '/admin/' }), '/admin/', 'the support console is a return page'); assert.equal(areaFor({ ret: '/admin/' }), 'app', 'and signs in with the normal app sign-in, as it always has');
  for (const p of ['/security/', '/manager/#log', '/organiser/', '/offices/']) assert.equal(areaFor({ ret: p }), 'console', p);
  for (const p of ['/resident/', '/join/#X', '/app/', '/gate/', 'junk']) assert.equal(areaFor({ ret: p }), 'app', p);
  const ui = read('worker/public/js/auth-ui.js'); assert.match(ui, /ret: location\.pathname \+ \(/);
  assert.match(read('worker/public/signin/signin.js'), /returnPath\(saved\)/); assert.match(read('worker/public/signin/signin.js'), /areaFor\(saved\)/);
});

group('The pages');
await test('the join page, the manager\'s invite card, the WhatsApp share and the resident\'s waiting notice are all there', () => {
  const page = read('worker/public/residence/join/index.html');
  assert.match(page, /data-brand="residence"/); assert.match(page, /residence\/join\.js/); assert.match(page, /name="robots" content="noindex"/);
  const js = read('worker/public/residence/join.js');
  for (const w of ['/residence/join/info', '/residence/join/houses', '/residence/join/request', 'res-join', 'Ask to join', 'Request sent', 'location.hash']) assert.ok(js.includes(w), w);
  const m = read('worker/public/manager/manager.js');
  for (const w of ['https://wa.me/?text=', 'Share on WhatsApp', 'Copy link', 'Make a new link', 'Turn the link off', 'Waiting for approval', "join/requests/${r.id}/", 'joinUrl(join.token, u.id)']) assert.ok(m.includes(w), w);
  assert.match(read('worker/public/resident/resident.js'), /Waiting for approval/);
  assert.match(read('mobile-residence/android/app/src/main/AndroidManifest.xml'), /pathPrefix="\/join\/"/);
  assert.match(read('worker/wrangler.jsonc'), /"\/join\*"/);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

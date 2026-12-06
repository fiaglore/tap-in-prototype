// Support tiers: what each tier can and cannot do in the console. Run with: node test/admin-tiers.mjs
import assert from 'node:assert/strict';
import { makeEnv, client } from './harness.mjs';
import { CAPS, SUPPORT_TIERS, TIERS, can, needsCap } from '../src/lib/tiers.js';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); } }
const group = (t) => console.log('\n' + t);

const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (!u.startsWith('https://identitytoolkit.googleapis.com/')) return realFetch(url, init);
  const body = JSON.parse(init.body);
  if (u.includes(':sendOobCode')) return new Response('{}', { status: 200 });
  if (/^CODE-/.test(body.oobCode || '')) return new Response(JSON.stringify({ email: body.email }), { status: 200 });
  return new Response(JSON.stringify({ error: { message: 'INVALID_OOB_CODE' } }), { status: 400 });
};
const env = makeEnv({ OTP_MODE: 'firebase', FIREBASE_API_KEY: 'k', STAFF_IDENTIFIERS: 'owner@tap-in.test', STAFF_MFA: 'off' });
let n = 0; const ip = () => '10.72.' + Math.floor(n / 250) + '.' + (n++ % 250 + 1);
const signIn = async (email, name) => { const c = client(env, ip()); const r = await c.post('/api/auth/email-link/complete', { email, oobCode: 'CODE-x' }); assert.equal(r.status, 200); if (name) await c.patch('/api/me', { name }); c.id = r.body.user.id; return c; };
const A = '/api/admin';
const reason = 'Checking what this tier can do';
const q = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);

const owner = await signIn('owner@tap-in.test', 'Olu Owner');
const who = {};
for (const t of SUPPORT_TIERS) {
  who[t] = await signIn(`${t}@tap-in.test`, t);
  const r = await owner.post(A + '/team', { email: `${t}@tap-in.test`, tier: t, reason }); assert.equal(r.status, 200, JSON.stringify(r.body));
}
who.owner = owner;
const victim = await signIn('victim@example.com', 'Vic Tim');

group('The rules');
await test('five tiers, and the capabilities each has', () => {
  assert.deepEqual(Object.keys(TIERS), ['owner', 'engineer', 'care', 'finance', 'auditor']);
  assert.deepEqual(SUPPORT_TIERS, ['engineer', 'care', 'finance', 'auditor']);
  for (const c of Object.keys(CAPS)) assert.ok(can('owner', c), 'an owner can do everything: ' + c);
  assert.ok(!can('auditor', 'account') && !can('auditor', 'signin') && !can('auditor', 'ops') && !can('auditor', 'tech') && !can('auditor', 'money'), 'an auditor changes nothing');
  assert.ok(can('auditor', 'orders') && can('auditor', 'signin_read'), 'but can read');
  assert.ok(!can('care', 'tech') && !can('care', 'money') && !can('care', 'team') && !can('care', 'delete'));
  assert.ok(!can('engineer', 'account') && !can('engineer', 'export') && can('engineer', 'tech') && can('engineer', 'signin'));
  assert.ok(!can('finance', 'account') && !can('finance', 'signin') && can('finance', 'money'));
});
await test('routes map to the right capability, and an unknown change fails closed', () => {
  assert.equal(needsCap('GET', '/api/admin/users/x'), null);
  assert.equal(needsCap('GET', '/api/admin/audit'), null);
  assert.equal(needsCap('POST', '/api/admin/invites/lookup'), null);
  assert.equal(needsCap('POST', '/api/admin/users/x/suspend'), 'account');
  assert.equal(needsCap('POST', '/api/admin/users/x/clear-limits'), 'signin');
  assert.equal(needsCap('POST', '/api/admin/users/x/delete'), 'delete');
  assert.equal(needsCap('GET', '/api/admin/users/x/export'), 'export');
  assert.equal(needsCap('POST', '/api/admin/residences/a/join'), 'ops');
  assert.equal(needsCap('POST', '/api/admin/team/x/tier'), 'team');
  assert.equal(needsCap('POST', '/api/admin/some-future-thing'), 'account', 'a new write nobody listed needs owners or customer care');
  assert.equal(needsCap('GET', '/api/admin/some-future-thing'), null);
});

group('What each tier gets from the server');
// [method, path, body, capability the route needs]; a tier without the capability gets 403, a tier with it gets anything but 403.
const ROUTES = () => [
  ['GET', '/users?q=vic', undefined, null],
  ['GET', '/audit', undefined, null],
  ['GET', '/overview', undefined, null],
  ['GET', `/users/${victim.id}/export`, undefined, 'export'],
  ['POST', `/users/${victim.id}/clear-limits`, { reason }, 'signin'],
  ['POST', `/users/${victim.id}/sign-out`, { reason }, 'signin'],
  ['PATCH', `/users/${victim.id}`, { name: 'Vic T', reason }, 'account'],
  ['POST', `/users/${victim.id}/suspend`, { reason }, 'account'],
  ['POST', `/users/${victim.id}/restore`, { reason }, 'account'],
  ['POST', `/passes/nope/revoke`, { reason }, 'account'],
  ['POST', `/events/nope/listed`, { reason, listed: false }, 'account'],
  ['POST', `/residences/nope/join`, { reason, enabled: false }, 'ops'],
  ['POST', `/offices/nope/checkin`, { reason, enabled: false }, 'ops'],
  ['POST', `/team`, { email: 'x@tap-in.test', tier: 'care', reason }, 'team'],
  ['POST', `/users/${victim.id}/delete`, { reason, confirm: 'NOPE' }, 'delete']
];
for (const tier of ['owner', ...SUPPORT_TIERS]) {
  await test(`${tier}: allowed where its tier has the capability, refused (403) everywhere else`, async () => {
    const c = who[tier];
    for (const [m, p, body, cap] of ROUTES()) {
      const r = await c.call(m, A + p, m === 'GET' ? {} : { body });
      const should = !cap || can(tier, cap);
      if (should) assert.notEqual(r.status, 403, `${tier} ${m} ${p} should be allowed, got ${r.status} ${JSON.stringify(r.body)}`);
      else { assert.equal(r.status, 403, `${tier} ${m} ${p} should be refused`); assert.equal(r.body.error.code, 'not_allowed_for_tier'); }
    }
  });
}
await test('a refused request changes nothing', async () => {
  assert.equal(q('SELECT COUNT(*) AS n FROM users WHERE suspended_at IS NOT NULL').n, 0);
  assert.equal((await who.auditor.post(A + `/users/${victim.id}/suspend`, { reason })).status, 403);
  assert.equal(q('SELECT suspended_at FROM users WHERE id = ?1', victim.id).suspended_at, null);
});
await test('the refusal says which tier, in plain words', async () => {
  const r = await who.finance.post(A + `/users/${victim.id}/suspend`, { reason });
  assert.match(r.body.error.message, /Finance/); assert.match(r.body.error.message, /Ask an owner/);
});
await test('/me tells the page what this tier can do', async () => {
  const m = (await who.engineer.get(A + '/me')).body.staff;
  assert.equal(m.tier, 'engineer'); assert.equal(m.tier_label, 'Engineer'); assert.equal(m.can.tech, true); assert.equal(m.can.account, false); assert.equal(m.can.delete, false);
  assert.equal((await owner.get(A + '/me')).body.staff.can.team, true);
});

group('Managing tiers');
await test('adding someone asks for a valid tier (care if none is given)', async () => {
  const bad = await owner.post(A + '/team', { email: 'new@tap-in.test', tier: 'owner', reason }); assert.equal(bad.status, 400); assert.equal(bad.body.error.code, 'invalid_tier');
  assert.equal((await owner.post(A + '/team', { email: 'new@tap-in.test', tier: 'god', reason })).status, 400);
  const ok = await owner.post(A + '/team', { email: 'new@tap-in.test', reason }); assert.equal(ok.status, 200); assert.equal(ok.body.tier, 'care');
  assert.equal(q("SELECT detail FROM audit_log WHERE action = 'team.add' AND target_id = 'new@tap-in.test'").detail, '{"tier":"care"}');
});
await test('an owner changes a tier; it takes effect on their next click and is audited', async () => {
  const id = q("SELECT id FROM staff_members WHERE identifier = 'finance@tap-in.test'").id;
  assert.equal((await who.finance.post(A + `/users/${victim.id}/suspend`, { reason })).status, 403);
  const r = await owner.post(A + `/team/${id}/tier`, { tier: 'care', reason: 'Moved to customer care' }); assert.equal(r.status, 200);
  assert.notEqual((await who.finance.post(A + `/users/${victim.id}/restore`, { reason })).status, 403, 'now allowed');
  const log = q("SELECT detail, reason FROM audit_log WHERE action = 'team.tier'"); assert.equal(log.detail, '{"from":"finance","to":"care"}'); assert.equal(log.reason, 'Moved to customer care');
  assert.equal((await owner.post(A + `/team/${id}/tier`, { tier: 'care', reason })).body.error.code, 'no_change');
  assert.equal((await owner.post(A + `/team/${id}/tier`, { tier: 'owner', reason })).status, 400, 'nobody is made an owner from the console');
});
await test('only an owner can change tiers; nobody else even sees the route', async () => {
  const id = q("SELECT id FROM staff_members WHERE identifier = 'care@tap-in.test'").id;
  for (const t of SUPPORT_TIERS) assert.equal((await who[t].post(A + `/team/${id}/tier`, { tier: 'auditor', reason })).status, 403, t);
  assert.equal((await victim.post(A + `/team/${id}/tier`, { tier: 'auditor', reason })).status, 404, 'a non-member still gets not found');
});
await test('the team list shows each person\'s tier and what the tiers mean', async () => {
  const r = (await who.auditor.get(A + '/team')).body;
  assert.deepEqual(r.tier_order, SUPPORT_TIERS); assert.match(r.tiers.care, /Customer care/);
  assert.equal(r.support.find((x) => x.identifier === 'engineer@tap-in.test').tier, 'engineer');
});
await test('people added before tiers existed are customer care, which is what they could do before', async () => {
  env.DB.raw.prepare("INSERT INTO staff_members (id, identifier, added_by, added_at) VALUES ('old1', 'legacy@tap-in.test', 'x', 1)").run();
  assert.equal(q("SELECT tier FROM staff_members WHERE id = 'old1'").tier, 'care');
});
await test('removing someone still works at every tier of the person removed', async () => {
  const id = q("SELECT id FROM staff_members WHERE identifier = 'auditor@tap-in.test'").id;
  assert.equal((await owner.post(A + `/team/${id}/remove`, { reason })).status, 200);
  assert.equal((await who.auditor.get(A + '/me')).status, 404);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

// Support people added from the console by an owner. Run with: node test/admin-team.mjs
import assert from 'node:assert/strict';
import { makeEnv, client } from './harness.mjs';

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
let n = 0; const ip = () => '10.71.' + Math.floor(n / 250) + '.' + (n++ % 250 + 1);
const signIn = async (email, name) => { const c = client(env, ip()); const r = await c.post('/api/auth/email-link/complete', { email, oobCode: 'CODE-x' }); assert.equal(r.status, 200); if (name) await c.patch('/api/me', { name }); c.id = r.body.user.id; return c; };
const A = '/api/admin';
const reason = 'Joins the support rota this week';
const q = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);

const owner = await signIn('owner@tap-in.test', 'Olu Owner');
const newbie = await signIn('sam@tap-in.test', 'Sam Support');
const stranger = await signIn('nobody@example.com', 'Nora Nobody');

group('Adding support people');
await test('before they are added, they get a plain "not found"', async () => {
  assert.equal((await newbie.get(A + '/me')).status, 404);
});
await test('an owner adds one by email; it takes effect at once, and is recorded', async () => {
  const r = await owner.post(A + '/team', { email: ' Sam@Tap-In.test ', reason });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.identifier, 'sam@tap-in.test');
  const me = await newbie.get(A + '/me');
  assert.equal(me.status, 200); assert.equal(me.body.staff.tier, 'care'); assert.equal(me.body.team_size, 2);
  assert.equal((await owner.get(A + '/me')).body.staff.tier, 'owner');
  const log = q("SELECT * FROM audit_log WHERE action = 'team.add'");
  assert.equal(log.target_id, 'sam@tap-in.test'); assert.equal(log.reason, reason); assert.equal(log.staff_identifier, 'owner@tap-in.test');
});
await test('the list shows owners and support, to either', async () => {
  for (const c of [owner, newbie]) { const r = await c.get(A + '/team'); assert.equal(r.status, 200); assert.deepEqual(r.body.owners, [{ identifier: 'owner@tap-in.test' }]); assert.deepEqual(r.body.support.map((x) => x.identifier), ['sam@tap-in.test']); }
  assert.equal((await owner.get(A + '/team')).body.can_manage, true); assert.equal((await newbie.get(A + '/team')).body.can_manage, false);
});
await test('a support person can do the support work', async () => {
  assert.equal((await newbie.get(A + '/overview')).status, 200);
  assert.equal((await newbie.get(A + '/users?q=nora')).status, 200);
  const r = await newbie.post(A + `/users/${stranger.id}/clear-limits`, { reason: 'Customer could not sign in' }); assert.equal(r.status, 200);
});
await test('but cannot change the team, and cannot delete an account', async () => {
  const add = await newbie.post(A + '/team', { email: 'friend@tap-in.test', reason }); assert.equal(add.status, 403); assert.equal(add.body.error.code, 'not_allowed_for_tier');
  const id = (await owner.get(A + '/team')).body.support[0].id;
  assert.equal((await newbie.post(A + `/team/${id}/remove`, { reason })).status, 403);
  const del = await newbie.post(A + `/users/${stranger.id}/delete`, { reason, confirm: 'DELETE' }); assert.equal(del.status, 403); assert.equal(del.body.error.code, 'not_allowed_for_tier');
  assert.equal(q('SELECT COUNT(*) AS n FROM staff_members').n, 1);
});
await test('team members are protected from each other: no suspending or deleting a teammate', async () => {
  const r = await owner.post(A + `/users/${newbie.id}/suspend`, { reason }); assert.equal(r.status, 400); assert.equal(r.body.error.code, 'is_staff');
  assert.equal((await owner.get(A + `/users/${newbie.id}`)).body.target_is_staff, true);
});
await test('it asks for a real email and a reason, and refuses repeats and owners', async () => {
  for (const email of ['', 'not-an-email', 'a@b', 'x y@z.com', '+2348012345678']) assert.equal((await owner.post(A + '/team', { email, reason })).status, 400, email);
  assert.equal((await owner.post(A + '/team', { email: 'new@tap-in.test', reason: 'no' })).body.error.code, 'reason_required');
  assert.equal((await owner.post(A + '/team', { email: 'sam@tap-in.test', reason })).body.error.code, 'already_support');
  assert.equal((await owner.post(A + '/team', { email: 'OWNER@tap-in.test', reason })).body.error.code, 'already_owner');
});
await test('the team is capped at 25 support people', async () => {
  for (let i = 0; i < 24; i++) env.DB.raw.prepare('INSERT INTO staff_members (id, identifier, added_by, added_at) VALUES (?1, ?2, ?3, 1)').run('f' + i, `fill${i}@tap-in.test`, 'x');
  const r = await owner.post(A + '/team', { email: 'one-too-many@tap-in.test', reason }); assert.equal(r.status, 409); assert.equal(r.body.error.code, 'team_full');
  env.DB.raw.prepare("DELETE FROM staff_members WHERE identifier LIKE 'fill%@tap-in.test'").run(); // by the filler emails: LIKE ignores case, so id LIKE 'f%' also caught real ids starting with F
});

group('Removing them');
await test('removal takes effect at once, ends their sessions, and is recorded', async () => {
  const id = (await owner.get(A + '/team')).body.support[0].id;
  const r = await owner.post(A + `/team/${id}/remove`, { reason: 'Left the team' }); assert.equal(r.status, 200);
  assert.equal((await newbie.get(A + '/me')).status, 404);
  assert.equal(q('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?1', newbie.id).n, 0);
  assert.equal(q("SELECT reason FROM audit_log WHERE action = 'team.remove'").reason, 'Left the team');
  const list = (await owner.get(A + '/team')).body; assert.equal(list.support.length, 0); assert.equal(list.removed[0].identifier, 'sam@tap-in.test');
  assert.equal((await owner.post(A + `/team/${id}/remove`, { reason })).status, 404, 'cannot remove twice');
});
await test('they can be added again later', async () => {
  const again = await signIn('sam@tap-in.test', 'Sam Support');
  assert.equal((await owner.post(A + '/team', { email: 'sam@tap-in.test', reason })).status, 200);
  assert.equal((await again.get(A + '/me')).status, 200);
  assert.equal(q('SELECT COUNT(*) AS n FROM staff_members WHERE identifier = ?1', 'sam@tap-in.test').n, 1, 'one row, not two');
});
await test('anyone not on the team still gets "not found" from every team route', async () => {
  for (const c of [stranger, client(env, ip())]) for (const [m, p] of [['GET', '/team'], ['POST', '/team'], ['POST', '/team/x/remove']]) assert.equal((await c.call(m, A + p, m === 'GET' ? {} : { body: { email: 'a@b.com', reason } })).status, 404);
});
await test('with the table missing (migration not applied), owners still get in and others do not', async () => {
  const e2 = makeEnv({ OTP_MODE: 'firebase', FIREBASE_API_KEY: 'k', STAFF_IDENTIFIERS: 'owner@tap-in.test', STAFF_MFA: 'off' });
  e2.DB.raw.exec('DROP TABLE staff_members');
  const c = client(e2, ip()); await c.post('/api/auth/email-link/complete', { email: 'owner@tap-in.test', oobCode: 'CODE-x' });
  const o = await c.get(A + '/me'); assert.equal(o.status, 200);
  const d = client(e2, ip()); await d.post('/api/auth/email-link/complete', { email: 'sam@tap-in.test', oobCode: 'CODE-x' });
  assert.equal((await d.get(A + '/me')).status, 404);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

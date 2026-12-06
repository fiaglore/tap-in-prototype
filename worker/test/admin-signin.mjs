// The team-only sign-in the Tap In Support console and app use. Run with: node test/admin-signin.mjs
import assert from 'node:assert/strict';
import { makeEnv, client } from './harness.mjs';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); } }

const realFetch = globalThis.fetch; const sent = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (!u.startsWith('https://identitytoolkit.googleapis.com/')) return realFetch(url, init);
  const body = JSON.parse(init.body);
  if (u.includes(':sendOobCode')) { sent.push(body.email); return new Response('{}', { status: 200 }); }
  if (/^CODE-/.test(body.oobCode || '')) return new Response(JSON.stringify({ email: body.email }), { status: 200 });
  return new Response(JSON.stringify({ error: { message: 'INVALID_OOB_CODE' } }), { status: 400 });
};
const env = makeEnv({ OTP_MODE: 'firebase', FIREBASE_API_KEY: 'k', STAFF_IDENTIFIERS: 'owner@tap-in.test', STAFF_MFA: 'off' });
let n = 0; const ip = () => '10.76.' + Math.floor(n / 250) + '.' + (n++ % 250 + 1);
const ask = (identifier, c = client(env, ip())) => c.post('/api/auth/staff/request', { identifier });
const q = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);
const completeAs = async (email) => { const c = client(env, ip()); assert.equal((await c.post('/api/auth/email-link/complete', { email, oobCode: 'CODE-x' })).status, 200); return c; };

const owner = await completeAs('owner@tap-in.test');
assert.equal((await owner.post('/api/admin/team', { email: 'care@tap-in.test', tier: 'care', reason: 'Adding for the sign-in test' })).status, 200);

await test('an owner and a support person are sent a link', async () => {
  sent.length = 0;
  assert.deepEqual((await ask('Owner@Tap-In.test')).body, { ok: true, channel: 'email-link', expires_in: 3600 });
  assert.deepEqual((await ask('care@tap-in.test')).body, { ok: true, channel: 'email-link', expires_in: 3600 });
  assert.deepEqual(sent, ['owner@tap-in.test', 'care@tap-in.test']);
});
await test('anyone else gets exactly the same answer, but nothing is sent and nothing is recorded', async () => {
  sent.length = 0;
  const users = q('SELECT COUNT(*) AS n FROM users').n, rate = q("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'otp:id:stranger@example.com'").n;
  const r = await ask('stranger@example.com');
  assert.equal(r.status, 200); assert.deepEqual(r.body, { ok: true, channel: 'email-link', expires_in: 3600 });
  assert.deepEqual(sent, []); assert.equal(q('SELECT COUNT(*) AS n FROM users').n, users, 'no account is made');
  assert.equal(q("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'otp:id:stranger@example.com'").n, rate);
});
await test('a removed support person is treated as a stranger from then on', async () => {
  sent.length = 0;
  const id = q("SELECT id FROM staff_members WHERE identifier = 'care@tap-in.test'").id;
  assert.equal((await owner.post(`/api/admin/team/${id}/remove`, { reason: 'Left the team for this test' })).status, 200);
  assert.equal((await ask('care@tap-in.test')).status, 200); assert.deepEqual(sent, []);
});
await test('a bad address is refused the same way the normal sign-in refuses it', async () => {
  for (const identifier of ['', 'nonsense', undefined]) assert.equal((await ask(identifier)).status, 400);
});
await test('a flood from one network is stopped even for strangers', async () => {
  const c = client(env, '10.99.0.1'); let last;
  for (let i = 0; i < 45; i++) last = await ask(`probe${i}@example.com`, c);
  assert.equal(last.status, 429);
});
await test('the ordinary sign-in is unchanged: anyone can still sign up to the app', async () => {
  sent.length = 0;
  assert.equal((await client(env, ip()).post('/api/auth/otp/request', { identifier: 'newbie@example.com' })).status, 200);
  assert.deepEqual(sent, ['newbie@example.com']);
});
await test('a stranger who signs in the ordinary way is still refused by the console', async () => {
  const c = await completeAs('newbie@example.com');
  assert.equal((await c.get('/api/admin/me')).status, 404);
});
await test('the console page uses the team-only sign-in', async () => {
  const { readFileSync } = await import('node:fs');
  const f = (p) => readFileSync(new URL('../public/' + p, import.meta.url), 'utf8');
  assert.match(f('admin/admin.js'), /requestPath: '\/auth\/staff\/request'/); assert.match(f('js/auth-ui.js'), /requestPath = '\/auth\/otp\/request'/);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

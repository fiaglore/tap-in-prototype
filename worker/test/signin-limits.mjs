// Sign-in request limits: a person who asks a few times is not locked out, a flood is. Run with: node test/signin-limits.mjs
import assert from 'node:assert/strict';
import { client, makeEnv } from './harness.mjs';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}
const env = makeEnv();
const ask = (ip, id) => client(env, ip).post('/api/auth/otp/request', { identifier: id });

await test('one address can ask five times in 15 minutes, and the sixth is told what to do', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await ask('10.9.0.1', 'five@limits.test')).status, 200, 'request ' + (i + 1));
  const r = await ask('10.9.0.1', 'five@limits.test');
  assert.equal(r.status, 429); assert.equal(r.body.error.code, 'rate_limited');
  assert.match(r.body.error.message, /5 sign-in codes in the last 15 minutes/);
  assert.match(r.body.error.message, /15 minutes/);
});
await test('another address on the same network is not blocked by it', async () => {
  assert.equal((await ask('10.9.0.1', 'other@limits.test')).status, 200);
});
await test('many different people behind one network address (a mobile carrier) are all fine up to the flood limit, then it stops', async () => {
  let blocked = 0, ok = 0;
  for (let i = 0; i < 45; i++) { const r = await ask('10.9.0.2', `carrier${i}@limits.test`); if (r.status === 200) ok++; else { blocked++; assert.match(r.body.error.message, /this network/); } }
  assert.equal(ok, 40); assert.equal(blocked, 5);
});
await test('a refused request does not use up the network allowance', async () => {
  const before = (await env.DB.prepare("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'otp:ip:10.9.0.3'").first()).n;
  for (let i = 0; i < 5; i++) await ask('10.9.0.3', 'solo@limits.test');
  for (let i = 0; i < 3; i++) await ask('10.9.0.3', 'solo@limits.test');
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'otp:ip:10.9.0.3'").first()).n - before, 5);
});

// Firebase's own daily cap on sign-in emails, as the Worker sees it.
const firebaseEnv = makeEnv({ OTP_MODE: 'firebase', FIREBASE_API_KEY: 'test-key' });
const realFetch = globalThis.fetch;
const fakeFirebase = (status, message) => { globalThis.fetch = async (url) => (String(url).includes('identitytoolkit') ? new Response(JSON.stringify({ error: { message } }), { status }) : realFetch(url)); };
await test('when Firebase\'s daily email quota is used up, people are told so plainly (not "wait a few minutes")', async () => {
  fakeFirebase(400, 'QUOTA_EXCEEDED : Exceeded daily quota for email sign-in.');
  try {
    const r = await client(firebaseEnv, '10.9.1.1').post('/api/auth/otp/request', { identifier: 'quota@limits.test' });
    assert.equal(r.status, 503); assert.equal(r.body.error.code, 'email_quota');
    assert.match(r.body.error.message, /sending limit for today/); assert.match(r.body.error.message, /hello@tap-in\.world/);
    assert.doesNotMatch(r.body.error.message, /few minutes/);
  } finally { globalThis.fetch = realFetch; }
});
await test('an email that could not be sent does not use up the person\'s or the network\'s allowance', async () => {
  fakeFirebase(400, 'QUOTA_EXCEEDED : Exceeded daily quota for email sign-in.');
  try {
    for (let i = 0; i < 8; i++) assert.equal((await client(firebaseEnv, '10.9.1.2').post('/api/auth/otp/request', { identifier: 'refund@limits.test' })).status, 503);
    assert.equal((await firebaseEnv.DB.prepare("SELECT COUNT(*) AS n FROM rate_events WHERE bucket IN ('otp:id:refund@limits.test', 'otp:ip:10.9.1.2')").first()).n, 0);
  } finally { globalThis.fetch = realFetch; }
  // and when the provider is back, the same person can ask straight away
  globalThis.fetch = async (url) => (String(url).includes('identitytoolkit') ? new Response(JSON.stringify({ email: 'refund@limits.test' }), { status: 200 }) : realFetch(url));
  try { assert.equal((await client(firebaseEnv, '10.9.1.2').post('/api/auth/otp/request', { identifier: 'refund@limits.test' })).status, 200); } finally { globalThis.fetch = realFetch; }
  assert.equal((await firebaseEnv.DB.prepare("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'otp:id:refund@limits.test'").first()).n, 1, 'a send that worked counts');
});
await test('Firebase\'s own per-address limit is still reported as a wait, with advice that fits', async () => {
  fakeFirebase(400, 'TOO_MANY_ATTEMPTS_TRY_LATER');
  try {
    const r = await client(firebaseEnv, '10.9.1.3').post('/api/auth/otp/request', { identifier: 'many@limits.test' });
    assert.equal(r.status, 429); assert.match(r.body.error.message, /latest link in your inbox/);
  } finally { globalThis.fetch = realFetch; }
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

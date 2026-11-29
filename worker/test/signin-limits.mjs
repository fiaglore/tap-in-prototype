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

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

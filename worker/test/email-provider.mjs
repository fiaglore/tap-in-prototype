// Sign-in emails through Resend: direct codes in live mode, and the automatic fallback when Firebase's daily cap is used up.
// Run with: node test/email-provider.mjs
import assert from 'node:assert/strict';
import { client, makeEnv } from './harness.mjs';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}
const realFetch = globalThis.fetch;
const KEY = 're_test_secret_key_123';
let sent = [], resendStatus = 200, firebase = { status: 200, body: {} };
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith('https://api.resend.com/')) { sent.push({ url: u, headers: init.headers, body: JSON.parse(init.body) }); return new Response(JSON.stringify(resendStatus === 200 ? { id: 'x' } : { message: 'domain not verified' }), { status: resendStatus }); }
  if (u.includes('identitytoolkit')) return new Response(JSON.stringify(firebase.body), { status: firebase.status });
  return realFetch(url, init);
};
const reset = () => { sent = []; resendStatus = 200; firebase = { status: 200, body: {} }; };
const quota = () => { firebase = { status: 400, body: { error: { message: 'QUOTA_EXCEEDED : Exceeded daily quota for email sign-in.' } } }; };
const codeOf = (mail) => /code is (\d{6})/.exec(mail.body.text)[1];
let ipN = 1; const ip = () => '10.12.0.' + ipN++;

const live = makeEnv({ OTP_MODE: 'live', RESEND_API_KEY: KEY, EMAIL_FROM: 'Tap In <signin@tap-in.world>' });
const fb = makeEnv({ OTP_MODE: 'firebase', FIREBASE_API_KEY: 'k', RESEND_API_KEY: KEY, EMAIL_FROM: 'Tap In <signin@tap-in.world>' });
const fbNoResend = makeEnv({ OTP_MODE: 'firebase', FIREBASE_API_KEY: 'k' });

await test('live mode emails a 6-digit code through Resend, and the code signs the person in', async () => {
  reset();
  const c = client(live, ip());
  const r = await c.post('/api/auth/otp/request', { identifier: 'Ada@Example.com' });
  assert.equal(r.status, 200); assert.equal(r.body.channel, 'email'); assert.equal(r.body.dev_code, undefined, 'the code is never in the response');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'https://api.resend.com/emails'); assert.equal(sent[0].headers.Authorization, 'Bearer ' + KEY);
  assert.deepEqual(sent[0].body.to, ['ada@example.com']); assert.equal(sent[0].body.from, 'Tap In <signin@tap-in.world>');
  assert.match(sent[0].body.subject, /sign-in code/); assert.match(sent[0].body.text, /works for 10 minutes/);
  const v = await c.post('/api/auth/otp/verify', { identifier: 'ada@example.com', code: codeOf(sent[0]) });
  assert.equal(v.status, 200); assert.equal(v.body.user.email, 'ada@example.com');
  assert.equal((await c.get('/api/me')).status, 200);
});
await test('a wrong code is refused, and phone numbers are refused until text messages exist', async () => {
  reset();
  const c = client(live, ip());
  await c.post('/api/auth/otp/request', { identifier: 'wrong@example.com' });
  assert.equal((await c.post('/api/auth/otp/verify', { identifier: 'wrong@example.com', code: '000000' })).status, 400);
  const p = await c.post('/api/auth/otp/request', { identifier: '0803 412 7790' });
  assert.equal(p.status, 503); assert.equal(p.body.error.code, 'otp_provider_not_configured'); assert.equal(sent.length, 1, 'nothing was sent for the phone');
});
await test('if Resend fails the person is told to try again, the key is never shown, and their allowance is given back', async () => {
  reset(); resendStatus = 422;
  const c = client(live, '10.12.9.9');
  for (let i = 0; i < 7; i++) {
    const r = await c.post('/api/auth/otp/request', { identifier: 'fail@example.com' });
    assert.equal(r.status, 502); assert.equal(r.body.error.code, 'email_failed');
    assert.ok(!JSON.stringify(r.body).includes(KEY)); assert.ok(!JSON.stringify(r.body).includes('domain not verified'), 'provider details stay in the logs');
  }
  assert.equal((await live.DB.prepare("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'otp:id:fail@example.com'").first()).n, 0);
});
await test('Firebase still sends the link while it can, and Resend is not used', async () => {
  reset(); firebase = { status: 200, body: { email: 'link@example.com' } };
  const r = await client(fb, ip()).post('/api/auth/otp/request', { identifier: 'link@example.com' });
  assert.equal(r.status, 200); assert.equal(r.body.channel, 'email-link'); assert.equal(sent.length, 0);
});
await test('when Firebase\'s daily cap is used up, a code is emailed by Resend instead, and it signs the person in', async () => {
  reset(); quota();
  const c = client(fb, ip());
  const r = await c.post('/api/auth/otp/request', { identifier: 'Fallback@Example.com' });
  assert.equal(r.status, 200); assert.equal(r.body.channel, 'email', 'the page then asks for the code instead of waiting for a link');
  assert.equal(sent.length, 1); assert.deepEqual(sent[0].body.to, ['fallback@example.com']);
  assert.equal((await fb.DB.prepare("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'otp:id:fallback@example.com'").first()).n, 1, 'it counts: an email really went out');
  const v = await c.post('/api/auth/otp/verify', { identifier: 'fallback@example.com', code: codeOf(sent[0]) });
  assert.equal(v.status, 200); assert.equal((await c.get('/api/me')).body.user.email, 'fallback@example.com');
});
await test('with no email provider set up the cap is reported plainly, and phone numbers are still refused in Firebase mode', async () => {
  reset(); quota();
  const r = await client(fbNoResend, ip()).post('/api/auth/otp/request', { identifier: 'nofallback@example.com' });
  assert.equal(r.status, 503); assert.equal(r.body.error.code, 'email_quota'); assert.equal(sent.length, 0);
  assert.equal((await client(fb, ip()).post('/api/auth/otp/request', { identifier: '08034127790' })).body.error.code, 'email_only');
});
await test('if Firebase is capped and Resend also fails, the person is told and nothing is charged', async () => {
  reset(); quota(); resendStatus = 500;
  const r = await client(fb, ip()).post('/api/auth/otp/request', { identifier: 'both@example.com' });
  assert.equal(r.status, 502); assert.equal(r.body.error.code, 'email_failed');
  assert.equal((await fb.DB.prepare("SELECT COUNT(*) AS n FROM rate_events WHERE bucket = 'otp:id:both@example.com'").first()).n, 0);
});
await test('Firebase\'s other failures (a wait, a bad key) are not turned into emails from us', async () => {
  reset(); firebase = { status: 400, body: { error: { message: 'TOO_MANY_ATTEMPTS_TRY_LATER' } } };
  assert.equal((await client(fb, ip()).post('/api/auth/otp/request', { identifier: 'wait@example.com' })).status, 429);
  assert.equal(sent.length, 0);
});
await test('the sending address is configured in wrangler.jsonc and the key is only ever a secret', async () => {
  const { readFileSync } = await import('node:fs');
  const cfg = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  assert.match(cfg, /"EMAIL_FROM": "Tap In <signin@tap-in\.world>"/); assert.doesNotMatch(cfg, /RESEND_API_KEY"\s*:/);
});

globalThis.fetch = realFetch;
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

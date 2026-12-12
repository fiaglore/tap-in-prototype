// Phase 1 of the launch plan: SMS sign-in (Termii, Africa's Talking), demo mode refused on a production host, and the readiness report.
// Run with: node test/launch-readiness.mjs
import assert from 'node:assert/strict';
import { client, makeEnv } from './harness.mjs';
import { readiness } from '../src/lib/readiness.js';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}
const realFetch = globalThis.fetch;
let calls = [], reply = null;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (/termii|africastalking/.test(u)) { calls.push({ url: u, init }); return reply(u); }
  if (u.includes('identitytoolkit')) return new Response('{}', { status: 200 });
  return realFetch(url, init);
};
const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
let n = 1; const ip = () => '10.20.0.' + n++;
const codeFrom = (text) => /code is (\d{6})/.exec(text)[1];

const termii = makeEnv({ OTP_MODE: 'live', SMS_PROVIDER: 'termii', TERMII_API_KEY: 'TLsecretkey', SMS_SENDER_ID: 'TapIn' });
const at = makeEnv({ OTP_MODE: 'live', SMS_PROVIDER: 'africastalking', AT_API_KEY: 'atsk_secret', AT_USERNAME: 'tapin', SMS_SENDER_ID: 'TapIn' });
const fbSms = makeEnv({ OTP_MODE: 'firebase', FIREBASE_API_KEY: 'k', SMS_PROVIDER: 'termii', TERMII_API_KEY: 'TLsecretkey', SMS_SENDER_ID: 'TapIn' });

console.log('\nPhone sign-in through Termii');
await test('a Nigerian number gets a code by text, in international form, and the code signs them in', async () => {
  calls = []; reply = () => json({ code: 'ok', message_id: 'm1' });
  const c = client(termii, ip());
  const r = await c.post('/api/auth/otp/request', { identifier: '0803 412 7790' });
  assert.equal(r.status, 200); assert.equal(r.body.channel, 'sms'); assert.equal(r.body.dev_code, undefined);
  assert.equal(calls.length, 1); assert.equal(calls[0].url, 'https://api.ng.termii.com/api/sms/send');
  const b = JSON.parse(calls[0].init.body);
  assert.equal(b.to, '2348034127790'); assert.equal(b.from, 'TapIn'); assert.equal(b.channel, 'dnd'); assert.equal(b.type, 'plain'); assert.equal(b.api_key, 'TLsecretkey');
  const v = await c.post('/api/auth/otp/verify', { identifier: '0803 412 7790', code: codeFrom(b.sms) });
  assert.equal(v.status, 200); assert.equal(v.body.user.phone, '+2348034127790');
});
await test('a provider failure is a plain message: no key, no provider detail, and the allowance is given back', async () => {
  calls = []; reply = () => json({ message: 'Insufficient balance' }, 400);
  const c = client(termii, '10.20.9.9');
  for (let i = 0; i < 7; i++) {
    const r = await c.post('/api/auth/otp/request', { identifier: '08031112222' });
    assert.equal(r.status, 502); assert.equal(r.body.error.code, 'sms_failed');
    assert.ok(!JSON.stringify(r.body).includes('TLsecretkey')); assert.ok(!JSON.stringify(r.body).includes('Insufficient'));
  }
});
await test('an unreachable provider is reported as such', async () => {
  reply = () => { throw new Error('down'); };
  const r = await client(termii, ip()).post('/api/auth/otp/request', { identifier: '08031113333' });
  assert.equal(r.status, 502); assert.equal(r.body.error.code, 'sms_unreachable');
});
await test('a provider that is half set up (no sender ID) is treated as not set up', async () => {
  calls = [];
  const half = makeEnv({ OTP_MODE: 'live', SMS_PROVIDER: 'termii', TERMII_API_KEY: 'k' });
  const r = await client(half, ip()).post('/api/auth/otp/request', { identifier: '08031114444' });
  assert.equal(r.status, 503); assert.equal(r.body.error.code, 'otp_provider_not_configured'); assert.equal(calls.length, 0);
});

console.log("\nPhone sign-in through Africa's Talking");
await test('the message goes to the right host with the key in a header, and success statuses are accepted', async () => {
  calls = []; reply = () => json({ SMSMessageData: { Recipients: [{ statusCode: 101, number: '+2348034127790' }] } });
  const c = client(at, ip());
  const r = await c.post('/api/auth/otp/request', { identifier: '+234 803 412 7790' });
  assert.equal(r.status, 200); assert.equal(r.body.channel, 'sms');
  assert.equal(calls[0].url, 'https://api.africastalking.com/version1/messaging');
  assert.equal(calls[0].init.headers.apiKey, 'atsk_secret');
  const f = new URLSearchParams(calls[0].init.body);
  assert.equal(f.get('username'), 'tapin'); assert.equal(f.get('to'), '+2348034127790'); assert.equal(f.get('from'), 'TapIn');
  const v = await c.post('/api/auth/otp/verify', { identifier: '08034127790', code: codeFrom(f.get('message')) });
  assert.equal(v.status, 200);
});
await test('a rejected number (statusCode 403) is a failure, and sandbox mode uses the sandbox host', async () => {
  calls = []; reply = () => json({ SMSMessageData: { Recipients: [{ statusCode: 403, status: 'InvalidPhoneNumber' }] } });
  const r = await client(at, ip()).post('/api/auth/otp/request', { identifier: '08035556666' });
  assert.equal(r.status, 502); assert.equal(r.body.error.code, 'sms_failed');
  const sb = makeEnv({ OTP_MODE: 'live', SMS_PROVIDER: 'africastalking', AT_API_KEY: 'k', AT_USERNAME: 'sandbox', AT_SANDBOX: '1' });
  reply = () => json({ SMSMessageData: { Recipients: [{ statusCode: 100 }] } }); calls = [];
  assert.equal((await client(sb, ip()).post('/api/auth/otp/request', { identifier: '08035557777' })).status, 200);
  assert.match(calls[0].url, /api\.sandbox\.africastalking\.com/); assert.equal(new URLSearchParams(calls[0].init.body).has('from'), false);
});

console.log('\nFirebase mode');
await test('email still gets a link, and a phone number gets a text code once an SMS provider is set up', async () => {
  calls = []; reply = () => json({ code: 'ok', message_id: 'm' });
  const e = await client(fbSms, ip()).post('/api/auth/otp/request', { identifier: 'a@example.com' });
  assert.equal(e.body.channel, 'email-link'); assert.equal(calls.length, 0);
  const p = await client(fbSms, ip()).post('/api/auth/otp/request', { identifier: '08036667777' });
  assert.equal(p.status, 200); assert.equal(p.body.channel, 'sms'); assert.equal(calls.length, 1);
  const cfg = await client(fbSms, ip()).get('/api/config');
  assert.equal(cfg.body.sms, true);
});
await test('without an SMS provider, Firebase mode still refuses phone numbers', async () => {
  const plain = makeEnv({ OTP_MODE: 'firebase', FIREBASE_API_KEY: 'k' });
  const r = await client(plain, ip()).post('/api/auth/otp/request', { identifier: '08036668888' });
  assert.equal(r.status, 400); assert.equal(r.body.error.code, 'email_only');
  assert.equal((await client(plain, ip()).get('/api/config')).body.sms, false);
});

console.log('\nDemo mode on a production host');
await test('demo mode with real hostnames refuses to send or show a code', async () => {
  const prod = makeEnv({ OTP_MODE: 'demo', MAIN_HOST: 'www.tap-in.world', ALLOW_DEMO_OTP: undefined });
  const r = await client(prod, ip()).post('/api/auth/otp/request', { identifier: 'x@example.com' });
  assert.equal(r.status, 503); assert.equal(r.body.error.code, 'otp_demo_on_production'); assert.equal(r.body.dev_code, undefined);
});
await test('demo mode with no production hostnames (local, staging) still works', async () => {
  const r = await client(makeEnv({ OTP_MODE: 'demo' }), ip()).post('/api/auth/otp/request', { identifier: 'x@example.com' });
  assert.equal(r.status, 200); assert.ok(r.body.dev_code);
});

console.log('\nReadiness report');
await test('a demo, unconfigured Worker has blockers; a configured one has none', () => {
  const bad = readiness(makeEnv({ OTP_MODE: 'demo', SECRET_PEPPER: 'short', TICKET_CHECKOUT: 'mock', ALLOW_DEMO_OTP: undefined }));
  assert.equal(bad.ready, false);
  for (const id of ['otp_mode', 'secret_pepper', 'checkout']) assert.ok(bad.checks.some((c) => c.id === id && c.level === 'blocker'), id);
  const good = readiness(makeEnv({ OTP_MODE: 'live', TICKET_CHECKOUT: 'off', PAYMENTS_MODE: 'off', RESEND_API_KEY: 'k', EMAIL_FROM: 'Tap In <a@tap-in.world>', SMS_PROVIDER: 'termii', TERMII_API_KEY: 'k', SMS_SENDER_ID: 'T', STAFF_IDENTIFIERS: 'a@b.co', MAIN_HOST: 'a', BUSINESS_HOST: 'b', RESIDENCE_HOST: 'c', VAPID_PUBLIC_KEY: 'x', VAPID_PRIVATE_KEY: 'y', FCM_SERVICE_ACCOUNT: JSON.stringify({ project_id: 'p', client_email: 'e@p.iam', private_key: 'k' }) }));
  assert.equal(good.ready, true); assert.equal(good.warnings, 0, JSON.stringify(good.checks.filter((c) => c.level !== 'ok')));
});
await test('the report never contains a secret value, and the staff-only route is invisible to everyone else', async () => {
  const e = makeEnv({ OTP_MODE: 'live', RESEND_API_KEY: 'SUPERSECRETVALUE', EMAIL_FROM: 'x@y.co', STAFF_IDENTIFIERS: 'staff@tap-in.test' });
  assert.ok(!JSON.stringify(readiness(e)).includes('SUPERSECRETVALUE'));
  assert.equal((await client(e, ip()).get('/api/admin/readiness')).status, 404);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);

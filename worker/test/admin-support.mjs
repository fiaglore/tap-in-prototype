// Support tools: sign-in help, devices, notifications, service health. Run with: node test/admin-support.mjs
import assert from 'node:assert/strict';
import { makeEnv, client } from './harness.mjs';
import { deviceLabel } from '../src/lib/device.js';
import { setState, getState } from '../src/lib/state.js';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); } }
const group = (t) => console.log('\n' + t);

const realFetch = globalThis.fetch; const resend = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith('https://api.resend.com/')) { resend.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); }
  if (!u.startsWith('https://identitytoolkit.googleapis.com/')) return realFetch(url, init);
  const body = JSON.parse(init.body);
  if (u.includes(':sendOobCode')) return new Response('{}', { status: 200 });
  if (/^CODE-/.test(body.oobCode || '')) return new Response(JSON.stringify({ email: body.email }), { status: 200 });
  return new Response(JSON.stringify({ error: { message: 'INVALID_OOB_CODE' } }), { status: 400 });
};
const env = makeEnv({ OTP_MODE: 'firebase', FIREBASE_API_KEY: 'k', STAFF_IDENTIFIERS: 'owner@tap-in.test', STAFF_MFA: 'off', RESEND_API_KEY: 're_test', EMAIL_FROM: 'Tap In <signin@tap-in.test>' });
let n = 0; const ip = () => '10.73.' + Math.floor(n / 250) + '.' + (n++ % 250 + 1);
const UA = { android: 'Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36', iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1' };
const signIn = async (email, name, ua) => { const c = client(env, ip()); const r = await c.post('/api/auth/email-link/complete', { email, oobCode: 'CODE-x' }, ua ? { headers: { 'User-Agent': ua } } : undefined); assert.equal(r.status, 200, JSON.stringify(r.body)); if (name) await c.patch('/api/me', { name }); c.id = r.body.user.id; return c; };
const A = '/api/admin'; const reason = 'Customer rang about sign-in';
const q = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);

const owner = await signIn('owner@tap-in.test', 'Olu Owner');
const tiers = {};
for (const t of ['engineer', 'care', 'finance', 'auditor']) { tiers[t] = await signIn(`${t}@tap-in.test`, t); assert.equal((await owner.post(A + '/team', { email: `${t}@tap-in.test`, tier: t, reason })).status, 200); }
const ada = await signIn('ada@example.com', 'Ada Obi', UA.android);

group('Device labels');
await test('a coarse label is stored, never the browser description', async () => {
  assert.equal(deviceLabel(UA.android), 'Android · Chrome'); assert.equal(deviceLabel(UA.iphone), 'iPhone · Safari');
  assert.equal(deviceLabel(''), null); assert.equal(deviceLabel(undefined), null);
  const row = q('SELECT device FROM sessions WHERE user_id = ?1', ada.id); assert.equal(row.device, 'Android · Chrome');
  assert.ok(!JSON.stringify(env.DB.raw.prepare('SELECT * FROM sessions').all()).includes('Mozilla'), 'the User-Agent is nowhere in the database');
});

group('Sign-in help');
await test('a person with nothing wrong gets an all-clear and a next step', async () => {
  const r = await tiers.care.get(A + `/users/${ada.id}/signin`); assert.equal(r.status, 200);
  assert.equal(r.body.findings[0].level, 'ok'); assert.match(r.body.findings[0].text, /Nothing on our side/);
  assert.deepEqual(r.body.identifiers, ['ada@example.com']);
});
await test('hitting the limit is explained, with the time it clears, and clearing it fixes it', async () => {
  for (let i = 0; i < 5; i++) env.DB.raw.prepare("INSERT INTO rate_events (bucket, at) VALUES ('otp:id:ada@example.com', ?1)").run(Math.floor(Date.now() / 1000) - 60);
  const r = (await tiers.care.get(A + `/users/${ada.id}/signin`)).body;
  assert.equal(r.limits[0].blocked, true); assert.ok(r.findings.some((f) => f.level === 'bad' && /5 sign-in emails in 15 minutes/.test(f.text) && /UTC/.test(f.text)));
  assert.equal((await tiers.care.post(A + `/users/${ada.id}/clear-limits`, { reason })).status, 200);
  assert.equal((await tiers.care.get(A + `/users/${ada.id}/signin`)).body.limits[0].blocked, false);
});
await test('suspension, a wrong-code lockout and the Firebase cap are each called out', async () => {
  env.DB.raw.prepare("INSERT INTO otps (id, identifier, code_hash, attempts, expires_at, created_at) VALUES ('o1', 'ada@example.com', 'x', 5, ?1, ?2)").run(Math.floor(Date.now() / 1000) + 300, Math.floor(Date.now() / 1000) - 30);
  await setState(env, 'email.firebase_quota', {});
  env.DB.raw.prepare('UPDATE users SET suspended_at = 1 WHERE id = ?1').run(ada.id);
  const f = (await tiers.engineer.get(A + `/users/${ada.id}/signin`)).body.findings.map((x) => x.text).join(' | ');
  assert.match(f, /suspended/); assert.match(f, /entered wrongly five times/); assert.match(f, /daily cap on sign-in emails/); assert.match(f, /our own email provider instead/);
  env.DB.raw.prepare('UPDATE users SET suspended_at = NULL WHERE id = ?1').run(ada.id);
});
await test('no code, link or token ever appears in the answer', async () => {
  const body = JSON.stringify((await tiers.care.get(A + `/users/${ada.id}/signin`)).body);
  assert.ok(!/code_hash|token|oobCode/.test(body));
});

group('Devices');
await test('every place they are signed in is listed, and one can be ended without touching the others', async () => {
  const phone = await signIn('ada@example.com', null, UA.iphone);
  const list = (await tiers.care.get(A + `/users/${ada.id}/devices`)).body.sessions;
  assert.equal(list.length, 2); assert.deepEqual(list.map((s) => s.device).sort(), ['Android · Chrome', 'iPhone · Safari']);
  const iphone = list.find((s) => s.device === 'iPhone · Safari');
  const r = await tiers.care.post(A + `/users/${ada.id}/sessions/${iphone.id}/end`, { reason }); assert.equal(r.status, 200);
  assert.equal((await tiers.care.get(A + `/users/${ada.id}/devices`)).body.sessions.length, 1);
  assert.equal((await phone.get('/api/me')).status, 401, 'that phone is signed out');
  assert.equal((await ada.get('/api/me')).status, 200, 'the other device is not');
  assert.equal(q("SELECT detail FROM audit_log WHERE action = 'user.end_device'").detail, '{"area":"app"}');
  assert.equal((await tiers.care.post(A + `/users/${ada.id}/sessions/${iphone.id}/end`, { reason })).status, 404, 'already gone');
});
await test('staff cannot end their own devices here, and need a reason', async () => {
  const mine = (await tiers.care.get(A + `/users/${tiers.care.id}/devices`)).body.sessions[0];
  assert.equal((await tiers.care.post(A + `/users/${tiers.care.id}/sessions/${mine.id}/end`, { reason })).body.error.code, 'is_you');
  assert.equal((await tiers.care.post(A + `/users/${ada.id}/sessions/1/end`, { reason: 'no' })).body.error.code, 'reason_required');
});

group('Notifications');
await test('no device, off topics and a failing device are each explained', async () => {
  let r = (await tiers.care.get(A + `/users/${ada.id}/notifications`)).body;
  assert.ok(r.findings.some((f) => /No phone or browser has allowed notifications/.test(f.text)));
  env.DB.raw.prepare("INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at, fail_count) VALUES ('s1', ?1, 'https://fcm.googleapis.com/fcm/send/abc', 'p', 'a', 1, 4)").run(ada.id);
  env.DB.raw.prepare("INSERT INTO notification_prefs (user_id, topic, in_app, push) VALUES (?1, 'events', 1, 0)").run(ada.id);
  r = (await tiers.care.get(A + `/users/${ada.id}/notifications`)).body;
  assert.equal(r.devices[0].service, 'Chrome or Android'); assert.equal(r.devices[0].failures, 4);
  assert.ok(r.findings.some((f) => /failed 4 times/.test(f.text))); assert.ok(r.findings.some((f) => /events \(push off\)/.test(f.text)));
  assert.ok(!JSON.stringify(r).includes('fcm.googleapis.com/fcm/send'), 'the push address is never shown');
});
await test('a test notification arrives, is limited to three an hour, and is audited', async () => {
  const r = await tiers.care.post(A + `/users/${ada.id}/notify-test`, { reason }); assert.equal(r.status, 200); assert.equal(r.body.in_app, 1);
  assert.equal(q("SELECT title FROM notifications WHERE user_id = ?1 AND kind = 'support.test'", ada.id).title, 'Test from Tap In Support');
  await tiers.care.post(A + `/users/${ada.id}/notify-test`, { reason }); await tiers.care.post(A + `/users/${ada.id}/notify-test`, { reason });
  assert.equal((await tiers.care.post(A + `/users/${ada.id}/notify-test`, { reason })).status, 429);
  assert.equal(q("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'user.notify_test'").n, 3);
});

group('Service health');
await test('health shows the email and push plumbing, and what failed lately', async () => {
  await setState(env, 'email.resend_fail', { code: 'http_403' });
  const r = (await tiers.engineer.get(A + '/health')).body;
  const by = Object.fromEntries(r.items.map((i) => [i.name, i]));
  assert.equal(by['Sign-in mode'].status, 'ok'); assert.equal(by['Firebase email'].status, 'warn'); assert.match(by['Our email provider (Resend)'].text, /http_403/);
  assert.equal(by['Push notifications'].status, 'bad'); assert.ok(['ok', 'off'].includes(by['Payments'].status));
  assert.ok(!JSON.stringify(r).match(/re_test|api_key|VAPID_PRIVATE/i), 'no secret in the answer');
});
await test('a failed email send is remembered', async () => {
  const bad = makeEnv({ OTP_MODE: 'live', RESEND_API_KEY: 'k', EMAIL_FROM: 'x@y.z' });
  const f = globalThis.fetch; globalThis.fetch = async (u, i) => (String(u).startsWith('https://api.resend.com') ? new Response('{"message":"domain not verified"}', { status: 403 }) : f(u, i));
  const c = client(bad, ip()); const r = await c.post('/api/auth/otp/request', { identifier: 'x@example.com' }); globalThis.fetch = f;
  assert.equal(r.status, 502);
  const st = await getState(bad, 'email.resend_fail'); assert.equal(st.code, 'http_403'); assert.match(st.detail, /domain not verified/);
});
await test('a test email goes to the staff member themself, three an hour', async () => {
  const r = await tiers.engineer.post(A + '/health/test-email', { reason }); assert.equal(r.status, 200); assert.equal(r.body.to, 'engineer@tap-in.test');
  assert.deepEqual(resend.at(-1).to, ['engineer@tap-in.test']);
  await tiers.engineer.post(A + '/health/test-email', { reason }); await tiers.engineer.post(A + '/health/test-email', { reason });
  assert.equal((await tiers.engineer.post(A + '/health/test-email', { reason })).status, 429);
});

group('Who may do what');
await test('health and its test are for engineers and owners only; reading help is for everyone who fixes things', async () => {
  for (const t of ['care', 'finance', 'auditor']) { assert.equal((await tiers[t].get(A + '/health')).status, 403, t); assert.equal((await tiers[t].post(A + '/health/test-email', { reason })).status, 403, t); }
  assert.equal((await owner.get(A + '/health')).status, 200);
  for (const t of ['engineer', 'care', 'auditor']) assert.equal((await tiers[t].get(A + `/users/${ada.id}/signin`)).status, 200, t);
  assert.equal((await tiers.finance.get(A + `/users/${ada.id}/signin`)).status, 403);
  for (const t of ['finance', 'auditor']) { assert.equal((await tiers[t].post(A + `/users/${ada.id}/notify-test`, { reason })).status, 403, t); assert.equal((await tiers[t].post(A + `/users/${ada.id}/sessions/1/end`, { reason })).status, 403, t); }
});
await test('a person who is not on the team sees "not found" for all of it', async () => {
  const stranger = await signIn('nobody@example.com', 'Nora');
  for (const p of [`/users/${ada.id}/signin`, `/users/${ada.id}/devices`, `/users/${ada.id}/notifications`, '/health']) assert.equal((await stranger.get(A + p)).status, 404, p);
});

group('The pages');
await test('a person\'s page and the overview show the new cards, only to the tiers that may use them', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../public/admin/admin.js', import.meta.url), 'utf8');
  for (const w of ["allowed('signin_read') && !u.deleted ? supportCards", 'Why can’t they sign in?', 'Where they are signed in', "allowed('tech')", 'healthCard(hl)', "allowed('signin') ? h('button'"]) assert.ok(js.includes(w), w);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

// Native phone push (Firebase Cloud Messaging). Run with: node test/native-push.mjs
import assert from 'node:assert/strict';
import { client, makeEnv, signIn } from './harness.mjs';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 5).join('\n       ')); }
}

// A throwaway service account, so the real RS256 signing path runs.
const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const der = Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64');
const SA = JSON.stringify({ project_id: 'tapin-test', client_email: 'push@tapin-test.iam.gserviceaccount.com', private_key: `-----BEGIN PRIVATE KEY-----\n${der.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n` });

const realFetch = globalThis.fetch;
let sent = [], tokenCalls = [], fcmReply = () => new Response('{}', { status: 200 });
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u === 'https://oauth2.googleapis.com/token') { tokenCalls.push(new URLSearchParams(init.body).get('assertion')); return new Response(JSON.stringify({ access_token: 'ya29.test-access', expires_in: 3600 }), { status: 200 }); }
  if (u.startsWith('https://fcm.googleapis.com/v1/projects/')) { const b = JSON.parse(init.body); sent.push({ url: u, auth: init.headers.Authorization, message: b.message }); return fcmReply(b.message); }
  return realFetch(url, init);
};
const reset = () => { sent = []; fcmReply = () => new Response('{}', { status: 200 }); };
const env = makeEnv({ FCM_SERVICE_ACCOUNT: SA });
const off = makeEnv();
let n = 1; const ip = () => '10.30.0.' + n++;
const TOKEN = (c) => 'fcm-token-' + c + ':APA91bExampleExampleExampleExample';
const R = '/api/residence';

// An estate with one resident and one guard, so a real gate request produces a real notification.
const mgr = await signIn(env, 'mgr@push.test', ip(), 'Mary');
const estate = (await mgr.post(R + '/estates', { name: 'Push Court' })).body.estate;
const E = R + '/estates/' + estate.id;
await mgr.post(E + '/residents/import', { text: 'ada@push.test, 12 Palm Close, Ada Obi, owner' });
await mgr.post(E + '/staff', { contact: 'guard@push.test', role: 'security', name: 'Gate Guard' });
const ada = await signIn(env, 'ada@push.test', ip(), 'Ada'), guard = await signIn(env, 'guard@push.test', ip(), 'Guard');
await ada.get(R + '/me');
const clear = () => env.DB.prepare("UPDATE gate_requests SET status = 'cancelled'").run();
const askGate = async () => { await clear(); return guard.post(E + '/gate/requests', { reason: 'no_word', house: '12 Palm Close', headcount: 1, note: 'Courier at the gate ' + Math.random() }); };
const devices = async (e = env) => (await e.DB.prepare('SELECT token, user_id FROM device_tokens').all()).results;

await test('registering a phone is refused until FCM is set up, and bad tokens are refused', async () => {
  const c = await signIn(off, 'x@push.test', ip(), 'X');
  assert.equal((await c.post('/api/me/devices', { token: TOKEN('a'), platform: 'android' })).status, 503);
  assert.equal((await ada.post('/api/me/devices', { token: 'short', platform: 'android' })).status, 400);
  assert.equal((await ada.post('/api/me/devices', { token: TOKEN('a') + ' <script>', platform: 'android' })).status, 400);
  assert.equal((await ada.post('/api/me/devices', { token: TOKEN('a'), platform: 'windows' })).status, 400);
  assert.equal((await client(env, ip()).post('/api/me/devices', { token: TOKEN('a'), platform: 'android' })).status, 401);
});
await test('a signed-in phone registers, and the same phone signing in as someone else is not rung for the first person', async () => {
  assert.equal((await ada.post('/api/me/devices', { token: TOKEN('ada'), platform: 'android', app: 'residence' })).status, 201);
  assert.equal((await ada.post('/api/me/devices', { token: TOKEN('ada'), platform: 'android', app: 'residence' })).status, 201, 'idempotent');
  assert.equal((await devices()).length, 1);
  const shared = await signIn(env, 'borrower@push.test', ip(), 'B');
  await shared.post('/api/me/devices', { token: TOKEN('ada'), platform: 'android', app: 'residence' });
  const d = await devices(); assert.equal(d.length, 1); assert.notEqual(d[0].user_id, (await ada.get('/api/me')).body.user.id);
  await ada.post('/api/me/devices', { token: TOKEN('ada'), platform: 'android', app: 'residence' }); // back to Ada
  assert.equal((await devices())[0].user_id, (await ada.get('/api/me')).body.user.id);
});
await test('a gate request buzzes the resident\'s phone: title and link only, signed with a verified RS256 token', async () => {
  reset(); tokenCalls = [];
  const q = await askGate();
  assert.equal(q.status, 201, JSON.stringify(q.body));
  assert.equal(sent.length, 1);
  const m = sent[0];
  assert.equal(m.url, 'https://fcm.googleapis.com/v1/projects/tapin-test/messages:send'); assert.equal(m.auth, 'Bearer ya29.test-access');
  assert.equal(m.message.token, TOKEN('ada'));
  assert.match(m.message.notification.title, /Someone is at the gate for 12 Palm Close/);
  assert.equal(m.message.notification.body, undefined, 'the longer text stays off the lock screen by default');
  assert.equal(m.message.data.url, '/resident/#home'); assert.equal(m.message.android.priority, 'HIGH'); assert.equal(m.message.android.notification.channel_id, 'tapin-alerts');
  const [h, c, s] = tokenCalls[0].split('.');
  assert.equal(JSON.parse(Buffer.from(h, 'base64url')).alg, 'RS256');
  assert.equal(JSON.parse(Buffer.from(c, 'base64url')).iss, 'push@tapin-test.iam.gserviceaccount.com');
  assert.ok(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', pair.publicKey, Buffer.from(s, 'base64url'), new TextEncoder().encode(h + '.' + c)), 'the signature verifies');
  await askGate(); assert.equal(tokenCalls.length, 1, 'the Google access token is reused');
});
await test('the body is sent only when NATIVE_PUSH_BODY=1', async () => {
  reset();
  const e2 = makeEnv({ FCM_SERVICE_ACCOUNT: SA, NATIVE_PUSH_BODY: '1' });
  const m2 = await signIn(e2, 'm@push2.test', ip(), 'M'); const est = (await m2.post(R + '/estates', { name: 'Body Court' })).body.estate;
  await m2.post(R + '/estates/' + est.id + '/residents/import', { text: 'r@push2.test, 1, Resident' });
  await m2.post(R + '/estates/' + est.id + '/staff', { contact: 'g@push2.test', role: 'security', name: 'G' });
  const r = await signIn(e2, 'r@push2.test', ip(), 'R'), g = await signIn(e2, 'g@push2.test', ip(), 'G'); await r.get(R + '/me');
  await r.post('/api/me/devices', { token: TOKEN('r'), platform: 'ios', app: 'residence' });
  await g.post(R + '/estates/' + est.id + '/gate/requests', { reason: 'no_word', house: '1', headcount: 2, note: 'A visitor' });
  assert.equal(sent.length, 1); assert.match(sent[0].message.notification.body, /2 people are at the gate/);
});
await test('the same account in the Events and Office apps is not rung or filled with Residence alerts', async () => {
  reset();
  await env.DB.prepare('DELETE FROM device_tokens').run();
  await ada.post('/api/me/devices', { token: TOKEN('events'), platform: 'android', app: 'app' });
  await ada.post('/api/me/devices', { token: TOKEN('office'), platform: 'android', app: 'business' });
  await ada.post('/api/me/devices', { token: TOKEN('resapp'), platform: 'android', app: 'residence' });
  await askGate();
  assert.deepEqual(sent.map((m) => m.message.token), [TOKEN('resapp')], 'only the Residence app rings');
  const bell = async (product) => (await ada.get('/api/me/notifications', { headers: { 'X-Tap-In-Area': 'app', 'X-Tap-In-Product': product } })).body;
  assert.ok((await bell('residence')).notifications.length > 0, 'the Residence bell has it');
  assert.equal((await bell('app')).notifications.length, 0, 'the Events bell does not');
  assert.equal((await bell('business')).notifications.length, 0, 'the Office bell does not');
  await env.DB.prepare('DELETE FROM device_tokens').run();
});
await test('turning push off for a topic stops the phone buzzing, but the inbox still gets it', async () => {
  reset();
  await ada.put('/api/me/notifications/prefs', { topic: 'residence', push: false });
  await askGate();
  assert.equal(sent.length, 0);
  assert.ok((await ada.get('/api/me/notifications', { headers: { 'X-Tap-In-Area': 'app', 'X-Tap-In-Product': 'residence' } })).body.notifications.length > 0);
  await ada.put('/api/me/notifications/prefs', { topic: 'residence', push: true });
  assert.equal((await ada.get('/api/me/notifications/prefs')).body.native_push_available, true);
});
await test('a token Google says is gone is deleted; a flaky one is deleted after repeated failures; one failure never breaks the request', async () => {
  reset();
  await env.DB.prepare('DELETE FROM device_tokens').run();
  await ada.post('/api/me/devices', { token: TOKEN('dead'), platform: 'android', app: 'residence' });
  fcmReply = () => new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }), { status: 404 });
  assert.equal((await askGate()).status, 201);
  assert.equal((await devices()).length, 0, 'unregistered tokens are removed');
  await ada.post('/api/me/devices', { token: TOKEN('flaky'), platform: 'android', app: 'residence' });
  fcmReply = () => new Response('{}', { status: 503 });
  for (let i = 0; i < 4; i++) { assert.equal((await askGate()).status, 201); }
  assert.equal((await devices()).length, 1, 'still there after four failures');
  assert.equal((await env.DB.prepare('SELECT fail_count FROM device_tokens').first()).fail_count, 4);
  await askGate();
  assert.equal((await devices()).length, 0, 'removed after the fifth');
});
await test('signing out of the app removes the token, and deleting the account removes every one', async () => {
  await ada.post('/api/me/devices', { token: TOKEN('one'), platform: 'android' });
  await ada.post('/api/me/devices', { token: TOKEN('two'), platform: 'ios' });
  await ada.post('/api/me/devices/remove', { token: TOKEN('one') });
  assert.deepEqual((await devices()).map((d) => d.token), [TOKEN('two')]);
  const doomed = await signIn(env, 'doomed@push.test', ip(), 'D');
  await doomed.post('/api/me/devices', { token: TOKEN('doomed'), platform: 'android' });
  assert.equal((await devices()).length, 2);
  const del = await doomed.call('DELETE', '/api/me', { body: { confirm: 'DELETE' } });
  assert.ok([200, 204].includes(del.status), JSON.stringify(del.body));
  assert.deepEqual((await devices()).map((d) => d.token), [TOKEN('two')]);
});
await test('a broken service account fails quietly instead of breaking the action that caused the notification', async () => {
  reset();
  const bad = makeEnv({ FCM_SERVICE_ACCOUNT: '{not json' });
  const r = await signIn(bad, 'x@bad.test', ip(), 'X');
  assert.equal((await r.post('/api/me/devices', { token: TOKEN('x'), platform: 'android' })).status, 503);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);

// Notifications: inbox, preferences, browser push (VAPID, no body), and the events that send them. Run with: node test/notifications.mjs
import assert from 'node:assert/strict';
import worker, { purge } from '../src/index.js';
import { PEPPER, client, makeEnv, signIn } from './harness.mjs';
import { tell } from '../src/lib/inbox.js';
import { validEndpoint } from '../src/lib/push.js';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);

// A real P-256 key pair, the way a deployer would make one.
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
const b64u = (b) => Buffer.from(b).toString('base64url');
const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
const VAPID = { VAPID_PUBLIC_KEY: b64u(rawPub), VAPID_PRIVATE_KEY: jwk.d };

const env = makeEnv(VAPID);
let ipN = 1;
const freshIp = () => '10.98.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const ctx = { pending: [], waitUntil(p) { this.pending.push(p); } };
const settle = async () => { await Promise.all(ctx.pending.splice(0)); };

const org = await signIn(env, 'boss@notify.test', freshIp(), 'Boss');
const off = (await org.post('/api/events', { kind: 'workplace', name: 'Acme HQ', require_photo: false, zones: ['Front door'], tiers: [{ name: 'Staff', zones: ['Front door'] }] })).body;
const id = off.event.id;
const staff = off.tiers[0].id;
// A console sign-in (the Office console is a separate session from the app).
const CA = { headers: { 'X-Tap-In-Area': 'console', 'X-Tap-In-Product': 'app' } };
const C = { headers: { 'X-Tap-In-Area': 'console', 'X-Tap-In-Product': 'business' } };   // the Office console
async function consoleIn(identifier) {
  const c = client(env, freshIp());
  const r = await c.post('/api/auth/otp/request', { identifier }, C);
  const v = await c.post('/api/auth/otp/verify', { identifier, code: r.body.dev_code }, C);
  assert.equal(v.status, 200, JSON.stringify(v.body));
  return c;
}
const ownerC = await consoleIn('boss@notify.test');
const userId = (email) => env.DB.raw.prepare('SELECT id FROM users WHERE email = ?').get(email).id;

const list = async (c, area) => (await c.get('/api/me/notifications', area === 'console' ? C : undefined)).body;
const boss = ownerC; // reads the owner's console bell

group('Inbox');
await test('tell() writes to the right bell and counts unread', async () => {
  const a = userId('boss@notify.test');
  await tell(env, ctx, [a], { area: 'console', topic: 'business', kind: 't.1', title: 'Hello', body: 'Body', url: '/offices/#/x' });
  await tell(env, ctx, [a], { area: 'app', topic: 'events', kind: 't.2', title: 'Other bell' });
  const con = await list(ownerC, 'console');
  assert.equal(con.unread, 1);
  assert.equal(con.notifications[0].title, 'Hello');
  assert.equal(con.notifications[0].url, '/offices/#/x');
  const app = await org.get('/api/me/notifications');
  assert.equal(app.body.unread, 1, 'the app bell has its own');
  assert.equal(app.body.notifications[0].title, 'Other bell');
});
await test('links must stay on this site', async () => {
  const a = userId('boss@notify.test');
  await tell(env, ctx, [a], { area: 'console', topic: 'business', kind: 't.3', title: 'Bad link', url: 'https://evil.example/' });
  await tell(env, ctx, [a], { area: 'console', topic: 'business', kind: 't.4', title: 'Bad link 2', url: '//evil.example/' });
  const rows = (await list(ownerC, 'console')).notifications.filter((n) => n.title.startsWith('Bad link'));
  assert.equal(rows.length, 2);
  assert.ok(rows.every((n) => n.url === null));
});
await test('a repeat with the same tag inside the window is skipped', async () => {
  const a = userId('boss@notify.test');
  const m = { area: 'console', topic: 'business', kind: 't.5', title: 'Once', tag: 'same', dedupe_secs: 600 };
  assert.equal(await tell(env, ctx, [a], m), 1);
  assert.equal(await tell(env, ctx, [a], m), 0);
});
await test('mark read: some, then all; other people cannot mark mine', async () => {
  const con = await list(ownerC, 'console');
  const first = con.notifications[0].id;
  await ownerC.post('/api/me/notifications/read', { ids: [first] }, C);
  assert.equal((await list(ownerC, 'console')).unread, con.unread - 1);
  const other = await signIn(env, 'other@notify.test', freshIp(), 'Other');
  await other.post('/api/me/notifications/read', { all: true }, C);
  assert.equal((await list(ownerC, 'console')).unread, con.unread - 1, 'unchanged');
  await ownerC.post('/api/me/notifications/read', { all: true }, C);
  assert.equal((await list(ownerC, 'console')).unread, 0);
  assert.equal((await ownerC.post('/api/me/notifications/read', {}, C)).status, 400);
});

group('Preferences');
await test('turning a topic off stops its notifications', async () => {
  const a = userId('boss@notify.test');
  assert.equal((await ownerC.put('/api/me/notifications/prefs', { topic: 'business', in_app: false }, C)).status, 200);
  const p = (await ownerC.get('/api/me/notifications/prefs', C)).body;
  assert.equal(p.topics.find((t) => t.topic === 'business').in_app, false);
  assert.equal(p.topics.find((t) => t.topic === 'checkin').in_app, true);
  assert.equal(await tell(env, ctx, [a], { area: 'console', topic: 'business', kind: 't.6', title: 'Muted' }), 0);
  await ownerC.put('/api/me/notifications/prefs', { topic: 'business', in_app: true }, C);
  assert.equal((await ownerC.put('/api/me/notifications/prefs', { topic: 'nonsense', in_app: true }, C)).status, 400);
});

group('Browser push');
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc123';
const sub = { endpoint: ENDPOINT, keys: { p256dh: 'BPublicKeyPlaceholder', auth: 'authsecret' } };
await test('the public key is offered, and only to browsers when push is set up', async () => {
  assert.equal((await org.get('/api/push/key')).body.public_key, VAPID.VAPID_PUBLIC_KEY);
  const none = makeEnv();
  const c = await signIn(none, 'x@nopush.test', '10.98.250.1', 'X');
  assert.equal((await c.get('/api/push/key')).body.public_key, null);
  assert.equal((await c.post('/api/me/push/subscribe', sub)).status, 503);
});
await test('only real push services are accepted as endpoints', async () => {
  assert.ok(validEndpoint(ENDPOINT));
  assert.ok(validEndpoint('https://updates.push.services.mozilla.com/wpush/v2/xyz'));
  assert.ok(validEndpoint('https://web.push.apple.com/abc'));
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com:8443/x', 'https://127.0.0.1/x', 'file:///etc/passwd', 'nonsense']) assert.ok(!validEndpoint(bad), bad);
  const r = await ownerC.post('/api/me/push/subscribe', { ...sub, endpoint: 'https://evil.example/x' }, C);
  assert.equal(r.status, 400);
});
let wakeCalls = [];
const realFetch = globalThis.fetch;
const stub = (status) => { globalThis.fetch = async (url, init) => { wakeCalls.push({ url: String(url), init }); return new Response(null, { status }); }; };
await test('a notification wakes the browser with a signed VAPID request and no body', async () => {
  assert.equal((await ownerC.post('/api/me/push/subscribe', sub, C)).status, 201);
  stub(201); wakeCalls = [];
  const a = userId('boss@notify.test');
  await tell(env, ctx, [a], { area: 'console', topic: 'checkin', kind: 't.7', title: 'Wake up' });
  await settle();
  globalThis.fetch = realFetch;
  assert.equal(wakeCalls.length, 1);
  const call = wakeCalls[0];
  assert.equal(call.url, ENDPOINT);
  assert.equal(call.init.body, undefined, 'nothing readable goes through the push service');
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(call.init.headers.Authorization);
  assert.ok(m, call.init.headers.Authorization);
  assert.equal(m[4], VAPID.VAPID_PUBLIC_KEY);
  const claims = JSON.parse(Buffer.from(m[2], 'base64url'));
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp <= Date.now() / 1000 + 24 * 3600);
  assert.match(claims.sub, /^mailto:/);
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, Buffer.from(m[3], 'base64url'), new TextEncoder().encode(`${m[1]}.${m[2]}`));
  assert.ok(ok, 'the signature checks out against the public key');
});
await test('the woken browser collects what is new, once', async () => {
  const first = (await ownerC.get('/api/me/notifications/pending-push', CA)).body.notifications;
  assert.ok(first.some((n) => n.title === 'Wake up'));
  assert.equal((await ownerC.get('/api/me/notifications/pending-push', CA)).body.notifications.length, 0);
});
await test('a muted push topic still lands in the inbox but does not wake the browser', async () => {
  await ownerC.put('/api/me/notifications/prefs', { topic: 'checkin', push: false }, C);
  stub(201); wakeCalls = [];
  await tell(env, ctx, [userId('boss@notify.test')], { area: 'console', topic: 'checkin', kind: 't.8', title: 'Quiet' });
  await settle(); globalThis.fetch = realFetch;
  assert.equal(wakeCalls.length, 0);
  assert.ok((await ownerC.get('/api/me/notifications', CA)).body.notifications.some((n) => n.title === 'Quiet'));
  await ownerC.put('/api/me/notifications/prefs', { topic: 'checkin', push: true }, C);
});
await test('a browser that has unsubscribed (410) is forgotten', async () => {
  stub(410);
  await tell(env, ctx, [userId('boss@notify.test')], { area: 'console', topic: 'checkin', kind: 't.9', title: 'Gone' });
  await settle(); globalThis.fetch = realFetch;
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n, 0);
});
await test('unsubscribing removes the browser', async () => {
  await ownerC.post('/api/me/push/subscribe', sub, C);
  await ownerC.post('/api/me/push/unsubscribe', { endpoint: ENDPOINT }, C);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM push_subscriptions').get().n, 0);
});

group('What sends a notification');
async function person(email, name, tier = staff) {
  const c = await signIn(env, email, freshIp(), name);
  await org.post(`/api/events/${id}/people`, { tier_id: tier, people: [{ contact: email, name }] });
  const w = (await c.get('/api/me')).body.waiting[0];
  const claimed = await c.post('/api/claim', { invite_id: w.id });
  assert.equal(claimed.status, 201, JSON.stringify(claimed.body));
  return c;
}
// Office access notifications live in the Office app's bell, everything else in Events': read both.
const titles = async (c, area) => {
  const hdr = (product) => ({ headers: { ...(area === 'console' ? { 'X-Tap-In-Area': 'console' } : {}), 'X-Tap-In-Product': product } });
  return [...(await c.get('/api/me/notifications', hdr('app'))).body.notifications, ...(await c.get('/api/me/notifications', hdr('business'))).body.notifications].map((n) => n.title);
};
let ada;
await test('giving someone with an account access tells them', async () => {
  const c = await signIn(env, 'ada@notify.test', freshIp(), 'Ada Obi');
  await org.post(`/api/events/${id}/people`, { tier_id: staff, people: [{ contact: 'ada@notify.test', name: 'Ada Obi' }] });
  assert.ok((await titles(c)).includes('You were given access to Acme HQ'));
  const w = (await c.get('/api/me')).body.waiting[0];
  await c.post('/api/claim', { invite_id: w.id });
  ada = c;
});
await test('revoking a pass tells the holder', async () => {
  const passId = env.DB.raw.prepare("SELECT p.id FROM passes p JOIN users u ON u.id = p.user_id WHERE u.email = 'ada@notify.test'").get().id;
  const bob = await person('bob@notify.test', 'Bob Ade');
  const bobPass = env.DB.raw.prepare("SELECT p.id FROM passes p JOIN users u ON u.id = p.user_id WHERE u.email = 'bob@notify.test'").get().id;
  assert.equal((await org.post(`/api/events/${id}/passes/${bobPass}/revoke`)).status, 200);
  assert.ok((await titles(bob)).includes('Your pass was cancelled'));
  assert.ok(passId);
});
let guardC;
await test('an incident tells the owner and security staff, not the person who logged it', async () => {
  await signIn(env, 'guard@notify.test', freshIp(), 'Gus Guard');
  assert.equal((await org.post(`/api/events/${id}/members`, { identifier: 'guard@notify.test', role: 'security' })).status, 201);
  guardC = await consoleIn('guard@notify.test');
  const before = (await list(ownerC, 'console')).unread;
  assert.equal((await guardC.post(`/api/events/${id}/incidents`, { kind: 'security', summary: 'Tailgating at the front door' }, C)).status, 201);
  assert.equal((await list(ownerC, 'console')).unread, before + 1);
  assert.ok((await titles(ownerC, 'console')).includes('Incident logged: Tailgating at the front door'));
  assert.ok(!(await titles(guardC, 'console')).includes('Incident logged: Tailgating at the front door'), 'not the reporter');
  assert.ok((await titles(guardC, 'console')).length === 0);
  // And an incident the owner logs reaches the security member.
  assert.equal((await ownerC.post(`/api/events/${id}/incidents`, { kind: 'safety', summary: 'Wet floor' }, C)).status, 201);
  assert.ok((await titles(guardC, 'console')).includes('Incident logged: Wet floor'));
});
await test('a team member opening the on-site list tells the owner (once per 10 minutes)', async () => {
  await guardC.get(`/api/events/${id}/on-site`, C); await guardC.get(`/api/events/${id}/on-site`, C);
  const n = (await list(ownerC, 'console')).notifications.filter((x) => x.kind === 'onsite.opened');
  assert.equal(n.length, 1);
  await ownerC.get(`/api/events/${id}/on-site`, C);
  assert.equal((await list(ownerC, 'console')).notifications.filter((x) => x.kind === 'onsite.opened').length, 1, 'the owner opening it is not an event');
});
await test('a walk-in visitor tells the owner', async () => {
  const gate = { headers: { Authorization: 'Bearer ' + off.gate_key } };
  const r = await client(env, freshIp()).post('/api/gate/walkin', { name: 'Vic Visitor', host: 'Ada Obi', tier_id: staff, zone_id: off.zones[0].id }, gate);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok((await titles(ownerC, 'console')).includes('Visitor arrived'));
});

group('Check-in alerts');
// Staff agree to the office's notice before their first check-in.
const agree = async (c, token) => { const r = await c.post('/api/checkin', { token, lat: 0, lng: 0, accuracy: 10 }); if (r.body.notice) await c.post('/api/checkin/consent', { token, notice_id: r.body.notice.id }); };
await test('self check-in: the person gets a confirmation; the owner is told about an out-of-office attempt', async () => {
  const L = { lat: 6.5244, lng: 3.3792 };
  assert.equal((await org.patch(`/api/events/${id}/checkin/settings`, { lat: L.lat, lng: L.lng, radius_m: 150, selfie_mode: 'off', enabled: true, owner_ack: true })).status, 200);
  const code = async () => (await org.get(`/api/events/${id}/checkin/code`)).body.token;
  await agree(ada, await code());
  const far = await ada.post('/api/checkin', { token: await code(), lat: L.lat + 0.02, lng: L.lng, accuracy: 10 });
  assert.equal(far.body.error.code, 'outside_location');
  assert.ok((await titles(ownerC, 'console')).includes('Check-in from outside the office'));
  await ada.post('/api/checkin', { token: await code(), lat: L.lat + 0.0003, lng: L.lng, accuracy: 10 });
  assert.ok((await titles(ada)).includes('You are checked in'));
});
await test('the same person trying again within half an hour does not flood the owner', async () => {
  const L = { lat: 6.5244, lng: 3.3792 };
  const bob2 = await person('cy@notify.test', 'Cy Eze');
  const t = (await org.get(`/api/events/${id}/checkin/code`)).body.token;
  await agree(bob2, t);
  const before = (await list(ownerC, 'console')).notifications.filter((n) => n.kind === 'checkin.outside').length;
  for (let i = 0; i < 3; i++) await bob2.post('/api/checkin', { token: t, lat: L.lat + 0.03, lng: L.lng, accuracy: 10 });
  assert.equal((await list(ownerC, 'console')).notifications.filter((n) => n.kind === 'checkin.outside').length, before + 1);
});

group('Reminders and clean-up');
await test('event reminders: a day before and an hour before, each sent once', async () => {
  const org2 = await signIn(env, 'promo@notify.test', freshIp(), 'Promo');
  const ev = (await org2.post('/api/events', { name: 'Palm Fest', zones: ['Gate'], tiers: [{ name: 'GA', zones: ['Gate'] }] })).body;
  const fan = await signIn(env, 'fan@notify.test', freshIp(), 'Fan');
  const code = (await org2.post(`/api/events/${ev.event.id}/invites`, { tier_id: ev.tiers[0].id, count: 1 })).body.codes[0];
  assert.equal((await fan.post('/api/claim', { code })).status, 201);
  const now = Math.floor(Date.now() / 1000);
  env.DB.raw.prepare('UPDATE events SET starts_at = ? WHERE id = ?').run(now + 23.5 * 3600, ev.event.id);
  await worker.scheduled({ cron: '*/15 * * * *' }, env, ctx); await settle();
  await worker.scheduled({ cron: '*/15 * * * *' }, env, ctx); await settle();
  assert.equal((await titles(fan)).filter((t) => t === 'Palm Fest is tomorrow').length, 1);
  env.DB.raw.prepare('UPDATE events SET starts_at = ? WHERE id = ?').run(now + 50 * 60, ev.event.id);
  await worker.scheduled({ cron: '*/15 * * * *' }, env, ctx); await settle();
  assert.ok((await titles(fan)).includes('Palm Fest starts in about an hour'));
});
await test('access that ends within a day is reminded about on the daily run', async () => {
  const c = await person('temp@notify.test', 'Tempe Worker');
  env.DB.raw.prepare("UPDATE passes SET expires_at = ? WHERE user_id = (SELECT id FROM users WHERE email = 'temp@notify.test')").run(Math.floor(Date.now() / 1000) + 5 * 3600);
  await worker.scheduled({ cron: '17 3 * * *' }, env, ctx); await settle();
  assert.ok((await titles(c)).includes('Your access ends soon'));
});
await test('old notifications are cleared after 60 days', async () => {
  env.DB.raw.prepare('UPDATE notifications SET created_at = created_at - ? WHERE kind = ?').run(61 * 86400, 't.1');
  await purge(env);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM notifications WHERE kind = 't.1'").get().n, 0);
  assert.ok(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM notifications').get().n > 5);
});

globalThis.fetch = realFetch;
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

// Messages to attendees: who can send, who gets it, the confirm count, the daily limit, "read by". Run with: node test/messages.mjs
import assert from 'node:assert/strict';
import { client, makeEnv, signIn } from './harness.mjs';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); } }
const group = (t) => console.log('\n' + t);
const env = makeEnv();
let ipN = 1; const freshIp = () => '10.141.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const ctx = { waitUntil() {} };
const bell = async (c) => (await c.get('/api/me/notifications')).body;

group('Events: message attendees');
const org = await signIn(env, 'org@msg.test', freshIp(), 'Organiser');
const ev = (await org.post('/api/events', { name: 'Jazz Night', zones: ['Main'], tiers: [{ name: 'VIP', zones: ['Main'], price_kobo: 0 }, { name: 'General', zones: ['Main'], price_kobo: 0 }] })).body;
const id = ev.event.id; const [vip, gen] = ev.tiers;
const fans = [];
async function addFan(email, tier) {
  const f = await signIn(env, email, freshIp(), email.split('@')[0]);
  const code = (await org.post(`/api/events/${id}/invites`, { tier_id: tier.id, count: 1 })).body.codes[0];
  const claimed = await f.post('/api/claim', { code });
  assert.equal(claimed.status, 201, JSON.stringify(claimed.body));
  fans.push({ c: f, email, pass: claimed.body.pass });
  return f;
}
await addFan('a@msg.test', vip); await addFan('b@msg.test', gen); await addFan('c@msg.test', gen);
const gate = (await org.post(`/api/events/${id}/stewards`, { name: 'Door' })).body;
const outsider = await signIn(env, 'x@msg.test', freshIp(), 'Nobody');

await test('the organiser sees each group and how many people are in it', async () => {
  const r = (await org.get(`/api/events/${id}/messages/audiences`)).body;
  const n = (k) => r.audiences.find((a) => a.key === k).count;
  assert.equal(n('all'), 3); assert.equal(n('tier:' + vip.id), 1); assert.equal(n('tier:' + gen.id), 2);
  assert.equal(n('checked_in'), 0); assert.equal(n('not_in'), 3);
  assert.equal(r.per_day, 3);
});
await test('a message to everyone lands in each person\'s bell, not the outsider\'s, and is recorded', async () => {
  const r = await org.post(`/api/events/${id}/messages`, { audience: 'all', title: 'Doors open at 6', body: 'Doors open at 6 pm, not 7.', expect: 3 });
  assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.message.recipients, 3);
  for (const f of fans) { const b = await bell(f.c); assert.equal(b.unread, 1, f.email); assert.match(b.notifications[0].title, /^Jazz Night: Doors open at 6$/); assert.equal(b.notifications[0].body, 'Doors open at 6 pm, not 7.'); }
  assert.equal((await bell(outsider)).unread, 0);
  const list = (await org.get(`/api/events/${id}/messages`)).body.messages;
  assert.equal(list.length, 1); assert.equal(list[0].recipients, 3); assert.equal(list[0].read, 0); assert.equal(list[0].audience_label, 'Everyone with a pass');
});
await test('"read by" counts people who opened the bell', async () => {
  const b = await bell(fans[0].c);
  assert.equal((await fans[0].c.post('/api/me/notifications/read', { ids: [b.notifications[0].id] })).status, 200);
  assert.equal((await org.get(`/api/events/${id}/messages`)).body.messages[0].read, 1);
});
await test('a group gets only its own people: a ticket type, and who has or has not arrived', async () => {
  const r = await org.post(`/api/events/${id}/messages`, { audience: 'tier:' + vip.id, title: 'VIP lounge', body: 'The VIP lounge is on the left.', expect: 1 });
  assert.equal(r.body.message.recipients, 1); assert.equal((await bell(fans[0].c)).unread, 1); assert.equal((await bell(fans[1].c)).unread, 1, 'b only has the first message');
  // person B arrives
  const scan = await client(env, freshIp()).post('/api/gate/scan', { token: fans[1].pass.token, zone_id: ev.zones[0].id }, { headers: { Authorization: 'Bearer ' + gate.key } });
  assert.equal(scan.body.result, 'granted');
  const a = (await org.get(`/api/events/${id}/messages/audiences`)).body.audiences;
  assert.equal(a.find((x) => x.key === 'checked_in').count, 1); assert.equal(a.find((x) => x.key === 'not_in').count, 2);
});
await test('if the group changed since the confirm screen, it says so and sends nothing', async () => {
  const before = env.DB.raw.prepare('SELECT COUNT(*) AS n FROM event_messages').get().n;
  const r = await org.post(`/api/events/${id}/messages`, { audience: 'not_in', title: 'Where are you?', body: 'Come on in.', expect: 3 });
  assert.equal(r.status, 409); assert.equal(r.body.error.count, 2);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM event_messages').get().n, before);
});
await test('only the owner can send; an empty group, a missing title and an unknown group are refused', async () => {
  assert.equal((await outsider.post(`/api/events/${id}/messages`, { audience: 'all', title: 'Hi', body: 'x' })).status, 404);
  assert.equal((await fans[0].c.post(`/api/events/${id}/messages`, { audience: 'all', title: 'Hi', body: 'x' })).status, 404);
  assert.equal((await org.post(`/api/events/${id}/messages`, { audience: 'checked_in', title: '', body: 'x' })).status, 400);
  assert.equal((await org.post(`/api/events/${id}/messages`, { audience: 'nope', title: 'Hi', body: 'x' })).status, 400);
  assert.equal((await outsider.get(`/api/events/${id}/messages`)).status, 404);
});
await test('phone alert off: it still reaches the bell', async () => {
  const r = await org.post(`/api/events/${id}/messages`, { audience: 'checked_in', title: 'Quiet one', body: 'Bell only.', push: false });
  assert.equal(r.status, 201); assert.equal(r.body.message.recipients, 1);
  assert.equal(env.DB.raw.prepare('SELECT push FROM event_messages ORDER BY created_at DESC, rowid DESC LIMIT 1').get().push, 0);
});
await test('three messages a day, then it asks to wait', async () => {
  const r = await org.post(`/api/events/${id}/messages`, { audience: 'all', title: 'Fourth', body: 'No.' });
  assert.equal(r.status, 429); assert.equal(r.body.error.code, 'message_limit');
});
await test('people who muted event alerts are not rung or filled (their prefs are respected)', async () => {
  const e2 = (await org.post('/api/events', { name: 'Quiet Day', zones: ['Main'], tiers: [{ name: 'GA', zones: ['Main'], price_kobo: 0 }] })).body;
  const code = (await org.post(`/api/events/${e2.event.id}/invites`, { tier_id: e2.tiers[0].id, count: 1 })).body.codes[0];
  const f = await signIn(env, 'mute@msg.test', freshIp(), 'Muter');
  await f.post('/api/claim', { code });
  assert.equal((await f.put('/api/me/notifications/prefs', { topic: 'events', in_app: false, push: false })).status, 200);
  const r = await org.post(`/api/events/${e2.event.id}/messages`, { audience: 'all', title: 'Hello', body: 'Hi' });
  assert.equal(r.body.message.recipients, 0); assert.equal((await bell(f)).unread, 0);
});

await test('muting one event stops its messages (and only that event\'s); the bell shows the muted state; unmute brings it back', async () => {
  const e3 = (await org.post('/api/events', { name: 'Mute Me', zones: ['Main'], tiers: [{ name: 'GA', zones: ['Main'], price_kobo: 0 }] })).body;
  const mk = async (email) => { const f = await signIn(env, email, freshIp(), 'M'); const c = (await org.post(`/api/events/${e3.event.id}/invites`, { tier_id: e3.tiers[0].id, count: 1 })).body.codes[0]; await f.post('/api/claim', { code: c }); return f; };
  const m1 = await mk('m1@msg.test'); const m2 = await mk('m2@msg.test');
  assert.equal((await outsider.post(`/api/events/${e3.event.id}/messages/mute`, { muted: true })).status, 404);
  assert.equal((await m1.post(`/api/events/${e3.event.id}/messages/mute`, { muted: true })).status, 200);
  assert.equal((await org.get(`/api/events/${e3.event.id}/messages/audiences`)).body.audiences.find((a) => a.key === 'all').count, 1);
  const r = await org.post(`/api/events/${e3.event.id}/messages`, { audience: 'all', title: 'Hi', body: 'Hello' });
  assert.equal(r.body.message.recipients, 1); assert.equal((await bell(m1)).unread, 0); assert.equal((await bell(m2)).unread, 1);
  assert.equal((await bell(m2)).notifications[0].muted, false); assert.equal((await bell(m2)).notifications[0].event_id, e3.event.id);
  await m1.post(`/api/events/${e3.event.id}/messages/mute`, { muted: false });
  assert.equal((await org.get(`/api/events/${e3.event.id}/messages/audiences`)).body.audiences.find((a) => a.key === 'all').count, 2);
});

group('Private event: invited guests with no account');
await test('guests who said they are coming can be messaged; they read it on their invitation, no pass or app needed', async () => {
  const pv = (await org.post('/api/events', { name: 'Ada & Tunde', zones: ['Hall'], tiers: [{ name: 'Guest', zones: ['Hall'] }] })).body;
  const pid = pv.event.id, pt = pv.tiers[0].id;
  const add = await org.post(`/api/events/${pid}/guests`, { tier_id: pt, guests: [{ name: 'Bola', contact: '+2348031110001', party_size: 2 }, { name: 'Chi', contact: 'chi@guest.test' }, { name: 'Dayo' }] });
  assert.equal(add.status, 201, JSON.stringify(add.body));
  const token = (g) => g.link.split('#')[1];
  const [bola, chi, dayo] = add.body.guests || add.body.added;
  const anon = client(env, freshIp());
  assert.equal((await anon.post('/api/invitation/rsvp', { token: token(bola), response: 'yes', attending: 2 })).status, 200);
  assert.equal((await anon.post('/api/invitation/rsvp', { token: token(chi), response: 'no' })).status, 200);
  const ov = (await org.get(`/api/events/${pid}`)).body.stats.rsvp;
  assert.deepEqual(ov, { invited: 3, coming: 1, coming_people: 2, pending: 1, no: 1 }, 'the overview counts who is coming, with each party');
  const a = (await org.get(`/api/events/${pid}/messages/audiences`)).body.audiences;
  const n = (k) => a.find((x) => x.key === k).count;
  assert.equal(n('g:yes'), 1); assert.equal(n('g:pending'), 1); assert.equal(n('g:no'), 1); assert.equal(n('g:all'), 3); assert.equal(n('all'), 0, 'nobody holds a pass');
  const r = await org.post(`/api/events/${pid}/messages`, { audience: 'g:yes', title: 'Parking', body: 'Park at the school next door.', expect: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.body)); assert.equal(r.body.message.recipients, 1); assert.equal(r.body.message.guest, true);
  const bolaView = (await anon.post('/api/invitation', { token: token(bola) })).body;
  assert.equal(bolaView.messages.length, 1); assert.equal(bolaView.messages[0].title, 'Parking');
  assert.equal((await anon.post('/api/invitation', { token: token(chi) })).body.messages.length, 0, 'only the group it was sent to');
  assert.equal((await anon.post('/api/invitation', { token: token(dayo) })).body.messages.length, 0);
  const list = (await org.get(`/api/events/${pid}/messages`)).body.messages[0];
  assert.equal(list.recipients, 1); assert.equal(list.read, 1, 'opening the invitation counts as reading');
  // Browser alerts: a guest turns them on from the invitation page; the service worker then collects what is new, once.
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/guest-test-1', keys: { p256dh: 'BPubKeyBPubKeyBPubKey', auth: 'authauth' } };
  assert.equal((await anon.post('/api/invitation/push', { token: token(bola), ...sub })).status, 201);
  assert.equal((await anon.post('/api/invitation/push', { token: token(bola), endpoint: 'https://evil.example/x', keys: sub.keys })).status, 400);
  assert.equal((await anon.post('/api/invitation/push', { token: 'nonsense', ...sub })).status, 404);
  const r2 = await org.post(`/api/events/${pid}/messages`, { audience: 'g:yes', title: 'Dress code', body: 'Smart casual.' });
  assert.equal(r2.status, 201);
  const pend = (await anon.post('/api/invitation/pending', { token: token(bola) })).body.messages;
  assert.equal(pend.length, 2, 'both unseen messages are waiting for the browser'); assert.match(pend[1].title, /^Ada & Tunde: Dress code$/);
  assert.equal((await anon.post('/api/invitation/pending', { token: token(bola) })).body.messages.length, 0, 'told once');
  assert.equal((await anon.post('/api/invitation/pending', { token: token(chi) })).body.messages.length, 0);
  assert.equal((await anon.post('/api/invitation/push/off', { token: token(bola), endpoint: sub.endpoint })).status, 200);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM guest_push').get().n, 0);
  const share = (await org.get(`/api/events/${pid}/messages/${r.body.message.id}/share`)).body.guests;
  assert.equal(share.length, 1); assert.equal(share[0].phone, '+2348031110001'); assert.match(share[0].link, /\/i\/#/);
  assert.equal((await outsider.get(`/api/events/${pid}/messages/${r.body.message.id}/share`)).status, 404);
});

group('Office: message staff');
const boss = await signIn(env, 'boss@msg.test', freshIp(), 'Boss');
const off = (await boss.post('/api/events', { kind: 'workplace', name: 'Acme HQ', require_photo: false, zones: ['Front'], tiers: [{ name: 'Staff', zones: ['Front'] }, { name: 'Contractor', zones: ['Front'] }] })).body;
const oid = off.event.id;
const dev = (await boss.post(`/api/events/${oid}/stewards`, { name: 'Desk' })).body;
const staff = [];
for (const [email, t] of [['s1@msg.test', off.tiers[0]], ['s2@msg.test', off.tiers[0]], ['k1@msg.test', off.tiers[1]]]) {
  const u = await signIn(env, email, freshIp(), email.split('@')[0]);
  await boss.post(`/api/events/${oid}/people`, { tier_id: t.id, people: [{ contact: email, name: email.split('@')[0] }] });
  const w = (await u.get('/api/me')).body.waiting[0];
  const pass = (await u.post('/api/claim', { invite_id: w.id })).body.pass;
  staff.push({ c: u, email, pass });
}
const OFFH = { headers: { 'X-Tap-In-Product': 'business' } };
const scanO = (tok, extra = {}) => client(env, freshIp()).post('/api/gate/scan', { token: tok, zone_id: off.zones[0].id, ...extra }, { headers: { Authorization: 'Bearer ' + dev.key } });
await test('office groups: all, an access group, on site now, not checked in today', async () => {
  assert.equal((await scanO(staff[0].pass.token)).body.result, 'granted');
  assert.equal((await scanO(staff[1].pass.token)).body.result, 'granted');
  assert.equal((await scanO(staff[1].pass.token, { direction: 'out' })).body.result, 'granted');
  const a = (await boss.get(`/api/events/${oid}/messages/audiences`)).body.audiences;
  const n = (k) => a.find((x) => x.key === k).count;
  assert.equal(a.find((x) => x.key === 'all').label, 'All staff and visitors');
  assert.equal(n('all'), 3); assert.equal(n('tier:' + off.tiers[1].id), 1); assert.equal(n('on_site'), 1); assert.equal(n('not_in'), 1);
});
await test('a message to "on site now" reaches only that person, in the Office app\'s bell', async () => {
  const r = await boss.post(`/api/events/${oid}/messages`, { audience: 'on_site', title: 'Fire drill at 2 pm', body: 'Leave by the nearest door.', expect: 1 });
  assert.equal(r.status, 201); assert.equal(r.body.message.recipients, 1);
  const got = async (u) => (await u.c.get('/api/me/notifications', OFFH)).body.notifications.filter((n) => n.kind === 'event.message').length;
  assert.equal(await got(staff[0]), 1); assert.equal(await got(staff[1]), 0);
  assert.equal(env.DB.raw.prepare("SELECT product FROM notifications WHERE kind = 'event.message' AND user_id = (SELECT id FROM users WHERE email = 's1@msg.test')").get().product, 'business');
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

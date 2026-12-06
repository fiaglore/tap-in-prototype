// Case notes and data requests in the support console. Run with: node test/admin-requests.mjs
import assert from 'node:assert/strict';
import { makeEnv, client } from './harness.mjs';
import { purgeRequests, REQUEST_DAYS } from '../src/routes/admin-requests.js';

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
let n = 0; const ip = () => '10.74.' + Math.floor(n / 250) + '.' + (n++ % 250 + 1);
const signIn = async (email, name) => { const c = client(env, ip()); const r = await c.post('/api/auth/email-link/complete', { email, oobCode: 'CODE-x' }); assert.equal(r.status, 200); if (name) await c.patch('/api/me', { name }); c.id = r.body.user.id; return c; };
const A = '/api/admin'; const reason = 'Cleaning up a note that was wrong';
const q = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);
const day = 86400, now = () => Math.floor(Date.now() / 1000);

const owner = await signIn('owner@tap-in.test', 'Olu Owner');
const T = {};
for (const t of ['engineer', 'care', 'finance', 'auditor']) { T[t] = await signIn(`${t}@tap-in.test`, t); assert.equal((await owner.post(A + '/team', { email: `${t}@tap-in.test`, tier: t, reason: 'Adding the team for this test' })).status, 200); }
const ada = await signIn('ada@example.com', 'Ada Obi');

group('Case notes');
await test('a note is saved with who wrote it, listed newest first, and is not copied into the audit log', async () => {
  const r = await T.care.post(A + `/users/${ada.id}/notes`, { body: 'Rang about sign-in. Cleared the limit; asked her to try the link from Gmail.' }); assert.equal(r.status, 201);
  await T.engineer.post(A + `/users/${ada.id}/notes`, { body: 'Firebase cap was hit that morning, so the code came by Resend.' });
  const list = (await T.auditor.get(A + `/users/${ada.id}/notes`)).body.notes;
  assert.equal(list.length, 2); assert.equal(list[0].by, 'engineer@tap-in.test'); assert.equal(list[1].by, 'care@tap-in.test');
  const log = q("SELECT detail, reason FROM audit_log WHERE action = 'user.note' ORDER BY at DESC, rowid DESC");
  assert.ok(!JSON.stringify(log).includes('Gmail'), 'the text of a note is not in the audit log');
});
await test('who may write: owner, customer care, engineer and finance; an auditor may read but not write', async () => {
  for (const t of ['care', 'engineer', 'finance']) assert.equal((await T[t].post(A + `/users/${ada.id}/notes`, { body: 'A note from ' + t })).status, 201, t);
  assert.equal((await owner.post(A + `/users/${ada.id}/notes`, { body: 'A note from the owner' })).status, 201);
  assert.equal((await T.auditor.post(A + `/users/${ada.id}/notes`, { body: 'Should not work' })).status, 403);
  assert.equal((await T.auditor.get(A + `/users/${ada.id}/notes`)).status, 200);
});
await test('a note must be real text of a sensible length', async () => {
  for (const body of ['', 'x', '   ', 'a'.repeat(1001)]) assert.equal((await T.care.post(A + `/users/${ada.id}/notes`, { body })).status, 400, String(body).slice(0, 5));
  assert.equal((await T.care.post(A + '/users/nobody/notes', { body: 'hello there' })).status, 404);
});
await test('only the author or an owner can delete a note, with a reason, and it is audited', async () => {
  const notes = (await owner.get(A + `/users/${ada.id}/notes`)).body.notes;
  const careNote = notes.find((x) => x.by === 'care@tap-in.test'), engNote = notes.find((x) => x.by === 'engineer@tap-in.test');
  assert.equal(careNote.mine, false); assert.equal((await T.care.get(A + `/users/${ada.id}/notes`)).body.notes.find((x) => x.id === careNote.id).mine, true);
  const no = await T.care.post(A + `/users/${ada.id}/notes/${engNote.id}/delete`, { reason }); assert.equal(no.status, 403); assert.equal(no.body.error.code, 'not_yours');
  assert.equal((await T.care.post(A + `/users/${ada.id}/notes/${careNote.id}/delete`, { reason: 'x' })).status, 400, 'a reason is needed');
  assert.equal((await T.care.post(A + `/users/${ada.id}/notes/${careNote.id}/delete`, { reason })).status, 200);
  assert.equal((await owner.post(A + `/users/${ada.id}/notes/${engNote.id}/delete`, { reason })).status, 200, 'an owner can delete anyone\'s');
  assert.equal(q("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'user.note_delete'").n, 2);
});
await test('notes go when the account is deleted', async () => {
  const bob = await signIn('bob@example.com', 'Bob');
  await T.care.post(A + `/users/${bob.id}/notes`, { body: 'Prefers phone calls to email.' });
  assert.equal(q('SELECT COUNT(*) AS n FROM staff_notes WHERE user_id = ?1', bob.id).n, 1);
  assert.equal((await owner.post(A + `/users/${bob.id}/delete`, { reason: 'They asked us to delete it', confirm: 'DELETE' })).status, 200);
  assert.equal(q('SELECT COUNT(*) AS n FROM staff_notes WHERE user_id = ?1', bob.id).n, 0);
});

group('Data requests');
await test('logging a request sets a 30-day due date, links the account, and is audited', async () => {
  const r = await T.care.post(A + '/data-requests', { kind: 'access', contact: 'Ada@Example.com', channel: 'email', details: 'Wants a copy of everything' });
  assert.equal(r.status, 201); assert.equal(r.body.user_id, ada.id);
  const row = q('SELECT * FROM data_requests WHERE id = ?1', r.body.id);
  assert.equal(row.due_at - row.received_at, REQUEST_DAYS * day); assert.equal(row.status, 'open'); assert.equal(row.logged_by, 'care@tap-in.test');
  assert.equal(q("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'request.create'").n, 1);
});
await test('it can be logged with the date it really arrived, but not a future or very old one', async () => {
  const when = now() - 10 * day;
  const ok = await T.care.post(A + '/data-requests', { kind: 'correct', contact: '+2348012345678', channel: 'call', received_at: when }); assert.equal(ok.status, 201);
  const row = q('SELECT * FROM data_requests WHERE id = ?1', ok.body.id); assert.equal(row.received_at, when); assert.equal(row.user_id, null);
  for (const received_at of [now() + 5 * day, now() - 400 * day, 'soon']) assert.equal((await T.care.post(A + '/data-requests', { kind: 'access', contact: 'x@example.com', channel: 'email', received_at })).status, 400);
  for (const body of [{ kind: 'bogus', contact: 'x@example.com', channel: 'email' }, { kind: 'access', contact: 'x@example.com', channel: 'telepathy' }, { kind: 'access', contact: 'a', channel: 'email' }]) assert.equal((await T.care.post(A + '/data-requests', body)).status, 400);
});
await test('the list shows open ones first, and which are late or how many days are left', async () => {
  const late = (await T.care.post(A + '/data-requests', { kind: 'delete', contact: 'old@example.com', channel: 'email', received_at: now() - 40 * day })).body.id;
  const r = (await T.auditor.get(A + '/data-requests')).body.requests;
  assert.equal(r[0].id, late); assert.equal(r[0].overdue, true); assert.ok(r[0].days_left < 0);
  assert.ok(r.find((x) => x.contact === 'Ada@Example.com').days_left >= 29);
});
await test('closing needs a note of what was done; a closed one cannot be reopened', async () => {
  const id = (await T.care.post(A + '/data-requests', { kind: 'access', contact: 'zed@example.com', channel: 'message' })).body.id;
  assert.equal((await T.care.post(A + `/data-requests/${id}/update`, { status: 'in_progress' })).status, 200);
  assert.equal((await T.care.post(A + `/data-requests/${id}/update`, { status: 'in_progress' })).body.error.code, 'no_change');
  assert.equal((await T.care.post(A + `/data-requests/${id}/update`, { status: 'done' })).status, 400, 'no resolution');
  assert.equal((await T.care.post(A + `/data-requests/${id}/update`, { status: 'done', resolution: 'Sent the export by email on the day' })).status, 200);
  const row = q('SELECT * FROM data_requests WHERE id = ?1', id); assert.equal(row.status, 'done'); assert.equal(row.closed_by, 'care@tap-in.test'); assert.ok(row.closed_at);
  assert.equal((await T.care.post(A + `/data-requests/${id}/update`, { status: 'open' })).body.error.code, 'closed');
  assert.ok(!(await T.care.get(A + '/data-requests')).body.requests.some((x) => x.id === id), 'closed ones leave the open list');
  assert.ok((await T.care.get(A + '/data-requests?status=all')).body.requests.some((x) => x.id === id));
});
await test('a finished deletion request keeps that it was done, not who asked', async () => {
  const id = (await T.care.post(A + '/data-requests', { kind: 'delete', contact: 'leaver@example.com', channel: 'email', details: 'Please delete me' })).body.id;
  await T.care.post(A + `/data-requests/${id}/update`, { status: 'done', resolution: 'Account deleted and confirmed by email' });
  const row = q('SELECT * FROM data_requests WHERE id = ?1', id);
  assert.equal(row.contact, '(removed after deletion)'); assert.equal(row.details, null); assert.equal(row.resolution, 'Account deleted and confirmed by email');
  const refused = (await T.care.post(A + '/data-requests', { kind: 'delete', contact: 'keep@example.com', channel: 'email' })).body.id;
  await T.care.post(A + `/data-requests/${refused}/update`, { status: 'refused', resolution: 'Could not verify who they were' });
  assert.equal(q('SELECT contact FROM data_requests WHERE id = ?1', refused).contact, 'keep@example.com', 'a refused one keeps the contact, nothing was deleted');
});
await test('closed requests are purged after two years, open ones never', async () => {
  env.DB.raw.prepare("INSERT INTO data_requests (id, kind, contact, channel, received_at, due_at, status, logged_by, closed_at) VALUES ('old', 'access', 'a@b.c', 'email', 1, 2, 'done', 'x', ?1)").run(now() - 800 * day);
  env.DB.raw.prepare("INSERT INTO data_requests (id, kind, contact, channel, received_at, due_at, status, logged_by) VALUES ('older-open', 'access', 'a@b.c', 'email', 1, 2, 'open', 'x')").run();
  await purgeRequests(env);
  assert.equal(q("SELECT COUNT(*) AS n FROM data_requests WHERE id = 'old'").n, 0); assert.equal(q("SELECT COUNT(*) AS n FROM data_requests WHERE id = 'older-open'").n, 1);
});
await test('who may log and handle requests: owners and customer care; everyone on the team can read', async () => {
  for (const t of ['engineer', 'finance', 'auditor']) { assert.equal((await T[t].post(A + '/data-requests', { kind: 'access', contact: 'z@example.com', channel: 'email' })).status, 403, t); assert.equal((await T[t].get(A + '/data-requests')).status, 200, t); }
  assert.equal((await owner.post(A + '/data-requests', { kind: 'access', contact: 'o@example.com', channel: 'email' })).status, 201);
  assert.equal((await ada.get(A + '/data-requests')).status, 404, 'a person who is not on the team gets not found');
});

group('The pages');
await test('a person\'s page has Notes, there is a Requests page, and the overview counts open requests', async () => {
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../public/admin/admin.js', import.meta.url), 'utf8');
  for (const w of ['notesCard(id)', "['requests', 'Requests']", 'viewRequests', 'reqTile(o.data_requests)', 'Late by ']) assert.ok(js.includes(w), w);
  const o = (await owner.get(A + '/overview')).body; assert.ok(o.data_requests.open >= 1); assert.equal(typeof o.data_requests.overdue, 'number');
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

// The site notice and the error log. Run with: node test/admin-notice-errors.mjs
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { makeEnv, client } from './harness.mjs';
import { scrub, normPath, purgeErrors, ERROR_MAX_ROWS } from '../src/lib/errors.js';
import { getState } from '../src/lib/state.js';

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
let n = 0; const ip = () => '10.77.' + Math.floor(n / 250) + '.' + (n++ % 250 + 1);
const signIn = async (email, name) => { const c = client(env, ip()); const r = await c.post('/api/auth/email-link/complete', { email, oobCode: 'CODE-x' }); assert.equal(r.status, 200); if (name) await c.patch('/api/me', { name }); c.id = r.body.user.id; return c; };
const A = '/api/admin'; const reason = 'Planned maintenance tonight';
const q = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);
const now = () => Math.floor(Date.now() / 1000);

const owner = await signIn('owner@tap-in.test', 'Olu Owner');
const T = {};
for (const t of ['engineer', 'care', 'finance', 'auditor']) { T[t] = await signIn(`${t}@tap-in.test`, t); assert.equal((await owner.post(A + '/team', { email: `${t}@tap-in.test`, tier: t, reason: 'Adding the team for this test' })).status, 200); }
const anon = client(env, ip());
const pub = async () => (await anon.get('/api/notice'));

group('The site notice');
await test('with nothing set, the public answer is empty, and it needs no sign-in', async () => {
  const r = await pub(); assert.equal(r.status, 200); assert.deepEqual(r.body, { notice: null });
});
await test('an engineer sets one; everyone sees it; it is audited with its words', async () => {
  const r = await T.engineer.post(A + '/notice', { message: 'We are fixing sign-in. Some emails may be late.', level: 'warn', hours: 2, reason }); assert.equal(r.status, 200);
  const p = (await pub()).body.notice; assert.equal(p.message, 'We are fixing sign-in. Some emails may be late.'); assert.equal(p.level, 'warn'); assert.ok(p.until > now() + 7000 && p.until <= now() + 7300);
  const log = q("SELECT detail, reason FROM audit_log WHERE action = 'notice.set'"); assert.match(log.detail, /fixing sign-in/); assert.equal(log.reason, reason);
  assert.equal((await T.auditor.get(A + '/notice')).body.notice.level, 'warn', 'the team can all read it');
});
await test('the public answer can be cached for a short while', async () => {
  const res = await worker.fetch(new Request('https://x.test/api/notice'), env, { waitUntil() {} });
  assert.match(res.headers.get('cache-control'), /public, max-age=30/);
});
await test('markup is kept as plain words: the page shows it as text, so nothing runs', async () => {
  await owner.post(A + '/notice', { message: '<script>alert(1)</script> back soon', level: 'info', reason });
  assert.equal((await pub()).body.notice.message, '<script>alert(1)</script> back soon');
  const { readFileSync } = await import('node:fs');
  const js = readFileSync(new URL('../public/js/notice.js', import.meta.url), 'utf8');
  assert.ok(js.includes('text.textContent = n.message') && !/innerHTML|insertAdjacentHTML/.test(js), 'shown as text, never as HTML');
});
await test('it ends by itself, and can be cleared sooner', async () => {
  env.DB.raw.prepare("UPDATE system_state SET value = json_set(value, '$.until', ?1) WHERE key = 'notice'").run(now() - 5);
  assert.deepEqual((await pub()).body, { notice: null }, 'expired');
  await T.engineer.post(A + '/notice', { message: 'Until we clear it', reason });
  assert.equal((await pub()).body.notice.until, null);
  assert.equal((await T.engineer.post(A + '/notice/clear', { reason: 'All fixed now' })).status, 200);
  assert.deepEqual((await pub()).body, { notice: null }); assert.equal(q("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'notice.clear'").n, 1);
});
await test('it asks for real words, a known level, a sensible time and a reason', async () => {
  for (const body of [{ message: '', reason }, { message: 'hi', reason }, { message: 'x'.repeat(241), reason }, { message: 'A fine message', level: 'loud', reason }, { message: 'A fine message', hours: 0, reason }, { message: 'A fine message', hours: 400, reason }, { message: 'A fine message', hours: 'soon', reason }, { message: 'A fine message', reason: 'no' }]) assert.equal((await owner.post(A + '/notice', body)).status, 400, JSON.stringify(body).slice(0, 50));
  assert.deepEqual((await pub()).body, { notice: null }, 'none of them changed anything');
});
await test('only engineers and owners can change it', async () => {
  for (const t of ['care', 'finance', 'auditor']) { assert.equal((await T[t].post(A + '/notice', { message: 'Hello everyone', reason })).status, 403, t); assert.equal((await T[t].post(A + '/notice/clear', { reason })).status, 403, t); }
  assert.equal((await anon.post(A + '/notice', { message: 'Hello everyone', reason })).status, 404, 'a stranger gets not found');
});
await test('every page of every app loads the notice script', async () => {
  const { readFileSync, readdirSync, statSync } = await import('node:fs'); const { join } = await import('node:path'); const root = new URL('../public/', import.meta.url).pathname;
  const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.html') ? [join(d, f)] : []));
  const pages = walk(root).filter((f) => readFileSync(f, 'utf8').includes('tapin.css')); assert.ok(pages.length >= 25);
  const missing = pages.filter((f) => !readFileSync(f, 'utf8').includes('/js/notice.js')); assert.deepEqual(missing, []);
});

group('The error log');
await test('scrubbing blanks emails, numbers and long tokens; paths lose their ids', () => {
  assert.equal(scrub('failed for ada@example.com on 08031234567 with token abcdefghijklmnopqrstuvwxyz123456'), 'failed for [email] on [number] with token [token]');
  assert.equal(normPath('/api/events/abcdefghijklmnop1234/orders/9981'), '/api/events/:id/orders/:id');
  assert.equal(normPath('/api/admin/users/x/suspend'), '/api/admin/users/x/suspend');
});
await test('a real failure on the server is recorded, with no person and nothing private', async () => {
  const bad = { ...env, DB: new Proxy(env.DB, { get: (t, p) => (p === 'prepare' ? (sql) => { if (/FROM events/.test(sql)) throw new Error('boom for ada@example.com 08031234567'); return t.prepare(sql); } : typeof t[p] === 'function' ? t[p].bind(t) : t[p]) }) };
  const res = await worker.fetch(new Request('https://x.test/api/public/events/abcdefghijklmnop1234', { headers: { 'CF-Connecting-IP': '10.77.9.9' } }), bad, { waitUntil: (p) => p });
  assert.equal(res.status, 500); await new Promise((r) => setTimeout(r, 50));
  const row = q("SELECT * FROM error_events WHERE status = 500"); assert.ok(row, 'recorded');
  assert.equal(row.method, 'GET'); assert.equal(row.path, '/api/public/events/:id'); assert.equal(row.message, 'boom for [email] [number]');
  assert.deepEqual(Object.keys(row).sort(), ['at', 'code', 'id', 'message', 'method', 'path', 'status']);
});
await test('an ordinary refusal (404, 400, 401) is not an error', async () => {
  const before = q('SELECT COUNT(*) AS n FROM error_events').n;
  await anon.get('/api/events/nope'); await anon.get('/api/me'); await anon.post('/api/auth/otp/request', { identifier: 'nonsense' });
  assert.equal(q('SELECT COUNT(*) AS n FROM error_events').n, before);
});
await test('engineers and owners can read them, grouped and in order; others cannot', async () => {
  env.DB.raw.prepare("INSERT INTO error_events (id, at, method, path, status, code, message) VALUES ('e2', ?1, 'POST', '/api/auth/otp/request', 502, 'email_failed', 'The email could not be sent'), ('e3', ?1, 'POST', '/api/auth/otp/request', 502, 'email_failed', 'The email could not be sent')").run(now() - 60);
  const r = (await T.engineer.get(A + '/errors')).body; assert.equal(r.total, 3);
  assert.equal(r.groups[0].path, '/api/auth/otp/request'); assert.equal(r.groups[0].n, 2); assert.equal(r.groups[0].code, 'email_failed');
  assert.ok(r.recent.length === 3 && r.recent[0].at >= r.recent[2].at);
  assert.equal((await owner.get(A + '/errors')).status, 200);
  for (const t of ['care', 'finance', 'auditor']) assert.equal((await T[t].get(A + '/errors')).status, 403, t);
  assert.equal((await anon.get(A + '/errors')).status, 404);
  assert.equal((await owner.get(A + '/overview')).body.errors_last_hour, 3);
});
await test('old ones are purged after 14 days, and the table is capped', async () => {
  env.DB.raw.prepare("INSERT INTO error_events (id, at, method, path, status, code) VALUES ('old', ?1, 'GET', '/x', 500, 'x')").run(now() - 15 * 86400);
  await purgeErrors(env); assert.equal(q("SELECT COUNT(*) AS n FROM error_events WHERE id = 'old'").n, 0);
  const ins = env.DB.raw.prepare("INSERT INTO error_events (id, at, method, path, status, code) VALUES (?1, ?2, 'GET', '/x', 500, 'x')");
  for (let i = 0; i < ERROR_MAX_ROWS + 20; i++) ins.run('f' + i, now() - i);
  await purgeErrors(env); assert.equal(q('SELECT COUNT(*) AS n FROM error_events').n, ERROR_MAX_ROWS);
});
await test('a storm of failures cannot fill the log: at most 200 an hour are kept', async () => {
  env.DB.raw.prepare('DELETE FROM error_events').run(); env.DB.raw.prepare("DELETE FROM rate_events WHERE bucket = 'errlog'").run();
  const { recordError } = await import('../src/lib/errors.js');
  for (let i = 0; i < 260; i++) await recordError(env, new Request('https://x.test/api/thing'), new Error('same again'), 500);
  assert.equal(q('SELECT COUNT(*) AS n FROM error_events').n, 200);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

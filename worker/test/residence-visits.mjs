// Tap In Residence, phase 2: visits, words and the gate. Run with: node test/residence-visits.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { client, makeEnv, signIn } from './harness.mjs';
import { COMMON_WORDS, MIN_WORD_LETTERS, SUGGESTED_WORDS, checkCustomWord, normaliseWord } from '../src/lib/words.js';
import { WRONG_TRIES_BEFORE_LOCK } from '../src/lib/residence.js';
import { purge } from '../src/index.js';
import { releaseWords } from '../src/routes/residence-visits.js';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 5).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);

const env = makeEnv();
let ipN = 1;
const freshIp = () => '10.88.' + Math.floor(ipN / 250) + '.' + (ipN++ % 250 + 1);
const on = (email, name) => signIn(env, email, freshIp(), name);
const R = '/api/residence';
const now = () => Math.floor(Date.now() / 1000);
const all = async (sql, ...b) => (await env.DB.prepare(sql).bind(...b).all()).results;
const one = async (sql, ...b) => env.DB.prepare(sql).bind(...b).first();

// ---------- an estate with two houses, two residents, a guard, a second guard ----------
const mgr = await on('mgr@visits.test', 'Mary Manager');
const estate = (await mgr.post(R + '/estates', { name: 'Visit Court' })).body.estate;
const E = R + '/estates/' + estate.id;
await mgr.post(E + '/residents/import', { text: [
  'ada@visits.test, 12 Palm Close, Ada Obi, owner', 'tola@visits.test, Flat 3B, Tola Tenant, tenant',
  'x1@visits.test, 1, X1', 'x2@visits.test, 2, X2', 'x3@visits.test, 3, X3', 'x4@visits.test, 4, X4'
].join('\n') });
await mgr.post(E + '/staff', { contact: 'guard@visits.test', role: 'security', name: 'Gate Guard' });
await mgr.post(E + '/staff', { contact: 'guard2@visits.test', role: 'security', name: 'Night Guard' });
const units = Object.fromEntries((await mgr.get(E + '/units')).body.units.map((u) => [u.label, u.id]));
const ada = await on('ada@visits.test', 'Ada Obi');
const tola = await on('tola@visits.test', 'Tola Tenant');
const guard = await on('guard@visits.test', 'Gate Guard');
const guard2 = await on('guard2@visits.test', 'Night Guard');
await ada.get(R + '/me'); await tola.get(R + '/me'); // claim their places
const A = units['12 Palm Close'], T = units['Flat 3B'];
const issued = new Set(['harborbeacon', 'kingdoms']);   // every word ever handed to a resident in this run
const visit = async (who, unit, extra = {}) => { const r = await who.post(R + '/visits', { unit_id: unit, type: 'guest', ...extra }); if (r.body?.visit?.word) issued.add(r.body.visit.word); return r; };
const check = (g, house, word, extra = {}) => g.post(E + '/gate/check', { house, word, ...extra });
const admit = (g, ticket, headcount, extra = {}) => g.post(E + '/gate/admit', { ticket, headcount, ...extra });
// A manager reads their bell on the console side: link the signed-in app account to a console session first, as the Manager page does.
const inbox = async (c, area = 'app') => {
  if (area === 'console') await c.post('/api/auth/console/link', {});
  return (await c.get('/api/me/notifications', { headers: { 'X-Tap-In-Area': area, 'X-Tap-In-Product': 'residence' } })).body.notifications;
};

group('The word');
await test('suggested words are all at least six letters, distinct, easy, and not on the common list', () => {
  assert.ok(SUGGESTED_WORDS.length >= 150);
  assert.equal(new Set(SUGGESTED_WORDS).size, SUGGESTED_WORDS.length);
  for (const w of SUGGESTED_WORDS) { assert.ok(w.length >= MIN_WORD_LETTERS, w); assert.match(w, /^[a-z]+$/, w); assert.ok(!COMMON_WORDS.has(w), w + ' is common'); }
});
await test('custom words: at least 6 letters, letters only, not common, not a pattern', () => {
  assert.equal(checkCustomWord('  Lán-Tern '), 'lantern');
  assert.equal(normaliseWord('LAN TERN'), 'lantern');
  for (const [w, code] of [['tulip', 'word_too_short'], ['', 'word_invalid'], ['123456', 'word_invalid'], ['password', 'word_too_common'], ['Welcome', 'word_too_common'], ['visitor', 'word_too_common'], ['aaaaaaa', 'word_too_common'], ['abcdefg', 'word_too_common'], ['qwerty', 'word_too_common'], ['x'.repeat(30), 'word_too_long']]) {
    assert.throws(() => checkCustomWord(w), (e) => e.code === code, w);
  }
});
await test('the server suggests three different free words for my house, and only for my house', async () => {
  const r = await ada.get(R + '/words/suggest?unit_id=' + A);
  assert.equal(r.status, 200);
  assert.equal(r.body.words.length, 3); assert.equal(new Set(r.body.words).size, 3);
  for (const w of r.body.words) assert.ok(SUGGESTED_WORDS.includes(w));
  assert.equal((await ada.get(R + '/words/suggest?unit_id=' + T)).status, 404, 'not my house');
});

group('Making a visit');
let guest, wordA;
await test('a resident makes a guest visit and gets a suggested word back; defaults are one person, one entry, rest of today', async () => {
  const r = await visit(ada, A, { name: 'Mr Okafor' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  guest = r.body.visit; wordA = guest.word;
  assert.ok(SUGGESTED_WORDS.includes(wordA));
  assert.equal(guest.headcount, 1); assert.equal(guest.entry_mode, 'single'); assert.equal(guest.status, 'active'); assert.equal(guest.type, 'guest');
  assert.ok(guest.valid_until > now() && guest.valid_until - now() <= 86400);
  const list = (await ada.get(R + '/visits')).body.visits;
  assert.equal(list.length, 1); assert.equal(list[0].word, wordA, 'the app can show the word back');
});
await test('the word is never stored readable: only a keyed hash, and a sealed copy for the resident', async () => {
  const row = await one('SELECT word_hash, word_enc FROM visits WHERE id = ?1', guest.id);
  assert.match(row.word_hash, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(row).includes(wordA));
  assert.ok(row.word_enc && !row.word_enc.includes(wordA));
});
await test('nobody else sees my visits: not my housemate\'s account, not another house, not a stranger', async () => {
  assert.equal((await tola.get(R + '/visits')).body.visits.length, 0);
  assert.equal((await visit(tola, A)).status, 404, 'cannot make a visit for a house that is not mine');
  const stranger = await on('stranger@visits.test', 'Stan');
  assert.equal((await stranger.get(R + '/visits')).body.visits.length, 0);
  assert.equal((await visit(stranger, A)).status, 404);
  assert.equal((await client(env, freshIp()).get(R + '/visits')).status, 401);
});
await test('a resident can type their own word, under the rules, and no word is ever held by two visits anywhere', async () => {
  const bad = async (word, code) => { const r = await visit(ada, A, { word }); assert.equal(r.status, 400, word); assert.equal(r.body.error.code, code, word); };
  await bad('tiny', 'word_too_short'); await bad('password', 'word_too_common'); await bad('12345678', 'word_invalid');
  const ok = await visit(ada, A, { word: 'Quillfeather', name: 'Own word' });
  assert.equal(ok.status, 201); assert.equal(ok.body.visit.word, 'quillfeather');
  const same = await visit(ada, A, { word: 'QUILL feather' });
  assert.equal(same.status, 409); assert.equal(same.body.error.code, 'word_taken', 'in use in this house');
  const other = await visit(tola, T, { word: 'quillfeather' });
  assert.equal(other.status, 409); assert.equal(other.body.error.code, 'word_taken', 'in use in a different house: not allowed either');
  assert.equal((await visit(tola, T, { word: 'marzipanlake' })).status, 201); await tola.get(R + '/visits').then(async (r) => { for (const v of r.body.visits) await tola.post(R + `/visits/${v.id}/cancel`, {}); });
  await ada.post(R + `/visits/${ok.body.visit.id}/cancel`, {});
  assert.equal((await visit(tola, T, { word: 'quillfeather' })).body.error.code, 'word_taken', 'a finished visit keeps its word out of use for the cooldown');
  // after the cooldown the word may be given out again
  await env.DB.prepare("UPDATE visits SET ended_at = ?1 WHERE id = ?2").bind(now() - 31 * 86400, ok.body.visit.id).run();
  await releaseWords(env);
  assert.equal((await one('SELECT word_key FROM visits WHERE id = ?1', ok.body.visit.id)).word_key, null);
  const again = await visit(tola, T, { word: 'quillfeather' });
  assert.equal(again.status, 201); await tola.post(R + `/visits/${again.body.visit.id}/cancel`, {});
  await ada.get(R + '/visits').then(async (r) => { for (const v of r.body.visits) if (v.name === 'Own word' || v.word === 'quillfeather') await ada.post(R + `/visits/${v.id}/cancel`, {}); });
});
await test('suggested words are free everywhere, and a word held by one estate is never suggested or generated for another', async () => {
  const other = await on('mgr3@visits.test', 'Other Mgr');
  const e2 = (await other.post(R + '/estates', { name: 'Second Court' })).body.estate;
  await other.post(R + `/estates/${e2.id}/residents/import`, { text: 'bo@visits.test, 9, Bo' });
  const bo = await on('bo@visits.test', 'Bo'); await bo.get(R + '/me');
  const u9 = (await other.get(R + `/estates/${e2.id}/units`)).body.units[0].id;
  // hold nearly every single word in the first estate, then ask the second estate for suggestions
  const held = SUGGESTED_WORDS.slice(0, SUGGESTED_WORDS.length - 4);
  const { wordKey, wordHash } = await import('../src/lib/words.js');
  await env.DB.batch(await Promise.all(held.map(async (w, i) => env.DB.prepare(
    "INSERT OR IGNORE INTO visits (id, estate_id, unit_id, created_by, type, headcount, entry_mode, valid_from, valid_until, word_hash, status, created_at, word_key) VALUES (?1, ?2, ?3, ?4, 'guest', 1, 'single', ?5, ?6, ?7, 'active', ?5, ?8)"
  ).bind('FILL' + i, estate.id, A, (await one("SELECT id FROM users WHERE email = 'ada@visits.test'")).id, now(), now() + 86400, await wordHash(env, A, w), await wordKey(env, w)))));
  for (let i = 0; i < 6; i++) {
    const r = await bo.get(R + '/words/suggest?unit_id=' + u9);
    assert.equal(r.body.words.length, 3);
    for (const w of r.body.words) assert.ok(!held.includes(w), w + ' is held in the other estate');
  }
  const mine = await visit(bo, u9, { name: 'Bo guest' });
  assert.equal(mine.status, 201); assert.ok(!held.includes(mine.body.visit.word));
  assert.equal((await visit(bo, u9, { word: held[0] })).body.error.code, 'word_taken', 'typing a word that another estate holds is refused too');
  await bo.post(R + `/visits/${mine.body.visit.id}/cancel`, {});
  await env.DB.prepare("DELETE FROM visits WHERE id LIKE 'FILL%'").run();
});
await test('when every single word is taken, a visit still gets a free word: two suggested words run together', async () => {
  const bo = await on('bo@visits.test', 'Bo'); const u9 = (await one("SELECT unit_id FROM estate_residents WHERE identifier = 'bo@visits.test'")).unit_id;
  const { wordKey, wordHash } = await import('../src/lib/words.js');
  const uid = (await one("SELECT id FROM users WHERE email = 'ada@visits.test'")).id;
  await env.DB.batch(await Promise.all(SUGGESTED_WORDS.map(async (w, i) => env.DB.prepare(
    "INSERT OR IGNORE INTO visits (id, estate_id, unit_id, created_by, type, headcount, entry_mode, valid_from, valid_until, word_hash, status, created_at, word_key) VALUES (?1, ?2, ?3, ?4, 'guest', 1, 'single', ?5, ?6, ?7, 'active', ?5, ?8)"
  ).bind('ALL' + i, estate.id, A, uid, now(), now() + 86400, await wordHash(env, A, w), await wordKey(env, w)))));
  const sug = (await bo.get(R + '/words/suggest?unit_id=' + u9)).body.words;
  assert.equal(sug.length, 3);
  for (const w of sug) { assert.ok(!SUGGESTED_WORDS.includes(w), w + ' is a compound'); assert.ok(SUGGESTED_WORDS.some((x) => w.startsWith(x)) && w.length <= 14); }
  const v = await visit(bo, u9, { name: 'Compound' });
  assert.equal(v.status, 201); assert.ok(!SUGGESTED_WORDS.includes(v.body.visit.word));
  await bo.post(R + `/visits/${v.id ?? v.body.visit.id}/cancel`, {});
  await env.DB.prepare("DELETE FROM visits WHERE id LIKE 'ALL%'").run();
});
await test('across many visits in many houses no two ever share a word, and the database refuses a duplicate even if the code is wrong', async () => {
  const keys = (await all("SELECT word_key FROM visits WHERE word_key IS NOT NULL")).map((r) => r.word_key);
  assert.equal(new Set(keys).size, keys.length);
  const row = await one("SELECT word_key FROM visits WHERE word_key IS NOT NULL LIMIT 1");
  const dup = (regular) => env.DB.prepare("INSERT INTO visits (id, estate_id, unit_id, created_by, type, headcount, entry_mode, valid_from, word_hash, status, created_at, word_key, regular_id) VALUES (?1, ?2, ?3, ?4, 'guest', 1, 'single', 1, 'h', 'active', 1, ?5, ?6)").bind('DUP' + (regular ? 'R' : 'X'), estate.id, A, (await_uid), row.word_key, regular).run();
  const await_uid = (await one("SELECT id FROM users WHERE email = 'ada@visits.test'")).id;
  await assert.rejects(dup(null), /UNIQUE/);
  await dup('regular-1'); // a regular visitor keeps its own word: the one exception
  await env.DB.prepare("DELETE FROM visits WHERE id LIKE 'DUP%'").run();
});
await test('delivery lasts 12 hours by default; contractors need a company and working days, and only contractors give a plate', async () => {
  const d = (await visit(ada, A, { type: 'delivery', name: 'Parcel' })).body.visit;
  assert.ok(Math.abs(d.valid_until - d.valid_from - 12 * 3600) < 5, 'twelve hours');
  assert.equal(d.plate, undefined);
  assert.equal((await visit(ada, A, { type: 'guest', plate: 'ABC123' })).body.error.code, 'contractor_only');
  assert.equal((await visit(ada, A, { type: 'delivery', company: 'DHL' })).body.error.code, 'contractor_only');
  assert.equal((await visit(ada, A, { type: 'contractor', days: [0, 1] })).status, 400, 'company is needed');
  assert.equal((await visit(ada, A, { type: 'contractor', company: 'Acme Plumbing' })).body.error.code, 'invalid_days');
  assert.equal((await visit(ada, A, { type: 'contractor', company: 'Acme', days: [0], plate: '!!' })).body.error.code, 'invalid_plate');
  const c = await visit(ada, A, { type: 'contractor', company: 'Acme Plumbing', plate: 'abc-123 de', days: [0, 1, 2, 3, 4], hours_from: '08:00', hours_to: '17:00', name: 'Plumber' });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  assert.equal(c.body.visit.plate, 'ABC-123 DE'); assert.equal(c.body.visit.company, 'Acme Plumbing'); assert.deepEqual(c.body.visit.schedule, { days: [0, 1, 2, 3, 4], from: '08:00', to: '17:00' });
  await ada.post(R + `/visits/${c.body.visit.id}/cancel`, {}); await ada.post(R + `/visits/${d.id}/cancel`, {});
});
await test('headcount, entry mode and the window are checked on the server', async () => {
  const bad = async (extra, code) => { const r = await visit(ada, A, extra); assert.equal(r.status, 400, JSON.stringify(extra)); assert.equal(r.body.error.code, code, JSON.stringify(extra)); };
  await bad({ headcount: 0 }, 'invalid_headcount'); await bad({ headcount: 51 }, 'invalid_headcount'); await bad({ headcount: 'two' }, 'invalid_headcount');
  await bad({ entry_mode: 'forever' }, 'invalid_entry_mode'); await bad({ type: 'visitor' }, 'invalid_type');
  await bad({ from: now() + 3600, until: now() + 600 }, 'invalid_window');
  await bad({ until: now() + 40 * 86400 }, 'window_too_long');
  await bad({ from: now() + 100 * 86400, until: now() + 101 * 86400 }, 'start_too_far');
  await bad({ until: now() - 3600 }, 'invalid_window');
  await bad({ name: 'x'.repeat(100) }, 'invalid_name');
  const standing = await visit(ada, A, { entry_mode: 'standing', name: 'Housekeeper' });
  assert.equal(standing.status, 201); assert.equal(standing.body.visit.valid_until, null, 'standing access has no end');
  const re = await visit(ada, A, { entry_mode: 'reentry', name: 'Back and forth', until: now() + 3 * 3600, headcount: 3 });
  assert.equal(re.status, 201); assert.equal(re.body.visit.headcount, 3);
  await ada.post(R + `/visits/${standing.body.visit.id}/cancel`, {}); await ada.post(R + `/visits/${re.body.visit.id}/cancel`, {});
});

group('At the gate');
let ticket;
await test('the guard types the house and the word and is told valid, with display information only', async () => {
  const r = await check(guard, '12 palm close', '  ' + wordA.toUpperCase().replace(/(.{3})/, '$1 ') + ' ');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.result, 'valid');
  assert.deepEqual(r.body.visit, { type: 'guest', type_label: 'Guest', name: 'Mr Okafor', expected_headcount: 1, entry_mode: 'single' });
  assert.equal(r.body.house, '12 Palm Close');
  assert.ok(r.body.ticket); ticket = r.body.ticket;
  assert.ok(!JSON.stringify(r.body).toLowerCase().includes(wordA), 'the answer never contains the word');
});
await test('houses are picked from a list that says nothing about who lives there', async () => {
  const r = await guard.get(E + '/gate/houses?q=palm');
  assert.deepEqual(r.body.houses.map((h) => h.label), ['12 Palm Close']);
  assert.equal(Object.keys(r.body.houses[0]).sort().join(), 'id,label');
});
await test('a wrong word is "not valid" and counts a try; the right word for a different house does not work there', async () => {
  const r = await check(guard, 'Flat 3B', wordA);
  assert.equal(r.body.result, 'not_valid'); assert.equal(r.body.tries_left, WRONG_TRIES_BEFORE_LOCK - 1);
  assert.equal((await check(guard, 'No Such House', wordA)).body.error.code, 'house_not_found', 'a mistyped house is not a wrong word');
  assert.equal((await check(guard, 'Flat 3B', '')).status, 400);
});
await test('three wrong words lock the house\'s word checks, even for the right word; the resident and the manager are told', async () => {
  await check(guard, 'Flat 3B', 'zzzzzzzz'); const third = await check(guard, 'Flat 3B', 'yyyyyyyy');
  assert.equal(third.body.tries_left, 0);
  const locked = await check(guard, 'Flat 3B', 'anything');
  assert.equal(locked.body.result, 'locked'); assert.match(locked.body.message, /resident/);
  const mine = await visit(tola, T, { word: 'harborbeacon' });
  const still = await check(guard, 'Flat 3B', 'harborbeacon');
  assert.equal(still.body.result, 'locked', 'a locked house cannot be probed, not even with the right word');
  assert.ok((await inbox(tola)).some((n) => n.kind === 'gate.locked'));
  assert.ok((await inbox(mgr, 'console')).some((n) => n.kind === 'gate.locked' && /Flat 3B/.test(n.title)));
  assert.equal((await one("SELECT COUNT(*) AS n FROM gate_events WHERE kind = 'locked'")).n, 1, 'one lock event');
  await ada.get('/api/me'); void mine;
  // the lock ends with the window
  await env.DB.prepare("UPDATE gate_events SET at = at - 700 WHERE unit_id = ?1").bind(T).run();
  assert.equal((await check(guard, 'Flat 3B', 'harborbeacon')).body.result, 'valid');
});
await test('what a visitor said wrongly is never stored', async () => {
  const dump = JSON.stringify(await all('SELECT * FROM gate_events'));
  for (const w of ['zzzzzzzz', 'yyyyyyyy', 'anything']) assert.ok(!dump.includes(w));
});
await test('a word at the wrong time is "not valid at this time" and is not counted as a wrong try', async () => {
  const later = (await visit(ada, A, { name: 'Tomorrow', from: now() + 2 * 3600, until: now() + 5 * 3600 })).body.visit;
  const before = (await one("SELECT COUNT(*) AS n FROM gate_events WHERE kind = 'not_valid'")).n;
  const r = await check(guard, '12 Palm Close', later.word);
  assert.equal(r.body.result, 'not_valid'); assert.equal(r.body.why, 'time'); assert.equal(r.body.tries_left, undefined);
  assert.equal((await one("SELECT COUNT(*) AS n FROM gate_events WHERE kind = 'not_valid'")).n, before);
  await ada.post(R + `/visits/${later.id}/cancel`, {});
});
await test('a contractor is only valid on their working days and hours, and the guard sees the company and plate', async () => {
  const tzNow = new Date((now() + 3600) * 1000), day = (tzNow.getUTCDay() + 6) % 7; // Monday = 0, in Lagos time
  const today = (await visit(ada, A, { type: 'contractor', company: 'Acme', plate: 'LND 123', days: [day], name: 'Today plumber' })).body.visit;
  const other = (await visit(ada, A, { type: 'contractor', company: 'Acme', days: [(day + 3) % 7], name: 'Other day' })).body.visit;
  const ok = await check(guard, '12 Palm Close', today.word);
  assert.equal(ok.body.result, 'valid'); assert.equal(ok.body.visit.company, 'Acme'); assert.equal(ok.body.visit.plate, 'LND 123');
  const no = await check(guard, '12 Palm Close', other.word);
  assert.equal(no.body.result, 'not_valid'); assert.equal(no.body.why, 'time');
  await ada.post(R + `/visits/${today.id}/cancel`, {}); await ada.post(R + `/visits/${other.id}/cancel`, {});
});
await test('only security can use the gate: not a resident, not a manager, not another estate\'s guard', async () => {
  for (const who of [ada, mgr]) { assert.equal((await check(who, '12 Palm Close', wordA)).status, 404); assert.equal((await who.get(E + '/gate/houses?q=1')).status, 404); assert.equal((await who.get(E + '/gate/log')).status, 404); }
  const other = await on('guard@elsewhere.test', 'Other'); const e2 = (await other.post(R + '/estates', { name: 'Elsewhere' })).body.estate;
  await other.post(R + `/estates/${e2.id}/staff`, { contact: 'guard@elsewhere.test', role: 'security' });
  assert.equal((await other.post(E + '/gate/check', { house: '12 Palm Close', word: wordA })).status, 404);
});

group('Letting people in');
await test('the guard counts who arrived and lets them in; a single-entry word works once; the resident is told; the sealed word is erased', async () => {
  const r = await admit(guard, ticket, 1);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.arrived, 1);
  const v = await one('SELECT status, word_enc, used_at FROM visits WHERE id = ?1', guest.id);
  assert.equal(v.status, 'used'); assert.equal(v.word_enc, null); assert.ok(v.used_at);
  const n = (await inbox(ada)).find((x) => x.kind === 'visit.arrived');
  assert.ok(n); assert.match(n.title, /Mr Okafor arrived/); assert.match(n.body, /1 person · Guest/);
  assert.equal((await admit(guard, ticket, 1)).status, 409, 'the same word cannot let a second group in');
  assert.equal((await check(guard, '12 Palm Close', wordA)).body.result, 'not_valid', 'and it is no longer a word');
  const mine = (await ada.get(R + '/visits')).body.visits.find((x) => x.id === guest.id);
  assert.equal(mine.status, 'used'); assert.equal(mine.word, null); assert.equal(mine.entries, 1);
});
await test('a different headcount (more or fewer) is not let in until the guard says the resident confirmed it, and that is logged and told', async () => {
  for (const [expected, arrivedN] of [[2, 4], [3, 1]]) {
    const v = (await visit(ada, A, { name: 'Group ' + expected, headcount: expected })).body.visit;
    const t = (await check(guard, '12 Palm Close', v.word)).body.ticket;
    const no = await admit(guard, t, arrivedN);
    assert.equal(no.status, 409); assert.equal(no.body.error.code, 'headcount_differs'); assert.equal(no.body.error.expected, expected);
    assert.equal((await one('SELECT status FROM visits WHERE id = ?1', v.id)).status, 'active', 'nothing was used up');
    const yes = await admit(guard, t, arrivedN, { confirmed: 'called' });
    assert.equal(yes.status, 200);
    const ev = await one("SELECT expected, arrived, confirmed_by FROM gate_events WHERE visit_id = ?1 AND kind = 'entry'", v.id);
    assert.deepEqual({ ...ev }, { expected, arrived: arrivedN, confirmed_by: 'called' });
  }
  assert.ok((await inbox(ada)).some((n) => /phoned you about the number/.test(n.body)));
});
await test('re-entry and standing visits let people in again and again; cancelling stops them at once', async () => {
  const re = (await visit(ada, A, { entry_mode: 'reentry', name: 'Back and forth', until: now() + 7200 })).body.visit;
  const st = (await visit(ada, A, { entry_mode: 'standing', name: 'Housekeeper', headcount: 1 })).body.visit;
  for (const v of [re, st]) {
    const t = (await check(guard, '12 Palm Close', v.word)).body.ticket;
    assert.equal((await admit(guard, t, 1)).status, 200); assert.equal((await admit(guard, t, 1)).status, 200);
    assert.equal((await one('SELECT status FROM visits WHERE id = ?1', v.id)).status, 'active');
    assert.equal((await check(guard, '12 Palm Close', v.word)).body.result, 'valid', 'valid again');
  }
  await ada.post(R + `/visits/${st.id}/cancel`, {});
  assert.equal((await check(guard, '12 Palm Close', st.word)).body.result, 'not_valid');
  assert.equal((await ada.post(R + `/visits/${st.id}/cancel`, {})).status, 404, 'already over');
  assert.equal((await tola.post(R + `/visits/${re.id}/cancel`, {})).status, 404, 'only the maker can cancel');
  await ada.post(R + `/visits/${re.id}/cancel`, {});
});
await test('a dropped signal is safe: the same entry sent twice is recorded once', async () => {
  const v = (await visit(ada, A, { name: 'Retry', entry_mode: 'reentry', until: now() + 3600 })).body.visit;
  const t = (await check(guard, '12 Palm Close', v.word)).body.ticket;
  const a = await admit(guard, t, 1, { client_id: 'retry-aaaa-0001' }), b = await admit(guard, t, 1, { client_id: 'retry-aaaa-0001' });
  assert.equal(a.status, 200); assert.equal(b.status, 200); assert.equal(b.body.already_recorded, true);
  assert.equal((await one("SELECT COUNT(*) AS n FROM gate_events WHERE visit_id = ?1 AND kind = 'entry'", v.id)).n, 1);
  assert.equal((await admit(guard, t, 1, { client_id: 'no' })).status, 400);
  await ada.post(R + `/visits/${v.id}/cancel`, {});
});
await test('two guards checking the same single-entry word at the same moment let exactly one group in', async () => {
  const v = (await visit(ada, A, { name: 'Race' })).body.visit;
  const t1 = (await check(guard, '12 Palm Close', v.word)).body.ticket, t2 = (await check(guard2, '12 Palm Close', v.word)).body.ticket;
  const rs = await Promise.all([admit(guard, t1, 1, { client_id: 'race-aaaa-0001' }), admit(guard2, t2, 1, { client_id: 'race-bbbb-0002' })]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await one("SELECT COUNT(*) AS n FROM gate_events WHERE visit_id = ?1 AND kind = 'entry'", v.id)).n, 1);
});
await test('letting someone in needs a ticket from a real check: forged, other guard\'s, expired or someone else\'s estate all fail', async () => {
  const v = (await visit(ada, A, { name: 'Gate pass' })).body.visit;
  const t = (await check(guard, '12 Palm Close', v.word)).body.ticket;
  assert.equal((await admit(guard, 'forged.ticket', 1)).body.error.code, 'ticket_expired');
  assert.equal((await admit(guard, t.slice(0, -2) + 'xx', 1)).body.error.code, 'ticket_expired');
  assert.equal((await admit(guard2, t, 1)).body.error.code, 'ticket_expired', 'it is the checking guard\'s');
  assert.equal((await admit(guard, undefined, 1)).status, 400);
  assert.equal((await admit(guard, t, 0)).status, 400);
  const refuse = await guard.post(E + '/gate/refuse', { ticket: t });
  assert.equal(refuse.status, 200);
  assert.equal((await one("SELECT COUNT(*) AS n FROM gate_events WHERE kind = 'refused'")).n, 1);
  await ada.post(R + `/visits/${v.id}/cancel`, {});
});
await test('muting the topic stops the arrival notice, and the topic is listed', async () => {
  const prefs = (await ada.get('/api/me/notifications/prefs')).body.topics;
  assert.ok(prefs.some((t) => t.topic === 'residence'));
  assert.equal((await ada.put('/api/me/notifications/prefs', { topic: 'residence', in_app: false })).status, 200);
  const v = (await visit(ada, A, { name: 'Muted guest' })).body.visit;
  const t = (await check(guard, '12 Palm Close', v.word)).body.ticket;
  await admit(guard, t, 1);
  assert.ok(!(await inbox(ada)).some((n) => /Muted guest/.test(n.title)));
  await ada.put('/api/me/notifications/prefs', { topic: 'residence', in_app: true });
});

group('Failed tries alert the manager');
await test('many wrong words across the estate tell the manager, once', async () => {
  const fresh = await on('mgr2@visits.test', 'Mgr Two');
  const e = (await fresh.post(R + '/estates', { name: 'Alert Estate' })).body.estate;
  await fresh.post(R + `/estates/${e.id}/residents/import`, { text: ['a@al.test, 1', 'b@al.test, 2', 'c@al.test, 3'].join('\n') });
  await fresh.post(R + `/estates/${e.id}/staff`, { contact: 'g@al.test', role: 'security' });
  const g = await on('g@al.test', 'G');
  for (const house of ['1', '1', '2', '2', '3', '3']) await g.post(R + `/estates/${e.id}/gate/check`, { house, word: 'wrongword' });
  const alerts = (await inbox(fresh, 'console')).filter((n) => n.kind === 'gate.failures');
  assert.equal(alerts.length, 1);
  await g.post(R + `/estates/${e.id}/gate/check`, { house: '3', word: 'wrongagain' });
  assert.equal((await inbox(fresh, 'console')).filter((n) => n.kind === 'gate.failures').length, 1, 'not repeated straight away');
});

group('The record');
await test('the guard sees the last day without names of guards; the manager sees everything, and nobody sees a word', async () => {
  const g = (await guard.get(E + '/gate/log')).body.log;
  assert.ok(g.some((r) => r.kind === 'entry' && r.name === 'Mr Okafor' && r.house === '12 Palm Close'));
  assert.ok(g.every((r) => r.guard === undefined));
  const m = (await mgr.get(E + '/log?days=7')).body.log;
  assert.ok(m.some((r) => r.kind === 'entry' && r.guard === 'Gate Guard'));
  assert.ok(m.some((r) => r.kind === 'not_valid')); assert.ok(m.some((r) => r.kind === 'locked')); assert.ok(m.some((r) => r.kind === 'refused'));
  assert.ok(m.some((r) => r.confirmed_by === 'called'));
  assert.equal((await ada.get(E + '/log')).status, 404); assert.equal((await guard.get(E + '/log')).status, 404);
});
await test('no response to a guard or a manager ever contains a word that is, or was, in use', async () => {
  const words = [...issued];
  assert.ok(words.length > 8);
  const dump = JSON.stringify([(await guard.get(E + '/gate/log')).body, (await mgr.get(E + '/log?days=30')).body, (await guard.get(E + '/gate/houses?q=')).body, (await mgr.get(E + '/units')).body, (await mgr.get(E + '/residents')).body, (await mgr.get(E)).body]) + (await mgr.get(E + '/log.csv')).body;
  for (const w of words) assert.ok(!dump.toLowerCase().includes(w), 'leaked ' + w);
});
await test('the log downloads as a CSV that cannot run formulas', async () => {
  await ada.post(R + '/visits', { unit_id: A, type: 'guest', name: '=HYPERLINK("http://x")' }).then(async (r) => { const t = (await check(guard, '12 Palm Close', r.body.visit.word)).body.ticket; await admit(guard, t, 1); });
  const r = await mgr.get(E + '/log.csv?days=30');
  assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/csv/);
  assert.match(r.body, /^Time \(UTC\),What,House,Visitor,Type,Expected,Arrived,Confirmed by,Guard/);
  assert.ok(r.body.includes(`"'=HYPERLINK(""http://x"")"`) || r.body.includes("'=HYPERLINK"), 'formula neutralised');
  assert.equal((await ada.get(E + '/log.csv')).status, 404);
});

group('Housekeeping');
await test('an expired visit gives its word back and loses its sealed copy; old visits and log entries are erased by the daily clean-up', async () => {
  const v = (await visit(ada, A, { name: 'Soon over', word: 'kingdoms' })).body.visit;
  await env.DB.prepare('UPDATE visits SET valid_until = ?2, valid_from = ?3 WHERE id = ?1').bind(v.id, now() - 10, now() - 3600).run();
  assert.equal((await check(guard, '12 Palm Close', 'kingdoms')).body.result, 'not_valid');
  const row = await one('SELECT status, word_enc FROM visits WHERE id = ?1', v.id);
  assert.equal(row.status, 'ended'); assert.equal(row.word_enc, null);
  assert.equal((await visit(ada, A, { word: 'kingdoms' })).body.error.code, 'word_taken', 'an ended visit\'s word cools down before it can be given out again');
  await env.DB.prepare("UPDATE visits SET ended_at = ?1 WHERE id = ?2").bind(now() - 91 * 86400, v.id).run();
  await releaseWords(env);
  assert.equal((await visit(ada, A, { word: 'kingdoms' })).status, 201, 'free again after the cooldown');
  await env.DB.prepare('UPDATE gate_events SET at = ?1 WHERE id = (SELECT id FROM gate_events ORDER BY at LIMIT 1)').bind(now() - 181 * 86400).run();
  const logBefore = (await one('SELECT COUNT(*) AS n FROM gate_events')).n;
  await purge(env);
  assert.equal(await one('SELECT id FROM visits WHERE id = ?1', v.id), null, 'finished visits are erased after 90 days');
  assert.equal((await one('SELECT COUNT(*) AS n FROM gate_events')).n, logBefore - 1, 'log entries after 180 days');
  assert.ok((await one("SELECT COUNT(*) AS n FROM visits WHERE status = 'active'")).n > 0, 'live visits stay');
});
await test('a resident who is removed, or deletes their account, cannot keep letting people in', async () => {
  const w = (await visit(tola, T, { name: 'Tola guest', entry_mode: 'standing' })).body.visit;
  assert.equal((await check(guard, 'Flat 3B', w.word)).body.result, 'valid');
  const row = (await mgr.get(E + '/residents?q=tola@visits')).body.residents[0];
  assert.equal((await mgr.post(E + `/residents/${row.id}/remove`, {})).status, 200);
  assert.equal((await check(guard, 'Flat 3B', w.word)).body.result, 'not_valid');
  const leaver = await on('leaver@visits.test', 'Leaver');
  await mgr.post(E + '/residents', { contact: 'leaver@visits.test', house: '1', name: 'Leaver' }); await leaver.get(R + '/me');
  const lv = (await visit(leaver, units['1'], { name: 'Leaver guest' })).body.visit;
  assert.equal((await leaver.del('/api/me', { body: { confirm: 'DELETE' } })).status, 200);
  const after = await one('SELECT status, word_enc FROM visits WHERE id = ?1', lv.id);
  assert.equal(after.status, 'cancelled'); assert.equal(after.word_enc, null);
});
await test('limits: checks per minute for a guard, and visits per hour for a resident', async () => {
  const gid = (await one("SELECT id FROM users WHERE email = 'guard2@visits.test'")).id;
  await env.DB.batch(Array.from({ length: 90 }, () => env.DB.prepare('INSERT INTO rate_events (bucket, at) VALUES (?1, ?2)').bind('res:gate:' + gid, now())));
  assert.equal((await check(guard2, '12 Palm Close', 'anything')).status, 429);
  const aid = (await one("SELECT id FROM users WHERE email = 'ada@visits.test'")).id;
  await env.DB.batch(Array.from({ length: 60 }, () => env.DB.prepare('INSERT INTO rate_events (bucket, at) VALUES (?1, ?2)').bind('res:visit:' + aid, now())));
  assert.equal((await visit(ada, A)).status, 429);
});

group('Kept apart from Tap In and Office');
await test('visit and gate routes answer only on the Residence host when the hosts are set up', async () => {
  const sep = makeEnv({ MAIN_HOST: 'www.v.test', OFFICE_HOST: 'office.v.test', RESIDENCE_HOST: 'residence.v.test' });
  const c = await signIn(sep, 'x@v.test', freshIp(), 'X', 'www.v.test');
  for (const [m, p] of [['get', '/api/residence/visits'], ['get', '/api/residence/words/suggest?unit_id=1'], ['post', '/api/residence/visits'], ['post', '/api/residence/estates/abc/gate/check'], ['get', '/api/residence/estates/abc/log']]) {
    const r = await c[m](p, m === 'post' ? {} : undefined);
    assert.equal(r.status, 404, p); assert.equal(r.body.error.code, 'use_residence_app', p);
  }
});

group('The migration');
await test('migration 0025 keeps every existing notification and widens the topics', () => {
  const dir = join(fileURLToPath(new URL('..', import.meta.url)), 'migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const db = new DatabaseSync(':memory:');
  for (const f of files.filter((x) => x < '0025')) db.exec(readFileSync(join(dir, f), 'utf8'));
  db.exec("INSERT INTO users (id, email, created_at) VALUES ('u1', 'a@b.co', 1)");
  db.exec("INSERT INTO notifications (id, user_id, area, topic, kind, title, created_at, read_at) VALUES ('n1', 'u1', 'app', 'checkin', 'k', 'Hello', 5, 6), ('n2', 'u1', 'console', 'business', 'k', 'World', 7, NULL)");
  db.exec(readFileSync(join(dir, '0025_visits.sql'), 'utf8'));
  const rows = db.prepare('SELECT id, topic, title, created_at, read_at FROM notifications ORDER BY id').all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ id: 'n1', topic: 'checkin', title: 'Hello', created_at: 5, read_at: 6 }, { id: 'n2', topic: 'business', title: 'World', created_at: 7, read_at: null }]);
  db.exec("INSERT INTO notifications (id, user_id, area, topic, kind, title, created_at) VALUES ('n3', 'u1', 'app', 'residence', 'k', 'New', 8)");
  assert.throws(() => db.exec("INSERT INTO notifications (id, user_id, area, topic, kind, title, created_at) VALUES ('n4', 'u1', 'app', 'nonsense', 'k', 'Bad', 9)"));
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'idx_notifications_user'").get(), 'its indexes are back');
});

// Words these tests type by hand must never be ones the app can suggest, or a random suggestion earlier in the run can take them and the test fails now and then.
await test('the words typed by hand in these tests are not on the suggested list', async () => {
  const { SUGGESTED_WORDS } = await import('../src/lib/words.js');
  const src = (await import('node:fs')).readFileSync(new URL(import.meta.url), 'utf8');
  for (const w of ['quillfeather', 'marzipanlake', 'harborbeacon', 'kingdoms']) { assert.ok(src.includes(w), w); assert.ok(!SUGGESTED_WORDS.includes(w), w + ' is a suggested word'); }
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

// The compact house picker's data and the rotating invite messages. Run with: node test/residence-picker.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join as pjoin } from 'node:path';
import { makeEnv, signIn } from './harness.mjs';
import { INVITE_MESSAGES, inviteMessage } from '../public/residence/invite-messages.js';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 5).join('\n       ')); } }
const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (p) => readFileSync(pjoin(root, p), 'utf8');
const env = makeEnv();
const R = '/api/residence';
const mgr = await signIn(env, 'mgr@picker.test', '10.92.0.1', 'Pat Manager');
const estate = (await mgr.post(R + '/estates', { name: 'Tall Towers', city: 'Lagos' })).body.estate;
const E = R + '/estates/' + estate.id;
const labels = []; for (let b of ['A', 'B']) for (let n = 1; n <= 60; n++) labels.push(`Flat ${b}${n}`);
await mgr.post(E + '/units', { labels });
const guard = await signIn(env, 'guard@picker.test', '10.92.0.2', 'Gate Guard');
await mgr.post(E + '/staff', { contact: 'guard@picker.test', name: 'Gate Guard', role: 'security' });
const token = (await mgr.get(E + '/join')).body.token;

console.log('\nThe house list');
await test('with nothing typed the whole list comes back in natural order, with its size', async () => {
  const r = await guard.get(E + '/gate/houses?q=');
  assert.equal(r.body.total, 120); assert.equal(r.body.houses.length, 120);
  assert.deepEqual(r.body.houses.slice(0, 3).map((x) => x.label), ['Flat A1', 'Flat A2', 'Flat A3']);
  assert.equal(r.body.houses[9].label, 'Flat A10', 'A10 comes after A9, not after A1');
});
await test('typing narrows it, best matches first, and never more than fifty', async () => {
  const r = await guard.get(E + '/gate/houses?q=' + encodeURIComponent('flat a1'));
  assert.equal(r.body.houses[0].label, 'Flat A1'); assert.ok(r.body.houses.length <= 50);
  const exact = await guard.get(E + '/gate/houses?q=' + encodeURIComponent('Flat B7'));
  assert.equal(exact.body.houses[0].label, 'Flat B7');
});
await test('residents joining from the link see the same houses', async () => {
  const ben = await signIn(env, 'ben@picker.test', '10.92.0.3', 'Ben');
  const r = await ben.post(R + '/join/houses', { token, q: '' });
  assert.equal(r.status, 200); assert.equal(r.body.total, 120); assert.equal(Object.keys(r.body.houses[0]).sort().join(), 'id,label');
});
await test('a stranger or a wrong link still gets nothing', async () => {
  const ben = await signIn(env, 'ben2@picker.test', '10.92.0.4', 'Ben');
  assert.notEqual((await ben.post(R + '/join/houses', { token: 'x'.repeat(22), q: '' })).status, 200);
});

console.log('\nThe messages');
await test('there are three, each friendly, each carrying the estate and the link', () => {
  assert.equal(INVITE_MESSAGES.length, 3);
  INVITE_MESSAGES.forEach((_, i) => { const t = inviteMessage({ estate: 'Palm Court', link: 'https://x.test/j#abc' }, i); assert.ok(t.includes('Palm Court') && t.includes('https://x.test/j#abc')); assert.ok(!/Hello! Please register/.test(t)); });
});
await test('the first is the wording the manager chose, and all three differ', () => {
  assert.equal(inviteMessage({ estate: 'Palm Court', link: 'L' }, 0), "Hey! 👋 Palm Court now has Tap In Residence. Your visitors just say one word at the gate and they're in. Visit the link to join the estate: L");
  assert.equal(new Set([0, 1, 2].map((i) => inviteMessage({ estate: 'E', link: 'L' }, i))).size, 3);
});
await test('an index outside the list wraps round rather than failing', () => { assert.equal(inviteMessage({ estate: 'E', link: 'L' }, 4), inviteMessage({ estate: 'E', link: 'L' }, 1)); assert.equal(inviteMessage({ estate: 'E', link: 'L' }, -1), inviteMessage({ estate: 'E', link: 'L' }, 2)); });

console.log('\nThe screens');
await test('join, gate and manager screens use the picker and the rotation', () => {
  assert.match(read('worker/public/residence/join.js'), /housePicker/);
  assert.match(read('worker/public/security/security.js'), /housePicker/);
  const m = read('worker/public/manager/manager.js');
  for (const w of ['inviteMessage', 'Different message', 'Copy message', 'advance']) assert.ok(m.includes(w), w);
  assert.match(m, /import \{[^}]*\bcopy\b[^}]*\} from '\/js\/dom\.js'/, 'copy is imported');
  const css = read('worker/public/residence/residence.css'); assert.match(css, /\.picker-list\{[^}]*max-height/);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

// Strict number parsing for prices and quantities, sold-out status codes, and that every logo the pages and Worker name is deployed.
// Run with: node test/strict-input.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeEnv, signIn } from './harness.mjs';
import { strictInt } from '../src/lib/util.js';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

group('strictInt');
await test('accepts whole numbers and digit strings only', () => {
  for (const [v, want] of [[5, 5], ['5', 5], [' 5 ', 5], [0, 0], ['007', 7]]) assert.equal(strictInt(v), want, String(v));
  for (const v of ['12abc', '1e3', 10.5, '10.5', true, [5], null, undefined, {}, '', '-3', NaN, Infinity, '9'.repeat(30)]) assert.ok(Number.isNaN(strictInt(v)), String(v));
});

const env = makeEnv({ TICKET_CHECKOUT: 'mock', PLATFORM_COMMISSION_BPS: '500', PLATFORM_FLAT_KOBO: '0' });
let ipN = 1;
const ip = () => '10.210.0.' + ipN++;
const org = await signIn(env, 'org@strict.test', ip(), 'Org');
const mk = (t) => org.post('/api/events', { name: 'Strict Fest', zones: ['G'], tiers: [{ name: 'T', zones: ['G'], ...t }] });

group('Ticket prices');
await test('a price that is not a whole number of kobo is refused, not rounded or cut short', async () => {
  for (const price of ['12abc', 10.9, '1e3', [5], true]) {
    const r = await mk({ price_kobo: price });
    assert.equal(r.status, 400, JSON.stringify(price));
    assert.equal(r.body.error.code, 'invalid_price');
  }
});
await test('whole prices still work, as numbers or digit strings', async () => {
  assert.equal((await mk({ price_kobo: 2500 })).body.tiers[0].price_kobo, 2500);
  assert.equal((await mk({ price_kobo: '2500' })).body.tiers[0].price_kobo, 2500);
  assert.equal((await mk({})).body.tiers[0].price_kobo, 0);
});
await test('changing a price, or adding a ticket type, is just as strict', async () => {
  const e = (await mk({ price_kobo: 5000 })).body;
  for (const price of ['12abc', 10.9, '1e3']) {
    assert.equal((await org.patch(`/api/events/${e.event.id}/tiers/${e.tiers[0].id}`, { price_kobo: price })).status, 400, 'patch ' + price);
    assert.equal((await org.post(`/api/events/${e.event.id}/tiers`, { name: 'Extra', zone_ids: [e.zones[0].id], price_kobo: price })).status, 400, 'add ' + price);
  }
  const ok = await org.patch(`/api/events/${e.event.id}/tiers/${e.tiers[0].id}`, { price_kobo: 7500 });
  assert.equal(ok.status, 200);
  assert.equal((await org.get(`/api/events/${e.event.id}`)).body.tiers[0].price_kobo, 7500);
});

group('Quantity');
const free = (await org.post('/api/events', { name: 'Free Fest', zones: ['G'], tiers: [{ name: 'Free', zones: ['G'], capacity: 3, max_per_buyer: 5 }], listed: true })).body;
const paid = (await mk({ price_kobo: 100000, max_per_buyer: 5 })).body;
await test('a free ticket quantity must be a whole number', async () => {
  const b = await signIn(env, 'q1@strict.test', ip(), 'Q One');
  for (const qty of [1.5, '2x', '1e1', 0, -1, null, true]) {
    const r = await b.post(`/api/public/events/${free.event.id}/buy`, { tier_id: free.tiers[0].id, qty });
    assert.equal(r.status, 400, JSON.stringify(qty));
    assert.equal(r.body.error.code, 'invalid_qty');
  }
  assert.equal((await org.get(`/api/events/${free.event.id}`)).body.tiers[0].issued, 0, 'nothing was issued');
  assert.equal((await b.post(`/api/public/events/${free.event.id}/buy`, { tier_id: free.tiers[0].id, qty: '2' })).status, 201);
});
await test('a paid checkout quantity must be a whole number', async () => {
  const b = await signIn(env, 'q2@strict.test', ip(), 'Q Two');
  for (const qty of [1.5, '2x', '1e1']) {
    const r = await b.post(`/api/public/events/${paid.event.id}/checkout`, { tier_id: paid.tiers[0].id, qty });
    assert.equal(r.status, 400, JSON.stringify(qty));
    assert.equal(r.body.error.code, 'invalid_qty');
  }
});

group('Sold out');
await test('sold out answers 409 whether the tier or the whole event is full', async () => {
  const b = await signIn(env, 'q3@strict.test', ip(), 'Q Three');
  assert.equal((await b.post(`/api/public/events/${free.event.id}/buy`, { tier_id: free.tiers[0].id, qty: 5 })).status, 409, 'tier full');
  const r = await b.post(`/api/public/events/${free.event.id}/buy`, { tier_id: free.tiers[0].id, qty: 1_000_000_000 });
  assert.equal(r.status, 409, 'event cap');
  assert.equal(r.body.error.code, 'sold_out');
});

group('Logos');
await test('every /logo/ file named by a page or by the Worker is in worker/public/logo', () => {
  const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? (f === 'node_modules' ? [] : walk(p)) : [p]; });
  const sources = [...walk(join(root, 'public')), ...walk(join(root, 'src'))].filter((f) => /\.(html|js|css|webmanifest)$/.test(f));
  const missing = new Set();
  for (const f of sources) for (const m of readFileSync(f, 'utf8').matchAll(/\/logo\/[A-Za-z0-9_.-]+\.(?:svg|png)/g)) if (!existsSync(join(root, 'public', m[0]))) missing.add(m[0] + ' (' + f.replace(root, '') + ')');
  assert.deepEqual([...missing], []);
});
await test('the Residence icon and wordmark are deployed', () => {
  for (const f of ['tap-in-residence-app-icon.svg', 'tap-in-residence-wordmark.svg']) assert.ok(existsSync(join(root, 'public/logo', f)), f);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);

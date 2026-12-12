// Event cover pictures. Run with: node test/covers.mjs
import assert from 'node:assert/strict';
import { client, makeEnv, signIn } from './harness.mjs';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);

// A tiny structurally valid JPEG (headers only is all the server inspects).
function jpeg({ w = 800, h = 1000, exif = false, padding = 0 } = {}) {
  const b = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  if (exif) b.push(0xff, 0xe1, 0, 10, 0x45, 0x78, 0x69, 0x66, 0, 0, 1, 2);
  b.push(0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0);
  b.push(0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0);
  for (let i = 0; i < padding; i++) b.push(i & 127);
  b.push(0xff, 0xd9);
  return Buffer.from(b).toString('base64');
}
const dataUrl = (b64) => 'data:image/jpeg;base64,' + b64;

const env = makeEnv();
const org = await signIn(env, 'boss@cover.test', '10.60.0.1', 'Pat Boss');
const other = await signIn(env, 'other@cover.test', '10.60.0.2', 'Ola Other');
const anon = client(env, '10.60.0.9');
const mk = async (extra = {}) => (await org.post('/api/events', { name: 'Cover Fest', zones: ['Gate'], tiers: [{ name: 'GA', zones: ['Gate'] }], listed: true, ...extra })).body;
const ev = await mk();
const id = ev.event.id;

group('Setting a cover picture');
await test('the organiser sets a cover; the public list points to it and it can be fetched', async () => {
  assert.equal((await anon.get('/api/public/events')).body.events.find((e) => e.id === id).cover, null);
  assert.equal((await org.get('/api/events/' + id)).body.event.has_cover, false);
  const put = await org.put(`/api/events/${id}/cover`, { image: dataUrl(jpeg()) });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const listed = (await anon.get('/api/public/events')).body.events.find((e) => e.id === id);
  assert.match(listed.cover, new RegExp('^/api/public/events/' + id + '/cover\\?v=\\d+$'));
  assert.equal((await org.get('/api/events/' + id)).body.event.has_cover, true);
  const img = await anon.get(`/api/public/events/${id}/cover`);
  assert.equal(img.status, 200); assert.equal(img.headers.get('content-type'), 'image/jpeg'); assert.ok(img.headers.get('etag'));
});
await test('only the owner can change it', async () => {
  assert.equal((await other.put(`/api/events/${id}/cover`, { image: jpeg() })).status, 404);
  assert.equal((await other.del(`/api/events/${id}/cover`)).status, 404);
  assert.equal((await anon.put(`/api/events/${id}/cover`, { image: jpeg() })).status, 401);
});
await test('bad pictures are refused: hidden data, too small, too big, not a JPEG', async () => {
  assert.equal((await org.put(`/api/events/${id}/cover`, { image: jpeg({ exif: true }) })).status, 400);
  assert.equal((await org.put(`/api/events/${id}/cover`, { image: jpeg({ w: 100, h: 100 }) })).status, 400);
  assert.equal((await org.put(`/api/events/${id}/cover`, { image: jpeg({ padding: 260_000 }) })).status, 400);
  assert.equal((await org.put(`/api/events/${id}/cover`, { image: 'hello' })).status, 400);
});
await test('a private (unlisted) event shows no cover to the public', async () => {
  const priv = await mk({ listed: false, name: 'Private Do' });
  assert.equal((await org.put(`/api/events/${priv.event.id}/cover`, { image: jpeg() })).status, 200);
  assert.equal((await anon.get(`/api/public/events/${priv.event.id}/cover`)).status, 404);
});
await test('an office has no cover picture', async () => {
  const off = await mk({ kind: 'workplace', name: 'Acme HQ' });
  assert.equal((await org.put(`/api/events/${off.event.id}/cover`, { image: jpeg() })).status, 400);
});
await test('removing it clears it', async () => {
  assert.equal((await org.del(`/api/events/${id}/cover`)).status, 200);
  assert.equal((await anon.get(`/api/public/events/${id}/cover`)).status, 404);
  assert.equal((await anon.get('/api/public/events')).body.events.find((e) => e.id === id).cover, null);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

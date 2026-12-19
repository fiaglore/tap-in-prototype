// The Android app downloads: served from our own address, fetched from GitHub behind the scenes. Run with: node test/apk.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import worker from '../src/index.js';
import { makeEnv } from './harness.mjs';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 3).join('\n       ')); } }
const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

const realFetch = globalThis.fetch;
let asked = [];
function stub(fn) { globalThis.fetch = async (url, init) => { asked.push(String(url)); return fn(String(url), init); }; }
const bytes = () => new Response(new Uint8Array([80, 75, 3, 4, 1, 2, 3]), { status: 200, headers: { 'content-length': '7' } });
const get = (host, path, extra = {}) => worker.fetch(new Request(`https://${host}${path}`, extra), makeEnv({ ASSETS: { fetch: async (r) => (new URL(r.url).pathname.startsWith('/download/') ? new Response('kept copy', { status: 200 }) : new Response('asset') ) } }), { waitUntil() {} });

await test('each app is served from our own address, fetched from its GitHub "latest" release', async () => {
  const want = { 'tap-in.apk': 'events-latest/tap-in-events.apk', 'tap-in-events.apk': 'events-latest/tap-in-events.apk', 'tap-in-office.apk': 'office-latest/tap-in-office.apk', 'tap-in-residence.apk': 'residence-latest/tap-in-residence.apk', 'tap-in-support.apk': 'support-latest/tap-in-support.apk' };
  for (const [name, rel] of Object.entries(want)) {
    asked = []; stub(() => bytes());
    const r = await get('tap-in.world', '/download/' + name);
    assert.equal(r.status, 200, name);
    assert.equal(r.headers.get('content-type'), 'application/vnd.android.package-archive');
    assert.match(r.headers.get('content-disposition'), new RegExp('attachment; filename="' + name.replace('.', '\\.') + '"'));
    assert.equal(r.headers.get('content-length'), '7');
    assert.equal(asked[0], 'https://github.com/fiaglore/tap-in-prototype/releases/download/' + rel);
    assert.equal((await r.arrayBuffer()).byteLength, 7);
    assert.ok(!r.url || !/github/.test(r.headers.get('location') || ''), 'no redirect to GitHub');
  }
});
await test('it works on every host, and HEAD answers without a body', async () => {
  stub(() => bytes());
  for (const host of ['office.tap-in.world', 'residence.tap-in.world', 'www.tap-in.world']) assert.equal((await get(host, '/download/tap-in-office.apk')).status, 200, host);
  const h = await get('tap-in.world', '/download/tap-in-office.apk', { method: 'HEAD' });
  assert.equal(h.status, 200); assert.equal((await h.arrayBuffer()).byteLength, 0);
});
await test('if GitHub cannot be reached, the copy kept with the site is served; with none, a clear 503', async () => {
  stub(() => new Response('nope', { status: 502 }));
  assert.equal(await (await get('tap-in.world', '/download/tap-in-office.apk')).text(), 'kept copy');
  stub(() => { throw new Error('network'); });
  assert.equal(await (await get('tap-in.world', '/download/tap-in.apk')).text(), 'kept copy');
  const env = makeEnv({ ASSETS: { fetch: async () => new Response('missing', { status: 404 }) } });
  const r = await worker.fetch(new Request('https://tap-in.world/download/tap-in-support.apk'), env, { waitUntil() {} });
  assert.equal(r.status, 503); assert.equal(r.headers.get('retry-after'), '120');
});
await test('only the known app files are served this way, and nothing else changes method rules', async () => {
  asked = []; stub(() => bytes());
  const odd = await get('tap-in.world', '/download/other.apk');
  assert.equal(await odd.text(), 'kept copy', 'answered by the site files'); assert.equal(asked.length, 0, 'an unknown file name never reaches GitHub');
  const post = await get('tap-in.world', '/download/tap-in.apk', { method: 'POST' });
  assert.equal(post.status, 405);
});
await test('the download buttons use our own address, not GitHub', () => {
  assert.ok(read('worker/public/residence/index.html').includes('href="/download/tap-in-residence.apk"'));
  assert.ok(read('worker/public/admin/admin.js').includes("const APK = '/download/tap-in-support.apk'"));
  assert.ok(read('worker/public/office/index.html').includes('/download/tap-in-office.apk') && read('worker/public/index.html').includes('/download/tap-in.apk'));
  for (const f of ['worker/public/residence/index.html', 'worker/public/admin/admin.js', 'worker/public/office/index.html', 'worker/public/index.html']) assert.ok(!/github\.com/.test(read(f)), f + ' shows no GitHub address');
  assert.ok(read('worker/wrangler.jsonc').includes('"/download/*"'), 'the Worker must see /download first');
});
globalThis.fetch = realFetch;
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

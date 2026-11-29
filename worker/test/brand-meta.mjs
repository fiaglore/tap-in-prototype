// Link previews: a link on the Business or Residence hostname previews in that product's own colours and name, not Tap In's plum.
// Run with: node test/brand-meta.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../src/index.js';
import { makeEnv } from './harness.mjs';

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}
const group = (t) => console.log('\n' + t);

const pub = join(fileURLToPath(new URL('..', import.meta.url)), 'public');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const assets = { fetch: async (request) => {
  let p = decodeURIComponent(new URL(request.url).pathname); let f = normalize(join(pub, p));
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!existsSync(f)) return new Response('nf', { status: 404 });
  return new Response(readFileSync(f), { headers: { 'content-type': types[extname(f)] || 'application/octet-stream' } });
} };
const MAIN = 'www.tapin.test', BIZ = 'business.tapin.test', RES = 'residence.tapin.test';
const env = makeEnv({ MAIN_HOST: MAIN, BUSINESS_HOST: BIZ, RESIDENCE_HOST: RES, ASSETS: assets });
const get = (host, path, method = 'GET') => worker.fetch(new Request(`https://${host}${path}`, { method }), env, { waitUntil() {} });
const meta = (html, key) => (new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`, 'i').exec(html) || [])[1];
const link = (html, rel) => (new RegExp(`<link rel="${rel}" href="([^"]*)"`, 'i').exec(html) || [])[1];
const count = (html, s) => html.split(s).length - 1;

group('Business');
await test('a shared page on the Business host previews as Tap In for Business', async () => {
  const html = await (await get(BIZ, '/signin/')).text();
  assert.equal(meta(html, 'og:image'), `https://${BIZ}/business/og.png`);
  assert.equal(meta(html, 'og:site_name'), 'Tap In for Business');
  assert.match(meta(html, 'og:image:alt'), /^Tap In for Business/);
  assert.equal(meta(html, 'og:url'), `https://${BIZ}/signin/`);
  assert.equal(meta(html, 'theme-color'), '#071E47');
  assert.equal(link(html, 'apple-touch-icon'), '/business/icons/apple-touch-icon.png');
  assert.equal(link(html, 'manifest'), '/business/site.webmanifest');
  assert.ok(!html.includes('https://www.tap-in.world/og.png'), 'no plum picture is left');
  assert.equal(count(html, 'property="og:image"'), 1, 'one picture tag, not two');
  assert.equal(count(html, '</head>'), 1);
});
await test('the visitor invitation page (a link people share) also previews as Business', async () => {
  const html = await (await get(BIZ, '/i/')).text();
  assert.equal(meta(html, 'og:image'), `https://${BIZ}/business/og.png`);
  assert.equal(meta(html, 'og:site_name'), 'Tap In for Business');
  assert.equal(link(html, 'apple-touch-icon'), '/business/icons/apple-touch-icon.png');
});
await test('a page with no preview tags at all gets them (the scanner, check-in)', async () => {
  for (const path of ['/gate/', '/checkin/', '/start/']) {
    const html = await (await get(BIZ, path)).text();
    assert.equal(meta(html, 'og:image'), `https://${BIZ}/business/og.png`, path);
    assert.equal(meta(html, 'og:image:width'), '1200'); assert.equal(meta(html, 'og:image:height'), '630');
    assert.equal(count(html, 'property="og:image"'), 1, path);
  }
});
await test('the Business landing page, served at the root, previews as Business', async () => {
  const html = await (await get(BIZ, '/')).text();
  assert.equal(meta(html, 'og:image'), `https://${BIZ}/business/og.png`);
  assert.equal(meta(html, 'og:title'), 'Tap In for Business');
});

group('Residence');
await test('a shared page on the Residence host previews as Tap In Residence', async () => {
  const html = await (await get(RES, '/signin/')).text();
  assert.equal(meta(html, 'og:image'), `https://${RES}/residence/og.png`);
  assert.equal(meta(html, 'og:site_name'), 'Tap In Residence');
  assert.equal(meta(html, 'theme-color'), '#2A1208');
  assert.equal(link(html, 'apple-touch-icon'), '/residence/icons/apple-touch-icon.png');
});

group('Tap In and everything else is untouched');
await test('the main host serves pages exactly as the files are', async () => {
  for (const path of ['/signin/', '/i/', '/play/']) {
    const html = await (await get(MAIN, path)).text();
    const dir = path === '/signin/' ? 'signin' : path === '/i/' ? 'i' : 'play';
    assert.equal(html, readFileSync(join(pub, dir, 'index.html'), 'utf8'), path + ' is unchanged');
  }
  assert.equal(meta(await (await get(MAIN, '/signin/')).text(), 'og:image'), 'https://www.tap-in.world/og.png');
});
await test('scripts, styles, pictures, redirects, HEAD requests and unset hostnames are unchanged', async () => {
  const css = await get(BIZ, '/css/tapin.css'); assert.equal(await css.text(), readFileSync(join(pub, 'css/tapin.css'), 'utf8'));
  const png = await get(BIZ, '/business/og.png'); assert.equal(png.headers.get('content-type'), 'image/png'); assert.equal((await png.arrayBuffer()).byteLength, statSync(join(pub, 'business/og.png')).size);
  assert.equal((await get(BIZ, '/play/')).status, 301, 'events pages still redirect to the main host');
  assert.equal(meta(await (await get(BIZ, '/signin/', 'HEAD')).text(), 'og:image'), 'https://www.tap-in.world/og.png', 'a HEAD request is passed through untouched');
  const bare = makeEnv({ ASSETS: assets });
  const html = await (await worker.fetch(new Request('https://tapin.test/signin/'), bare, { waitUntil() {} })).text();
  assert.equal(html, readFileSync(join(pub, 'signin/index.html'), 'utf8'), 'with no product hostnames set, nothing is rewritten');
});

group('The pictures');
await test('each product has a 1200 by 630 preview picture, and the Business web manifest is navy', () => {
  for (const f of ['business/og.png', 'residence/og.png', 'og.png']) {
    const b = readFileSync(join(pub, f));
    assert.equal(b.toString('latin1', 1, 4), 'PNG');
    assert.equal(b.readUInt32BE(16), 1200, f + ' width'); assert.equal(b.readUInt32BE(20), 630, f + ' height');
  }
  const man = JSON.parse(readFileSync(join(pub, 'business/site.webmanifest'), 'utf8'));
  assert.equal(man.theme_color, '#0A2A5E'); assert.equal(man.background_color, '#0A2A5E');
  const land = readFileSync(join(pub, 'business/index.html'), 'utf8');
  assert.equal(meta(land, 'og:image'), 'https://business.tap-in.world/business/og.png');
  assert.notEqual(readFileSync(join(pub, 'business/og.png')).toString('base64'), readFileSync(join(pub, 'og.png')).toString('base64'));
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed:\n - ' + failures.join('\n - ')); process.exit(1); }

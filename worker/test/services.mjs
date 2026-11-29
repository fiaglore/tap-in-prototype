// "Our services": the three products link to each other from every page's top bar. Run with: node test/services.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}

const PAGES = ['index.html', 'play', 'e', 'organisers', 'business', 'residence', 'residence/start', 'start', 'resident', 'security', 'manager', 'privacy', 'terms', 'i', 'checkin', 'app', 'organiser', 'offices', 'gate', 'signin'];
const file = (p) => 'worker/public/' + (p.endsWith('.html') ? p : p + '/index.html');

await test('every page with a top bar loads the services dropdown, after site.js so the phone Menu exists first', () => {
  for (const p of PAGES) {
    const html = read(file(p));
    assert.match(html, /<script src="\/js\/services\.js\?v=\d+" defer><\/script>/, p);
    if (html.includes('/js/site.js')) assert.ok(html.indexOf('/js/services.js') > html.indexOf('/js/site.js'), p + ': services.js after site.js');
  }
});
await test('it links Tap In, Tap In for Business and Tap In Residence on their own hosts, and on this site\'s own paths elsewhere', () => {
  const js = read('worker/public/js/services.js');
  for (const h of ['https://www.tap-in.world/', 'https://business.tap-in.world/', 'https://residence.tap-in.world/', "'/business/'", "'/residence/'"]) assert.ok(js.includes(h), h);
  for (const n of ["name: 'Tap In'", "name: 'Tap In for Business'", "name: 'Tap In Residence'"]) assert.ok(js.includes(n), n);
  assert.match(js, /aria-current/); assert.match(js, /You are here/);
  assert.match(js, /\.menu-panel/, 'on phones the links also go in the Menu panel');
  assert.match(js, /is-native/, 'inside a phone app each app stays one product');
});
await test('the dropdown sits above the page (z-index) and is hidden in the phone apps and, on phones, folded into the Menu', () => {
  const css = read('worker/public/css/tapin.css');
  assert.match(css, /\.topbar,\.head\{position:relative;z-index:30\}/, 'the top bar paints over the page, so the Menu and the dropdown are not covered');
  assert.match(css, /\.svc-panel\{[^}]*z-index:60/);
  assert.match(css, /\.svc-in-nav\{display:none\}/);
  assert.match(read('worker/public/css/appshell.css'), /html\.is-native[^{]*\.svc/);
});
await test('the home page and the Business page link Tap In Residence in their body and footer; Residence links the other two', () => {
  const home = read('worker/public/index.html');
  assert.match(home, /class="portal spot" href="\/residence\/"><h3>Tap In Residence<\/h3>/); assert.match(home, /Footer[^>]*>[^]*href="\/residence\/">Tap In Residence/);
  assert.match(read('worker/public/business/index.html'), /href="https:\/\/residence\.tap-in\.world\/">Tap In Residence/);
  const res = read('worker/public/residence/index.html');
  assert.match(res, /href="https:\/\/business\.tap-in\.world\/">Tap In for Business/); assert.match(res, /href="https:\/\/www\.tap-in\.world\/">Tap In for events/);
});
await test('the product is called Tap In Residence everywhere a person reads it (no "for")', () => {
  for (const p of ['residence', 'residence/start', 'residence/enter', 'resident', 'security', 'manager']) assert.doesNotMatch(read(file(p)), /Tap In for Residence/i, p);
  for (const f of ['worker/public/js/enter.js', 'worker/public/js/brand.js', 'worker/public/residence/side.js', 'worker/src/routes/residence.js', 'worker/src/routes/me.js', 'worker/src/routes/auth.js', 'mobile-residence/www/index.html', 'mobile-residence/capacitor.config.json']) assert.doesNotMatch(read(f), /Tap In for Residence/, f);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

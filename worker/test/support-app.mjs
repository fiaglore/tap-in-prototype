// The Tap In Support app: the installable web app and the Android shell, and that they stay team-only. Run with: node test/support-app.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); } }
const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

await test('the console can be installed as an app, scoped to /admin/', () => {
  const m = JSON.parse(read('worker/public/admin/site.webmanifest'));
  assert.equal(m.name, 'Tap In Support'); assert.equal(m.id, '/admin/'); assert.equal(m.scope, '/admin/'); assert.equal(m.display, 'standalone'); assert.match(m.start_url, /^\/admin\//);
  assert.deepEqual(m.icons.map((i) => i.purpose + i.sizes).sort(), ['any192x192', 'any512x512', 'maskable192x192', 'maskable512x512']);
  for (const i of m.icons) assert.ok(existsSync(join(root, 'worker/public', i.src)), i.src);
  const html = read('worker/public/admin/index.html');
  for (const w of ['rel="manifest" href="/admin/site.webmanifest"', 'rel="apple-touch-icon" href="/admin/icons/apple-touch-icon.png"', '/js/install.js', '/js/native.js', '<title>Tap In Support</title>']) assert.ok(html.includes(w), w);
  assert.ok(existsSync(join(root, 'worker/public/logo/tap-in-support-app-icon.svg')) && existsSync(join(root, 'logo/tap-in-support-app-icon.svg')));
});
await test('the Android app is its own app, opens only the console, and may only go to tap-in.world', () => {
  const c = JSON.parse(read('mobile-support/capacitor.config.json'));
  assert.equal(c.appId, 'world.tapin.support'); assert.equal(c.appName, 'Tap In Support');
  assert.equal(c.server.url, 'https://tap-in.world/admin/?source=supportapp'); assert.equal(c.server.cleartext, false);
  assert.deepEqual(c.server.allowNavigation, ['tap-in.world', 'www.tap-in.world']);
  assert.ok(existsSync(join(root, 'mobile-support/android/app/src/main/java/world/tapin/support/MainActivity.java')));
  assert.ok(!existsSync(join(root, 'mobile-support/android/app/src/main/java/world/tapin/residence')));
  const g = read('mobile-support/android/app/build.gradle'); assert.match(g, /applicationId "world\.tapin\.support"/);
});
await test('it asks for nothing but the internet, and claims no web links (tap-in.world belongs to the main app too)', () => {
  const m = read('mobile-support/android/app/src/main/AndroidManifest.xml');
  assert.deepEqual([...m.matchAll(/uses-permission android:name="([^"]+)"/g)].map((x) => x[1]), ['android.permission.INTERNET']);
  assert.ok(!/android:scheme="https"|autoVerify/.test(m), 'no app links');
  assert.ok(!/esidence/.test(m + read('mobile-support/capacitor.config.json') + read('mobile-support/android/app/src/main/res/values/strings.xml')), 'nothing left over from the Residence app');
});
await test('the icon and splash are generated, and the build publishes the APK where the console links to it', () => {
  for (const f of ['icon-only', 'icon-foreground', 'icon-background', 'splash', 'splash-dark']) assert.ok(existsSync(join(root, `mobile-support/assets/${f}.png`)), f);
  const wf = read('.github/workflows/mobile-support.yml');
  for (const w of ['mobile-support/**', 'support-latest', 'tap-in-support.apk', "github.ref == 'refs/heads/main'"]) assert.ok(wf.includes(w), w);
  assert.ok(!/esidence/.test(wf));
  assert.ok(read('worker/public/admin/admin.js').includes('releases/download/support-latest/tap-in-support.apk'), 'the sign-in page links to the same file');
});
await test('the sign-in is team-only, and the app and install links are not shown inside the app', () => {
  const js = read('worker/public/admin/admin.js');
  assert.match(js, /requestPath: '\/auth\/staff\/request'/); assert.match(js, /classList\.contains\('is-native'\)\) return null/);
  assert.match(js, /lockup\(\), box, getTheApp\(\)/);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

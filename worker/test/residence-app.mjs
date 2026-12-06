// Tap In Residence: logo, pages, front door, app shell and Android shell. Run with: node test/residence-app.mjs
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import vm from 'node:vm';

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');
let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok   ' + name); }
  catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); }
}

console.log('\nThe logo');
const lettering = (svg) => (/ d="(M2\.[^"]*)"/.exec(svg) || [])[1];
await test('RESIDENCE is outlined paths (no font needed) in the icon, the wordmark file and the inline lockup, and they agree', () => {
  const icon = read('logo/tap-in-residence-app-icon.svg'), wm = read('logo/tap-in-residence-wordmark.svg'), brand = read('worker/public/js/brand.js');
  const d = lettering(icon);
  assert.ok(d && d.length > 1500, 'the lettering path is there');
  assert.equal(lettering(wm), d);
  const inline = /RESIDENCE_WORDMARK = `([^`]*)`/.exec(brand)[1];
  assert.equal(lettering(inline), d);
  for (const f of [icon, wm, inline]) { assert.doesNotMatch(f, /<text|font-family/); assert.match(f, /Tap In Residence/); assert.doesNotMatch(f, /FOR/); }
  assert.doesNotMatch(icon + wm + inline, /Business/, 'nothing is left over from the Office logo');
});
await test('the main Tap In and Office logos are unchanged', () => {
  const biz = read('logo/tap-in-office-app-icon.svg');
  assert.match(biz, /aria-label="Tap In Office"/);   // its colours are its own business (they changed to navy)
  // OFFICE is outlined paths too (made by scripts/make-residence-lettering.py OFFICE 1.3 --track 0.30 --centre) and the three files agree
  const officeD = (svg) => (/ d="(M55\.26 [^"]*)"/.exec(svg) || [])[1];
  assert.ok(officeD(biz), 'the icon carries the OFFICE lettering');
  assert.equal(officeD(read('logo/tap-in-office-wordmark.svg')), officeD(biz));
  assert.equal(officeD(read('worker/public/js/brand.js')), officeD(biz));
  assert.notEqual(officeD(biz), lettering(read('logo/tap-in-residence-app-icon.svg')), 'not the Residence lettering');
  assert.match(read('worker/public/js/brand.js'), /OFFICE_WORDMARK = `<svg class="wm wm-biz" viewBox="0 0 604 224.7"/);
});
await test('brand.js knows a Residence context by hostname, by the phone app, and by the pages themselves', async () => {
  const set = (hostname, pathname, store = {}) => { globalThis.location = { hostname, pathname }; globalThis.localStorage = { getItem: (k) => store[k] ?? null }; };
  const { isResidenceContext, isOfficeContext } = await import('../public/js/brand.js');
  set('residence.tap-in.world', '/'); assert.equal(isResidenceContext(), true);
  set('www.tap-in.world', '/play/'); assert.equal(isResidenceContext(), false);
  set('office.tap-in.world', '/offices/'); assert.equal(isResidenceContext(), false); assert.equal(isOfficeContext(), true);
  set('x.workers.dev', '/manager/'); assert.equal(isResidenceContext(), true, 'the side pages brand themselves anywhere');
  set('x.workers.dev', '/app/', { 'tapin.residenceapp': '1' }); assert.equal(isResidenceContext(), true);
  delete globalThis.location; delete globalThis.localStorage;
});
await test('wordmarkText() and the static pages brand themselves in a Residence context, and the tab title says so', () => {
  const dom = read('worker/public/js/dom.js'), brand = read('worker/public/js/brand.js');
  assert.match(dom, /if \(isResidenceContext\(\)\) return residenceWordmark\(\)/);
  assert.match(brand, /dataset\.brand === 'residence'/); assert.match(brand, /tap-in-\${own}-app-icon\.svg/);
  assert.match(brand, /document\.title\.replace\(\/\^Tap In\( Office\)\?\/, 'Tap In Residence'\)/);
  for (const f of ['residence/index.html', 'residence/start/index.html', 'residence/enter/index.html', 'resident/index.html', 'security/index.html', 'manager/index.html']) {
    const html = read('worker/public/' + f);
    assert.match(html, /<title>[^<]*Tap In Residence/, f);
    assert.match(html, /tap-in-residence-app-icon\.svg/, f);
    if (f !== 'residence/enter/index.html') { assert.match(html, /class="wordmark" data-brand="residence"/, f); assert.match(html, /\/js\/brand\.js/, f); }
    assert.doesNotMatch(html, /data-brand="office"|aria-label="Tap In Office"|tap-in-office-app-icon|\/office\/icons\//, f);
  }
});
await test('the Residence icon and wordmark files exist next to the others, and the lettering script is in the repo', () => {
  for (const f of ['logo/tap-in-residence-app-icon.svg', 'logo/tap-in-residence-wordmark.svg', 'worker/scripts/make-residence-lettering.py']) assert.ok(existsSync(join(root, f)), f);
  assert.match(read('worker/scripts/make-residence-lettering.py'), /OFFICE/);
});

await test('the tab icon, home-screen icon and web manifest carry each product\'s own colour, for Residence and Office, not Tap In\'s purple', () => {
  const sets = { residence: ['residence/index.html', 'residence/start/index.html', 'residence/enter/index.html', 'resident/index.html', 'security/index.html', 'manager/index.html'], office: ['office/index.html', 'start/index.html', 'offices/index.html', 'checkin/index.html'] };
  for (const [b, pages] of Object.entries(sets)) {
    for (const f of pages) {
      const html = read('worker/public/' + f);
      assert.ok(html.includes(`href="/${b}/icons/favicon-32.png"`), f + ' tab icon');
      assert.ok(html.includes(`href="/${b}/icons/apple-touch-icon.png"`), f + ' home-screen icon');
      assert.ok(html.includes(`href="/${b}/site.webmanifest"`), f + ' manifest');
      assert.doesNotMatch(html, /href="\/(favicon-32\.png|apple-touch-icon\.png|site\.webmanifest)"/, f + ' no Tap In icon left');
    }
    for (const f of ['favicon-32.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png']) assert.ok(existsSync(join(root, `worker/public/${b}/icons/${f}`)), b + ' ' + f);
    const m = JSON.parse(read(`worker/public/${b}/site.webmanifest`));
    for (const i of m.icons) assert.ok(existsSync(join(root, 'worker/public' + i.src)), i.src);
    assert.notDeepEqual(readFileSync(join(root, `worker/public/${b}/icons/icon-512.png`)), readFileSync(join(root, 'worker/public/icon-512.png')), b + ' icon is not Tap In\'s');
  }
  assert.match(read('logo/tap-in-residence-app-icon.svg'), /fill="#B8480A"/, 'Residence is burnt orange');
  assert.doesNotMatch(read('logo/tap-in-residence-app-icon.svg') + read('worker/public/residence/residence.css'), /#2E6B57|#8FD3B4|#BFE6D3/, 'no emerald left');
  assert.match(read('worker/public/js/brand.js'), /icons\/apple-touch-icon\.png/, 'shared pages swap the icons in a Office or Residence context');
});

await test('Residence can be installed from the web: a standalone manifest with maskable icons, a service worker with a fetch handler, and an install button', () => {
  const m = JSON.parse(read('worker/public/residence/site.webmanifest'));
  assert.equal(m.display, 'standalone'); assert.equal(m.name, 'Tap In Residence'); assert.equal(m.id, '/residence/'); assert.equal(m.scope, '/');
  assert.match(m.start_url, /^\/residence\/start\/\?source=pwa$/);
  for (const size of ['192x192', '512x512']) for (const purpose of ['any', 'maskable']) assert.ok(m.icons.some((i) => i.sizes === size && i.purpose === purpose), size + ' ' + purpose);
  assert.ok(m.icons.every((i) => i.purpose !== 'any maskable'), 'any and maskable are separate files, so the maskable one can have its own padding');
  assert.match(read('worker/public/notify-sw.js'), /addEventListener\('fetch', \(\) => \{\}\)/, 'a fetch handler that never answers: nothing is intercepted');
  const inst = read('worker/public/js/install.js');
  for (const w of ['beforeinstallprompt', 'appinstalled', '/notify-sw.js', 'display-mode: standalone', 'is-native']) assert.ok(inst.includes(w), w);
  for (const f of ['residence', 'residence/start', 'resident', 'security', 'manager']) assert.ok(read(`worker/public/${f}/index.html`).includes('/js/install.js'), f);
  assert.match(read('worker/public/residence/index.html'), /data-install/);
  assert.match(read('worker/public/office/site.webmanifest'), /"display": "browser"/, 'Business is unchanged for now');
});
await test('the home-screen icons leave room around the artwork, and the landing page offers the Android app', () => {
  const script = read('worker/scripts/make-app-icons.cjs');
  assert.match(script, /shrink\(squarePlate, 0\.72\)/); assert.match(script, /shrink\(squarePlate, 0\.8\)/);
  assert.match(read('worker/public/residence/index.html'), /releases\/download\/residence-latest\/tap-in-residence\.apk/);
  assert.match(read('.github/workflows/mobile-residence.yml'), /gh release (create|upload) residence-latest/);
});
await test('residents are offered notifications and install on their home screen; the Account tab of every side offers install', () => {
  const p = read('worker/public/residence/prompts.js');
  for (const w of ['Get told when visitors arrive', 'turnOnPush', 'pushSupported', 'Notifications are blocked', 'Share, then Add to Home Screen', 'is-native']) assert.ok(p.includes(w), w);
  assert.match(read('worker/public/resident/resident.js'), /notifyCard\(\)/);
  assert.match(read('worker/public/residence/side.js'), /installCard\(\)/);
  const n = read('worker/public/js/notify.js');
  for (const w of ['export const pushSupported', 'export async function currentSub', 'export async function turnOnPush']) assert.ok(n.includes(w), w);
});

console.log('\nThe front door and the three sides');
await test('/residence/enter/ is a "Tap to enter" screen with Resident, Security and Manager boxes that lead to the three sides', () => {
  const html = read('worker/public/residence/enter/index.html');
  assert.match(html, /id="introEnter"/); assert.match(html, /\/js\/enter\.js/); assert.match(html, /\/js\/intro\.js/);
  const targets = [...html.matchAll(/data-role-next="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(targets, ['/resident/', '/security/', '/manager/']);
  for (const h of ['Resident', 'Security', 'Manager']) assert.match(html, new RegExp('<h2>' + h + '</h2>'));
  for (const t of targets) assert.ok(existsSync(join(root, 'worker/public' + t + 'index.html')), t);
  assert.match(read('worker/public/js/theme.js'), /\/residence\\\/enter\\\//, 'theme.js locks the page for the opening on /residence/enter/ too');
});
await test('enter.js sends the Residence app to the side chooser (never to events), and keeps the other front doors as they were', () => {
  const src = read('worker/public/js/enter.js');
  const run = (search, hostname = 'x.workers.dev', pathname = '/enter/', store = {}) => {
    const classes = new Set(), replaced = [];
    const win = { __tapinIntro: false };
    const ctx = vm.createContext({ window: win, setTimeout: () => 0, localStorage: { getItem: (k) => store[k] ?? null },
      location: { search, hostname, pathname, replace: (u) => replaced.push(u) },
      document: { documentElement: { classList: { add: (...c) => c.forEach((x) => classes.add(x)), contains: () => false } }, addEventListener() {}, querySelector: () => null } });
    vm.runInContext(src, ctx);
    return { classes, replaced, next: win.__tapinNext };
  };
  assert.equal(run('?source=residenceapp').next, '/residence/start/');
  assert.equal(run('', 'residence.tap-in.world').next, '/residence/start/');
  assert.ok(run('?source=residenceapp').classes.has('is-resenter'));
  assert.equal(run('?source=residenceapp&next=/manager/').next, '/manager/');
  assert.equal(run('?source=residenceapp&next=/play/').next, '/residence/start/', 'an events page is not a way in');
  assert.equal(run('?source=officeapp', 'office.tap-in.world').next, '/start/');
  assert.equal(run('', 'www.tap-in.world').next, '/play/');
});
await test('the chooser page links the three sides, and the sides are not indexed', () => {
  const html = read('worker/public/residence/start/index.html');
  for (const h of ['/resident/', '/security/', '/manager/']) assert.ok(html.includes(`href="${h}"`), h);
  for (const f of ['residence/start/', 'resident/', 'security/', 'manager/', 'residence/enter/']) assert.match(read(`worker/public/${f}index.html`), /name="robots" content="noindex"/, f);
  assert.doesNotMatch(read('worker/public/residence/index.html'), /noindex/, 'the landing page is public');
});
await test('the landing page explains the three sides and the word idea, and does not claim what is not built', () => {
  const html = read('worker/public/residence/index.html');
  for (const s of ['Resident', 'Security', 'Manager', 'One word per visitor', 'Security never learns the word', 'What it does today']) assert.ok(html.includes(s), s);
  assert.match(html, /Residents invite guests, deliveries and contractors with a word/); assert.match(html, /next releases/);
  assert.match(html, /not an electronic lock/);
});
await test('the side pages load the shared shell and are only app pages inside the app', () => {
  for (const side of ['resident', 'security', 'manager']) {
    const html = read(`worker/public/${side}/index.html`);
    assert.ok(html.includes(`/${side}/${side}.js`), side); assert.match(html, /\/js\/appnav\.js/); assert.match(html, /\/js\/native\.js/);
    assert.ok(existsSync(join(root, `worker/public/${side}/${side}.js`)));
    assert.match(read(`worker/public/${side}/${side}.js`), /residence\/side\.js/);
  }
  assert.match(read('worker/public/js/api.js'), /organiser\|offices\|security\|manager/, 'security and manager pages send the console sign-in');
});
await test('each brand has its own colours: Tap In Residence is burnt orange through the shared palette system, and Tap In and Office are untouched', () => {
  const css = read('worker/public/css/tapin.css');
  assert.match(css, /:root\[data-brand="residence"\]\{[^}]*--ink:#2A1208;[^}]*--signal:#F08A4B;[^}]*--primary:#C2540A;[^}]*--primary-ink:#FFFFFF/s, 'dark: warm near-black with orange');
  assert.match(css, /:root\[data-brand="residence"\]\[data-mode="light"\]\{[^}]*--ink:#FFF9F4;[^}]*--fg:#3A1708;[^}]*--signal:#A94400;[^}]*--primary:#B8480A/s, 'light: warm white with deep orange');
  assert.match(css, /:root\{\s*--ink:#2B1B2D;/, 'the default palette is still plum');
  assert.match(css, /:root\[data-brand="office"\]\{[^}]*--primary:#FFFFFF;[^}]*--primary-ink:#0A2A5E/s, 'Business is still white and navy');
  for (const block of css.match(/:root\[data-brand="residence"\][^{]*\{[^}]*\}/g)) assert.doesNotMatch(block, /font|padding|margin|radius/, 'a palette changes colours only');
  const own = read('worker/public/residence/residence.css');
  assert.doesNotMatch(own, /body\.res\{--signal|#2E6B57|#8FD3B4/, 'the page stylesheet no longer sets the brand colours');
  // detection: the hostname, the phone app, its own pages, and the attribute already on the page
  const theme = read('worker/public/js/theme.js');
  assert.match(theme, /\^residence\\\./); assert.match(theme, /source=residenceapp/); assert.match(theme, /tapin\.residenceapp/); assert.match(theme, /resident\|security\|manager/);
  assert.match(theme, /#2A1208/, 'the browser bar follows the brand');
  for (const f of ['residence', 'residence/start', 'residence/enter', 'resident', 'security', 'manager']) {
    const html = read(`worker/public/${f}/index.html`);
    assert.match(html, /<html lang="en" data-brand="residence">/, f + ' is marked before first paint'); assert.match(html, /name="theme-color" content="#2A1208"/, f);
  }
  // the moving background, party lights, pass-card presets and the phone's status bar
  assert.match(read('worker/public/js/liquid.js'), /brand === 'residence'/);
  assert.match(read('worker/public/css/fx.css'), /data-brand="residence"\] \.fx-aurora i:nth-child\(1\)\{background:#B8480A\}/);
  assert.match(read('worker/public/home.css'), /data-brand="residence"\] \.rave \.b1\{--c:#B8480A\}/);
  assert.match(read('worker/public/js/rave.js'), /residence: \[18, 22, 26, 14, 30\]/);
  assert.match(read('worker/public/js/card.js'), /Burnt:/);
  assert.match(read('worker/public/js/native.js'), /=== 'residence'\) \? '#2A1208'/, 'the Android status bar follows the brand');
  // the phone app starts in its own colour, not Tap In's plum
  const cfg = read('mobile-residence/capacitor.config.json');
  assert.match(cfg, /#2A1208/); assert.doesNotMatch(cfg, /#2B1B2D/);
  assert.doesNotMatch(read('mobile-residence/www/index.html'), /#2B1B2D/);
  assert.match(read('worker/public/residence/site.webmanifest'), /"theme_color": "#2A1208"/);
  // Tap In and Office palettes, and everything else the other products use, are untouched
  assert.match(read('worker/public/js/theme.js'), /\^office\\\./);
  assert.match(read('worker/public/js/liquid.js'), /data-brand'\) === 'office'/);
});

console.log('\nThe app shell');
const runNav = ({ path, hash = '', classes = ['is-native', 'is-res'] }) => {
  const made = [];
  const el = (tag) => { const e = { tag, children: [], attrs: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} }, appendChild(c) { e.children.push(c); return c; }, setAttribute(k, v) { e.attrs[k] = v; }, getAttribute(k) { return e.attrs[k]; }, addEventListener() {}, removeAttribute() {} }; made.push(e); return e; };
  const body = el('body');
  const doc = { documentElement: { classList: { contains: (c) => classes.includes(c) } }, createElement: el, createElementNS: (ns, t) => el(t), createTextNode: (t) => ({ text: t }), getElementById: () => null, addEventListener() {}, body: Object.assign(body, { classList: { add() {} } }) };
  const ctx = vm.createContext({ window: { addEventListener() {}, scrollTo() {}, innerHeight: 800, innerWidth: 400 }, document: doc, location: { pathname: path, hash, replace() {} } });
  vm.runInContext(read('worker/public/js/appnav.js'), ctx);
  const tabs = made.filter((e) => e.tag === 'a' && e.attrs['data-tab']);
  return tabs.map((t) => ({ id: t.attrs['data-tab'], href: t.href, label: t.children.find((c) => c.text)?.text, current: t.attrs['aria-current'] === 'page' }));
};
await test('each side has its own few tabs, Switch goes to the Residence chooser, and the first tab lights up', () => {
  const r = runNav({ path: '/resident/' });
  assert.deepEqual(r.map((t) => t.label), ['Home', 'Regulars', 'Security', 'Notices', 'Account', 'Switch']);
  assert.equal(r.find((t) => t.id === 'switch').href, '/residence/start/');
  assert.equal(r.find((t) => t.current).id, 'home');
  const s = runNav({ path: '/security/' });
  assert.deepEqual(s.map((t) => t.label), ['Gate', 'Messages', 'Log', 'Notices', 'Account', 'Switch']); assert.equal(s.find((t) => t.current).id, 'gate');
  const m = runNav({ path: '/manager/', hash: '#people' });
  assert.deepEqual(m.map((t) => t.label), ['Estate', 'People', 'Notices', 'Log', 'Account', 'Switch']); assert.equal(m.find((t) => t.current).id, 'people');
  assert.equal(runNav({ path: '/manager/', hash: '#me' }).find((t) => t.current).id, 'me');
});
await test('the message tab shows a dot when a conversation is waiting, and the notice tabs open the notices view', async () => {
  const run = async (path, unread) => {
    const made = [];
    const el = (tag) => { const e = { tag, children: [], attrs: {}, style: {}, hidden: false, classList: { add() {}, remove() {}, toggle() {} }, appendChild(c) { e.children.push(c); return c; }, setAttribute(k, v) { e.attrs[k] = v; }, removeAttribute(k) { delete e.attrs[k]; }, addEventListener() {} }; made.push(e); return e; };
    const doc = { documentElement: { classList: { contains: (c) => ['is-native', 'is-res'].includes(c) } }, createElement: el, createElementNS: (ns, t) => el(t), createTextNode: (t) => ({ text: t }), getElementById: () => null, addEventListener() {}, body: el('body'), hidden: false };
    const calls = [];
    const ctx = vm.createContext({ window: { addEventListener() {}, scrollTo() {}, innerHeight: 800, innerWidth: 400 }, document: doc, location: { pathname: path, hash: '', replace() {} }, setInterval() {}, setTimeout() {},
      fetch: async (url, o) => { calls.push([url, o.headers['X-Tap-In-Area']]); return { ok: true, json: async () => unread }; } });
    vm.runInContext(read('worker/public/js/appnav.js'), ctx);
    await new Promise((r) => setImmediate(r));
    return { dot: made.find((e) => e.tag === 'span' && e.attrs['aria-hidden'] === 'true'), dots: made.filter((e) => e.tag === 'span' && e.attrs['aria-hidden'] === 'true'), calls, hrefs: made.filter((e) => e.tag === 'a' && e.attrs['data-tab']).map((t) => t.href) };
  };
  const r = await run('/resident/', { resident: 2, security: 0 });
  assert.equal(r.dot.hidden, false); assert.deepEqual(r.calls[0], ['/api/residence/chat/unread', 'app']);
  assert.ok(r.hrefs.includes('/resident/#security') && r.hrefs.includes('/resident/#notices'));
  assert.ok(r.hrefs.includes('/resident/#regulars'), 'Regulars has its own tab');
  const waiting = await run('/resident/', { resident: 0, security: 0, requests: 2 });
  assert.equal(waiting.dots.filter((d) => d.hidden === false).length, 1, 'a request at the gate lights the Home tab');
  assert.equal(waiting.dots[0].hidden, true, 'and not the message tab');
  assert.equal((await run('/resident/', { resident: 0, security: 5 })).dot.hidden, true, 'a guard-side count does not light the resident tab');
  const g = await run('/security/', { resident: 0, security: 1 });
  assert.equal(g.dot.hidden, false); assert.equal(g.calls[0][1], 'console');
  assert.ok(g.hrefs.includes('/security/#messages') && g.hrefs.includes('/security/#notices'));
  assert.equal((await run('/manager/', { resident: 9, security: 9 })).dot, undefined, 'managers have no message tab');
  assert.ok((await run('/manager/', {})).hrefs.includes('/manager/#notices'));
});
await test('outside the Residence app the Business and event tabs are exactly as before', () => {
  assert.deepEqual(runNav({ path: '/offices/', classes: ['is-native', 'is-office'] }).map((t) => t.label), ['Office', 'Scan', 'Switch']);
  assert.deepEqual(runNav({ path: '/play/', classes: ['is-native'] }).map((t) => t.label), ['Events', 'Organiser', 'Gate', 'Passes', 'Account']);
  assert.equal(runNav({ path: '/manager/', classes: [] }).length, 0, 'nothing happens in a plain browser');
});
await test('native.js marks the Residence app, keeps residence.tap-in.world links inside it, and Back goes to the first tab then puts the app away', () => {
  const classes = new Set(), listeners = {}, store = {}; let minimized = 0;
  const loc = { search: '?source=residenceapp', pathname: '/manager/', hash: '#people', href: '' };
  const win = { document: { documentElement: { classList: { add: (...c) => c.forEach((x) => classes.add(x)), contains: (c) => classes.has(c) } }, addEventListener() {}, readyState: 'complete' }, location: loc, addEventListener() {},
    Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { App: { addListener: (n, fn) => { listeners[n] = fn; }, minimizeApp: () => { minimized++; } } } } };
  const ctx = vm.createContext({ window: win, location: loc, URL, setTimeout, requestAnimationFrame: (f) => f(), document: win.document, localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } } });
  vm.runInContext(read('worker/public/js/native.js'), ctx);
  assert.ok(classes.has('is-res')); assert.ok(!classes.has('is-office'));
  assert.equal(store['tapin.residenceapp'], '1');
  listeners.backButton({}); assert.equal(loc.hash, '#estate'); assert.equal(minimized, 0);
  listeners.backButton({}); assert.equal(minimized, 1);
  loc.pathname = '/resident/'; loc.hash = '#me'; listeners.backButton({}); assert.equal(loc.hash, '#home');
  loc.pathname = '/security/'; loc.hash = '#me'; listeners.backButton({}); assert.equal(loc.hash, '#gate');
  listeners.appUrlOpen({ url: 'https://residence.tap-in.world/resident/#home' }); assert.equal(loc.href, '/resident/#home');
});

console.log('\nThe Android shell');
await test('mobile-residence is its own app: id, name, start URL, App Links, and no leftovers from Business', () => {
  const c = JSON.parse(read('mobile-residence/capacitor.config.json'));
  assert.equal(c.appId, 'world.tapin.residence'); assert.equal(c.appName, 'Tap In Residence');
  assert.equal(c.server.url, 'https://residence.tap-in.world/enter/?source=residenceapp');
  assert.ok(c.server.allowNavigation.includes('residence.tap-in.world'));
  assert.match(read('mobile-residence/android/app/build.gradle'), /applicationId "world\.tapin\.residence"/);
  assert.match(read('mobile-residence/android/app/src/main/res/values/strings.xml'), /<string name="app_name">Tap In Residence<\/string>/);
  assert.ok(existsSync(join(root, 'mobile-residence/android/app/src/main/java/world/tapin/residence/MainActivity.java')));
  assert.ok(!existsSync(join(root, 'mobile-residence/android/app/src/main/java/world/tapin/office')));
  assert.match(read('mobile-residence/android/app/src/main/java/world/tapin/residence/MainActivity.java'), /^package world\.tapin\.residence;/);
  assert.match(read('mobile-residence/deeplinks/assetlinks.json.template'), /world\.tapin\.residence/);
  const m = read('mobile-residence/android/app/src/main/AndroidManifest.xml');
  assert.match(m, /android:host="residence\.tap-in\.world"/);
  for (const p of ['/resident/', '/security/', '/manager/', '/start/', '/enter/', '/signin/']) assert.ok(m.includes(`android:pathPrefix="${p}"`), 'App Links cover ' + p);
  for (const f of ['mobile-residence/capacitor.config.json', 'mobile-residence/package.json', 'mobile-residence/www/index.html', 'mobile-residence/android/app/src/main/AndroidManifest.xml', 'mobile-residence/android/app/build.gradle']) assert.doesNotMatch(read(f), /business|bizapp/i, f);
});
await test('it asks for no camera and no location, because nothing in phases 1 and 2 needs them', () => {
  const m = read('mobile-residence/android/app/src/main/AndroidManifest.xml');
  assert.match(m, /permission\.INTERNET/);
  assert.doesNotMatch(m, /uses-permission[^>]*(CAMERA|LOCATION)/);
  assert.doesNotMatch(m, /uses-feature/);
});
await test('it has its own icon and splash, build workflow and README', () => {
  for (const f of ['assets/icon-only.png', 'assets/icon-foreground.png', 'assets/icon-background.png', 'assets/splash.png', 'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png', 'android/app/src/main/res/drawable/splash.png']) assert.ok(existsSync(join(root, 'mobile-residence/' + f)), f);
  assert.notDeepEqual(readFileSync(join(root, 'mobile-residence/assets/icon-only.png')), readFileSync(join(root, 'mobile-office/assets/icon-only.png')), 'not the Office icon');
  const wf = read('.github/workflows/mobile-residence.yml');
  assert.match(wf, /mobile-residence\/\*\*/); assert.match(wf, /tap-in-residence-android-debug/); assert.doesNotMatch(wf, /office/i);
  assert.match(read('mobile-residence/README.md'), /was not built or run on a phone/);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

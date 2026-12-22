// The site and apps use Zilla Slab (headings) and Public Sans (everything else); IBM Plex Mono only for real codes. Run with: node test/fonts.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

let passed = 0; const failures = [];
async function test(name, fn) { try { await fn(); passed++; console.log('  ok   ' + name); } catch (err) { failures.push(name); console.log('  FAIL ' + name + '\n       ' + String(err.stack || err).split('\n').slice(0, 4).join('\n       ')); } }
const pub = fileURLToPath(new URL('../public/', import.meta.url));
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? (f === 'vendor' ? [] : walk(join(d, f))) : [join(d, f)]));
const files = walk(pub);
const rel = (f) => f.slice(pub.length);
const read = (f) => readFileSync(f, 'utf8');

await test('the shared tokens name the new fonts, with sensible fallbacks', () => {
  const css = read(join(pub, 'css/tapin.css'));
  assert.match(css, /--display:"Zilla Slab",[^;]*serif;/); assert.match(css, /--body:"Public Sans",[^;]*sans-serif;/); assert.match(css, /--mono:"IBM Plex Mono",[^;]*monospace;/);
  assert.match(css, /h1,h2,h3\{font-family:var\(--display\);letter-spacing:-\.005em;/, 'the tight tracking made for Inter is gone');
});
await test('every page that loads the Tap In styles loads the three new font families, and only those', () => {
  const pages = files.filter((f) => f.endsWith('.html') && read(f).includes('tapin.css'));
  assert.ok(pages.length >= 25, 'found the pages');
  for (const f of pages) {
    const t = read(f); const link = t.match(/https:\/\/fonts\.googleapis\.com\/css2\?[^"']*/);
    assert.ok(link, rel(f) + ' loads fonts');
    for (const fam of ['family=Zilla+Slab', 'family=Public+Sans', 'family=IBM+Plex+Mono']) assert.ok(link[0].includes(fam), rel(f) + ' ' + fam);
    assert.ok(!/Inter|JetBrains/.test(link[0]), rel(f) + ' still asks for the old fonts');
  }
});
await test('nothing in the pages, styles or scripts still names Inter or JetBrains Mono', () => {
  const hits = files.filter((f) => /\.(html|css|js)$/.test(f) && f !== join(pub, 'js/brand.js')).filter((f) => /["' ,(]Inter["' ,;)]|JetBrains/.test(read(f))).map(rel);
  assert.deepEqual(hits, []);
});
await test('monospace is only used for real codes, tokens and lists, never for ordinary labels', () => {
  const ALLOWED = new Set(['css/tapin.css', 'admin/admin.css', 'gate/gate.css', 'i/invite.css', 'app/app.css', 'organiser/organiser.css', 'residence/residence.css', 'js/mfa-ui.js']);
  const users = files.filter((f) => /\.(css|js)$/.test(f) && /var\(--mono\)/.test(read(f))).map(rel);
  for (const u of users) assert.ok(ALLOWED.has(u), u + ' uses the monospace font');
  for (const [f, label] of [['css/tapin.css', /\.eyebrow\{font-family:var\(--body\)/], ['home.css', /^(?![\s\S]*var\(--mono\))/], ['office/office.css', /^(?![\s\S]*var\(--mono\))/], ['css/notify.css', /^(?![\s\S]*var\(--mono\))/], ['play/play.css', /^(?![\s\S]*var\(--mono\))/]]) assert.match(read(join(pub, f)), label, f);
  const css = read(join(pub, 'css/tapin.css'));
  for (const sel of ['.input.code', '.input.otp', '.mono']) assert.match(css, new RegExp(sel.replace('.', '\\.') + '\\{font-family:var\\(--mono\\)'), sel + ' keeps a monospace font');
});
await test('the content security policy lets the font files through', () => {
  const h = read(join(pub, '_headers')); assert.match(h, /style-src [^;]*https:\/\/fonts\.googleapis\.com/); assert.match(h, /font-src https:\/\/fonts\.gstatic\.com/);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log('Failed: ' + failures.join('; ')); process.exit(1); }

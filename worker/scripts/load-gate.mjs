// Load test for the gate path (a door scanner checking tickets), to run against STAGING.
//
//   node scripts/load-gate.mjs --base https://tap-in-staging.<account>.workers.dev --tickets 5000 --concurrency 40 --repeat 0.1
//
// What it does: signs in as a throwaway organiser (staging's demo sign-in), creates one event with one zone, imports N ticket codes, then
// plays the entrance: `concurrency` scanners check tickets as fast as they can for `--seconds` (or until every ticket was scanned once).
// A share of scans (`--repeat`, default 10%) re-scan a ticket that was already let in, the thing a crowd does constantly, which must be
// refused as "already used". It then downloads the offline list a scanner caches before going offline, and reports.
//
// It refuses to run against a site that is not in demo sign-in mode (so it cannot be pointed at production by mistake), and it needs
// the staging site's rate limits to allow one network address to scan: the gate's own limits only count failed keys and unreadable
// codes, which this test never sends. Run it from a machine near your users (Lagos) as well as from a cloud machine.
//
// Pass marks (override with flags): no 5xx, no wrong answers, p95 under 800 ms, p99 under 2000 ms.
import { performance } from 'node:perf_hooks';

const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i > -1 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : dflt; };
const base = String(arg('base', '')).replace(/\/+$/, '');
const TICKETS = Number(arg('tickets', 2000));
const CONC = Number(arg('concurrency', 30));
const SECONDS = Number(arg('seconds', 60));
const REPEAT = Math.min(0.9, Math.max(0, Number(arg('repeat', 0.1))));
const P95 = Number(arg('p95', 800)), P99 = Number(arg('p99', 2000));
if (!/^https?:\/\//.test(base) || !(TICKETS >= 10 && TICKETS <= 19000)) { console.error('Usage: node scripts/load-gate.mjs --base https://<staging host> [--tickets 2000] [--concurrency 30] [--seconds 60] [--repeat 0.1]'); process.exit(2); }

let cookie = '';
async function api(method, path, body, headers = {}) {
  const res = await fetch(base + '/api' + path, { method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
  let data = null; try { data = await res.json(); } catch { /* no body */ }
  return { status: res.status, data };
}
const die = (m) => { console.error('\n' + m); process.exit(1); };

// ---- set up -------------------------------------------------------------------------------------------------------------------------
const cfg = await api('GET', '/config');
if (cfg.status !== 200) die('Could not read /api/config from ' + base);
if (cfg.data.otp_mode !== 'demo') die('Refusing to run: this site is not in demo sign-in mode (otp_mode = ' + cfg.data.otp_mode + '). Load tests are for staging only.');
const email = `loadtest-${Date.now()}@example.com`;
const otp = await api('POST', '/auth/otp/request', { identifier: email });
if (otp.status !== 200 || !otp.data.dev_code) die('Could not sign in: ' + JSON.stringify(otp.data));
if ((await api('POST', '/auth/otp/verify', { identifier: email, code: otp.data.dev_code })).status !== 200) die('Sign-in code was refused.');
const ev = await api('POST', '/events', { name: 'Load test ' + new Date().toISOString().slice(0, 16), zones: ['Gate'], tiers: [{ name: 'GA', zones: ['Gate'] }] });
if (ev.status !== 201) die('Could not create the event: ' + JSON.stringify(ev.data));
const eventId = ev.data.event.id, gateKey = ev.data.gate_key, zoneId = ev.data.zones[0].id, tierId = ev.data.tiers[0].id;
// Hex only: the server folds look-alike letters together (O/0, I/L/1), which would make different codes collide.
const codes = Array.from({ length: TICKETS }, (_, i) => `LT${Date.now().toString(16)}${i.toString(16).padStart(5, '0')}`.toUpperCase());
process.stdout.write(`Importing ${TICKETS} tickets… `);
for (let i = 0; i < codes.length; i += 1000) {
  const r = await api('POST', `/events/${eventId}/guests/import`, { tier_id: tierId, rows: codes.slice(i, i + 1000).map((code, k) => ({ code, name: 'Load Test ' + (i + k) })) });
  if (r.status !== 201) die('Import failed: ' + JSON.stringify(r.data));
}
console.log('done.');

// ---- the entrance -------------------------------------------------------------------------------------------------------------------
const lat = [], statuses = {}, answers = {};
let wrong = 0, next = 0, scans = 0;
const firstDone = new Set(); // tickets that have been let in once (so a repeat of one of them must be refused)
const deadline = performance.now() + SECONDS * 1000;
async function scan(token, expect) {
  const t0 = performance.now();
  let res, data = null;
  try {
    res = await fetch(base + '/api/gate/scan', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + gateKey }, body: JSON.stringify({ token, zone_id: zoneId }) });
    try { data = await res.json(); } catch { /* no body */ }
  } catch { statuses.network = (statuses.network || 0) + 1; return; }
  lat.push(performance.now() - t0); scans++;
  statuses[res.status] = (statuses[res.status] || 0) + 1;
  const key = res.status + ' ' + (data && data.result) + (data && data.reason ? ' / ' + data.reason : '');
  answers[key] = (answers[key] || 0) + 1;
  if (res.status !== 200 || !data || data.result !== expect.result || (expect.reason && data.reason !== expect.reason)) { wrong++; if (wrong <= 3) console.log('  unexpected:', JSON.stringify({ token, expected: expect, got: data })); }
  else if (expect.result === 'granted') firstDone.add(token);
}
async function worker(id) {
  while (performance.now() < deadline) {
    const again = firstDone.size > 0 && Math.random() < REPEAT;
    if (again) { const arr = [...firstDone]; await scan(arr[Math.floor(Math.random() * arr.length)], { result: 'denied', reason: 'already_used' }); continue; }
    const i = next++;
    if (i >= codes.length) return; // every ticket has been scanned once: the entrance is done
    await scan(codes[i], { result: 'granted' });
  }
}
console.log(`Scanning with ${CONC} scanners for up to ${SECONDS}s (${Math.round(REPEAT * 100)}% repeats)…`);
const t0 = performance.now();
await Promise.all(Array.from({ length: CONC }, (_, i) => worker(i)));
const secs = (performance.now() - t0) / 1000;

// ---- the offline list a scanner caches (a big download at the start of the night) ----------------------------------------------------
const lt0 = performance.now();
const listRes = await fetch(base + '/api/gate/list', { headers: { Authorization: 'Bearer ' + gateKey } });
const listBytes = (await listRes.arrayBuffer()).byteLength;
const listMs = performance.now() - lt0;

// ---- report -------------------------------------------------------------------------------------------------------------------------
lat.sort((a, b) => a - b);
const pct = (p) => lat.length ? lat[Math.min(lat.length - 1, Math.floor((p / 100) * lat.length))] : NaN;
const fx = (n) => (Number.isFinite(n) ? n.toFixed(0) + ' ms' : 'n/a');
const fives = Object.entries(statuses).filter(([s]) => /^5/.test(s) || s === 'network').reduce((t, [, n]) => t + n, 0);
console.log(`\n${scans} scans in ${secs.toFixed(1)}s = ${(scans / secs).toFixed(1)} scans/second with ${CONC} scanners`);
console.log(`latency  p50 ${fx(pct(50))}   p95 ${fx(pct(95))}   p99 ${fx(pct(99))}   max ${fx(lat[lat.length - 1])}`);
console.log('answers ', answers);
console.log('statuses', statuses);
console.log(`offline list: ${(listBytes / 1024).toFixed(0)} KiB for ${TICKETS} tickets in ${fx(listMs)} (status ${listRes.status})`);
const grantedOnce = [...firstDone].length;
const checks = [
  ['no server errors or dropped connections', fives === 0, fives + ' failed'],
  ['every answer was the right one (granted once, then already used)', wrong === 0, wrong + ' wrong'],
  [`p95 under ${P95} ms`, pct(95) <= P95, fx(pct(95))],
  [`p99 under ${P99} ms`, pct(99) <= P99, fx(pct(99))],
  ['the offline list downloaded', listRes.status === 200, 'status ' + listRes.status]
];
console.log('');
let failed = 0;
for (const [label, ok, note] of checks) { if (!ok) failed++; console.log((ok ? ' pass  ' : ' FAIL  ') + label + (ok ? '' : '  (' + note + ')')); }
console.log(`\n${grantedOnce} of ${TICKETS} tickets were let in during the run.`);
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed. Record the numbers and the date in docs/LAUNCH_PLAN.md.');
process.exit(failed ? 1 : 0);

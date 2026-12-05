// Asks a deployed Tap In site whether it is ready for real users, using only its public /api/config (booleans, no secrets).
//   node scripts/check-live.mjs https://www.tap-in.world
// Exit code 0 = no blockers, 1 = at least one blocker. For the full list (checkout, payments, staff, push, hosts) sign in to the team
// console and open /api/admin/readiness.
const base = String(process.argv[2] || '').replace(/\/+$/, '');
if (!/^https:\/\//.test(base)) { console.error('Usage: node scripts/check-live.mjs https://<host>'); process.exit(2); }
const res = await fetch(base + '/api/config').catch((e) => { console.error('Could not reach ' + base + ': ' + e.message); process.exit(2); });
if (!res.ok) { console.error('GET /api/config answered ' + res.status); process.exit(2); }
const c = await res.json();
const rows = [
  ['OTP_MODE is not demo', c.otp_mode !== 'demo', 'blocker', 'otp_mode = ' + c.otp_mode],
  ['SECRET_PEPPER is set and long enough', c.configured === true, 'blocker', c.problem || ''],
  ['RESEND_API_KEY + EMAIL_FROM are set', c.email === true, c.otp_mode === 'live' ? 'blocker' : 'warn', 'email sign-in fallback'],
  ['SMS provider is connected', c.sms === true, 'warn', 'phone sign-in'],
  ['Ticket checkout is off or live (not demo/mock)', !['demo', 'mock'].includes(c.checkout), 'blocker', 'checkout = ' + c.checkout]
];
let blockers = 0;
for (const [label, ok, level, note] of rows) {
  if (!ok && level === 'blocker') blockers++;
  console.log((ok ? ' ok      ' : level === 'blocker' ? ' BLOCKER ' : ' warn    ') + label + (note && !ok ? '  (' + note + ')' : ''));
}
if (c.delivery_problem) { blockers++; console.log(' BLOCKER ' + c.delivery_problem); }
console.log(blockers ? '\n' + blockers + ' blocker(s): do not invite real users yet.' : '\nNo blockers.');
process.exit(blockers ? 1 : 0);

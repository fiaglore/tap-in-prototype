// What a ticket costs the buyer, what the organiser receives, and what Tap In keeps, for a given commission, so the rates can be chosen
// with numbers in front of you.   node scripts/fee-sim.mjs [bps] [flat_naira] [qty]
//   node scripts/fee-sim.mjs 500 100        5% + N100 per ticket
//
// It uses the same maths as the server (src/lib/fees.js). Paystack's own fee is an ASSUMPTION (Nigeria local cards: 1.5% + N100, the N100
// waived under N2,500, capped at N2,000): check Paystack's current pricing page and change the constants below before relying on the result.
import { priceOrder } from '../src/lib/fees.js';

const bps = process.argv[2] ?? '500', flatNaira = Number(process.argv[3] ?? 100), qty = Number(process.argv[4] ?? 1);
const env = { PLATFORM_COMMISSION_BPS: bps, PLATFORM_FLAT_KOBO: String(Math.round(flatNaira * 100)) };
const PS = { pct: 0.015, flatKobo: 10000, flatWaivedBelowKobo: 250000, capKobo: 200000 };
const processor = (total) => Math.min(PS.capKobo, Math.round(total * PS.pct) + (total < PS.flatWaivedBelowKobo ? 0 : PS.flatKobo));
const N = (k) => '₦' + (k / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 });
const pad = (s, n) => String(s).padStart(n);

console.log(`Commission ${bps / 100}% + ${N(env.PLATFORM_FLAT_KOBO)} per ticket, ${qty} ticket(s) per order. Tap In bears Paystack's fee (assumed 1.5% + ₦100, cap ₦2,000).\n`);
console.log('ticket      mode     buyer pays   organiser gets   commission   Paystack fee   Tap In keeps   buyer extra');
for (const naira of [1000, 2000, 3000, 5000, 10000, 20000, 50000, 100000]) {
  for (const mode of ['pass', 'absorb']) {
    const p = priceOrder(env, { unitKobo: naira * 100, qty, feeMode: mode });
    const fee = processor(p.total_kobo), keeps = p.commission_kobo - fee;
    console.log(`${pad(N(naira * 100), 9)}  ${mode.padEnd(7)} ${pad(N(p.total_kobo), 12)} ${pad(N(p.organiser_payable_kobo), 16)} ${pad(N(p.commission_kobo), 12)} ${pad(N(fee), 14)} ${pad(N(keeps), 14)} ${pad(p.buyer_fee_kobo ? '+' + (p.buyer_fee_kobo / (naira * 100 * qty) * 100).toFixed(1) + '%' : '-', 12)}`);
  }
}
console.log('\n"Tap In keeps" can go negative on cheap tickets: that is the signal to raise the flat fee or the minimum ticket price.');

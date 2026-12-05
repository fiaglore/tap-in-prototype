// Organiser payout account: where an organiser's ticket money goes. Tap In never holds it: the payment provider splits every payment
// between Tap In's commission and the organiser's bank account at the moment of payment (see lib/payments/paystack.js).
import { HttpError, cleanText, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { take } from '../lib/limits.js';
import { checkoutMode } from '../lib/payments/provider.js';
import { call, paystackConfigured } from '../lib/payments/paystack.js';

// The organiser's own bank details only make sense when a provider that splits payments is connected.
function needProvider(env) {
  if (checkoutMode(env) !== 'live' || String(env.PAYMENT_PROVIDER || '').toLowerCase() !== 'paystack' || !paystackConfigured(env)) {
    throw new HttpError(503, 'payments_not_connected', 'Online ticket payments are not open yet, so there is nothing to set up.');
  }
}
const out = (a) => (a ? { bank_name: a.bank_name, account_name: a.account_name, account_last4: a.account_last4, business_name: a.business_name, updated_at: a.updated_at } : null);

// GET /api/payout-account  -> the saved account (never the full number), and whether setting one up is possible yet
export async function getAccount({ env, user }) {
  const a = await env.DB.prepare('SELECT * FROM payout_accounts WHERE user_id = ?1').bind(user.id).first();
  const open = checkoutMode(env) === 'live' && String(env.PAYMENT_PROVIDER || '').toLowerCase() === 'paystack' && paystackConfigured(env);
  return json({ account: out(a), available: open }, 200, { 'Cache-Control': 'no-store' });
}

// GET /api/payout-account/banks
export async function banks({ env }) {
  needProvider(env);
  const list = await call(env, 'GET', '/bank?country=nigeria&currency=NGN&perPage=200');
  return json({ banks: (Array.isArray(list) ? list : []).filter((b) => b && b.code && b.name && b.active !== false).map((b) => ({ code: String(b.code), name: String(b.name) })) }, 200, { 'Cache-Control': 'private, max-age=3600' });
}

const clean = (b) => {
  const number = String(b.account_number ?? '').replace(/\s/g, '');
  if (!/^\d{10}$/.test(number)) throw new HttpError(400, 'invalid_account_number', 'A Nigerian bank account number has 10 digits.');
  const code = String(b.bank_code ?? '');
  if (!/^[0-9A-Za-z\-]{2,12}$/.test(code)) throw new HttpError(400, 'invalid_bank', 'Choose your bank.');
  return { number, code };
};

// POST /api/payout-account/resolve { bank_code, account_number } -> the name the bank has on that account, to confirm before saving
export async function resolve({ request, env, user }) {
  needProvider(env);
  const { number, code } = clean(await readJson(request));
  if (!(await take(env.DB, 'payout:resolve:' + user.id, 20, 3600))) throw new HttpError(429, 'rate_limited', 'Too many lookups. Try again later.');
  const d = await call(env, 'GET', `/bank/resolve?account_number=${number}&bank_code=${encodeURIComponent(code)}`, undefined, { fail: 'The bank could not find that account. Check the number and the bank.' });
  return json({ account_name: String(d.account_name || '') });
}

// PUT /api/payout-account { bank_code, account_number, business_name }
// The provider re-checks the account with the bank; the name the bank returns is what is saved, so it is the organiser who is paid.
export async function saveAccount({ request, env, user }) {
  needProvider(env);
  const b = await readJson(request);
  const { number, code } = clean(b);
  const business = cleanText(b.business_name, 'business_name', { min: 2, max: 80 });
  if (!(await take(env.DB, 'payout:save:' + user.id, 5, 3600))) throw new HttpError(429, 'rate_limited', 'Too many changes. Try again later.');
  const existing = await env.DB.prepare('SELECT subaccount_code FROM payout_accounts WHERE user_id = ?1').bind(user.id).first();
  // percentage_charge 0: the split is a flat commission set per payment (transaction_charge), never a fixed share.
  const body = { business_name: business, settlement_bank: code, account_number: number, percentage_charge: 0 };
  const d = existing
    ? await call(env, 'PUT', '/subaccount/' + encodeURIComponent(existing.subaccount_code), body)
    : await call(env, 'POST', '/subaccount', body, { fail: 'The bank could not confirm that account. Check the number and the bank.' });
  if (!d || !d.subaccount_code) throw new HttpError(502, 'provider_error', 'The payment provider did not confirm the account. Try again.');
  const now = nowSec();
  await env.DB.prepare(
    `INSERT INTO payout_accounts (user_id, provider, subaccount_code, bank_code, bank_name, account_name, account_last4, business_name, created_at, updated_at)
     VALUES (?1, 'paystack', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
     ON CONFLICT (user_id) DO UPDATE SET subaccount_code = ?2, bank_code = ?3, bank_name = ?4, account_name = ?5, account_last4 = ?6, business_name = ?7, updated_at = ?8`
  ).bind(user.id, String(d.subaccount_code), code, d.settlement_bank ? String(d.settlement_bank).slice(0, 80) : null, String(d.account_name || business).slice(0, 120), number.slice(-4), business, now).run();
  return json({ account: out(await env.DB.prepare('SELECT * FROM payout_accounts WHERE user_id = ?1').bind(user.id).first()) });
}

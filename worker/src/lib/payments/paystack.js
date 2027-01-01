// Paystack (https://paystack.com) adapter. Needs the secret PAYSTACK_SECRET_KEY (sk_test_... for staging, sk_live_... for production):
//   npx wrangler secret put PAYSTACK_SECRET_KEY
// and in wrangler.jsonc: "TICKET_CHECKOUT": "live", "PAYMENT_PROVIDER": "paystack", plus PLATFORM_COMMISSION_BPS / PLATFORM_FLAT_KOBO.
// Point Paystack's webhook (Settings > API Keys & Webhooks) at  https://<main host>/api/webhooks/payments/paystack
//
// Money flow (Tap In never holds organiser money): every payment is a split transaction. The organiser's Paystack sub-account receives
// total - commission, Tap In's main account receives the commission (transaction_charge), and the main account bears Paystack's own fee,
// which matches src/lib/fees.js (the provider's fee is recorded as a Tap In cost, not taken from the organiser).
//
// Items marked VERIFY below were written from Paystack's public documentation and have not been run against Paystack's sandbox:
// run the staging checklist in docs/LAUNCH_PLAN.md (item 11) before taking real money.
import { HttpError, hmacHexSha512, safeEqual } from '../util.js';

const base = (env) => String(env.PAYSTACK_BASE_URL || 'https://api.paystack.co').replace(/\/+$/, '');
const key = (env) => {
  const k = String(env.PAYSTACK_SECRET_KEY || '');
  if (!/^sk_(test|live)_[A-Za-z0-9]{8,}$/.test(k)) throw new HttpError(503, 'payment_not_connected', 'Online payment is not open yet.');
  return k;
};
export const paystackConfigured = (env) => /^sk_(test|live)_[A-Za-z0-9]{8,}$/.test(String(env.PAYSTACK_SECRET_KEY || ''));

// One call to Paystack. Provider detail goes to the logs, never to the person, and never the key.
export async function call(env, method, path, body, { fail = 'The payment provider could not complete that. Try again in a moment.' } = {}) {
  let res;
  try {
    res = await fetch(base(env) + path, {
      method, headers: { Authorization: 'Bearer ' + key(env), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000)
    });
  } catch { throw new HttpError(502, 'provider_unreachable', 'Could not reach the payment provider. Try again.'); }
  let j = null;
  try { j = await res.json(); } catch { /* no body */ }
  if (!res.ok || !j || j.status !== true) {
    console.error('Paystack', method, path, res.status, String(j && j.message || '').slice(0, 200));
    throw new HttpError(res.status === 404 || res.status === 400 ? 400 : 502, 'provider_error', fail, { provider_message: res.status === 400 ? String(j && j.message || '').slice(0, 160) : undefined });
  }
  return j.data;
}

const TYPES = {
  'charge.success': 'charge.success',
  'refund.processed': 'refund.processed',
  'charge.dispute.create': 'dispute.opened'
};

export default {
  name: 'paystack',
  splits: true,
  configured: paystackConfigured,

  // order.commission_kobo goes to Tap In (transaction_charge, in kobo); the rest goes to the organiser's sub-account.
  async initialize(env, { order, email, callbackUrl, split }) {
    if (!email) throw new HttpError(400, 'email_required', 'Add an email address to your account before paying: the payment provider needs one for your receipt.');
    const body = {
      email, amount: order.total_kobo, currency: order.currency, reference: order.provider_ref, callback_url: callbackUrl,
      metadata: { order_id: order.id, event_id: order.event_id },
      ...(split ? { subaccount: split.subaccount, transaction_charge: order.commission_kobo, bearer: 'account' } : {})
    };
    const d = await call(env, 'POST', '/transaction/initialize', body);
    if (!d.authorization_url) throw new HttpError(502, 'provider_error', 'The payment provider did not give a payment page. Try again.');
    return { checkout_url: d.authorization_url, provider_ref: d.reference || order.provider_ref };
  },

  // Paystack signs the raw body with HMAC-SHA512 under the secret key (header x-paystack-signature).
  async parseWebhook(env, raw, headers) {
    const k = key(env);
    const sig = String(headers.get('x-paystack-signature') || '').toLowerCase();
    if (!sig || !safeEqual(sig, await hmacHexSha512(k, raw))) throw new HttpError(401, 'bad_signature', 'Webhook signature is not valid.');
    let b;
    try { b = JSON.parse(raw); } catch { throw new HttpError(400, 'bad_json', 'Webhook body is not valid JSON.'); }
    const d = b.data || {};
    let type = TYPES[b.event] || 'other';
    // VERIFY: a closed dispute reports its outcome in data.resolution. "merchant-accepted" means Tap In accepted the chargeback (money lost);
    // "declined" means the dispute was decided in our favour. Anything else is left for a person to look at.
    if (b.event === 'charge.dispute.resolve') type = d.resolution === 'merchant-accepted' ? 'dispute.lost' : d.resolution === 'declined' ? 'dispute.won' : 'other';
    if (b.event === 'charge.failed' || b.event === 'paymentrequest.failed') type = 'other'; // an abandoned or failed attempt leaves the order to expire on its own
    const ref = b.event === 'refund.processed' ? d.transaction_reference : b.event && b.event.startsWith('charge.dispute') ? d.transaction && d.transaction.reference : d.reference;
    return {
      event_key: String(b.event || '') + ':' + String(d.id ?? d.refund_reference ?? ''),
      type, provider_ref: String(ref || ''),
      amount_kobo: Number.isInteger(d.amount) ? d.amount : null,
      currency: String(d.currency || 'NGN'),
      processor_fee_kobo: Number.isInteger(d.fees) ? d.fees : 0,
      card_sig: d.authorization && typeof d.authorization.signature === 'string' ? d.authorization.signature.slice(0, 100) : null
    };
  },

  // Refunds come back out of what the split paid: VERIFY on a test transaction how Paystack debits the sub-account for a split payment.
  async refund(env, { provider_ref, amount_kobo }) {
    const d = await call(env, 'POST', '/refund', { transaction: provider_ref, amount: amount_kobo, currency: 'NGN' }, { fail: 'The payment provider could not refund this payment.' });
    return { refund_ref: String(d.id || d.reference || 'paystack-refund') };
  }
};

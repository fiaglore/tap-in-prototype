// "Is this deployment safe for real users?" Answers from the configuration the running Worker actually sees, so it checks the live
// account rather than the file in the repository. Reports whether each setting is present, never its value.
import { demoOnProduction, emailConfigured, otpMode, smsConfigured } from './otp-delivery.js';
import { pushEnabled } from './push.js';
import { fcmEnabled } from './fcm.js';
import { paystackConfigured } from './payments/paystack.js';
import { feeConfig } from './fees.js';
import { staffList } from './staff.js';

export function readiness(env) {
  const checks = [];
  const add = (id, level, label, detail) => checks.push({ id, level, label, detail });
  const mode = otpMode(env);
  const pepper = String(env.SECRET_PEPPER || '');

  if (mode === 'demo') add('otp_mode', 'blocker', 'Sign-in codes are not demo', 'OTP_MODE is "demo" (or unset): the sign-in code is shown on screen and anyone can sign in as anyone. Set it to "firebase" or "live".');
  else add('otp_mode', 'ok', 'Sign-in codes are not demo', 'OTP_MODE is "' + mode + '".');
  if (demoOnProduction(env)) add('demo_guard', 'blocker', 'Demo sign-in on a production host', 'The Worker is in demo mode with real hostnames set, so it refuses to send codes.');

  if (!pepper) add('secret_pepper', 'blocker', 'SECRET_PEPPER is set', 'Missing. Every pass, session and code depends on it: npx wrangler secret put SECRET_PEPPER.');
  else if (pepper.length < 32) add('secret_pepper', 'blocker', 'SECRET_PEPPER is set', 'Set but shorter than 32 characters.');
  else add('secret_pepper', 'ok', 'SECRET_PEPPER is set', 'Present and long enough.');

  const email = emailConfigured(env);
  if (!env.RESEND_API_KEY) add('resend', mode === 'live' ? 'blocker' : 'warn', 'RESEND_API_KEY is set', 'Missing. ' + (mode === 'live' ? 'Email sign-in cannot send.' : 'There is no fallback when Firebase\'s daily email cap is used up.') + ' npx wrangler secret put RESEND_API_KEY.');
  else if (!email) add('resend', 'blocker', 'RESEND_API_KEY is set', 'The key is set but EMAIL_FROM is not, so nothing can be sent.');
  else add('resend', 'ok', 'RESEND_API_KEY is set', 'Key and sender are both set.');

  if (smsConfigured(env)) add('sms', 'ok', 'Text messages (phone sign-in)', 'A provider is set up.');
  else add('sms', 'warn', 'Text messages (phone sign-in)', 'No SMS provider is set up, so phone numbers cannot sign in. Set SMS_PROVIDER and its secrets (see src/lib/otp-delivery.js).');

  if (mode === 'firebase' && !env.FIREBASE_API_KEY) add('firebase', 'blocker', 'Firebase key', 'OTP_MODE is "firebase" but FIREBASE_API_KEY is not set.');
  if (env.TICKET_CHECKOUT === 'demo' || env.TICKET_CHECKOUT === 'mock') add('checkout', 'blocker', 'Ticket checkout is not demo', 'TICKET_CHECKOUT is "' + env.TICKET_CHECKOUT + '": paid tickets are issued without taking money. Use "off" or "live".');
  if (env.TICKET_CHECKOUT === 'live') {
    const prov = String(env.PAYMENT_PROVIDER || '').toLowerCase();
    if (prov !== 'paystack') add('provider', 'blocker', 'Payment provider', 'TICKET_CHECKOUT is "live" but PAYMENT_PROVIDER is "' + prov + '": only "paystack" is built.');
    else if (!paystackConfigured(env)) add('provider', 'blocker', 'PAYSTACK_SECRET_KEY is set', 'Missing, or not a Paystack secret key (sk_live_... / sk_test_...). Checkout stays closed.');
    else add('provider', /^sk_test_/.test(String(env.PAYSTACK_SECRET_KEY)) ? 'warn' : 'ok', 'Paystack', /^sk_test_/.test(String(env.PAYSTACK_SECRET_KEY)) ? 'A TEST key is set: no real money moves. Use sk_live_ in production.' : 'A live key is set.');
    if (!feeConfig(env)) add('fees', 'blocker', 'Commission is set', 'PLATFORM_COMMISSION_BPS is not set, so paid checkout is closed.');
  }
  if (String(env.PAYMENTS_MODE || '').toLowerCase() === 'demo') add('payments', 'blocker', 'Wallet payments are not demo', 'PAYMENTS_MODE is "demo": balances are play money. Use "off" or "live".');
  if (!staffList(env).length) add('staff', 'warn', 'Team console has staff', 'STAFF_IDENTIFIERS is empty, so nobody can open the team console.');
  add('push', pushEnabled(env) ? 'ok' : 'warn', 'Browser push', pushEnabled(env) ? 'VAPID keys are set.' : 'VAPID_PRIVATE_KEY is missing: notifications reach the in-app inbox only.');
  add('native_push', fcmEnabled(env) ? 'ok' : 'warn', 'Phone app push (FCM)', fcmEnabled(env) ? 'FCM service account is set.' : 'FCM_SERVICE_ACCOUNT is missing: the phone apps are not buzzed when closed (needs the Firebase project from the Google Play / Apple accounts).');
  for (const h of ['MAIN_HOST', 'BUSINESS_HOST', 'RESIDENCE_HOST']) if (!String(env[h] || '').trim()) add(h.toLowerCase(), 'warn', h + ' is set', 'Missing: links between the products will not point to their own hosts.');

  const blockers = checks.filter((c) => c.level === 'blocker').length;
  return { ready: blockers === 0, blockers, warnings: checks.filter((c) => c.level === 'warn').length, checks };
}

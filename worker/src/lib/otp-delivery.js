// Sending one-time codes. This is the one place that talks to an SMS or email provider.
//
// OTP_MODE=demo  No message is sent. The route returns the code to the browser so the flow can be
//                tried end to end. Anyone can then sign in as any phone number, so demo mode is only
//                for trying the product, never for real events.
// OTP_MODE=live  A real provider must be wired in below. Until one is, this refuses to send rather
//                than quietly falling back to demo behaviour.
//
// OTP_MODE=firebase  Email only. Firebase Authentication emails a sign-in link (see lib/firebase.js).
//                     No domain needed. Phone numbers are refused until an SMS provider exists.
//
// Email through Resend (https://resend.com): set the secret RESEND_API_KEY (`wrangler secret put RESEND_API_KEY`) and EMAIL_FROM
// (an address on a domain verified in Resend, in wrangler.jsonc). Then:
//   - OTP_MODE=live      sign-in is a 6-digit code emailed by Resend (phone numbers are refused until an SMS provider exists);
//   - OTP_MODE=firebase  Firebase still emails the link, and when Firebase's daily cap on sign-in emails is used up the code is
//                        emailed by Resend instead (routes/auth.js), so sign-in keeps working.
// Text messages: set SMS_PROVIDER to "termii" or "africastalking" and store the provider's key as a secret.
//   Termii:           secret TERMII_API_KEY; vars SMS_SENDER_ID (an approved sender ID), optional TERMII_CHANNEL ("dnd" by default, so codes reach
//                     numbers on Nigeria's Do-Not-Disturb list; use "generic" only for a sender that is not DND-approved) and TERMII_BASE_URL.
//   Africa's Talking: secret AT_API_KEY; vars AT_USERNAME, optional SMS_SENDER_ID (omit it to use the shared sender) and AT_SANDBOX=1 for testing.
// With a provider set up, phone numbers work in both "live" and "firebase" mode (email still goes by link or by Resend).

import { HttpError } from './util.js';
import { setState } from './state.js';

export const smsProvider = (env) => {
  const p = String(env.SMS_PROVIDER || '').toLowerCase();
  if (p === 'termii') return env.TERMII_API_KEY && env.SMS_SENDER_ID ? 'termii' : null;
  if (p === 'africastalking' || p === 'at') return env.AT_API_KEY && env.AT_USERNAME ? 'africastalking' : null;
  return null;
};
// True when a text-message provider is fully set up (a name, its key and what it needs besides).
export const smsConfigured = (env) => !!smsProvider(env);

// Calls a provider and turns every failure into one plain message. Provider details go to the logs, never the response; never the key, never the code.
async function callProvider(name, url, init, accepted) {
  let res;
  try { res = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) }); }
  catch { throw new HttpError(502, 'sms_unreachable', 'Could not reach the text message service. Try again.'); }
  let body = null;
  try { body = await res.json(); } catch { /* no body */ }
  if (!res.ok || !accepted(body)) {
    console.error(name + ' SMS failed:', res.status, JSON.stringify(body || {}).slice(0, 200));
    throw new HttpError(502, 'sms_failed', 'The text message could not be sent. Try again in a moment.');
  }
}

async function sendSms(env, to, text) {
  const which = smsProvider(env);
  if (!which) throw new HttpError(503, 'otp_provider_not_configured', 'Text message sending is not set up yet.');
  if (which === 'termii') {
    const base = String(env.TERMII_BASE_URL || 'https://api.ng.termii.com').replace(/\/+$/, '');
    // Termii wants the number in international form without the plus.
    return callProvider('Termii', base + '/api/sms/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: env.TERMII_API_KEY, to: to.replace(/^\+/, ''), from: env.SMS_SENDER_ID, sms: text, type: 'plain', channel: env.TERMII_CHANNEL || 'dnd' })
    }, (b) => !!b && (b.code === 'ok' || !!b.message_id));
  }
  const host = env.AT_SANDBOX === '1' || env.AT_SANDBOX === 'true' ? 'api.sandbox.africastalking.com' : 'api.africastalking.com';
  const form = new URLSearchParams({ username: env.AT_USERNAME, to, message: text });
  if (env.SMS_SENDER_ID) form.set('from', env.SMS_SENDER_ID);
  // 100 processed, 101 sent, 102 queued. Anything else (invalid number, blacklisted, insufficient balance) is a failure.
  return callProvider("Africa's Talking", `https://${host}/version1/messaging`, {
    method: 'POST', headers: { apiKey: env.AT_API_KEY, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString()
  }, (b) => { const r = b && b.SMSMessageData && b.SMSMessageData.Recipients; return Array.isArray(r) && r.length > 0 && r.every((x) => [100, 101, 102].includes(Number(x.statusCode))); });
}

// True when Resend is set up: an API key and a From address.
export const emailConfigured = (env) => !!(env.RESEND_API_KEY && env.EMAIL_FROM);

export async function sendEmail(env, to, subject, text) {
  if (!emailConfigured(env)) throw new HttpError(503, 'otp_provider_not_configured', 'Email sending is not set up yet.');
  let res;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text }),
      signal: AbortSignal.timeout(8000)
    });
  } catch {
    await setState(env, 'email.resend_fail', { code: 'unreachable' });
    throw new HttpError(502, 'email_unreachable', 'Could not reach the email service. Try again.');
  }
  if (!res.ok) {
    let detail = '';
    try { detail = String((await res.json()).message || '').slice(0, 200); } catch { /* no body */ }
    console.error('Resend failed:', res.status, detail); // never the key, never the code
    await setState(env, 'email.resend_fail', { code: 'http_' + res.status, detail: res.status === 403 || res.status === 422 ? detail.slice(0, 120) : undefined });
    throw new HttpError(502, 'email_failed', 'The email could not be sent. Try again in a moment.');
  }
}

// "demo" | "firebase" | "live". Anything unrecognised falls back to demo only if unset; a typo is treated as demo too,
// which is why /api/config reports the mode so you can see what is running.
export const otpMode = (env) => {
  const m = String(env.OTP_MODE || 'demo').toLowerCase();
  return m === 'live' || m === 'firebase' ? m : 'demo';
};
// Demo mode hands the sign-in code to whoever asks, so anyone could sign in as anyone. It is for local use and staging only: a Worker that
// has real hostnames configured (MAIN_HOST) and is still in demo mode is a misconfigured production, and refuses to send or show codes.
export const demoOnProduction = (env) => otpMode(env) === 'demo' && !!String(env.MAIN_HOST || '').trim() && env.ALLOW_DEMO_OTP !== '1';
export const isDemo = (env) => otpMode(env) === 'demo';
export const isFirebase = (env) => otpMode(env) === 'firebase';

export async function deliverOtp(env, { kind, to, code }) {
  if (demoOnProduction(env)) throw new HttpError(503, 'otp_demo_on_production', 'Sign-in is not set up on this site yet. Please try again later.');
  if (isDemo(env)) return { demo: true };
  if (kind === 'phone') await sendSms(env, to, `Your Tap In code is ${code}. It works for 10 minutes. Do not share it with anyone.`);
  else await sendEmail(env, to, 'Your Tap In sign-in code', `Your Tap In code is ${code}. It works for 10 minutes. Do not share it with anyone. If you did not ask for it, you can ignore this email.`);
  return { demo: false };
}

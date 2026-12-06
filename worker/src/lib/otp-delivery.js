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
// For text messages (Nigerian numbers), Termii or Africa's Talking are common choices; implement sendSms below the same way.

import { HttpError } from './util.js';
import { setState } from './state.js';

async function sendSms(/* env, to, text */) {
  throw new HttpError(503, 'otp_provider_not_configured', 'Text message sending is not set up yet.');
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
export const isDemo = (env) => otpMode(env) === 'demo';
export const isFirebase = (env) => otpMode(env) === 'firebase';

export async function deliverOtp(env, { kind, to, code }) {
  if (isDemo(env)) return { demo: true };
  const text = `Your Tap In code is ${code}. It works for 10 minutes. Do not share it with anyone. If you did not ask for it, you can ignore this email.`;
  if (kind === 'phone') await sendSms(env, to, text);
  else await sendEmail(env, to, 'Your Tap In sign-in code', text);
  return { demo: false };
}

// Cloudflare Turnstile: a bot check on sign-in codes and checkout. Off until the secret TURNSTILE_SECRET is set (and the site key
// TURNSTILE_SITE_KEY, which the pages read from /api/config). When on, a request without a passing token is refused.
import { HttpError } from './util.js';

export const turnstileOn = (env) => !!(env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY);

export async function verifyTurnstile(env, request, token) {
  if (!turnstileOn(env)) return;
  const t = typeof token === 'string' ? token.slice(0, 2048) : '';
  if (!t) throw new HttpError(400, 'challenge_required', 'Please complete the quick check and try again.');
  let ok = false;
  try {
    const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: t });
    const ip = request.headers.get('CF-Connecting-IP'); if (ip) body.set('remoteip', ip);
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body, signal: AbortSignal.timeout(6000) });
    ok = !!(await res.json()).success;
  } catch { throw new HttpError(503, 'challenge_unavailable', 'The quick check could not be completed. Try again in a moment.'); }
  if (!ok) throw new HttpError(400, 'challenge_failed', 'That check did not pass. Reload the page and try again.');
}

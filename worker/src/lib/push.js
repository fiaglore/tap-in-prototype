// Web push (RFC 8030) with VAPID (RFC 8292), sent with no body: the browser's service worker asks the server what is new.
// Needs two settings: VAPID_PUBLIC_KEY (a variable) and VAPID_PRIVATE_KEY (a secret). Without them push is simply off and
// the in-app inbox still works.
import { base64url } from './util.js';

const enc = new TextEncoder();
const fromB64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export const pushEnabled = (env) => !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);

// Only the browser makers' own push services. A person must not be able to make the server call any address they like.
const PUSH_HOSTS = /^(fcm\.googleapis\.com|[a-z0-9-]+\.push\.services\.mozilla\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com|web\.push\.apple\.com|[a-z0-9.-]+\.push\.apple\.com)$/i;
export function validEndpoint(raw) {
  try {
    const u = new URL(String(raw));
    return u.protocol === 'https:' && !u.port && !u.username && PUSH_HOSTS.test(u.hostname) && String(raw).length <= 700;
  } catch { return false; }
}

let keyCache = { pub: null, key: null };
async function signingKey(env) {
  if (keyCache.pub === env.VAPID_PUBLIC_KEY && keyCache.key) return keyCache.key;
  const pub = fromB64u(env.VAPID_PUBLIC_KEY); // 0x04 | x (32) | y (32)
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: base64url(pub.slice(1, 33)), y: base64url(pub.slice(33, 65)), d: env.VAPID_PRIVATE_KEY, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  keyCache = { pub: env.VAPID_PUBLIC_KEY, key };
  return key;
}

export async function vapidHeader(env, endpoint, now) {
  const head = base64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = base64url(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: now + 12 * 3600, sub: env.VAPID_SUBJECT || 'mailto:hello@tap-in.world' })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await signingKey(env), enc.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${base64url(sig)}, k=${env.VAPID_PUBLIC_KEY}`;
}

// Wake one browser. Returns the HTTP status (0 if the push service could not be reached).
export async function wake(env, sub, now) {
  try {
    const res = await fetch(sub.endpoint, { method: 'POST', headers: { Authorization: await vapidHeader(env, sub.endpoint, now), TTL: '3600', Urgency: 'normal', 'Content-Length': '0' } });
    return res.status;
  } catch { return 0; }
}

// Native phone push through Firebase Cloud Messaging (HTTP v1). One sender covers Android, and iPhone too once an APNs key is uploaded to
// the Firebase project (Project settings > Cloud Messaging). Nothing here runs until the secret FCM_SERVICE_ACCOUNT is set: the whole
// service-account JSON from Firebase (Project settings > Service accounts > Generate new private key), stored with
//   npx wrangler secret put FCM_SERVICE_ACCOUNT
//
// What a lock screen shows: the notification's title only, by default (for example "Someone is at the gate for 12 Palm Close"). Text goes
// through Google's servers, so it is kept short and generic; set NATIVE_PUSH_BODY=1 to send the longer body as well.
import { base64url } from './util.js';

const enc = new TextEncoder();
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
export const CHANNEL_ID = 'tapin-alerts';

export function serviceAccount(env) {
  if (!env.FCM_SERVICE_ACCOUNT) return null;
  try {
    const a = typeof env.FCM_SERVICE_ACCOUNT === 'string' ? JSON.parse(env.FCM_SERVICE_ACCOUNT) : env.FCM_SERVICE_ACCOUNT;
    return a && a.project_id && a.client_email && a.private_key ? a : null;
  } catch { return null; }
}
export const fcmEnabled = (env) => !!serviceAccount(env);

const pemToDer = (pem) => Uint8Array.from(atob(String(pem).replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
let cached = { key: null, token: null, exp: 0, k: null };

// A short-lived Google access token for the service account (cached for most of its hour).
export async function accessToken(env, now = Math.floor(Date.now() / 1000), fetcher = fetch) {
  const sa = serviceAccount(env);
  if (!sa) return null;
  if (cached.k === sa.private_key && cached.token && cached.exp - 60 > now) return cached.token;
  const head = base64url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = base64url(enc.encode(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 })));
  if (cached.k !== sa.private_key) cached = { k: sa.private_key, key: await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']), token: null, exp: 0 };
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', cached.key, enc.encode(`${head}.${claims}`)));
  const res = await fetcher('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${base64url(sig)}` }).toString(),
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) throw new Error('google token ' + res.status);
  const j = await res.json();
  cached.token = j.access_token; cached.exp = now + Number(j.expires_in || 3600);
  return cached.token;
}

// Send one message to one phone. Returns 'ok', 'gone' (the token is dead: delete it) or 'failed' (try again another time).
export async function sendToDevice(env, device, m, { now, fetcher = fetch } = {}) {
  try {
    const sa = serviceAccount(env);
    const token = await accessToken(env, now, fetcher);
    if (!sa || !token) return 'failed';
    const message = {
      token: device.token,
      notification: { title: String(m.title || 'Tap In').slice(0, 100), ...(env.NATIVE_PUSH_BODY === '1' && m.body ? { body: String(m.body).slice(0, 200) } : {}) },
      data: { url: m.url || '/', kind: String(m.kind || '').slice(0, 60) },
      android: { priority: 'HIGH', ttl: '3600s', notification: { channel_id: CHANNEL_ID, tag: m.tag || undefined } },
      apns: { headers: { 'apns-priority': '10' }, payload: { aps: { sound: 'default' } } }
    };
    const res = await fetcher(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ message }), signal: AbortSignal.timeout(8000)
    });
    if (res.ok) return 'ok';
    const body = await res.json().catch(() => ({}));
    const code = String(body?.error?.details?.find?.((d) => d.errorCode)?.errorCode || body?.error?.status || '');
    console.error('FCM send failed:', res.status, code); // never the token, never the key
    return res.status === 404 || code === 'UNREGISTERED' ? 'gone' : 'failed';
  } catch (err) {
    console.error('FCM error:', err && err.message ? err.message : err);
    return 'failed';
  }
}

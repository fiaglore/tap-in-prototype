// Runs the real Worker code in-process against the SQLite-backed D1 stand-in.
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import worker from '../src/index.js';
import { createD1 } from './d1-shim.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = join(root, 'migrations');
export const schema = readdirSync(migrationsDir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => readFileSync(join(migrationsDir, f), 'utf8'))
  .join('\n');
export const PEPPER = 'test-pepper-0123456789-0123456789-0123456789';

export function makeEnv(extra = {}) {
  return {
    DB: createD1(schema),
    SECRET_PEPPER: PEPPER,
    OTP_MODE: 'demo',
    ALLOW_DEMO_OTP: '1', // tests set real-looking hostnames while in demo mode; test/launch-readiness.mjs turns this off to prove the guard
    PAYMENTS_MODE: 'demo',
    TICKET_CHECKOUT: 'demo',
    ORGANISER_IDENTIFIERS: '',
    ASSETS: { fetch: async () => new Response('asset', { status: 200 }) },
    ...extra
  };
}

// A browser-like client: keeps its own cookie jar and source address.
export function client(env, ip = '10.0.0.1', host = 'tapin.test') {
  const jar = new Map(); // cookie name -> value; the app and the console each have their own
  async function call(method, path, { body, headers = {}, raw } = {}) {
    const h = { 'CF-Connecting-IP': ip, ...headers };
    if (jar.size && !h.Cookie) h.Cookie = [...jar].map(([k, v]) => k + '=' + v).join('; ');
    let payload;
    if (body !== undefined) {
      if (!h['Content-Type']) h['Content-Type'] = 'application/json';
      payload = raw ? body : JSON.stringify(body);
    }
    const res = await worker.fetch(new Request('https://' + host + path, { method, headers: h, body: payload }), env, {
      waitUntil() {}
    });
    const set = res.headers.get('set-cookie');
    if (set) {
      const [name, ...rest] = set.split(';')[0].split('=');
      if (/Max-Age=0/i.test(set)) jar.delete(name); else jar.set(name, rest.join('='));
    }
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: res.status, body: data, headers: res.headers, setCookie: set };
  }
  return {
    get: (p, o) => call('GET', p, o),
    post: (p, body, o) => call('POST', p, { body, ...o }),
    patch: (p, body, o) => call('PATCH', p, { body, ...o }),
    put: (p, body, o) => call('PUT', p, { body, ...o }),
    del: (p, o) => call('DELETE', p, o),
    call,
    ip,
    cookies: () => Object.fromEntries(jar)
  };
}

// Sign a person in through the real OTP flow (demo mode returns the code).
export async function signIn(env, identifier, ip, name, host) {
  const c = client(env, ip, host);
  const r = await c.post('/api/auth/otp/request', { identifier });
  if (r.status !== 200) throw new Error('otp request failed: ' + JSON.stringify(r.body));
  const v = await c.post('/api/auth/otp/verify', { identifier, code: r.body.dev_code });
  if (v.status !== 200) throw new Error('otp verify failed: ' + JSON.stringify(v.body));
  if (name) await c.patch('/api/me', { name });
  return c;
}

// A short log of the service's own failures (migration 0032), for the support console's Errors page. It records what a person could
// not have caused: unhandled exceptions and 5xx answers. Never a user, an address, a request body or a header, and the message has
// anything that looks like an email, a number or a token blanked. Writing never breaks the request that failed.
import { newId, nowSec } from './util.js';
import { take } from './limits.js';

export const ERROR_KEEP_DAYS = 14;
export const ERROR_MAX_ROWS = 5000;

export const scrub = (text) => String(text || '')
  .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
  .replace(/\+?\d[\d\s-]{6,}\d/g, '[number]')
  .replace(/[A-Za-z0-9_-]{24,}/g, '[token]')
  .replace(/\s+/g, ' ').trim().slice(0, 200);

// /api/events/abc123.../orders/xyz -> /api/events/:id/orders/:id
export const normPath = (path) => String(path || '').split('/').map((seg) => (/^[A-Za-z0-9_-]{16,}$/.test(seg) || /^\d+$/.test(seg) ? ':id' : seg)).join('/').slice(0, 120);

export async function recordError(env, request, err, status) {
  try {
    if (!(await take(env.DB, 'errlog', 200, 3600))) return;          // a storm of the same failure fills the hour's allowance, not the table
    const path = normPath(new URL(request.url).pathname);
    const code = String((err && err.code) || (err && err.name) || 'server_error').slice(0, 60);
    await env.DB.prepare('INSERT INTO error_events (id, at, method, path, status, code, message) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)')
      .bind(newId(10), nowSec(), request.method, path, status, code, scrub(err && err.message)).run();
  } catch { /* the table is not there yet, or the database is the thing failing */ }
}

export async function purgeErrors(env) {
  const now = nowSec();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM error_events WHERE at < ?1').bind(now - ERROR_KEEP_DAYS * 86400),
    env.DB.prepare('DELETE FROM error_events WHERE id IN (SELECT id FROM error_events ORDER BY at DESC LIMIT -1 OFFSET ?1)').bind(ERROR_MAX_ROWS)
  ]);
}

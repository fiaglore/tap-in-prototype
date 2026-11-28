// Scheduled reminders. Each one has a tag, so running every 15 minutes never sends the same reminder twice.
import { nowSec } from './util.js';
import { tell } from './inbox.js';

const LIMIT = 2000;

// Every run: the day before an event, and the hour before it opens (people holding an active ticket).
export async function remindEvents(env, ctx, now = nowSec()) {
  const win = async (from, to) => (await env.DB.prepare(
    `SELECT p.id AS pass_id, p.user_id, e.id AS event_id, e.name, e.starts_at FROM passes p JOIN events e ON e.id = p.event_id
     WHERE p.status = 'active' AND e.kind = 'event' AND e.starts_at >= ?1 AND e.starts_at < ?2 LIMIT ${LIMIT}`
  ).bind(from, to).all()).results;
  for (const r of await win(now + 23 * 3600, now + 24 * 3600)) {
    await tell(env, ctx, [r.user_id], { area: 'app', topic: 'events', kind: 'event.tomorrow', event_id: r.event_id, tag: 'tomorrow:' + r.pass_id, dedupe_secs: 3 * 86400, title: `${r.name} is tomorrow`, body: 'Your pass is ready in the Tap In app.', url: '/app/#passes' });
  }
  for (const r of await win(now + 45 * 60, now + 60 * 60)) {
    await tell(env, ctx, [r.user_id], { area: 'app', topic: 'events', kind: 'event.soon', event_id: r.event_id, tag: 'soon:' + r.pass_id, dedupe_secs: 86400, title: `${r.name} starts in about an hour`, body: 'Open Tap In and have your pass ready.', url: '/app/#passes' });
  }
}

// Daily: access that ends within a day (visitors, contractors, anything with an end date).
export async function remindExpiring(env, ctx, now = nowSec()) {
  const rows = (await env.DB.prepare(
    `SELECT p.id AS pass_id, p.user_id, e.id AS event_id, e.name FROM passes p JOIN events e ON e.id = p.event_id
     WHERE p.status = 'active' AND p.expires_at > ?1 AND p.expires_at <= ?2 LIMIT ${LIMIT}`
  ).bind(now, now + 24 * 3600).all()).results;
  for (const r of rows) {
    await tell(env, ctx, [r.user_id], { area: 'app', topic: 'access', kind: 'access.expiring', event_id: r.event_id, tag: 'expiring:' + r.pass_id, dedupe_secs: 3 * 86400, title: 'Your access ends soon', body: `Your pass for ${r.name} stops working within a day.`, url: '/app/#passes' });
  }
}

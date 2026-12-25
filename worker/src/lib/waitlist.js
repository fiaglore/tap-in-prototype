// Waiting list helpers. A place "opens" when a ticket type that was full has room again.
import { nowSec } from './util.js';
import { tell } from './inbox.js';

const HOLD_SECS = 24 * 3600;   // someone we told in the last day is assumed to be about to buy, so their place is not offered twice

// Tell the earliest people waiting for this ticket type that there is room. Never throws: it runs after the action that freed the place.
export async function placesOpened(env, ctx, eventId, tierId) {
  try {
    const t = await env.DB.prepare('SELECT capacity, name FROM tiers WHERE id = ?1 AND event_id = ?2').bind(tierId, eventId).first();
    if (!t || t.capacity === null) return 0;
    const issued = (await env.DB.prepare("SELECT COUNT(*) AS n FROM invites WHERE tier_id = ?1 AND status != 'revoked'").bind(tierId).first()).n;
    const now = nowSec();
    const holding = (await env.DB.prepare('SELECT COUNT(*) AS n FROM waitlist WHERE tier_id = ?1 AND notified_at > ?2').bind(tierId, now - HOLD_SECS).first()).n;
    const room = t.capacity - issued - holding;
    if (room <= 0) return 0;
    const next = (await env.DB.prepare('SELECT user_id FROM waitlist WHERE tier_id = ?1 AND notified_at IS NULL ORDER BY created_at LIMIT ?2').bind(tierId, room).all()).results.map((r) => r.user_id);
    if (!next.length) return 0;
    const ev = await env.DB.prepare('SELECT name FROM events WHERE id = ?1').bind(eventId).first();
    await env.DB.prepare('UPDATE waitlist SET notified_at = ?3 WHERE tier_id = ?1 AND user_id IN (SELECT value FROM json_each(?2))').bind(tierId, JSON.stringify(next), now).run();
    await tell(env, ctx, next, { area: 'app', topic: 'events', kind: 'waitlist.open', event_id: eventId, title: `A ticket opened up: ${ev ? ev.name : 'your event'}`,
      body: `${t.name} has room again. Tickets go to whoever gets there first.`, url: `/e/?id=${eventId}` });
    return next.length;
  } catch (err) { console.error('waiting list failed', err && err.message ? err.message : err); return 0; }
}

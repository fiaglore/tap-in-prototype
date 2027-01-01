import { forgotten } from './forgot-out.js';
// Scheduled reminders. Each one has a tag, so running every 15 minutes never sends the same reminder twice.
import { nowSec } from './util.js';
import { tell, officeStaffIds } from './inbox.js';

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

// Offices that asked for it: people who should be in by now and have not been seen. One digest per access group per day,
// sent to the owner and security staff, once the group's start time plus its grace and the office's delay has passed.
const weekday = (d) => (d + 3) % 7; // 0 = Monday
const GRACE_MIN = 15;
export async function remindAbsences(env, ctx, now = nowSec()) {
  const offices = (await env.DB.prepare("SELECT id, name, tz_offset_min, absence_delay_min FROM events WHERE kind = 'workplace' AND absence_alerts = 1 LIMIT 500").all()).results;
  for (const o of offices) {
    const local = now + o.tz_offset_min * 60;
    const day = Math.floor(local / 86400);
    const nowMin = Math.floor((local % 86400) / 60);
    const dayStart = day * 86400 - o.tz_offset_min * 60;
    const tiers = (await env.DB.prepare("SELECT id, name, days_mask, from_min, to_min FROM tiers WHERE event_id = ?1 AND NOT (days_mask = 127 AND from_min = 0 AND to_min = 1440)").bind(o.id).all()).results;
    for (const t of tiers) {
      if (!(t.days_mask & (1 << weekday(day)))) continue;
      const due = t.from_min + GRACE_MIN + o.absence_delay_min;
      // too early, or the day is over for this group (an overnight shift carries on past midnight, so only the start matters)
      if (nowMin < due || (t.from_min < t.to_min && nowMin >= t.to_min)) continue;
      const missing = (await env.DB.prepare(
        `SELECT u.name FROM passes p JOIN users u ON u.id = p.user_id
         WHERE p.event_id = ?1 AND p.tier_id = ?2 AND p.status = 'active' AND (p.expires_at IS NULL OR p.expires_at > ?3) AND p.created_at < ?4
           AND NOT EXISTS (SELECT 1 FROM scans s WHERE s.pass_id = p.id AND s.result = 'granted' AND s.at >= ?4)
         ORDER BY u.name LIMIT 200`
      ).bind(o.id, t.id, now, dayStart).all()).results;
      if (!missing.length) continue;
      const names = missing.slice(0, 3).map((m) => (m.name || 'Unnamed').split(/\s+/).map((w, i, a) => (i === 0 || i < a.length - 1 ? w : w[0] + '.')).join(' '));
      const hh = String(Math.floor(t.from_min / 60)).padStart(2, '0') + ':' + String(t.from_min % 60).padStart(2, '0');
      await tell(env, ctx, await officeStaffIds(env, o.id), {
        area: 'console', topic: 'checkin', kind: 'absence.digest', event_id: o.id, tag: `absent:${o.id}:${day}:${t.id}`, dedupe_secs: 86400,
        title: `${missing.length} ${missing.length === 1 ? 'person has' : 'people have'} not arrived`,
        body: `${t.name} (starts ${hh}): ${names.join(', ')}${missing.length > 3 ? `, and ${missing.length - 3} more` : ''}`,
        url: `/offices/#/e/${o.id}/performance`
      });
    }
  }
}

// Forgot to scan out: people still scanned in after their shift ended. Each is nudged once a day; the office gets one summary.
export async function remindExits(env, ctx, now = nowSec()) {
  const offices = (await env.DB.prepare("SELECT id, name, tz_offset_min, exit_delay_min FROM events WHERE kind = 'workplace' AND exit_reminders = 1 LIMIT 500").all()).results;
  for (const o of offices) {
    const list = await forgotten(env, o, now);
    if (!list.length) continue;
    const day = Math.floor((now + o.tz_offset_min * 60) / 86400);
    for (const f of list) {
      await tell(env, ctx, [f.user_id], { area: 'app', topic: 'checkin', kind: 'exit.forgot', event_id: o.id, tag: `exit:${o.id}:${day}:${f.pass_id}`, dedupe_secs: 86400, product: 'business',
        title: 'Did you forget to scan out?', body: `You are still scanned in at ${o.name}. If you have left, your office can close it out. If you are still there, check out from the check-in screen.`, url: '/app/' });
    }
    const names = list.slice(0, 3).map((m) => (m.name || 'Unnamed').split(/\s+/).map((w, i, a) => (i === 0 || i < a.length - 1 ? w : w[0] + '.')).join(' '));
    await tell(env, ctx, await officeStaffIds(env, o.id), { area: 'console', topic: 'checkin', kind: 'exit.digest', event_id: o.id, tag: `exitdigest:${o.id}:${day}`, dedupe_secs: 86400,
      title: `${list.length} ${list.length === 1 ? 'person has' : 'people have'} not scanned out`, body: `${names.join(', ')}${list.length > 3 ? `, and ${list.length - 3} more` : ''}. Close them out from On site now.`, url: `/offices/#/e/${o.id}/onsite` });
  }
}

// Post-event feedback: people who came (were scanned in) are asked how it went, once, between 5 hours and 3 days after it started.
export async function askFeedback(env, ctx, now = nowSec()) {
  const rows = (await env.DB.prepare(
    `SELECT DISTINCT p.user_id, e.id AS event_id, e.name FROM passes p JOIN events e ON e.id = p.event_id
     WHERE e.kind = 'event' AND e.feedback_off = 0 AND e.starts_at < ?1 AND e.starts_at > ?2
       AND EXISTS (SELECT 1 FROM scans s WHERE s.pass_id = p.id AND s.result = 'granted')
       AND NOT EXISTS (SELECT 1 FROM event_feedback f WHERE f.event_id = e.id AND f.user_id = p.user_id) LIMIT ${LIMIT}`
  ).bind(now - 5 * 3600, now - 3 * 86400).all()).results;
  for (const r of rows) {
    await tell(env, ctx, [r.user_id], { area: 'app', topic: 'events', kind: 'event.feedback', event_id: r.event_id, tag: `feedback:${r.event_id}:${r.user_id}`, dedupe_secs: 7 * 86400,
      title: `How was ${r.name}?`, body: 'Tell the organiser in a few taps. It is anonymous.', url: `/feedback/#${r.event_id}` });
  }
}

// Messages to attendees: an organiser (Tap In Events) or an office owner (Tap In Office) writes to everyone with a pass, or to a group.
// It lands in each person's Tap In inbox (and rings their phone unless switched off); email too, if asked and set up. Owner only, a
// confirm step on the client, a count check here, and three messages a day per event or office.
import { HttpError, cleanText, newId, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { take } from '../lib/limits.js';
import { tell } from '../lib/inbox.js';
import { emailConfigured, sendEmail } from '../lib/otp-delivery.js';
import { accessibleEvent, ownedEvent } from './events.js';

export const MESSAGES_PER_DAY = 3;
const EMAIL_CAP = 500;

// The groups a message can go to, and who is in each. Passes that are cancelled never count.
async function audiences(env, ev) {
  const office = ev.kind === 'workplace';
  const now = nowSec();
  const tz = Number((await env.DB.prepare('SELECT tz_offset_min FROM events WHERE id = ?1').bind(ev.id).first())?.tz_offset_min || 0);
  const dayStart = Math.floor((now + tz * 60) / 86400) * 86400 - tz * 60;   // midnight today, office time
  const tiers = (await env.DB.prepare('SELECT id, name FROM tiers WHERE event_id = ?1 ORDER BY rowid').bind(ev.id).all()).results;
  const base = `SELECT DISTINCT p.user_id AS uid FROM passes p JOIN users u ON u.id = p.user_id WHERE p.event_id = ?1 AND p.status = 'active' AND u.suspended_at IS NULL AND NOT EXISTS (SELECT 1 FROM event_message_mutes mm WHERE mm.user_id = p.user_id AND mm.event_id = p.event_id)`;
  const defs = [{ key: 'all', label: office ? 'All staff and visitors' : 'Everyone with a pass', sql: base, args: [] }];
  for (const t of tiers) defs.push({ key: 'tier:' + t.id, label: t.name, sql: base + ' AND p.tier_id = ?2', args: [t.id] });
  if (office) {
    // On site now: came in today and has not been scanned out since.
    defs.push({ key: 'on_site', label: 'On site now', args: [dayStart], sql: base + ` AND EXISTS (SELECT 1 FROM scans s WHERE s.pass_id = p.id AND s.result = 'granted' AND s.at >= ?2
      AND NOT EXISTS (SELECT 1 FROM exits x WHERE x.pass_id = p.id AND x.at >= s.at))` });
    defs.push({ key: 'not_in', label: 'Not checked in today', args: [dayStart], sql: base + ` AND NOT EXISTS (SELECT 1 FROM scans s WHERE s.pass_id = p.id AND s.result = 'granted' AND s.at >= ?2)` });
  } else {
    defs.push({ key: 'checked_in', label: 'Checked in', args: [], sql: base + ` AND EXISTS (SELECT 1 FROM scans s WHERE s.pass_id = p.id AND s.result = 'granted')` });
    defs.push({ key: 'not_in', label: 'Not arrived yet', args: [], sql: base + ` AND NOT EXISTS (SELECT 1 FROM scans s WHERE s.pass_id = p.id AND s.result = 'granted')` });
  }
  return defs;
}
async function members(env, ev, def) {
  return (await env.DB.prepare(def.sql).bind(ev.id, ...def.args).all()).results.map((r) => r.uid);
}

// GET /api/events/:id/messages/audiences
export async function listAudiences({ env, user, params }) {
  const ev = await accessibleEvent(env, user, params.id);
  const defs = await audiences(env, ev);
  const out = [];
  for (const d of defs) out.push({ key: d.key, label: d.label, count: (await members(env, ev, d)).length });
  return json({ audiences: out, per_day: MESSAGES_PER_DAY, email_ready: emailConfigured(env) });
}

// GET /api/events/:id/messages
export async function listMessages({ env, user, params }) {
  const ev = await accessibleEvent(env, user, params.id);
  const rows = (await env.DB.prepare('SELECT id, sender, audience_label, title, body, push, email, recipients, emailed, created_at FROM event_messages WHERE event_id = ?1 ORDER BY created_at DESC LIMIT 100').bind(ev.id).all()).results;
  const read = new Map((await env.DB.prepare(
    `SELECT tag, COUNT(*) AS n FROM notifications WHERE event_id = ?1 AND tag LIKE 'msg:%' AND read_at IS NOT NULL GROUP BY tag`
  ).bind(ev.id).all()).results.map((r) => [r.tag, r.n]));
  return json({ messages: rows.map((r) => ({ ...r, read: read.get('msg:' + r.id) || 0 })), per_day: MESSAGES_PER_DAY });
}

// POST /api/events/:id/messages { audience, title, body, push?, email?, expect? }  (owner only)
export async function sendMessage({ request, env, user, params, ctx }) {
  const ev = await ownedEvent(env, user, params.id);
  const b = await readJson(request);
  const title = cleanText(b.title, 'title', { max: 80 });
  const body = cleanText(b.body, 'message', { max: 300 });
  const defs = await audiences(env, ev);
  const def = defs.find((d) => d.key === b.audience);
  if (!def) throw new HttpError(400, 'invalid_audience', 'Choose who this message is for.');
  const ids = await members(env, ev, def);
  if (!ids.length) throw new HttpError(400, 'nobody', 'Nobody is in that group right now.');
  // The screen showed a number and asked "are you sure?". If the group has changed since, say so instead of sending to a different crowd.
  if (b.expect !== undefined && Number(b.expect) !== ids.length) throw new HttpError(409, 'audience_changed', `That group now has ${ids.length} people, not ${b.expect}. Check and send again.`, { count: ids.length });
  if (!(await take(env.DB, 'evmsg:' + ev.id, MESSAGES_PER_DAY, 86400))) throw new HttpError(429, 'message_limit', `You can send ${MESSAGES_PER_DAY} messages a day. Try again tomorrow.`);
  const office = ev.kind === 'workplace';
  const id = newId(12);
  const push = b.push === false ? 0 : 1;
  const wantEmail = b.email === true && emailConfigured(env);
  const delivered = await tell(env, ctx, ids, {
    area: 'app', topic: office ? 'business' : 'events', kind: 'event.message', event_id: ev.id, tag: 'msg:' + id, dedupe_secs: 1,
    title: `${ev.name}: ${title}`.slice(0, 120), body, url: '/app/#passes', silent: !push
  });
  await env.DB.prepare('INSERT INTO event_messages (id, event_id, sender, audience, audience_label, title, body, push, email, recipients, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)')
    .bind(id, ev.id, user.email || user.phone || user.id, def.key, def.label, title, body, push, wantEmail ? 1 : 0, delivered, nowSec()).run();
  if (wantEmail) {
    const job = emailAll(env, id, ev, ids.slice(0, EMAIL_CAP), title, body);
    if (ctx && ctx.waitUntil) ctx.waitUntil(job); else await job;
  }
  return json({ message: { id, recipients: delivered, audience_label: def.label, email: wantEmail ? 1 : 0, email_ready: emailConfigured(env) } }, 201);
}

async function emailAll(env, id, ev, ids, title, body) {
  try {
    const rows = (await env.DB.prepare('SELECT email FROM users WHERE email IS NOT NULL AND id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(ids)).all()).results;
    let sent = 0;
    for (const r of rows) {
      try { await sendEmail(env, r.email, `${ev.name}: ${title}`, `${body}\n\n(This message is from the organiser of ${ev.name}, sent through Tap In.)`); sent++; } catch { /* one bad address must not stop the rest */ }
    }
    await env.DB.prepare('UPDATE event_messages SET emailed = ?2 WHERE id = ?1').bind(id, sent).run();
  } catch (err) { console.error('message email failed', err && err.message ? err.message : err); }
}

// POST /api/events/:id/messages/mute { muted }  (anyone with a pass: stop, or start again, hearing from this event or office)
export async function muteMessages({ request, env, user, params }) {
  const id = String(params.id).slice(0, 40);
  const b = await readJson(request);
  const has = await env.DB.prepare("SELECT 1 AS x FROM passes WHERE event_id = ?1 AND user_id = ?2 LIMIT 1").bind(id, user.id).first();
  if (!has) throw new HttpError(404, 'not_found', 'Event not found.');
  if (b.muted === false) await env.DB.prepare('DELETE FROM event_message_mutes WHERE user_id = ?1 AND event_id = ?2').bind(user.id, id).run();
  else await env.DB.prepare('INSERT OR IGNORE INTO event_message_mutes (user_id, event_id, created_at) VALUES (?1, ?2, ?3)').bind(user.id, id, nowSec()).run();
  return json({ muted: b.muted !== false });
}

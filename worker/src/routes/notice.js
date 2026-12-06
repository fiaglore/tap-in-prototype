// The site notice: one short message the team can show at the top of every Tap In page and app (maintenance, an outage, a heads-up),
// optionally ending by itself. Stored in system_state. Reading it is public and carries no cookies; changing it is for engineers and owners
// (lib/tiers.js, 'tech') and is audited. The text is shown as plain text, never as HTML.
import { HttpError, cleanText, nowSec } from '../lib/util.js';
import { json, readJson } from '../lib/http.js';
import { audit } from '../lib/staff.js';
import { clearState, getState, setState } from '../lib/state.js';
import { reasonOf } from './admin.js';

export const NOTICE_LEVELS = ['info', 'warn', 'bad'];
export const NOTICE_MAX_HOURS = 24 * 14;

const live = (n) => n && n.message && (!n.until || n.until > nowSec()) ? { message: n.message, level: NOTICE_LEVELS.includes(n.level) ? n.level : 'info', until: n.until || null, at: n.at } : null;

// GET /api/notice   public
export async function publicNotice({ env }) {
  const n = live(await getState(env, 'notice'));
  return json({ notice: n ? { message: n.message, level: n.level, until: n.until, at: n.at } : null }, 200, { 'Cache-Control': 'public, max-age=30' });
}

// GET /api/admin/notice
export async function getNotice({ env }) {
  const n = await getState(env, 'notice');
  return json({ notice: live(n), levels: NOTICE_LEVELS });
}

// POST /api/admin/notice { message, level, hours?, reason }   hours omitted: until someone clears it
export async function setNotice({ request, env, user: staff }) {
  const b = await readJson(request);
  const reason = reasonOf(b);
  const message = cleanText(b.message, 'message', { min: 5, max: 240 });
  const level = b.level === undefined ? 'info' : b.level;
  if (!NOTICE_LEVELS.includes(level)) throw new HttpError(400, 'invalid_level', 'Choose info, warning or problem.');
  let until = null;
  if (b.hours !== undefined && b.hours !== null && b.hours !== '') {
    const h = Number(b.hours);
    if (!Number.isFinite(h) || h < 0.25 || h > NOTICE_MAX_HOURS) throw new HttpError(400, 'invalid_hours', 'A notice can last from 15 minutes to 14 days, or until you clear it.');
    until = Math.round(nowSec() + h * 3600);
  }
  await setState(env, 'notice', { message, level, until });
  await audit(env, staff, 'notice.set', { type: 'system', id: 'notice', reason, detail: { level, until, message } });
  return json({ ok: true, notice: live(await getState(env, 'notice')) });
}

// POST /api/admin/notice/clear { reason }
export async function clearNotice({ request, env, user: staff }) {
  const reason = reasonOf(await readJson(request));
  await clearState(env, 'notice');
  await audit(env, staff, 'notice.clear', { type: 'system', id: 'notice', reason });
  return json({ ok: true });
}

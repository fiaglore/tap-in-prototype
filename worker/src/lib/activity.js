// The activity log: one line for every change made in Tap In Residence and in Events (Tap In Office is events with kind = 'workplace').
//
// It is written here, around the router, so that no change can be added without being recorded: any POST, PUT, PATCH or DELETE
// on one of these areas that succeeds leaves a row. It records the kind of change (which route), who made it, where (the estate
// or event) and which fields were sent. It never records what was typed, apart from a short list of harmless settings
// (on/off, a role, a status, a count, a name). Visit words, contact details, codes, selfies and keys are never stored.

import { newId, nowSec } from './util.js';

const RESIDENCE = /^\/api\/residence(\/|$)/;
const EVENTS = /^\/api\/(events|vendors|wallet|till|me\/passes|v1\/events|public\/events|webhooks\/payments|claim|invitation|checkin|gate\/walkin)(\/|$)/;
// Things that use POST but only look, or that are written down elsewhere on every use (a scan is a row in `scans`).
const NOT_CHANGES = new Set([
  'POST /api/residence/join/info', 'POST /api/residence/join/houses', 'POST /api/residence/estates/:id/gate/check',
  'POST /api/public/events/:id/quote', 'POST /api/gate/scan', 'POST /api/gate/sync',
  // Messages to and from the gate are written down in their own table (and erased after 30 days); a row per message would only add noise.
  'POST /api/residence/chat', 'POST /api/residence/estates/:id/chat/:tid'
]);

export function productOf(method, pattern) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return null;
  if (NOT_CHANGES.has(method + ' ' + pattern)) return null;
  const p = pattern.replace(/^\/api\/admin.*/, '');
  if (RESIDENCE.test(p)) return 'residence';
  if (EVENTS.test(p)) return 'events';
  return null;
}

// What the team reads. Routes not listed get a plain sentence made from their address.
const WORDS = {
  'POST /api/residence/regulars': 'Added a regular', 'PATCH /api/residence/regulars/:id': 'Changed a regular', 'POST /api/residence/regulars/:id/pause': 'Paused or resumed a regular', 'POST /api/residence/regulars/:id/word': 'Gave a regular a new word', 'DELETE /api/residence/regulars/:id': 'Removed a regular',
  'POST /api/residence/estates/:id/gate/ask': 'Asked a resident to approve a visitor', 'POST /api/residence/requests/:id/decide': 'Answered a gate request', 'POST /api/residence/estates/:id/gate/ask/:rid/cancel': 'Withdrew a gate request', 'POST /api/residence/estates/:id/gate/ask/:rid/admit': 'Let in a visitor a resident approved',
  'POST /api/residence/estates/:id/notices': 'Posted a notice', 'PATCH /api/residence/estates/:id/notices/:nid': 'Edited a notice', 'POST /api/residence/estates/:id/notices/:nid/pin': 'Pinned or unpinned a notice', 'DELETE /api/residence/estates/:id/notices/:nid': 'Deleted a notice',
  'POST /api/residence/estates': 'Created an estate', 'PATCH /api/residence/estates/:id': 'Changed an estate’s details',
  'POST /api/residence/estates/:id/units': 'Added houses', 'PATCH /api/residence/estates/:id/units/:unitId': 'Renamed a house', 'DELETE /api/residence/estates/:id/units/:unitId': 'Deleted a house',
  'POST /api/residence/estates/:id/residents': 'Added a resident', 'POST /api/residence/estates/:id/residents/import': 'Imported residents', 'PATCH /api/residence/estates/:id/residents/:rid': 'Changed a resident',
  'POST /api/residence/estates/:id/residents/:rid/remove': 'Removed a resident', 'POST /api/residence/estates/:id/staff': 'Added a manager or guard', 'POST /api/residence/estates/:id/staff/:sid/remove': 'Removed a manager or guard',
  'POST /api/residence/join/request': 'Asked to join an estate', 'POST /api/residence/estates/:id/join': 'Turned the join link on or off', 'POST /api/residence/estates/:id/join/rotate': 'Made a new join link',
  'POST /api/residence/estates/:id/join/requests/:rid/approve': 'Approved a join request', 'POST /api/residence/estates/:id/join/requests/:rid/decline': 'Declined a join request',
  'POST /api/residence/visits': 'Made a visit', 'POST /api/residence/visits/:id/cancel': 'Cancelled a visit', 'POST /api/residence/estates/:id/gate/admit': 'Let a visitor in at the gate', 'POST /api/residence/estates/:id/gate/refuse': 'Turned a visitor away at the gate',
  'POST /api/events': 'Created an event or office', 'PATCH /api/events/:id': 'Changed an event or office', 'POST /api/events/:id/tiers': 'Added a ticket or access group', 'PATCH /api/events/:id/tiers/:tierId': 'Changed a ticket or access group',
  'DELETE /api/events/:id/tiers/:tierId': 'Deleted a ticket or access group', 'POST /api/events/:id/zones': 'Added a door or area', 'PATCH /api/events/:id/zones/:zoneId': 'Renamed a door or area', 'DELETE /api/events/:id/zones/:zoneId': 'Deleted a door or area',
  'POST /api/events/:id/gate-key': 'Made a new gate key', 'POST /api/events/:id/stewards': 'Added a steward', 'POST /api/events/:id/stewards/:stewardId/revoke': 'Removed a steward',
  'POST /api/events/:id/guests': 'Invited guests', 'POST /api/events/:id/guests/import': 'Imported guests', 'POST /api/events/:id/wristbands': 'Made wristbands', 'POST /api/events/:id/guests/:guestId/revoke': 'Cancelled a guest’s invitation',
  'POST /api/invitation': 'Opened an invitation', 'POST /api/invitation/rsvp': 'Answered an invitation', 'POST /api/events/:id/invites': 'Made invite codes', 'POST /api/events/:id/invites/:inviteId/revoke': 'Revoked an invite',
  'POST /api/events/:id/people': 'Added people', 'POST /api/events/:id/passes/:passId/revoke': 'Revoked a pass', 'POST /api/claim': 'Claimed an invite', 'POST /api/gate/walkin': 'Let in a walk-in',
  'POST /api/events/:id/departments': 'Added a department', 'PATCH /api/events/:id/departments/:depId': 'Renamed a department', 'DELETE /api/events/:id/departments/:depId': 'Deleted a department',
  'POST /api/events/:id/people/profile': 'Changed a person’s profile', 'POST /api/events/:id/visitors/:guestId/checkout': 'Checked a visitor out', 'POST /api/events/:id/visitors': 'Added a visitor',
  'POST /api/events/:id/incidents': 'Reported an incident', 'POST /api/events/:id/incidents/:incidentId/resolve': 'Resolved an incident', 'POST /api/events/:id/members': 'Added an admin or viewer', 'POST /api/events/:id/members/:memberId/remove': 'Removed an admin or viewer',
  'PATCH /api/events/:id/checkin/settings': 'Changed self check-in settings', 'POST /api/checkin': 'Checked in', 'POST /api/wallet/topup': 'Topped up a wallet', 'POST /api/wallet/pay-code': 'Made a payment code',
  'POST /api/vendors': 'Created a vendor', 'PATCH /api/vendors/:id': 'Changed a vendor', 'POST /api/vendors/:id/till-key': 'Made a new till key', 'POST /api/vendors/:id/refunds': 'Refunded a sale', 'POST /api/vendors/:id/payout': 'Paid a vendor out',
  'POST /api/till/charge': 'Took a payment at a till', 'POST /api/public/events/:id/buy': 'Bought a ticket', 'POST /api/public/events/:id/checkout': 'Started a ticket purchase', 'POST /api/me/passes/:id/transfer': 'Passed a ticket on',
  'POST /api/events/:id/discounts': 'Made a discount', 'POST /api/events/:id/discounts/:discountId/revoke': 'Stopped a discount', 'POST /api/events/:id/orders/:orderId/refund': 'Refunded an order', 'POST /api/v1/events': 'Created an event through the API',
  'POST /api/webhooks/payments/:provider': 'A payment provider reported a payment'
};
export function describe(method, pattern) {
  const known = WORDS[method + ' ' + pattern];
  if (known) return known;
  const tail = pattern.split('/').filter((s) => s && !s.startsWith(':') && s !== 'api').join(' › ');
  return ({ POST: 'Changed', PUT: 'Replaced', PATCH: 'Changed', DELETE: 'Deleted' }[method] || 'Changed') + ': ' + tail;
}

// Values safe to keep. Everything else is recorded by name only.
const SAFE = new Set(['enabled', 'status', 'role', 'kind', 'listed', 'capacity', 'price_kobo', 'type', 'headcount', 'entry_mode', 'checkin_enabled', 'absence_alerts', 'name']);
// Routes where even the harmless values are left out, because they describe someone who is not a user (a stranger at the gate).
const FIELDS_ONLY = new Set(['POST /api/residence/estates/:id/gate/ask']);
export function detailOf(body, fieldsOnly = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return Array.isArray(body) ? { items: body.length } : null;
  const fields = Object.keys(body).slice(0, 30);
  const values = {};
  for (const k of fields) {
    const v = body[k];
    if (fieldsOnly) continue;
    if (SAFE.has(k) && (typeof v === 'boolean' || typeof v === 'number' || (typeof v === 'string' && v.length <= 60 && !/[\u0000-\u001f]/.test(v)))) values[k] = v;
    else if (Array.isArray(v)) values[k] = v.length + ' item' + (v.length === 1 ? '' : 's');
  }
  return { fields, ...(Object.keys(values).length ? { values } : {}) };
}

export async function readBodyForLog(request) {
  try {
    const text = await request.clone().text();
    if (!text || text.length > 200_000) return null;
    return JSON.parse(text);
  } catch { return null; }
}
async function newIdFrom(res) {
  try {
    if (!/json/.test(res.headers.get('content-type') || '')) return null;
    const j = await res.clone().json();
    if (j && typeof j === 'object') {
      if (typeof j.id === 'string') return j.id.slice(0, 40);
      for (const v of Object.values(j)) if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.id === 'string') return v.id.slice(0, 40);
    }
  } catch { /* nothing to find */ }
  return null;
}

// Called once per request, after the handler has answered. A failure here must never break the request itself.
export async function recordActivity(env, { product, method, pattern, params, user, status, body, response }) {
  try {
    const scope = params.id || null;
    const target = (await newIdFrom(response)) || Object.entries(params).filter(([k]) => k !== 'id').map(([, v]) => v)[0] || null;
    await env.DB.prepare(
      'INSERT INTO activity_log (id, at, product, actor_id, actor, action, summary, scope_id, target_id, status, detail) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)'
    ).bind(newId(14), nowSec(), product, user?.id || null, user ? user.email || user.phone || user.id : null, method + ' ' + pattern, describe(method, pattern),
      scope && String(scope).slice(0, 40), target && String(target).slice(0, 40), status, JSON.stringify(detailOf(body, FIELDS_ONLY.has(method + ' ' + pattern)))).run();
  } catch (err) { console.error('activity log failed', err && err.message); }
}

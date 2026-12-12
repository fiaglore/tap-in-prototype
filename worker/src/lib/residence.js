// Tap In Residence: the rules and helpers shared by its routes. Retention periods and limits are constants here so they are easy
// to find, review and change. A shorter period is always the safe direction.
import { HttpError, cleanText, normalisePhone, normaliseEmail } from './util.js';

// ---- Limits ----
export const MAX_ESTATES_PER_USER = 5;
export const MAX_UNITS_PER_ESTATE = 3000;
export const MAX_RESIDENTS_PER_UNIT = 12;
export const MAX_STAFF_PER_ESTATE = 60;
export const MAX_IMPORT_ROWS = 1000;

// ---- Retention (privacy: the NDPA asks for the minimum, kept no longer than needed) ----
export const REMOVED_RESIDENT_KEEP_DAYS = 30;      // a resident who was removed is erased this long afterwards
// Set now so later phases use one place. Nothing in phase 1 stores these yet.
export const ENTRY_LOG_KEEP_DAYS = 180;            // who came through the gate (phase 2)
export const VISIT_KEEP_DAYS = 90;                 // finished visits and their words (phase 2)
export const CHAT_KEEP_DAYS = 30;                  // gate / resident chat, kept for disputes (later)

// ---- Visits and the gate (phase 2) ----
export const VISIT_TYPES = ['guest', 'delivery', 'contractor'];
export const ENTRY_MODES = ['single', 'reentry', 'standing'];
export const MAX_ACTIVE_VISITS_PER_RESIDENT = 100;
export const MAX_VISIT_DAYS = 30;                  // longest window for a single or re-entry visit
export const MAX_VISIT_ADVANCE_DAYS = 90;          // how far ahead a visit can start
export const WRONG_TRIES_BEFORE_LOCK = 3;          // wrong words at one house ...
export const WRONG_TRY_WINDOW_SEC = 600;           // ... within ten minutes lock that house's word checks for the rest of the window
export const ESTATE_FAILS_BEFORE_ALERT = 6;        // wrong words anywhere in the estate within WRONG_TRY_ESTATE_WINDOW_SEC tell the managers
export const WRONG_TRY_ESTATE_WINDOW_SEC = 900;
export const ALERT_REPEAT_SEC = 1800;              // the same alert is not sent again for this long
export const DEFAULT_DELIVERY_HOURS = 12;
export const WORD_COOLDOWN_DAYS = 30;             // after a visit ends its word is not given to anyone else for this long (regular visitors excepted)

// ---- Residents registering themselves from a shared link ----
export const JOIN_REQUEST_KEEP_DAYS = 30;          // decided requests are erased this long afterwards
export const MAX_PENDING_JOIN_REQUESTS = 300;      // per estate, so a forwarded link cannot flood the manager
export const JOIN_REQUESTS_PER_PERSON_PER_DAY = 5;

// ---- Approve / deny at the gate (phase 3) ----
export const REQUEST_TTL_SEC = 180;                // a request waits this long for a resident; after that the guard may ask again
export const APPROVAL_USE_SEC = 300;               // an approval can be used for this long after it is given
export const MAX_PENDING_REQUESTS_PER_HOUSE = 3;
export const REQUESTS_PER_GUARD_PER_HOUR = 30;
export const REQUEST_KEEP_DAYS = 30;               // requests (and the guard's note about a visitor) are erased this long afterwards

// Regulars: people a resident lets in again and again, each with one word that does not expire (see routes/residence-regulars.js).
export const MAX_REGULARS_PER_RESIDENT = 20;
export const REGULAR_KINDS = ['family', 'help', 'driver', 'delivery', 'other'];
export const REGULAR_LABEL = { family: 'Family', help: 'House help', driver: 'Driver', delivery: 'Regular delivery', other: 'Regular' };

export const RESIDENT_ROLES = ['owner', 'tenant', 'member'];
export const STAFF_ROLES = ['manager', 'security'];

// Fold a house label so "12  Palm Close", "12 palm close" and "12 Palm Close." are one house. Slashes and dashes are kept:
// "1/2" and "12" are different houses.
export function unitKey(label) {
  return String(label ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}/\- ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
export const cleanUnitLabel = (v) => cleanText(v, 'house', { min: 1, max: 40 });

// Who the signed-in person is, for matching rows that were made for their phone or email.
export const myIdentifiers = (user) => [user.phone, user.email].filter(Boolean);

// A phone or email, or null. (Wraps parseIdentifier's two normalisers so the import can say which it was.)
export function contactOf(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (s.includes('@')) { const e = normaliseEmail(s); return e ? e : null; }
  return normalisePhone(s);
}

// ---- Pasted lists and CSV ----
// Splits one line on tab, semicolon, comma or pipe, honouring "quoted, fields". Spreadsheet pastes are tab-separated.
function splitLine(line) {
  const sep = line.includes('\t') ? '\t' : line.includes('|') ? '|' : line.includes(';') && !line.includes(',') ? ';' : ',';
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === sep) { out.push(cur.trim()); cur = ''; }
    else cur += c;
  }
  out.push(cur.trim());
  return out;
}

const HEADERS = {
  contact: /^(contact|phone|mobile|tel|telephone|email|e-?mail|phone ?(or|\/) ?email|identifier|number)$/i,
  unit: /^(house|unit|flat|apartment|apt|plot|address|home|house ?(no|number)|flat ?(no|number))$/i,
  name: /^(name|full ?name|resident)$/i,
  role: /^(role|type|status)$/i
};

// text -> [{ line, contact, unit, name, role }]. The columns are phone-or-email, house, name, then an optional role (owner, tenant
// or member). A first row of column names (in any order) is understood and skipped.
export function parseResidentList(text) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length > MAX_IMPORT_ROWS + 1) throw new HttpError(400, 'too_many_rows', `Import up to ${MAX_IMPORT_ROWS} people at a time.`);
  let order = ['contact', 'unit', 'name', 'role'];
  let start = 0;
  if (lines.length) {
    const first = splitLine(lines[0]);
    const mapped = first.map((c) => Object.keys(HEADERS).find((k) => HEADERS[k].test(c.trim())) || null);
    if (mapped.filter(Boolean).length >= 2 && mapped.includes('unit')) { order = mapped; start = 1; }
  }
  return lines.slice(start).map((l, i) => {
    const cells = splitLine(l);
    const row = { line: start + i + 1, contact: '', unit: '', name: '', role: '' };
    order.forEach((k, j) => { if (k && cells[j] !== undefined) row[k] = cells[j]; });
    return row;
  });
}

export function parseRole(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return 'owner';
  if (/^(owner|landlord|own)/.test(s)) return 'owner';
  if (/^(tenant|renter|rent)/.test(s)) return 'tenant';
  if (/^(member|family|household|dependant|dependent|spouse|child|other)/.test(s)) return 'member';
  return null;
}

// ---- The house picker (resident joining, guard at the gate) ----
export const HOUSE_LIST_MAX = 400;     // with nothing typed: the first this many houses, so an ordinary estate gets its whole list at once
export const HOUSE_SEARCH_MAX = 50;    // when something is typed
const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

// { houses: [{ id, label }], total } in natural order, so "Flat 2" comes before "Flat 10". Names only: never who lives there.
export async function listHouses(env, estateId, rawQuery) {
  const q = unitKey(rawQuery || '').slice(0, 40);
  const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
  const rows = (await env.DB.prepare("SELECT id, label, label_key FROM estate_units WHERE estate_id = ?1 AND (?2 = '' OR label_key LIKE ?3 ESCAPE '\\')").bind(estateId, q, like).all()).results;
  rows.sort((a, b) => (q ? (b.label_key === q) - (a.label_key === q) || (b.label_key.startsWith(q)) - (a.label_key.startsWith(q)) : 0) || byName.compare(a.label, b.label));
  const limit = q ? HOUSE_SEARCH_MAX : HOUSE_LIST_MAX;
  return { houses: rows.slice(0, limit).map((r) => ({ id: r.id, label: r.label })), total: rows.length };
}

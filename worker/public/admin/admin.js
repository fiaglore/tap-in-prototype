// The Tap In team's support console. Nothing here is public: the API answers "not found" to anyone who is not signed-in staff.
// Every change asks for a written reason first, and the server logs who did what, to whom, and why.
import { h, mount, toast, when, ago, download, wordmarkText } from '/js/dom.js';
import { api, get, post } from '/js/api.js';
import { signInFlow } from '/js/auth-ui.js?v=2';
import { mfaSetup, mfaVerify } from '/js/mfa-ui.js';

const root = document.getElementById('root');
// What this person's tier allows (the server enforces it too; the page only hides what would be refused).
const allowed = (cap) => !!(me && me.staff.can && me.staff.can[cap]);
let me = null; // the signed-in team member
const pending = {}; // a search carried from one page to the next

const REASONS = { already_used: 'Already used', no_zone_access: 'Wrong area', revoked: 'Cancelled pass', expired: 'Pass expired', outside_hours: 'Outside hours', stale_code: 'Old code / screenshot', static_pass: 'Screenshot or printout', invalid_token: 'Unreadable / fake', wrong_event: 'Other event', unknown: 'No reason given' };
const ACTIONS = {
  'user.view': 'Opened a person’s page', 'user.export': 'Exported a person’s data', 'user.sign_out': 'Signed a person out everywhere', 'user.send_link': 'Emailed a sign-in link',
  'user.clear_limits': 'Cleared sign-in limits', 'user.rename': 'Fixed a name', 'user.suspend': 'Suspended an account', 'user.restore': 'Restored an account', 'user.delete': 'Deleted an account',
  'pass.revoke': 'Revoked a pass', 'pass.restore': 'Restored a pass', 'invite.lookup': 'Looked up an invite', 'invite.revoke': 'Revoked an invite',
  'notice.set': 'Put up a site notice', 'notice.clear': 'Took down the site notice', 'order.view': 'Opened an order', 'user.note': 'Left a note', 'user.note_delete': 'Deleted a note', 'request.create': 'Logged a data request', 'request.in_progress': 'Started a data request', 'request.done': 'Finished a data request', 'request.refused': 'Declined a data request',
  'user.end_device': 'Signed one device out', 'user.notify_test': 'Sent a test notification', 'health.test_email': 'Sent a test email',
  'team.add': 'Added a support person', 'team.remove': 'Removed a support person', 'team.tier': 'Changed a support person’s tier',
  'event.unlist': 'Took an event off the public list', 'event.relist': 'Put an event back on the public list',
  'office.checkin_on': 'Switched an office’s self check-in on', 'office.checkin_off': 'Switched an office’s self check-in off', 'office.clear_checkin': 'Cleared a check-in so the person can try again',
  'residence.join_on': 'Opened an estate’s join link', 'residence.join_off': 'Closed an estate’s join link', 'residence.unlock': 'Unlocked a house at the gate',
  'residence.cancel_visit': 'Cancelled a visit', 'residence.remove_staff': 'Removed an estate manager or guard', 'residence.add_manager': 'Gave an estate a manager again', 'residence.view': 'Opened an estate’s page', 'residence.restore_staff': 'Restored an estate manager or guard'
};
const CHECKIN_WHY = { outside_location: 'Outside the office area', no_gps: 'No location sent', weak_gps: 'Location too vague', selfie_required: 'Selfie missing', unknown: 'No reason given' };
const GATE_KIND = { entry: 'Let in', not_valid: 'Wrong word', locked: 'House locked', alert: 'Alert', refused: 'Turned away' };
const naira = (k) => '₦' + (k / 100).toLocaleString('en-NG');
const friendly = (ex) => ({
  runs_events: 'This person runs events or vendors. Close those with them before deleting the account.',
  wallet_balance: 'Their wallet still holds money. That has to be settled first.',
  is_staff: 'This is a member of the team. An engineer has to change a team account.',
  is_you: 'You cannot do this to your own account.'
})[ex.code] || ex.message;

// The admin API; a "not found" from it means the session ended, so start again from the top.
async function adm(method, path, body) {
  try { return await api(method, '/admin' + path, body); } catch (ex) {
    if (ex.status === 404 && ex.code === 'not_found') { await boot(); throw new Error('Your admin session has ended. Sign in again.'); }
    throw ex;
  }
}

// ---- getting in ----------------------------------------------------------------------------------------------------
async function boot() {
  try { me = await api('GET', '/admin/me'); } catch (ex) {
    me = null;
    if (ex.status === 404) {
      let who = null;
      try { who = (await get('/me')).user; } catch {}
      return who ? noAccess(who) : signIn();
    }
    // Staff must pass a second step. They are on the team list, so the server says why.
    if (ex.status === 403 && (ex.code === 'mfa_required' || ex.code === 'mfa_setup_required')) {
      const box = h('div', { class: 'card' });
      mount(root, h('main', { class: 'main', style: 'max-width:460px;margin:8vh auto 0' }, lockup(), box));
      return ex.code === 'mfa_required' ? mfaVerify(box, { onDone: () => boot() }) : mfaSetup(box, { onDone: () => boot() });
    }
    return mount(root, h('main', { class: 'main' }, h('div', { class: 'error' }, ex.message)));
  }
  route();
}
const lockup = () => h('div', { class: 'brand-top', role: 'img', 'aria-label': 'Tap In Support' }, wordmarkText());
// Get the app: install it from the browser, or download the Android app. Not shown inside the app itself.
const APK = 'https://github.com/fiaglore/tap-in-prototype/releases/download/support-latest/tap-in-support.apk';
function getTheApp() {
  if (document.documentElement.classList.contains('is-native')) return null;
  const T = window.TapInstall || {};
  const android = /android/i.test(navigator.userAgent);
  const install = h('button', { class: 'btn ghost small', type: 'button', 'data-install': '', hidden: !(T.canPrompt && T.canPrompt()) }, 'Install as an app');
  return h('div', { class: 'getapp' }, h('p', { class: 'hint' }, 'Use it as an app on your phone or computer.'),
    h('div', { class: 'row' }, install, android ? h('a', { class: 'btn ghost small', href: APK, rel: 'noopener' }, 'Get the Android app') : null),
    T.ios && !(T.standalone && T.standalone()) ? h('p', { class: 'hint' }, 'On iPhone: tap Share, then Add to Home Screen.') : null);
}
function signIn() {
  const box = h('div', { class: 'card' });
  mount(root, h('main', { class: 'main', style: 'max-width:460px;margin:8vh auto 0' }, lockup(), box, getTheApp()));
  signInFlow(box, { title: 'Team sign in', lede: 'Only the Tap In team can sign in here. Use your team email: if it is on the team, a link is sent to it. Nothing is sent to any other address.', requestPath: '/auth/staff/request', onDone: () => boot() });
}
function noAccess(who) {
  mount(root, h('main', { class: 'main', style: 'max-width:520px;margin:8vh auto 0' },
    lockup(), h('div', { class: 'card' }, h('h1', {}, 'No access'),
      h('p', { class: 'lede', style: 'margin-top:8px' }, 'You are signed in as ' + (who.identifier || 'someone') + ', but this account cannot open the support console.'),
      h('p', { class: 'hint' }, 'Either it is not on the team list, or your admin session is older than 8 hours. Sign out and sign in again. If this keeps happening, ask an engineer to add your email to the team list.'),
      h('button', { class: 'btn primary', style: 'margin-top:14px', type: 'button', onclick: signOut }, 'Sign out'))));
}
async function signOut() { await post('/auth/logout').catch(() => {}); me = null; paintBrand(null); location.hash = ''; boot(); }

// ---- the frame --------------------------------------------------------------------------------------------------------
// The Events, Office and Residence tabs wear their product's colours (Events: Tap In's plum); every other tab (and the sign-in) is Tap In Support's own lime on meadow green.
const TAB_BRAND = { events: 'events', offices: 'office', residences: 'residence' };   // 'events' has no palette of its own: it is Tap In's original plum
let auditBrand = null;   // the audit log's Events, Office and Residence pages wear their own product's colours too
function paintBrand(active) {
  const b = active === 'audit' ? auditBrand : TAB_BRAND[active];
  document.documentElement.setAttribute('data-brand', b || 'support');
  if (window.TapTheme && window.TapTheme.refresh) window.TapTheme.refresh();
}
function shell(active, ...content) {
  paintBrand(active);
  const nav = [['overview', 'Overview'], ['people', 'People'], ['invites', 'Invites'], ['events', 'Events'], ['offices', 'Office'], ['residences', 'Residence'], ['orders', 'Orders'], ['errors', 'Errors'], ['requests', 'Requests'], ['team', 'Team'], ['audit', 'Audit log']];
  const navShown = nav.filter(([k]) => (k !== 'orders' || allowed('orders')) && (k !== 'errors' || allowed('tech')));
  const adm = h('div', { class: 'adm' });
  const setDrawer = (open) => { adm.classList.toggle('drawer-open', open); menuBtn.setAttribute('aria-expanded', String(open)); };
  const menuBtn = h('button', { class: 'menu-btn', type: 'button', 'aria-label': 'Menu', 'aria-expanded': 'false', 'aria-controls': 'side-drawer', onclick: () => setDrawer(!adm.classList.contains('drawer-open')) },
    h('span', {}), h('span', {}), h('span', {}));
  adm.append(
    h('div', { class: 'mbar' }, menuBtn, h('div', { class: 'brand' }, wordmarkText()), h('span', { class: 'mbar-page' }, (nav.find(([k]) => k === active) || [])[1] || '')),
    h('div', { class: 'drawer-scrim', onclick: () => setDrawer(false) }),
    h('aside', { class: 'side', id: 'side-drawer', onclick: (e) => { if (e.target.closest && e.target.closest('a.nav')) setDrawer(false); } },
      h('div', { class: 'brand' }, wordmarkText()),
      h('nav', { class: 'navs', 'aria-label': 'Support console' }, navShown.map(([k, label]) => h('a', { class: 'nav', href: '#/' + k, 'aria-current': active === k ? 'page' : null }, label))),
      h('div', { class: 'me' },
        h('span', { class: 'me-who' }, 'Signed in as ', h('b', {}, me.staff.identifier), ' · ' + (me.staff.tier_label || '')),
        h('span', { class: 'me-ends' }, 'Session ends ' + when(me.session_expires)),
        h('div', { class: 'row' }, window.TapTheme.button(), h('button', { class: 'btn ghost small', type: 'button', title: 'Signed in as ' + me.staff.identifier, onclick: signOut }, 'Sign out')))),
    h('main', { class: 'main', 'data-view': active }, ...content));
  mount(root, adm);
  if (allowed('ops')) delete document.body.dataset.noops; else document.body.dataset.noops = '';
  window.scrollTo(0, 0);
}
function route() {
  const [, area, id] = location.hash.replace(/^#/, '').split('/');
  const views = { overview: viewOverview, people: viewPeople, invites: viewInvites, events: viewEvents, offices: viewOffices, residences: viewResidences, orders: viewOrders, errors: viewErrors, requests: viewRequests, team: viewTeam, audit: viewAudit };
  (views[area] || viewOverview)(id ? decodeURIComponent(id) : null);
}
window.addEventListener('hashchange', () => me && route());


// A page's heading in the fintech style: the title and what the page is for on a coloured card, with a count once the page has one.
function pageHero(title, lede) {
  const num = h('div', { class: 'fin-hero-num', hidden: true });
  const el = h('div', { class: 'fin-hero compact' }, h('h1', { class: 'fin-hero-label' }, title), num, h('div', { class: 'fin-hero-sub' }, lede));
  el.setCount = (n, what) => { num.hidden = false; num.textContent = ''; num.append(String(n), h('small', {}, ' ' + what)); };
  return el;
}

// ---- small pieces -------------------------------------------------------------------------------------------------------
const kv = (pairs) => h('dl', { class: 'kv' }, pairs.filter(Boolean).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
const badge = (text, kind = '') => h('span', { class: 'badge ' + kind }, text);
const empty = (text) => h('p', { class: 'empty' }, text);
// On a phone each row becomes a small card, with each cell labelled by its column (see admin.css). `labelCells` also serves rows added later.
const labelCells = (tr, head) => { [...tr.children].forEach((td, i) => { if (head[i] && !td.dataset.label) td.dataset.label = head[i]; }); return tr; };
const table = (head, rows, cls = '') => { (Array.isArray(rows) ? rows : [...rows.children]).forEach((tr) => tr && tr.children && labelCells(tr, head)); return h('div', { class: 'tablewrap' }, h('table', { class: cls }, h('thead', {}, h('tr', {}, head.map((t) => h('th', {}, t)))), h('tbody', {}, rows))); };

// A question the team answers before anything changes: a reason (always) and sometimes a word to type.
function ask({ title, text, confirmLabel = 'Confirm', danger = false, word = null, fields = [], nodes = [], reason = true }) {
  return new Promise((resolve) => {
    const why = reason && h('textarea', { class: 'input', id: 'dlg-why', maxlength: '300', placeholder: 'What happened and what you checked. This goes in the audit log.', 'aria-label': 'Reason' });
    const extra = fields.map((f) => ({ f, el: h('input', { class: 'input', id: 'dlg-' + f.name, value: f.value || '', maxlength: String(f.max || 80), 'aria-label': f.label }) }));
    const typed = word && h('input', { class: 'input', id: 'dlg-word', autocomplete: 'off', autocapitalize: 'characters', placeholder: word, 'aria-label': 'Type ' + word + ' to confirm' });
    const err = h('div', { class: 'error', role: 'alert', style: 'display:none;margin-top:10px' });
    const say = (m) => { err.textContent = m; err.style.display = ''; };
    const close = (v) => { scrim.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    const form = h('form', {
      onsubmit: (e) => {
        e.preventDefault();
        const r = why ? why.value.trim() : '';
        if (why && r.length < 5) return say('Write a short reason, at least 5 characters.');
        if (typed && typed.value.trim() !== word) return say('Type ' + word + ' exactly to confirm.');
        const out = { reason: r };
        for (const { f, el } of extra) { out[f.name] = el.value.trim(); if (!out[f.name]) return say(f.label + ' cannot be empty.'); }
        if (word) out.confirm = word;
        close(out);
      }
    },
      extra.map(({ f, el }) => h('div', { class: 'field' }, h('label', { for: 'dlg-' + f.name }, f.label), el)),
      nodes.length ? h('div', { class: 'field' }, h('label', { for: 'dlg-tier' }, 'Tier'), nodes) : null,
      why && h('div', { class: 'field' }, h('label', { for: 'dlg-why' }, 'Reason'), why),
      typed && h('div', { class: 'field' }, h('label', { for: 'dlg-word' }, 'Type ' + word + ' to confirm'), typed),
      err,
      h('div', { class: 'btns' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => close(null) }, 'Cancel'), h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), type: 'submit' }, confirmLabel)));
    const scrim = h('div', { class: 'scrim', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onclick: (e) => { if (e.target === scrim) close(null); } }, h('div', { class: 'dlg' }, h('h2', {}, title), text && h('p', {}, text), form));
    document.addEventListener('keydown', onKey);
    document.body.append(scrim);
    (extra[0] ? extra[0].el : why || typed || scrim).focus();
  });
}
function popup(title, ...content) {
  const close = () => { scrim.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const scrim = h('div', { class: 'scrim', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onclick: (e) => { if (e.target === scrim) close(); } },
    h('div', { class: 'dlg', style: 'width:min(720px,100%)' }, h('h2', {}, title), ...content, h('div', { class: 'btns' }, h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Close'))));
  document.addEventListener('keydown', onKey);
  document.body.append(scrim);
}
// Ask for a reason, run the change, say so, and carry on. `again` redraws the page afterwards.
async function change(opts, run, again, said = 'Done') {
  const v = await ask(opts);
  if (!v) return;
  try { const r = await run(v); toast(typeof said === 'function' ? said(r) : said); await again(r); } catch (ex) { toast(friendly(ex)); }
}
const personLink = (id, label) => h('a', { href: '#/people/' + encodeURIComponent(id) }, label);

// ---- overview -----------------------------------------------------------------------------------------------------------
async function viewOverview() {
  shell('overview', h('h1', {}, 'Overview'), h('p', { class: 'lede' }, 'How Tap In is doing right now, and where to start.'), h('p', { class: 'muted' }, 'Loading…'));
  let o;
  try { o = await adm('GET', '/overview'); } catch (ex) { return shell('overview', h('h1', {}, 'Overview'), h('div', { class: 'error' }, ex.message)); }
  const tile = (n, label, warn = false) => h('div', { class: 'tile' + (warn ? ' warn' : '') }, h('b', {}, String(n)), h('span', {}, label));
  const reqTile = (d) => (d && d.open ? h('a', { class: 'tile' + (d.overdue ? ' warn' : ''), href: '#/requests', style: 'text-decoration:none;color:inherit' }, h('b', {}, String(d.open)), h('span', {}, 'Data requests open' + (d.overdue ? ', ' + d.overdue + ' late' : ''))) : null);
  const errTile = (n) => (allowed('tech') && n ? h('a', { class: 'tile warn', href: '#/errors', style: 'text-decoration:none;color:inherit' }, h('b', {}, String(n)), h('span', {}, 'Server errors, last hour')) : null);
  const ordTile = (n) => (allowed('orders') && n ? h('a', { class: 'tile warn', href: '#/orders', style: 'text-decoration:none;color:inherit' }, h('b', {}, String(n)), h('span', {}, 'Orders needing a person')) : null);
  const search = h('input', { class: 'input', id: 'q', placeholder: 'Name, email, phone or id', 'aria-label': 'Find a person' });
  const find = h('form', { class: 'search', onsubmit: (e) => { e.preventDefault(); if (search.value.trim().length < 2) return toast('Type at least two characters.'); pending.people = search.value.trim(); location.hash = '#/people'; } }, search, h('button', { class: 'btn primary', type: 'submit' }, 'Find a person'));
  let hl = null;
  if (allowed('tech')) { try { hl = await adm('GET', '/health'); } catch { hl = null; } }
  const mode = { firebase: 'Emailed sign-in link (Firebase)', live: 'Codes by text or email', demo: 'Demo: codes shown on screen' }[o.config.otp_mode] || o.config.otp_mode;
  const ident = String((me.staff && me.staff.identifier) || '');
  const first = (me.staff && me.staff.name ? String(me.staff.name).trim().split(/\s+/)[0] : ident.split('@')[0]) || '';
  const nice = first ? first[0].toUpperCase() + first.slice(1) : '';
  const attention = (o.people.suspended || 0) + (o.orders_attention || 0) + (o.errors_last_hour || 0) + ((o.data_requests && o.data_requests.overdue) || 0);
  shell('overview',
    h('div', { class: 'res-greet' }, h('span', { class: 'res-av', 'aria-hidden': 'true' }, (nice[0] || 'T')),
      h('div', {}, h('h1', { class: 'res-hi' }, nice ? 'Hi, ' + nice + '.' : 'Hi there.'), h('small', {}, 'Tap In Support \u00b7 how Tap In is doing right now'))),
    h('div', { class: 'fin-hero' },
      h('div', { class: 'fin-hero-top' }, h('span', { class: 'fin-hero-label' }, 'People on Tap In'), h('a', { class: 'fin-hero-btn', href: '#/people' }, 'Find someone')),
      h('div', { class: 'fin-hero-num' }, String(o.people.total)),
      h('div', { class: 'fin-hero-sub' }, o.people.new_7d + ' new this week \u00b7 ' + o.entries_24h.granted + ' let in today \u00b7 ' + (attention ? attention + ' to look at' : 'nothing needs attention'))),
    find,
    hl ? healthCard(hl) : null,
    allowed('tech') ? noticeCard() : null,
    h('div', { class: 'grid tiles', style: 'margin-bottom:16px' },
      tile(o.people.total, 'People'), tile(o.people.new_7d, 'New this week'), tile(o.people.suspended, 'Suspended', o.people.suspended > 0),
      tile(o.passes_active, 'Active passes'), tile(o.events.upcoming + ' / ' + o.events.listed, 'Upcoming / listed events'),
      tile(o.entries_24h.granted, 'Let in, last 24 hours'), tile(o.entries_24h.denied, 'Turned away, last 24 hours', o.entries_24h.denied > o.entries_24h.granted && o.entries_24h.denied > 10),
      tile(o.sign_in.requests_last_hour, 'Sign-in requests, last hour'), reqTile(o.data_requests), ordTile(o.orders_attention), errTile(o.errors_last_hour), tile(o.sign_in.people_rate_limited_now, 'People told “too many codes” now', o.sign_in.people_rate_limited_now > 0)),
    h('div', { class: 'cols' },
      h('div', { class: 'card' }, h('h2', {}, 'Why people were turned away (24 hours)'),
        o.entries_24h.denied_reasons.length ? table(['Reason', 'Times'], o.entries_24h.denied_reasons.map((r) => h('tr', {}, h('td', {}, REASONS[r.reason] || r.reason), h('td', {}, String(r.n))))) : empty('Nobody was turned away.')),
      h('div', { class: 'card' }, h('h2', {}, 'How it is set up'),
        kv([['Sign-in', mode], ['Payments', o.config.payments ? 'On' : 'Off'], ['Email service key', o.config.firebase_key_set ? 'Set' : badge('Missing', 'bad')], ['Team members', String(o.config.team_size)]]))));
}

// Is the service's own email and push plumbing working? For engineers and owners.
function healthCard(hl) {
  const dot = (st) => h('span', { class: 'dot ' + st, 'aria-hidden': 'true' });
  return h('div', { class: 'card' }, h('h2', {}, 'Service health'),
    h('div', { class: 'health' }, hl.items.map((i) => h('div', { class: 'health-row' }, dot(i.status), h('b', {}, i.name), h('span', {}, i.text)))),
    h('p', { class: 'hint', style: 'margin-top:8px' }, hl.sign_in_emails_last_hour + ' sign-in requests in the last hour · ' + hl.people_limited_now + ' people limited now · ' + hl.signed_in_sessions + ' signed-in devices'),
    hl.can_test_email ? h('button', { class: 'btn ghost small', type: 'button', style: 'margin-top:8px', onclick: () => change({ title: 'Send a test email to yourself', text: 'Checks that our own email provider can deliver. It goes to your own address.', confirmLabel: 'Send it' }, (v) => adm('POST', '/health/test-email', { reason: v.reason }), () => {}, (r) => 'Sent to ' + r.to) }, 'Send myself a test email') : null);
}

// ---- people -------------------------------------------------------------------------------------------------------------
function viewPeople(id) {
  if (id) return viewProfile(id);
  const input = h('input', { class: 'input', id: 'q', placeholder: 'Name, email, phone or id', 'aria-label': 'Search people', autocomplete: 'off', value: pending.people || '' });
  const out = h('div', { class: 'list' });
  const hero = pageHero('People', 'Find someone by name, email, phone number or id. Opening a person’s page is recorded in the audit log.');
  async function run(q) {
    if (q.length < 2) return mount(out, empty('Type at least two characters.'));
    mount(out, empty('Searching…'));
    try {
      const r = (await adm('GET', '/users?q=' + encodeURIComponent(q))).people;
      hero.setCount(r.length, r.length === 1 ? 'match' : 'matches');
      mount(out, r.length ? r.map((u) => h('a', { class: 'item', href: '#/people/' + encodeURIComponent(u.id) },
        h('div', {}, h('div', { class: 't' }, u.name || 'No name'), h('div', { class: 's' }, (u.identifier || '') + ' · joined ' + when(u.created_at, { dateStyle: 'medium' }))),
        h('div', { class: 'row' }, u.suspended_at ? badge('Suspended', 'bad') : null, u.deleted ? badge('Deleted', 'warn') : null, badge(u.passes + (u.passes === 1 ? ' pass' : ' passes'))))) : empty('Nobody matches that.'));
    } catch (ex) { mount(out, h('div', { class: 'error' }, ex.message)); }
  }
  shell('people', hero,
    h('form', { class: 'search', onsubmit: (e) => { e.preventDefault(); pending.people = input.value.trim(); run(pending.people); } }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Search')), out);
  input.focus();
  if (pending.people) run(pending.people);
}

async function viewProfile(id) {
  shell('people', h('p', { class: 'muted' }, 'Loading…'));
  let d;
  try { d = await adm('GET', '/users/' + encodeURIComponent(id)); } catch (ex) { return shell('people', h('p', {}, h('a', { href: '#/people' }, '← People')), h('div', { class: 'error' }, ex.message)); }
  const u = d.user;
  const again = () => viewProfile(id);
  const can = !u.deleted;
  const protect = d.target_is_staff;
  const act = (label, opts, path, extraBody, said, cls = 'btn ghost small', method = 'POST') =>
    h('button', { class: cls, type: 'button', onclick: () => change(opts, (v) => adm(method, '/users/' + encodeURIComponent(id) + path, { ...extraBody?.(v), reason: v.reason, ...(v.confirm ? { confirm: v.confirm } : {}) }), again, said) }, label);

  const actions = h('div', { class: 'actions' },
    can && allowed('signin') && u.email && !u.suspended_at ? act('Email a sign-in link', { title: 'Email a sign-in link', text: 'A fresh link goes to ' + u.email + '. It goes to their own inbox, not to you. At most three an hour.', confirmLabel: 'Send the link' }, '/send-link', null, 'Link sent') : null,
    can && allowed('signin') ? act('Sign out everywhere', { title: 'Sign out everywhere', text: 'Ends every session on every device. They can sign in again when they like.', confirmLabel: 'Sign them out' }, '/sign-out', null, (r) => r.sessions_ended + ' session' + (r.sessions_ended === 1 ? '' : 's') + ' ended') : null,
    can && allowed('signin') ? act('Clear sign-in limits', { title: 'Clear sign-in limits', text: 'For someone who was told “Too many codes requested”. They can ask for a new link straight away.', confirmLabel: 'Clear the limits' }, '/clear-limits', null, 'Limits cleared') : null,
    can && allowed('account') ? act('Fix name', { title: 'Fix name', text: 'This is the name gate staff see.', confirmLabel: 'Save the name', fields: [{ name: 'name', label: 'Name', value: u.name || '', max: 60 }] }, '', (v) => ({ name: v.name }), 'Name saved', 'btn ghost small', 'PATCH') : null,
    can && allowed('account') && !protect && !u.suspended_at ? act('Suspend', { title: 'Suspend this account', text: 'They are signed out everywhere and cannot sign back in until you restore them. Their passes stay as they are.', confirmLabel: 'Suspend', danger: true }, '/suspend', null, 'Suspended', 'btn danger small') : null,
    u.suspended_at && allowed('account') ? act('Restore', { title: 'Restore this account', text: 'They can sign in again.', confirmLabel: 'Restore' }, '/restore', null, 'Restored', 'btn primary small') : null,
    allowed('export') ? h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { try { const data = await adm('GET', '/users/' + encodeURIComponent(id) + '/export'); download('tap-in-export-' + id + '.json', JSON.stringify(data, null, 2), 'application/json'); toast('Exported. The export is in the audit log.'); } catch (ex) { toast(friendly(ex)); } } }, 'Export their data') : null,
    can && !protect && allowed('delete') ? act('Delete account', { title: 'Delete this account', text: 'Removes their name, email, phone and photo, cancels their passes, and signs them out. This cannot be undone. It is what a person’s own “Delete my account” does.', confirmLabel: 'Delete the account', danger: true, word: 'DELETE' }, '/delete', null, (r) => 'Deleted. ' + r.passes_cancelled + ' pass' + (r.passes_cancelled === 1 ? '' : 'es') + ' cancelled', 'btn danger small') : null);

  const passRows = d.passes.map((p) => h('tr', {},
    h('td', {}, h('div', {}, p.event_name), h('div', { class: 'hint' }, p.starts_at ? when(p.starts_at, { dateStyle: 'medium' }) : 'Date to be announced')),
    h('td', {}, p.tier), h('td', {}, badge(p.status === 'active' ? 'Active' : 'Revoked', p.status === 'active' ? 'ok' : 'bad')),
    h('td', {}, p.granted + ' in, ' + p.denied + ' refused', p.last_scan ? h('div', { class: 'hint' }, 'last ' + ago(p.last_scan)) : null),
    h('td', {}, h('div', { class: 'row' },
      h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { try { const s = (await adm('GET', '/passes/' + p.id + '/scans')).scans; popup('Entries for this pass', s.length ? table(['When', 'Result', 'Why', 'Area'], s.map((x) => h('tr', {}, h('td', {}, when(x.at)), h('td', {}, badge(x.result === 'granted' ? 'Let in' : 'Turned away', x.result === 'granted' ? 'ok' : 'bad')), h('td', {}, x.reason ? REASONS[x.reason] || x.reason : ''), h('td', {}, x.zone || '')))) : empty('This pass has not been scanned.')); } catch (ex) { toast(ex.message); } } }, 'Entries'),
      can && allowed('account') ? h('button', { class: 'btn ' + (p.status === 'active' ? 'danger' : 'primary') + ' small', type: 'button',
        onclick: () => change(p.status === 'active' ? { title: 'Revoke this pass', text: 'It stops working at the gate straight away.', confirmLabel: 'Revoke the pass', danger: true } : { title: 'Restore this pass', text: 'It works at the gate again.', confirmLabel: 'Restore the pass' },
          (v) => adm('POST', '/passes/' + p.id + (p.status === 'active' ? '/revoke' : '/restore'), { reason: v.reason }), again, p.status === 'active' ? 'Pass revoked' : 'Pass restored') }, p.status === 'active' ? 'Revoke' : 'Restore') : null))));

  shell('people',
    h('p', {}, h('a', { href: '#/people' }, '← People')),
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:flex-start;margin-bottom:6px' },
      h('div', {}, h('h1', {}, u.name || 'No name'), h('p', { class: 'lede', style: 'margin:0' }, (u.identifier || '') + '  ·  ', h('span', { class: 'mono' }, u.id))),
      h('div', { class: 'row' }, u.suspended_at ? badge('Suspended ' + when(u.suspended_at, { dateStyle: 'medium' }), 'bad') : badge('In good standing', 'ok'), u.deleted ? badge('Deleted', 'warn') : null, protect ? badge('Team member', 'ok') : null)),
    protect ? h('div', { class: 'notice warn' }, 'This is a member of the team. They cannot be suspended or deleted here.') : null,
    u.deleted ? h('div', { class: 'notice warn' }, 'This account was deleted. What is left is anonymous.') : null,
    h('div', { class: 'card' }, h('h2', {}, 'What you can do'), actions),
    allowed('signin_read') && !u.deleted ? supportCards(id, u, again) : null,
    !u.deleted ? notesCard(id) : null,
    h('div', { class: 'cols' },
      h('div', { class: 'card' }, h('h2', {}, 'Account'), kv([
        ['Email', u.email && !u.deleted ? u.email : '—'], ['Phone', u.phone || '—'], ['Joined', when(u.created_at)],
        ['Signed in on', d.sessions.active + (d.sessions.active === 1 ? ' device' : ' devices') + (d.sessions.last ? ' (latest ' + ago(d.sessions.last) + ')' : '')],
        ['Photo on file', d.has_photo ? 'Yes' : 'No'], d.wallet ? ['Wallet', naira(d.wallet.balance_kobo)] : null, ['Opened by the team', d.views_30d + (d.views_30d === 1 ? ' time' : ' times') + ' in the last 30 days']])),
      h('div', { class: 'card' }, h('h2', {}, 'What the team did'),
        d.audit.length ? h('div', { class: 'list' }, d.audit.map((a) => h('div', {}, h('div', {}, h('b', {}, ACTIONS[a.action] || a.action), ' · ' + a.staff_identifier + ' · ' + ago(a.at)), a.reason ? h('div', { class: 'hint' }, a.reason) : null))) : empty('Nothing yet.'))),
    h('div', { class: 'card' }, h('h2', {}, 'Passes'), d.passes.length ? table(['Event', 'Ticket', 'Status', 'Entries', ''], passRows) : empty('No passes.')),
    d.events_owned.length ? h('div', { class: 'card' }, h('h2', {}, 'Events they run'), h('div', { class: 'list' }, d.events_owned.map((e) => h('a', { class: 'item', href: '#/events/' + encodeURIComponent(e.id) }, h('div', {}, h('div', { class: 't' }, e.name), h('div', { class: 's' }, e.starts_at ? when(e.starts_at, { dateStyle: 'medium' }) : 'Date to be announced')), badge(e.listed ? 'Listed' : 'Not listed', e.listed ? 'ok' : ''))))) : null,
    d.invites_bound.length ? h('div', { class: 'card' }, h('h2', {}, 'Invites made for their email or phone'), table(['Event', 'Code ends', 'Status'], d.invites_bound.map((i) => h('tr', {}, h('td', {}, i.event_name), h('td', { class: 'mono' }, '…' + i.code_hint), h('td', {}, badge(i.status, i.status === 'claimed' ? 'ok' : i.status === 'revoked' ? 'bad' : ''))))) ) : null,
    h('div', { class: 'card' }, h('h2', {}, 'Recent entries'), d.recent_entries.length ? table(['When', 'Event', 'Area', 'Result'], d.recent_entries.map((s) => h('tr', {}, h('td', {}, when(s.at)), h('td', {}, s.event_name), h('td', {}, s.zone || ''), h('td', {}, badge(s.result === 'granted' ? 'Let in' : 'Turned away' + (s.reason ? ': ' + (REASONS[s.reason] || s.reason) : ''), s.result === 'granted' ? 'ok' : 'bad'))))) : empty('No entries yet.')));
}

// ---- invites ------------------------------------------------------------------------------------------------------------
function viewInvites() {
  const input = h('input', { class: 'input', id: 'code', placeholder: 'e.g. PGF-26-VIP-AB12CD', 'aria-label': 'Invite code', autocomplete: 'off', autocapitalize: 'characters' });
  const out = h('div', {});
  async function lookup(e) {
    e.preventDefault();
    mount(out, empty('Looking…'));
    try {
      const r = await adm('POST', '/invites/lookup', { code: input.value.trim() });
      if (!r.found) return mount(out, h('div', { class: 'card' }, h('h2', {}, 'No invite with that code'), h('p', { class: 'hint' }, 'Check the characters with the person. Codes are not case-sensitive, and dashes do not matter.')));
      const i = r.invite;
      const owner = i.claimed_by ? personLink(i.claimed_by, i.claimed_name || i.claimed_email || i.claimed_phone || i.claimed_by) : '—';
      mount(out, h('div', { class: 'card' },
        h('h2', {}, 'Invite ending ' + i.code_hint, badge(i.status, i.status === 'claimed' ? 'ok' : i.status === 'revoked' ? 'bad' : 'warn')),
        kv([['Event', h('a', { href: '#/events/' + encodeURIComponent(i.event_id) }, i.event_name)], ['Ticket', i.tier], ['Made for', i.bound_identifier || 'Anyone with the code'], ['Label', i.label || '—'],
          ['Made', when(i.created_at)], ['Expires', i.expires_at ? when(i.expires_at) : 'Never'], ['Claimed by', owner], i.claimed_at ? ['Claimed', when(i.claimed_at)] : null, i.pass_id ? ['Its pass', (i.pass_status === 'active' ? 'Active' : 'Revoked') + ' (find it on the person’s page)'] : null]),
        i.status === 'unused' && allowed('account') ? h('div', { class: 'actions', style: 'margin-top:14px' }, h('button', { class: 'btn danger small', type: 'button', onclick: () => change({ title: 'Revoke this invite', text: 'Nobody will be able to claim it.', confirmLabel: 'Revoke the invite', danger: true }, (v) => adm('POST', '/invites/' + i.id + '/revoke', { reason: v.reason }), () => lookup(new Event('submit')), 'Invite revoked') }, 'Revoke invite')) : null));
    } catch (ex) { mount(out, h('div', { class: 'error' }, friendly(ex))); }
  }
  shell('invites', pageHero('Invites', 'Someone says their invite did not work? Type the code they were given. The code itself is never stored or logged.'),
    h('form', { class: 'search', onsubmit: lookup }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Look up')), out);
  input.focus();
}

// ---- events -------------------------------------------------------------------------------------------------------------
function viewEvents(id) {
  if (id) return viewEvent(id);
  const input = h('input', { class: 'input', id: 'q', placeholder: 'Event name, id, or the organiser’s email', 'aria-label': 'Search events', autocomplete: 'off', value: pending.events || '' });
  const out = h('div', { class: 'list' });
  const hero = pageHero('Events', 'Find an event to see how it is doing, who runs it, and to take it off the public list if it has to go.');
  async function run(q) {
    if (q.length < 2) return mount(out, empty('Type at least two characters.'));
    mount(out, empty('Searching…'));
    try {
      const r = (await adm('GET', '/events?q=' + encodeURIComponent(q))).events;
      hero.setCount(r.length, r.length === 1 ? 'match' : 'matches');
      mount(out, r.length ? r.map((e) => h('a', { class: 'item', href: '#/events/' + encodeURIComponent(e.id) },
        h('div', {}, h('div', { class: 't' }, e.name), h('div', { class: 's' }, [e.venue, e.city].filter(Boolean).join(', ') + (e.starts_at ? ' · ' + when(e.starts_at, { dateStyle: 'medium' }) : ' · date to be announced') + ' · run by ' + (e.owner_name || e.owner_email || 'someone'))),
        h('div', { class: 'row' }, e.kind === 'workplace' ? badge('Office') : null, badge(e.listed ? 'Listed' : 'Not listed', e.listed ? 'ok' : '')))) : empty('No events match.'));
    } catch (ex) { mount(out, h('div', { class: 'error' }, ex.message)); }
  }
  shell('events', hero,
    h('form', { class: 'search', onsubmit: (e) => { e.preventDefault(); pending.events = input.value.trim(); run(pending.events); } }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Search')), out);
  input.focus();
  if (pending.events) run(pending.events);
}
async function viewEvent(id) {
  shell('events', h('p', { class: 'muted' }, 'Loading…'));
  let d;
  try { d = await adm('GET', '/events/' + encodeURIComponent(id)); } catch (ex) { return shell('events', h('p', {}, h('a', { href: '#/events' }, '← Events')), h('div', { class: 'error' }, ex.message)); }
  const e = d.event;
  const again = () => viewEvent(id);
  shell('events',
    h('p', {}, h('a', { href: '#/events' }, '← Events')),
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:flex-start;margin-bottom:10px' },
      h('div', {}, h('h1', {}, e.name), h('p', { class: 'lede', style: 'margin:0' }, [e.venue, e.city].filter(Boolean).join(', ') + (e.starts_at ? ' · ' + when(e.starts_at) : ' · date to be announced'))),
      h('div', { class: 'row' }, badge(e.listed ? 'Listed publicly' : 'Not listed', e.listed ? 'ok' : ''), e.kind === 'workplace' ? badge('Office') : null, e.secure_qr ? badge('Live QR') : null)),
    h('div', { class: 'card' }, h('h2', {}, 'What you can do'), h('div', { class: 'actions' },
      allowed('account') && h('button', { class: 'btn ' + (e.listed ? 'danger' : 'primary') + ' small', type: 'button',
        onclick: () => change(e.listed ? { title: 'Take this event off the public list', text: 'It disappears from the Events page. People who already have tickets keep them, and its own page still opens for anyone with the link.', confirmLabel: 'Take it off the list', danger: true } : { title: 'Put this event back on the public list', text: 'It shows on the Events page again.', confirmLabel: 'List it' },
          (v) => adm('POST', '/events/' + encodeURIComponent(id) + '/listed', { listed: !e.listed, reason: v.reason }), again, e.listed ? 'Taken off the list' : 'Back on the list') }, e.listed ? 'Take off the public list' : 'Put back on the public list'),
      h('a', { class: 'btn ghost small', href: '/e/?id=' + encodeURIComponent(id), target: '_blank', rel: 'noopener' }, 'Open its public page'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => { pending.actevents = id; location.hash = '#/audit/events'; } }, 'Every change here'))),
    h('div', { class: 'cols' },
      h('div', { class: 'card' }, h('h2', {}, 'The organiser'), kv([['Name', personLink(e.owner_id, e.owner_name || 'No name')], ['Email', e.owner_email || '—'], ['Phone', e.owner_phone || '—'], ['Event id', h('span', { class: 'mono' }, e.id)], ['Gate key ends', e.gate_key_hint ? h('span', { class: 'mono' }, '…' + e.gate_key_hint) : '—'], ['Selfie at the door', e.require_photo ? 'Required' : 'No']])),
      h('div', { class: 'card' }, h('h2', {}, 'Numbers'), kv([['Active passes', String(d.passes.active)], ['Revoked passes', String(d.passes.revoked)], ['Let in', d.entries.granted + ' (' + d.entries.granted_24h + ' in the last 24 hours)'], ['Turned away', d.entries.denied + ' (' + d.entries.denied_24h + ' in the last 24 hours)']]),
        d.entries.denied_reasons.length ? h('div', { style: 'margin-top:10px' }, d.entries.denied_reasons.map((r) => h('div', { class: 'hint' }, (REASONS[r.reason] || r.reason) + ': ' + r.n))) : null)),
    h('div', { class: 'card' }, h('h2', {}, 'Tickets'), table(['Ticket', 'Price', 'Issued', 'Claimed'], d.tiers.map((t) => h('tr', {}, h('td', {}, t.name), h('td', {}, t.price_kobo ? naira(t.price_kobo) : 'Free'),
      h('td', {}, t.capacity ? [t.issued + ' of ' + t.capacity, h('div', { class: 'bar' }, h('i', { style: 'width:' + Math.min(100, Math.round((t.issued / t.capacity) * 100)) + '%' }))] : t.issued + ' (no limit)'), h('td', {}, String(t.claimed)))))));
}


// ---- Tap In Office --------------------------------------------------------------------------------------------------------
function searchPage(area, title, lede, placeholder, key, listPath, field, item) {
  const input = h('input', { class: 'input', id: 'q', placeholder, 'aria-label': title, autocomplete: 'off', value: pending[key] || '' });
  const out = h('div', { class: 'list' });
  const hero = pageHero(title, lede);
  async function run(q) {
    if (q.length < 2) return mount(out, empty('Type at least two characters.'));
    mount(out, empty('Searching…'));
    try { const r = (await adm('GET', listPath + '?q=' + encodeURIComponent(q)))[field]; hero.setCount(r.length, r.length === 1 ? 'match' : 'matches'); mount(out, r.length ? r.map(item) : empty('Nothing matches that.')); } catch (ex) { mount(out, h('div', { class: 'error' }, ex.message)); }
  }
  shell(area, hero,
    h('form', { class: 'search', onsubmit: (e) => { e.preventDefault(); pending[key] = input.value.trim(); run(pending[key]); } }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Search')), out);
  input.focus();
  if (pending[key]) run(pending[key]);
}
function viewOffices(id) {
  if (id) return viewOffice(id);
  searchPage('offices', 'Offices', 'Someone at an office says check-in is not working? Find their office by name, id or the owner’s email.', 'Office name, id, or the owner’s email', 'offices', '/offices', 'offices',
    (o) => h('a', { class: 'item', href: '#/offices/' + encodeURIComponent(o.id) }, h('div', {}, h('div', { class: 't' }, o.name), h('div', { class: 's' }, [o.city, 'run by ' + (o.owner_name || o.owner_email || 'someone')].filter(Boolean).join(' · '))), badge(o.checkin_enabled ? 'Self check-in on' : 'Self check-in off', o.checkin_enabled ? 'ok' : '')));
}
async function viewOffice(id) {
  shell('offices', h('p', { class: 'muted' }, 'Loading…'));
  let d;
  try { d = await adm('GET', '/offices/' + encodeURIComponent(id)); } catch (ex) { return shell('offices', h('p', {}, h('a', { href: '#/offices' }, '← Offices')), h('div', { class: 'error' }, ex.message)); }
  const o = d.office;
  const again = () => viewOffice(id);
  const base = '/offices/' + encodeURIComponent(id);
  const selfie = { off: 'Off', random: 'Random', always: 'Every time' }[o.checkin_selfie_mode] || o.checkin_selfie_mode;
  shell('offices',
    h('p', {}, h('a', { href: '#/offices' }, '← Offices')),
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:flex-start;margin-bottom:10px' },
      h('div', {}, h('h1', {}, o.name), h('p', { class: 'lede', style: 'margin:0' }, [o.venue, o.city].filter(Boolean).join(', ') || 'No address')),
      h('div', { class: 'row' }, badge(o.checkin_enabled ? 'Self check-in on' : 'Self check-in off', o.checkin_enabled ? 'ok' : ''), o.absence_alerts ? badge('Absence alerts') : null)),
    h('div', { class: 'card' }, h('h2', {}, 'What you can do'), h('div', { class: 'actions' },
      h('button', { class: 'btn ' + (o.checkin_enabled ? 'danger' : 'primary') + ' small', type: 'button',
        onclick: () => change(o.checkin_enabled ? { title: 'Switch self check-in off', text: 'Staff can no longer check in from their phones. Door scans still work. Use this when a wrong office location is turning everyone away, and ask the office to fix it.', confirmLabel: 'Switch it off', danger: true } : { title: 'Switch self check-in on', text: 'Staff can check in from their phones again.', confirmLabel: 'Switch it on' },
          (v) => adm('POST', base + '/checkin', { enabled: !o.checkin_enabled, reason: v.reason }), again, o.checkin_enabled ? 'Self check-in is off' : 'Self check-in is on') }, o.checkin_enabled ? 'Switch self check-in off' : 'Switch self check-in on'),
      h('a', { class: 'btn ghost small', href: '#/events/' + encodeURIComponent(id) }, 'Open as an event'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => { pending.actevents = id; location.hash = '#/audit/events'; } }, 'Every change here'))),
    h('div', { class: 'cols' },
      h('div', { class: 'card' }, h('h2', {}, 'Who runs it'), kv([['Owner', personLink(o.owner_id, o.owner_name || 'No name')], ['Email', o.owner_email || '—'], ['Phone', o.owner_phone || '—'],
        ['Admins and staff added', d.members.length ? d.members.map((m) => m.identifier + ' (' + m.role + ')').join(', ') : 'None'], ['Office id', h('span', { class: 'mono' }, o.id)]])),
      h('div', { class: 'card' }, h('h2', {}, 'How check-in is set up'), kv([['Office location', o.has_location ? 'Set' : badge('Not set', 'bad')], ['Allowed distance', o.checkin_radius_m + ' m'], ['Worst location accuracy allowed', o.checkin_max_accuracy_m + ' m'], ['Live selfie', selfie],
        ['Absence alerts', o.absence_alerts ? 'After ' + o.absence_delay_min + ' min' : 'Off'], ['People with a pass', d.passes.active + ' active, ' + d.passes.revoked + ' revoked']]))),
    d.groups.length ? h('div', { class: 'card' }, h('h2', {}, 'Access groups'), table(['Group', 'People'], d.groups.map((g) => h('tr', {}, h('td', {}, g.name), h('td', {}, String(g.people)))))) : null,
    h('div', { class: 'card' }, h('h2', {}, 'Check-ins, last 7 days'),
      h('p', { class: 'hint' }, d.checkins.week.ok + ' accepted, ' + d.checkins.week.rejected + ' refused.' + (d.checkins.rejected_reasons.length ? ' Refused because: ' + d.checkins.rejected_reasons.map((r) => (CHECKIN_WHY[r.reason] || r.reason) + ' (' + r.n + ')').join(', ') + '.' : '')),
      d.checkins.recent.length ? table(['When', 'Person', 'Result', 'Distance', ''], d.checkins.recent.map((c) => h('tr', {},
        h('td', {}, when(c.at)), h('td', {}, personLink(c.user_id, c.name || c.email || c.user_id)),
        h('td', {}, badge(c.status === 'ok' ? 'Accepted' : 'Refused: ' + (CHECKIN_WHY[c.reason] || c.reason || 'unknown'), c.status === 'ok' ? 'ok' : 'bad'), c.flags ? h('div', { class: 'hint' }, c.flags.replace(/,/g, ', ').replace(/_/g, ' ')) : null),
        h('td', {}, c.distance_m != null ? c.distance_m + ' m' + (c.accuracy_m != null ? ' (±' + c.accuracy_m + ' m)' : '') : '—'),
        h('td', {}, c.status === 'ok' ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => change({ title: 'Clear this check-in', text: 'Removes this accepted check-in so ' + (c.name || 'they') + ' can check in again today. Their door-scan record stays.', confirmLabel: 'Clear it' }, (v) => adm('POST', base + '/checkins/' + c.id + '/clear', { reason: v.reason }), again, 'Check-in cleared') }, 'Let them try again') : null)))) : empty('No check-ins yet.')));
}

// ---- Tap In Residence -----------------------------------------------------------------------------------------------------------
function viewResidences(id) {
  if (id) return viewResidence(id);
  searchPage('residences', 'Estates', 'Someone says the gate, a visit word or the join link is not working? Find their estate by name, city, id or the owner’s email.', 'Estate name, city, id, or the owner’s email', 'residences', '/residences', 'residences',
    (r) => h('a', { class: 'item', href: '#/residences/' + encodeURIComponent(r.id) }, h('div', {}, h('div', { class: 't' }, r.name), h('div', { class: 's' }, [r.city, r.units + (r.units === 1 ? ' house' : ' houses'), 'run by ' + (r.owner_name || r.owner_email || 'someone')].filter(Boolean).join(' · '))), badge(r.join_enabled ? 'Join link on' : 'Join link off', r.join_enabled ? 'ok' : '')));
}
async function viewResidence(id) {
  shell('residences', h('p', { class: 'muted' }, 'Loading…'));
  let d;
  try { d = await adm('GET', '/residences/' + encodeURIComponent(id)); } catch (ex) { return shell('residences', h('p', {}, h('a', { href: '#/residences' }, '← Estates')), h('div', { class: 'error' }, ex.message)); }
  const r = d.residence;
  const again = () => viewResidence(id);
  const base = '/residences/' + encodeURIComponent(id);
  shell('residences',
    h('p', {}, h('a', { href: '#/residences' }, '← Estates')),
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:flex-start;margin-bottom:10px' },
      h('div', {}, h('h1', {}, r.name), h('p', { class: 'lede', style: 'margin:0' }, [r.address, r.city].filter(Boolean).join(', ') || 'No address')),
      h('div', { class: 'row' }, badge(r.join_enabled ? 'Join link on' : 'Join link off', r.join_enabled ? 'ok' : ''), d.locked_houses.length ? badge(d.locked_houses.length + ' locked', 'bad') : null)),
    h('div', { class: 'card' }, h('h2', {}, 'What you can do'), h('div', { class: 'actions' },
      h('button', { class: 'btn ' + (r.join_enabled ? 'danger' : 'primary') + ' small', type: 'button',
        onclick: () => change(r.join_enabled ? { title: 'Close the join link', text: 'Nobody can request to join through the estate’s link until it is opened again. Use this if the link was shared somewhere it should not be.', confirmLabel: 'Close the link', danger: true } : { title: 'Open the join link', text: 'Residents can request to join with the estate’s link again.', confirmLabel: 'Open the link' },
          (v) => adm('POST', base + '/join', { enabled: !r.join_enabled, reason: v.reason }), again, r.join_enabled ? 'Join link closed' : 'Join link open') }, r.join_enabled ? 'Close the join link' : 'Open the join link'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => { pending.actresidence = id; location.hash = '#/audit/residence'; } }, 'Every change here'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => change({ title: 'Add or restore a manager', text: 'For an estate whose manager lost access. Use the email or phone number they sign in with. A manager who was removed comes back.', confirmLabel: 'Add the manager', fields: [{ name: 'contact', label: 'Email or phone number', max: 120 }] }, (v) => adm('POST', base + '/manager', { contact: v.contact, reason: v.reason }), again, (x) => x.restored ? 'Manager restored' : 'Manager added') }, 'Add a manager'))),
    h('div', { class: 'grid tiles', style: 'margin-bottom:16px' },
      [[d.counts.units, 'Houses'], [d.counts.residents, 'Residents'], [d.counts.unclaimed, 'Not signed in yet'], [d.counts.active_visits, 'Visits active'], [d.counts.pending_join_requests, 'Waiting to join']].map(([n, l]) => h('div', { class: 'tile' }, h('b', {}, String(n)), h('span', {}, l)))),
    d.locked_houses.length ? h('div', { class: 'card' }, h('h2', {}, 'Houses locked by wrong words'), h('p', { class: 'hint' }, 'The gate stopped taking words for these houses after repeated wrong tries. It clears by itself in ten minutes. Unlock it if the resident is stuck at the gate right now.'),
      table(['House', 'Wrong tries', ''], d.locked_houses.map((x) => h('tr', {}, h('td', {}, x.label), h('td', {}, String(x.wrong)),
        h('td', {}, h('button', { class: 'btn primary small', type: 'button', onclick: () => change({ title: 'Unlock ' + x.label, text: 'The gate takes words for this house again straight away. The wrong tries are cleared.', confirmLabel: 'Unlock the house' }, (v) => adm('POST', base + '/units/' + x.id + '/unlock', { reason: v.reason }), again, 'House unlocked') }, 'Unlock')))))) : null,
    h('div', { class: 'cols' },
      h('div', { class: 'card' }, h('h2', {}, 'Who runs it'), kv([['Owner', personLink(r.owner_id, r.owner_name || 'No name')], ['Email', r.owner_email || '—'], ['Phone', r.owner_phone || '—'], ['Estate id', h('span', { class: 'mono' }, r.id)]])),
      h('div', { class: 'card' }, h('h2', {}, 'Managers and guards'), d.staff.length ? table(['Person', 'Role', ''], d.staff.map((m) => h('tr', {}, h('td', {}, m.name ? m.name + ' · ' + m.identifier : m.identifier), h('td', {}, m.role === 'manager' ? 'Manager' : 'Guard', m.status === 'removed' ? [' ', badge('Removed', 'bad')] : null),
        h('td', {}, h('button', { class: 'btn ghost small', type: 'button', onclick: () => change(m.status === 'active' ? { title: 'Remove ' + (m.name || m.identifier), text: 'They lose access to the estate’s console straight away.', confirmLabel: 'Remove them', danger: true } : { title: 'Restore ' + (m.name || m.identifier), text: 'They can use the estate’s console again.', confirmLabel: 'Restore them' }, (v) => adm('POST', base + '/staff/' + m.id + '/status', { status: m.status === 'active' ? 'removed' : 'active', reason: v.reason }), again, m.status === 'active' ? 'Removed' : 'Restored') }, m.status === 'active' ? 'Remove' : 'Restore'))))) : empty('Nobody added yet.'))),
    h('div', { class: 'card' }, h('h2', {}, 'Visits that are active'), h('p', { class: 'hint' }, 'The visit words are never shown here. Cancel a visit that should not be valid any more.'),
      d.active_visits.length ? table(['House', 'Visit', 'Valid', ''], d.active_visits.map((v) => h('tr', {}, h('td', {}, v.house), h('td', {}, [v.type, v.name].filter(Boolean).join(' · '), h('div', { class: 'hint' }, v.entry_mode + ', ' + v.headcount + (v.headcount === 1 ? ' person' : ' people'))),
        h('td', {}, when(v.valid_from) + (v.valid_until ? ' to ' + when(v.valid_until) : ' onwards')),
        h('td', {}, h('button', { class: 'btn danger small', type: 'button', onclick: () => change({ title: 'Cancel this visit', text: 'The visitor’s word stops working at the gate straight away.', confirmLabel: 'Cancel the visit', danger: true }, (x) => adm('POST', base + '/visits/' + v.id + '/cancel', { reason: x.reason }), again, 'Visit cancelled') }, 'Cancel'))))) : empty('No active visits.')),
    h('div', { class: 'card' }, h('h2', {}, 'At the gate, most recent'), d.gate.length ? table(['When', 'House', 'What happened', 'Count'], d.gate.map((g) => h('tr', {}, h('td', {}, when(g.at)), h('td', {}, g.house || '—'), h('td', {}, badge(GATE_KIND[g.kind] || g.kind, g.kind === 'entry' ? 'ok' : g.kind === 'alert' || g.kind === 'locked' ? 'bad' : '')), h('td', {}, g.expected != null ? g.arrived + ' of ' + g.expected : '—')))) : empty('Nothing at the gate yet.')));
}

// ---- the audit log ------------------------------------------------------------------------------------------------------
function viewAudit(area) {
  const tabs = [['', 'Team actions'], ['events', 'Events'], ['office', 'Office'], ['residence', 'Residence']];
  const which = ['events', 'office', 'residence'].includes(area) ? area : '';
  auditBrand = which ? { events: 'events', office: 'office', residence: 'residence' }[which] : null;
  const nav = h('div', { class: 'row', style: 'margin-bottom:12px;gap:8px;flex-wrap:wrap' }, tabs.map(([k, label]) => h('a', { class: 'btn ' + (k === which ? 'primary' : 'ghost') + ' small', href: '#/audit' + (k ? '/' + k : '') }, label)));
  return which ? viewActivity(which, nav) : viewTeamAudit(nav);
}
// Everything people did in Residence or Events: who, what and where. What they typed is never kept, only which fields changed.
const ACT_HEAD = ['When', 'Who', 'What', 'Where', 'Fields'];
function viewActivity(product, nav) {
  const body = h('tbody', {});
  const more = h('button', { class: 'btn ghost', type: 'button' }, 'Load more');
  const note = h('p', { class: 'muted' }, 'Loading…');
  const input = h('input', { class: 'input', id: 'q', placeholder: product === 'residence' ? 'Estate id, a person’s email or phone, or words' : product === 'office' ? 'Office id, a person’s email or phone, or words' : 'Event id, a person’s email or phone, or words', 'aria-label': 'Filter', autocomplete: 'off', value: pending['act' + product] || '' });
  let next = null;
  const where = (e) => (e.scope_id ? h('a', { href: (product === 'residence' ? '#/residences/' : product === 'office' ? '#/offices/' : '#/events/') + encodeURIComponent(e.scope_id) }, (product === 'residence' ? 'estate ' : product === 'office' ? 'office ' : 'event ') + e.scope_id.slice(0, 6)) : '');
  const detail = (d) => (d && d.fields ? d.fields.map((f) => (d.values && f in d.values ? f + ': ' + d.values[f] : f)).join(', ') : d && d.items ? d.items + ' items' : '');
  async function load(first) {
    if (first) { body.replaceChildren(); next = null; }
    more.disabled = true;
    try {
      const r = await adm('GET', '/activity?product=' + product + '&q=' + encodeURIComponent(input.value.trim()) + (next ? '&before=' + next : ''));
      for (const e of r.entries) body.append(labelCells(h('tr', {}, h('td', {}, when(e.at, { dateStyle: 'medium', timeStyle: 'short' })), h('td', {}, e.actor || 'Not signed in'), h('td', {}, e.summary), h('td', {}, where(e)), h('td', { class: 'hint' }, detail(e.detail))), ACT_HEAD));
      next = r.next; more.style.display = next ? '' : 'none'; note.textContent = first && !r.entries.length ? 'Nothing matches.' : '';
    } catch (ex) { note.textContent = ex.message; }
    more.disabled = false;
  }
  more.onclick = () => load(false);
  shell('audit', pageHero('Audit log', 'Every change in this product, newest first. Entries can only be added, never changed or removed.'), nav,
    h('p', { class: 'lede' }, 'Every change made in ' + (product === 'residence' ? 'Tap In Residence' : product === 'office' ? 'Tap In Office' : 'Events') + ', who made it and where. It lists what changed, never what was typed: no visit words, contact details, codes or selfies. Kept for 400 days.'),
    h('form', { class: 'search', onsubmit: (e) => { e.preventDefault(); pending['act' + product] = input.value.trim(); load(true); } }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Filter')),
    h('div', { class: 'card' }, table(ACT_HEAD, body, 'audit'), note), h('div', { style: 'margin-top:12px' }, more));
  load(true);
}
const AUDIT_HEAD = ['When', 'Who', 'What', 'About', 'Reason'];
async function viewTeamAudit(nav) {
  const body = h('tbody', {});
  const more = h('button', { class: 'btn ghost', type: 'button' }, 'Load more');
  const note = h('p', { class: 'muted' }, 'Loading…');
  let next = null;
  const targetOf = (e) => (e.target_type === 'user' ? personLink(e.target_id, 'person ' + e.target_id.slice(0, 6)) : e.target_type === 'event' ? h('a', { href: '#/events/' + encodeURIComponent(e.target_id) }, 'event ' + e.target_id.slice(0, 6)) : e.target_type === 'office' ? h('a', { href: '#/offices/' + encodeURIComponent(e.target_id) }, 'office ' + e.target_id.slice(0, 6)) : e.target_type === 'residence' ? h('a', { href: '#/residences/' + encodeURIComponent(e.target_id) }, 'estate ' + e.target_id.slice(0, 6)) : e.target_type === 'order' ? h('a', { href: '#/orders/' + encodeURIComponent(e.target_id) }, 'order ' + e.target_id.slice(0, 6)) : e.target_type === 'request' ? h('a', { href: '#/requests' }, 'data request') : e.target_type ? e.target_type + ' ' + (e.target_id || '').slice(0, 6) : '');
  async function load(first) {
    more.disabled = true;
    try {
      const r = await adm('GET', '/audit' + (next ? '?before=' + next : ''));
      for (const e of r.entries) body.append(labelCells(h('tr', {}, h('td', { class: 'c-when' }, when(e.at, { dateStyle: 'medium', timeStyle: 'short' })), h('td', { class: 'c-who' }, e.staff_identifier), h('td', { class: 'c-what' }, ACTIONS[e.action] || e.action), h('td', { class: 'c-about' }, targetOf(e)), h('td', { class: 'c-reason' }, e.reason || '')), AUDIT_HEAD));
      next = r.next; more.style.display = next ? '' : 'none'; note.textContent = first && !r.entries.length ? 'Nothing has been recorded yet.' : '';
    } catch (ex) { note.textContent = ex.message; }
    more.disabled = false;
  }
  more.onclick = () => load(false);
  shell('audit', pageHero('Audit log', 'Everything the team does, newest first. Entries can only be added, never changed or removed.'), nav, h('p', { class: 'lede' }, 'Everything the team does, who did it, to whom and why, newest first. Entries can only be added, never changed or removed. Opening a person’s page is recorded too.'),
    h('div', { class: 'card' }, table(AUDIT_HEAD, body, 'audit'), note), h('div', { style: 'margin-top:12px' }, more));
  load(true);
}

// ---- sign-in help, devices and notifications (a person's page) ----------------------------------------------------------
const findings = (list) => h('div', { class: 'findings' }, list.map((f) => h('p', { class: 'finding ' + f.level }, f.text)));
function supportCards(id, u, again) {
  const mk = (title) => { const body = h('div', {}, h('p', { class: 'muted' }, 'Loading…')); return { body, card: h('div', { class: 'card' }, h('h2', {}, title), body) }; };
  const a = mk('Why can’t they sign in?'), b = mk('Where they are signed in'), c = mk('Notifications');
  const fail = (box) => (ex) => mount(box, h('p', { class: 'hint' }, ex.message));
  adm('GET', '/users/' + encodeURIComponent(id) + '/signin').then((r) => mount(a.body, findings(r.findings),
    r.limits.length ? kv(r.limits.map((l) => [l.identifier, l.asked_15min + ' of ' + l.limit + ' emails asked for in 15 minutes' + (l.blocked ? ' (blocked)' : '')])) : null,
    r.recent_codes.length ? h('p', { class: 'hint', style: 'margin-top:8px' }, 'Latest requests: ' + r.recent_codes.map((x) => ago(x.asked_at) + (x.used ? ' (used)' : x.expired ? ' (expired)' : x.wrong_tries ? ' (' + x.wrong_tries + ' wrong tries)' : '')).join(', ')) : null)).catch(fail(a.body));
  adm('GET', '/users/' + encodeURIComponent(id) + '/devices').then((r) => mount(b.body, r.sessions.length ? table(['Where', 'Area', 'Signed in', ''], r.sessions.map((s) => h('tr', {},
    h('td', {}, s.device || 'Unknown device'), h('td', {}, s.area === 'console' ? 'Security / manager / organiser' : 'App'), h('td', {}, ago(s.signed_in_at)),
    h('td', {}, allowed('signin') ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => change({ title: 'Sign this device out', text: (s.device || 'This device') + ' is signed out straight away. Their other devices stay signed in.', confirmLabel: 'Sign it out' }, (v) => adm('POST', '/users/' + encodeURIComponent(id) + '/sessions/' + s.id + '/end', { reason: v.reason }), again, 'Device signed out') }, 'Sign out') : '')))) : empty('Not signed in anywhere right now.'))).catch(fail(b.body));
  adm('GET', '/users/' + encodeURIComponent(id) + '/notifications').then((r) => mount(c.body, findings(r.findings),
    r.devices.length ? table(['Device', 'Added', 'Last worked', 'Failures'], r.devices.map((d) => h('tr', {}, h('td', {}, d.service), h('td', {}, ago(d.added_at)), h('td', {}, d.last_ok_at ? ago(d.last_ok_at) : 'never'), h('td', {}, String(d.failures))))) : null,
    r.recent.length ? h('p', { class: 'hint', style: 'margin-top:8px' }, 'Latest sent: ' + r.recent.slice(0, 4).map((n) => n.title + ' (' + ago(n.at) + (n.pushed ? ', pushed' : ', in app only') + ')').join('; ')) : null,
    allowed('signin') ? h('div', { class: 'actions', style: 'margin-top:10px' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => change({ title: 'Send a test notification', text: 'A harmless test goes to ' + (u.name || 'them') + ' now. Ask them to tell you if it arrives.', confirmLabel: 'Send the test' }, (v) => adm('POST', '/users/' + encodeURIComponent(id) + '/notify-test', { reason: v.reason }), () => {}, 'Test sent') }, 'Send a test notification')) : null)).catch(fail(c.body));
  return h('div', { class: 'cols' }, a.card, b.card, c.card);
}

// ---- case notes (a person's page) ---------------------------------------------------------------------------------------
function notesCard(id) {
  const list = h('div', { class: 'list' }, h('p', { class: 'muted' }, 'Loading…'));
  const box = h('textarea', { class: 'input', id: 'note-body', maxlength: '1000', placeholder: 'What happened and what you tried, so the next person knows. No passwords, codes or bank details.', 'aria-label': 'New note', style: 'min-height:70px' });
  const draw = async () => {
    try {
      const r = await adm('GET', '/users/' + encodeURIComponent(id) + '/notes');
      mount(list, r.notes.length ? r.notes.map((n) => h('div', { class: 'note' }, h('p', { style: 'margin:0;white-space:pre-wrap;overflow-wrap:anywhere' }, n.body),
        h('div', { class: 'row', style: 'justify-content:space-between;margin-top:4px' }, h('span', { class: 'hint' }, n.by + ' · ' + ago(n.at)),
          (n.mine || me.staff.tier === 'owner') && allowed('notes') ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => change({ title: 'Delete this note', text: 'It is removed for everyone.', confirmLabel: 'Delete the note', danger: true }, (v) => adm('POST', '/users/' + encodeURIComponent(id) + '/notes/' + n.id + '/delete', { reason: v.reason }), draw, 'Note deleted') }, 'Delete') : null))) : h('p', { class: 'empty' }, 'No notes yet.'));
    } catch (ex) { mount(list, h('p', { class: 'hint' }, ex.message)); }
  };
  const form = allowed('notes') && h('form', { class: 'stack', style: 'margin-top:10px', onsubmit: async (e) => { e.preventDefault(); if (box.value.trim().length < 2) return toast('Write a note first.'); try { await adm('POST', '/users/' + encodeURIComponent(id) + '/notes', { body: box.value }); box.value = ''; toast('Note saved'); draw(); } catch (ex) { toast(friendly(ex)); } } },
    box, h('div', {}, h('button', { class: 'btn primary small', type: 'submit' }, 'Add note')));
  draw();
  return h('div', { class: 'card' }, h('h2', {}, 'Notes (only the team sees these)'), list, form);
}

// ---- the site notice, and the errors page (engineers and owners) ---------------------------------------------------------------
function noticeCard() {
  const box = h('div', {});
  const draw = async () => {
    let r;
    try { r = await adm('GET', '/notice'); } catch (ex) { return mount(box, h('p', { class: 'hint' }, ex.message)); }
    const msg = h('textarea', { class: 'input', id: 'nt-msg', maxlength: '240', placeholder: 'What people should know, in a sentence or two. Shown at the top of every Tap In page and app.', 'aria-label': 'Notice', style: 'min-height:64px' });
    const level = h('select', { class: 'input', id: 'nt-level', 'aria-label': 'Kind' }, [['info', 'Heads-up'], ['warn', 'Warning'], ['bad', 'Problem']].map(([v, l]) => h('option', { value: v }, l)));
    const hours = h('select', { class: 'input', id: 'nt-hours', 'aria-label': 'For how long' }, [['1', 'For 1 hour'], ['4', 'For 4 hours'], ['24', 'For 24 hours'], ['72', 'For 3 days'], ['', 'Until I clear it']].map(([v, l]) => h('option', { value: v }, l)));
    const form = h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); change({ title: 'Show this notice to everyone', text: 'It appears at the top of every Tap In page and app within a minute.', confirmLabel: 'Show it' }, (v) => adm('POST', '/notice', { message: msg.value, level: level.value, hours: hours.value, reason: v.reason }), draw, 'Notice is live'); } },
      msg, h('div', { class: 'row' }, level, hours), h('div', {}, h('button', { class: 'btn primary small', type: 'submit' }, r.notice ? 'Replace the notice' : 'Show a notice')));
    mount(box, r.notice ? h('div', { class: 'finding ' + (r.notice.level === 'bad' ? 'bad' : r.notice.level === 'warn' ? 'warn' : 'ok') }, h('b', {}, 'Showing now: '), r.notice.message, h('div', { class: 'hint' }, r.notice.until ? 'Ends ' + when(r.notice.until) : 'Stays until you clear it'),
      h('button', { class: 'btn ghost small', type: 'button', style: 'margin-top:6px', onclick: () => change({ title: 'Take the notice down', text: 'It disappears from every page within a minute.', confirmLabel: 'Take it down' }, (v) => adm('POST', '/notice/clear', { reason: v.reason }), draw, 'Notice cleared') }, 'Take it down')) : h('p', { class: 'hint' }, 'No notice is showing.'), form);
  };
  draw();
  return h('div', { class: 'card' }, h('h2', {}, 'Site notice'), h('p', { class: 'hint' }, 'A short message at the top of every Tap In page and app, for maintenance or an outage.'), box);
}
// Plain words for what an error message usually means, so the page explains itself.
function explainError(msg, status) {
  const m = String(msg || '');
  if (/no such (table|column)/i.test(m)) return 'The database is missing an update: a migration was not applied after the last deploy. An engineer needs to run the pending migrations (npx wrangler d1 migrations apply tap-in-db --remote).';
  if (/D1_ERROR|SQLITE|database/i.test(m)) return 'The database refused the request. An engineer should look at the message.';
  if (/timeout|timed out|unreachable|fetch failed|network/i.test(m)) return 'A service we call (email, text messages, payments) did not answer in time.';
  if (/JSON|Unexpected token/i.test(m)) return 'Something sent data in a shape the server could not read.';
  return status >= 500 ? 'An unexpected fault on our side. An engineer should look at the message.' : '';
}
async function viewErrors() {
  let hours = 24;
  const out = h('div', {});
  async function draw() {
    let r;
    try { r = await adm('GET', '/errors?hours=' + hours); } catch (ex) { return mount(out, h('div', { class: 'error' }, ex.message)); }
    hero.setCount(r.total, (r.total === 1 ? 'failure' : 'failures') + ' in the last ' + (hours === 1 ? 'hour' : hours === 24 ? '24 hours' : '7 days'));
    const pick = (hrs, label) => h('button', { class: 'btn ' + (hours === hrs ? 'primary' : 'ghost') + ' small', type: 'button', onclick: () => { hours = hrs; draw(); } }, label);
    mount(out, h('div', { class: 'row', style: 'margin-bottom:10px' }, pick(1, '1 hour'), pick(24, '24 hours'), pick(168, '7 days')),
      r.total ? [h('div', { class: 'card' }, h('h2', {}, r.total + (r.total === 1 ? ' failure' : ' failures') + ' in the last ' + (hours === 1 ? 'hour' : hours === 24 ? '24 hours' : '7 days')),
        table(['Where', 'What', 'Times', 'Last', 'What it means'], r.groups.map((g) => h('tr', {}, h('td', {}, h('span', { class: 'mono' }, g.method + ' ' + g.path)), h('td', {}, g.status + ' · ' + g.code + (g.sample ? ' · ' + g.sample : '')), h('td', {}, String(g.n)), h('td', {}, ago(g.last_at)), h('td', {}, explainError(g.sample, g.status)))))),
        h('div', { class: 'card' }, h('h2', {}, 'Latest'), table(['When', 'Where', 'Message'], r.recent.map((e) => h('tr', {}, h('td', {}, when(e.at, { dateStyle: 'medium', timeStyle: 'short' })), h('td', {}, h('span', { class: 'mono' }, e.method + ' ' + e.path)), h('td', {}, e.message || '—')))))]
        : h('div', { class: 'card' }, empty('No server errors in that time. Nothing has failed on our side.')),
      h('p', { class: 'hint' }, 'Each row is one kind of failure, counted every time it happened; the same fault repeated over and over (a page that reloads itself, say) adds up fast, so a big number is often one problem, not many. Only failures on our side are listed (not a wrong password or a missing page). No names, addresses or numbers are kept; emails and numbers in a message are blanked. Entries are removed after 14 days.'));
  }
  const hero = pageHero('Errors', 'What the server has been failing at, so a problem shows up here before anyone has to report it.');
  shell('errors', hero, out);
  draw();
}

// ---- orders and payments (read only) -------------------------------------------------------------------------------------
const ORDER_STATUS = { pending: 'Waiting for payment', paid: 'Paid', fulfilled: 'Tickets issued', failed: 'Failed', expired: 'Expired', review: 'Held for review', refund_due: 'Refund owed', refunding: 'Refunding', refunded: 'Refunded' };
const orderBadge = (o) => badge(ORDER_STATUS[o.status] || o.status, o.status === 'fulfilled' || o.status === 'refunded' ? 'ok' : ['review', 'refund_due', 'refunding'].includes(o.status) || o.dispute ? 'bad' : o.status === 'paid' ? 'warn' : '');
function viewOrders(id) {
  if (id) return viewOrder(id);
  const input = h('input', { class: 'input', id: 'q', placeholder: 'Order id, payment reference, or the buyer’s name, email or phone', 'aria-label': 'Find an order', autocomplete: 'off' });
  const attn = h('div', {}), results = h('div', {});
  const line = (o) => h('a', { class: 'item', href: '#/orders/' + encodeURIComponent(o.id) },
    h('div', { class: 'grow' }, h('b', {}, o.event.name + ' · ' + o.qty + (o.qty === 1 ? ' ticket' : ' tickets') + ' · ' + naira(o.total_kobo)), h('span', {}, (o.buyer.name || o.buyer.identifier || 'Unknown buyer') + ' · ' + when(o.created_at, { dateStyle: 'medium', timeStyle: 'short' })), o.attention ? h('span', { style: 'color:var(--bad)' }, o.attention) : null),
    h('div', { class: 'row' }, orderBadge(o)));
  adm('GET', '/orders/attention').then((r) => mount(attn, h('div', { class: 'card' }, h('h2', {}, 'Needs a person' + (r.orders.length ? ' (' + r.orders.length + ')' : '')),
    r.orders.length ? h('div', { class: 'list' }, r.orders.map(line)) : empty(r.payments_off ? 'Payments are off, so there are no orders yet.' : 'Nothing is waiting. No order is held, owed a refund, disputed or stuck.')))).catch((ex) => mount(attn, h('div', { class: 'error' }, ex.message)));
  async function run(e) { e.preventDefault(); if (input.value.trim().length < 3) return toast('Type at least three characters.'); mount(results, empty('Looking…'));
    try { const r = await adm('GET', '/orders?q=' + encodeURIComponent(input.value.trim())); mount(results, r.orders.length ? h('div', { class: 'list' }, r.orders.map(line)) : empty('No order matches that.')); } catch (ex) { mount(results, h('div', { class: 'error' }, friendly(ex))); } }
  shell('orders', pageHero('Orders and payments', 'Look up what someone paid and where it stands. This page only shows; refunds and payments go through the provider.'),
    h('form', { class: 'search', onsubmit: run }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Find')), results, attn);
  input.focus();
}
async function viewOrder(id) {
  shell('orders', h('p', { class: 'muted' }, 'Loading…'));
  let d;
  try { d = await adm('GET', '/orders/' + encodeURIComponent(id)); } catch (ex) { return shell('orders', h('p', {}, h('a', { href: '#/orders' }, '← Orders')), h('div', { class: 'error' }, friendly(ex))); }
  const o = d.order, m = o.money;
  shell('orders', h('p', {}, h('a', { href: '#/orders' }, '← Orders')),
    h('div', { class: 'row', style: 'justify-content:space-between;align-items:flex-start' }, h('div', {}, h('h1', {}, naira(m.total_kobo)), h('p', { class: 'lede', style: 'margin:0' }, d.event.name + ' · ' + o.qty + ' × ' + o.tier + ' · ', h('span', { class: 'mono' }, o.id))), h('div', { class: 'row' }, orderBadge({ status: o.status, dispute: o.dispute }), o.dispute ? badge('Dispute ' + o.dispute, 'bad') : null)),
    d.attention ? h('div', { class: 'notice warn' }, d.attention) : null,
    h('div', { class: 'cols' },
      h('div', { class: 'card' }, h('h2', {}, 'Who and what'), kv([
        ['Buyer', d.buyer.identifier === 'Deleted account' ? 'Deleted account' : h('a', { href: '#/people/' + encodeURIComponent(d.buyer.id) }, d.buyer.name || d.buyer.identifier || 'Open their page')], ['Event', h('a', { href: '#/events/' + encodeURIComponent(d.event.id) }, d.event.name)],
        ['Tickets issued', d.passes.issued + ' (' + d.passes.active + ' active)'], ['Provider', o.provider], ['Started', when(o.created_at)], ['Paid', o.paid_at ? when(o.paid_at) : '—'], ['Refunded', o.refunded_at ? when(o.refunded_at) : '—']])),
      h('div', { class: 'card' }, h('h2', {}, 'The money'), kv([
        ['Ticket price', naira(m.unit_kobo) + ' × ' + o.qty], ['Subtotal', naira(m.subtotal_kobo)], ['Buyer fee', naira(m.buyer_fee_kobo)], ['Total paid', naira(m.total_kobo)],
        ['Tap In commission', naira(m.commission_kobo)], ['Provider fee', m.processor_fee_kobo == null ? '—' : naira(m.processor_fee_kobo)], ['Refunded', m.refunded_kobo ? naira(m.refunded_kobo) + ' (' + m.refunded_qty + ' ticket' + (m.refunded_qty === 1 ? '' : 's') + ')' : '—'],
        ['Books', d.books_add_up === null ? 'Nothing recorded yet' : d.books_add_up ? badge('Add up', 'ok') : badge('Do not add up', 'bad')]]))),
    d.ledger.length ? h('div', { class: 'card' }, h('h2', {}, 'Ledger'), table(['What', 'Amount', 'Why', 'When'], d.ledger.map((l) => h('tr', {}, h('td', {}, l.kind.replace('_', ' ')), h('td', {}, naira(l.amount_kobo)), h('td', {}, l.reason), h('td', {}, when(l.at)))))) : null,
    d.payment_events.length ? h('div', { class: 'card' }, h('h2', {}, 'What the payment provider told us'), table(['Event', 'What we did', 'When'], d.payment_events.map((e) => h('tr', {}, h('td', {}, e.type), h('td', {}, e.outcome || '—'), h('td', {}, when(e.at)))))) : null);
}

// ---- data requests ------------------------------------------------------------------------------------------------------
const KIND_LABEL = { access: 'Wants a copy of their data', delete: 'Wants it deleted', correct: 'Wants something corrected', other: 'Other' };
const STATUS_LABEL = { open: 'Open', in_progress: 'In progress', done: 'Done', refused: 'Declined' };
async function viewRequests() {
  let showAll = false;
  const out = h('div', {});
  async function draw() {
    let r;
    try { r = await adm('GET', '/data-requests' + (showAll ? '?status=all' : '')); } catch (ex) { return mount(out, h('div', { class: 'error' }, ex.message)); }
    const kind = h('select', { class: 'input', id: 'rq-kind', 'aria-label': 'What they asked for' }, r.kinds.map((k) => h('option', { value: k }, KIND_LABEL[k])));
    const contact = h('input', { class: 'input', id: 'rq-contact', placeholder: 'Their email or phone', 'aria-label': 'Their email or phone', autocomplete: 'off' });
    const channel = h('select', { class: 'input', id: 'rq-channel', 'aria-label': 'How it reached us' }, r.channels.map((c) => h('option', { value: c }, 'Came by ' + c)));
    const received = h('input', { class: 'input', id: 'rq-date', type: 'date', 'aria-label': 'Date it arrived', max: new Date().toISOString().slice(0, 10) });
    const details = h('textarea', { class: 'input', id: 'rq-details', maxlength: '600', placeholder: 'What they asked, in a line or two (optional)', 'aria-label': 'Details', style: 'min-height:60px' });
    const form = allowed('account') && h('form', { class: 'card stack', onsubmit: async (e) => { e.preventDefault();
      try { const body = { kind: kind.value, contact: contact.value, channel: channel.value, details: details.value }; if (received.value) body.received_at = Math.floor(new Date(received.value + 'T12:00:00Z').getTime() / 1000); const x = await adm('POST', '/data-requests', body); toast(x.user_id ? 'Logged and matched to their account. Due in ' + r.days + ' days.' : 'Logged. No account matched that contact. Due in ' + r.days + ' days.'); draw(); } catch (ex) { toast(friendly(ex)); } } },
      h('h2', {}, 'Log a request'), h('p', { class: 'hint' }, 'When someone asks to see, correct or delete their data (by email, call or message), log it here. We have ' + r.days + ' days to answer.'),
      h('div', { class: 'row' }, kind, channel), contact, h('div', { class: 'row' }, h('label', { for: 'rq-date', class: 'hint' }, 'Arrived on'), received), details, h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Log it')));
    const move = (x, status) => change({ title: status === 'in_progress' ? 'Start on this request' : status === 'done' ? 'Finish this request' : 'Decline this request', text: status === 'in_progress' ? 'Marks it as being worked on.' : 'Say what was done. This is kept as the record.', confirmLabel: status === 'in_progress' ? 'Start' : status === 'done' ? 'Mark done' : 'Decline it', danger: status === 'refused', reason: false, fields: status === 'in_progress' ? [] : [{ name: 'resolution', label: 'What was done', max: 600 }] },
      (v) => adm('POST', '/data-requests/' + x.id + '/update', { status, resolution: v.resolution }), draw, 'Updated');
    const rows = r.requests.map((x) => h('div', { class: 'item', style: 'flex-wrap:wrap;align-items:flex-start' },
      h('div', { class: 'grow' }, h('b', {}, KIND_LABEL[x.kind]), h('span', {}, x.contact + ' · came by ' + x.channel + ' · ' + when(x.received_at, { dateStyle: 'medium' })), x.details ? h('span', {}, x.details) : null, x.resolution ? h('span', {}, 'Result: ' + x.resolution) : null,
        x.user_id ? h('span', {}, h('a', { href: '#/people/' + encodeURIComponent(x.user_id) }, 'Open their account')) : null),
      h('div', { class: 'row' }, x.status === 'open' || x.status === 'in_progress' ? badge(x.overdue ? 'Late by ' + Math.abs(x.days_left) + ' days' : x.days_left + ' days left', x.overdue ? 'bad' : x.days_left <= 7 ? 'warn' : 'ok') : badge(STATUS_LABEL[x.status], x.status === 'done' ? 'ok' : ''),
        allowed('account') && x.status === 'open' ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => move(x, 'in_progress') }, 'Start') : null,
        allowed('account') && (x.status === 'open' || x.status === 'in_progress') ? [h('button', { class: 'btn primary small', type: 'button', onclick: () => move(x, 'done') }, 'Done'), h('button', { class: 'btn ghost small', type: 'button', onclick: () => move(x, 'refused') }, 'Decline')] : null)));
    mount(out, form, h('div', { class: 'row', style: 'margin:6px 0 10px' }, h('button', { class: 'btn ' + (showAll ? 'ghost' : 'primary') + ' small', type: 'button', onclick: () => { showAll = false; draw(); } }, 'Open'), h('button', { class: 'btn ' + (showAll ? 'primary' : 'ghost') + ' small', type: 'button', onclick: () => { showAll = true; draw(); } }, 'All')),
      rows.length ? h('div', { class: 'list' }, rows) : h('div', { class: 'card' }, empty(showAll ? 'No requests logged yet.' : 'No open requests.')));
  }
  shell('requests', pageHero('Data requests', 'People can ask to see, correct or delete their data. Log each one the day it arrives so it is answered within ' + 30 + ' days.'), out);
  draw();
}

// ---- the team ---------------------------------------------------------------------------------------------------------
async function viewTeam() {
  const out = h('div', {});
  async function draw() {
    let t;
    try { t = await adm('GET', '/team'); } catch (ex) { return mount(out, h('div', { class: 'error' }, ex.message)); }
    const tierName = (k) => (t.tiers[k] || k).split(':')[0];
    const tierSelect = (cur, id) => h('select', { class: 'input', id, 'aria-label': 'Tier' }, t.tier_order.map((k) => h('option', { value: k, selected: k === cur }, tierName(k))));
    const email = h('input', { class: 'input', type: 'email', id: 'tm-email', placeholder: 'name@company.com', autocomplete: 'off', autocapitalize: 'none', 'aria-label': 'Email address' });
    const tier = tierSelect('care', 'tm-tier');
    const add = t.can_manage && h('form', { class: 'search team-add', onsubmit: (e) => { e.preventDefault(); change({ title: 'Add a ' + tierName(tier.value) + ' person', text: 'They can sign in at this page with ' + (email.value.trim() || 'that address') + ' once they have set up two-step sign-in. ' + (t.tiers[tier.value] || ''), confirmLabel: 'Add them' },
      (v) => adm('POST', '/team', { email: email.value, tier: tier.value, reason: v.reason }), draw, 'Added. Tell them to sign in at this page.'); } }, email, tier, h('button', { class: 'btn primary', type: 'submit' }, 'Add'));
    mount(out,
      h('div', { class: 'card' }, h('h2', {}, 'Owners'), h('p', { class: 'hint' }, 'Set by an engineer. Owners can do everything, including managing this list and deleting accounts.'),
        table(['Email'], t.owners.map((o) => h('tr', {}, h('td', {}, o.identifier))))),
      h('div', { class: 'card', style: 'margin-top:14px' }, h('h2', {}, 'Support people (' + t.support.length + ' of ' + t.max_support + ')'),
        h('p', { class: 'hint' }, 'Each person has a tier that decides what they can do. Everything they do is in the audit log. Changes and removals take effect on their next click.'),
        add,
        t.support.length ? table(['Email', 'Tier', 'Added', 'By', ''], t.support.map((m) => h('tr', {}, h('td', {}, m.identifier), h('td', {}, badge(tierName(m.tier), 'ok')), h('td', {}, when(m.added_at, { dateStyle: 'medium' })), h('td', {}, m.added_by),
          h('td', {}, t.can_manage ? h('div', { class: 'row' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => tierDialog(m, t, tierName, draw) }, 'Change tier'), h('button', { class: 'btn danger small', type: 'button', onclick: () => change({ title: 'Remove ' + m.identifier, text: 'They are signed out and lose access to the support console straight away.', confirmLabel: 'Remove them', danger: true }, (v) => adm('POST', '/team/' + m.id + '/remove', { reason: v.reason }), draw, 'Removed') }, 'Remove')) : '')))) : empty('No support people yet.'),
        !t.can_manage ? h('p', { class: 'hint' }, 'Only an owner can add, change or remove people.') : null),
      h('div', { class: 'card', style: 'margin-top:14px' }, h('h2', {}, 'What each tier can do'),
        h('dl', { class: 'kv tiers' }, ['owner'].concat(t.tier_order).map((k) => [h('dt', {}, tierName(k)), h('dd', {}, (t.tiers[k] || '').split(': ').slice(1).join(': '))]))),
      t.removed.length ? h('div', { class: 'card', style: 'margin-top:14px' }, h('h2', {}, 'Recently removed'), table(['Email', 'Removed', 'By'], t.removed.map((m) => h('tr', {}, h('td', {}, m.identifier), h('td', {}, when(m.removed_at, { dateStyle: 'medium' })), h('td', {}, m.removed_by))))) : null);
  }
  shell('team', pageHero('Team', 'Who can open this console, and what each person can do. Everyone signs in with a verified email and a second step.'), out);
  draw();
}
// Changing a tier asks for the new tier and a reason.
function tierDialog(m, t, tierName, again) {
  const sel = h('select', { class: 'input', id: 'dlg-tier', 'aria-label': 'New tier' }, t.tier_order.map((k) => h('option', { value: k, selected: k === m.tier }, tierName(k))));
  const note = h('p', { class: 'hint' }, t.tiers[m.tier] || '');
  sel.addEventListener('change', () => { note.textContent = t.tiers[sel.value] || ''; });
  change({ title: 'Change tier for ' + m.identifier, text: 'Takes effect on their next click.', confirmLabel: 'Change tier', nodes: [sel, note] },
    (v) => adm('POST', '/team/' + m.id + '/tier', { tier: sel.value, reason: v.reason }), again, 'Tier changed');
}

boot();

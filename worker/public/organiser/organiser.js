import { h, wordmarkText, mount, toast, copy, when, ago, download } from '/js/dom.js';
import { get, post, put, patch, del } from '/js/api.js';
import { signInFlow } from '/js/auth-ui.js?v=2';
import { qrSvg } from '/js/qr.js';
import { mfaVerify } from '/js/mfa-ui.js';
import { tabPerformance } from './performance.js';
import { tabMessages } from './messages.js?v=4';
import { developersPage, tabDepartments, tabCheckin, tabIncidents, tabOnSite, tabPeopleReadOnly, tabTeamAccess } from './office.js?v=2';

const OFFICE = document.body.dataset.console === 'office';
const CONSOLE = OFFICE ? 'Offices' : 'Organiser';
const top = document.getElementById('top');
const main = document.getElementById('main');
let user = null;
let timer = null;
const reasons = { already_used: 'Already used', no_zone_access: 'Wrong area', revoked: 'Cancelled pass', expired: 'Pass expired', outside_hours: 'Outside hours', stale_code: 'Old code / screenshot', static_pass: 'Screenshot or printout', invalid_token: 'Unreadable / fake', wrong_event: 'Other event' };

function header() {
  const bellSlot = h('span', {});
  mount(top,
    h('a', { class: 'wordmark', href: '#/' }, wordmarkText(), OFFICE ? null : ' ', OFFICE ? null : h('span', { class: 'muted', style: 'font-weight:600;font-size:14px' }, CONSOLE)),
    h('div', { class: 'row' },
      h('a', { class: 'btn ghost small hide-sm', href: '/gate/' }, 'Open scanner'),
      !user && h('span', { class: 'hint hide-sm' }, 'Sign in below'),
      user && bellSlot,
      user && h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { await post('/auth/logout').catch(() => {}); try { sessionStorage.setItem('tapin-no-autolink', '1'); } catch { /* fine */ } user = null; boot(); } }, 'Sign out'),
      window.TapTheme.button()));
  if (user) import('/js/notify.js').then((m) => m.mountBell(bellSlot)).catch(() => {});
}

function stopTimer() { if (timer) clearInterval(timer); timer = null; }

async function boot() {
  header();
  try {
    user = (await get('/me')).user;
  } catch {
    user = null;
  }
  header();
  if (user) return route();
  // The console has its own sign-in. If this browser is signed in to the Tap In app, ask before reusing that account.
  let appUser = null;
  try { appUser = (await get('/me', { 'X-Tap-In-Area': 'app' })).user; } catch { appUser = null; }
  if (appUser) return OFFICE && (await officeHost()) && !optedOut() ? linkFromStaff(appUser) : viewLinkApp(appUser);
  viewSignIn();
}

// Tap In Office: a person who is both Staff and Admin does not sign in twice. The account already signed in on the Staff side is
// reused here, and a strip says so with a way to use a different email. Signing out on purpose turns this off until the app is reopened.
const optedOut = () => { try { return sessionStorage.getItem('tapin-no-autolink') === '1'; } catch { return false; } };
async function officeHost() { try { return (await get('/config')).audience === 'office'; } catch { return false; } }
async function linkFromStaff(appUser) {
  try { user = (await post('/auth/console/link')).user; } catch { return viewLinkApp(appUser); }
  header(); route();
  const who = appUser.identifier || appUser.email || appUser.phone;
  import('/js/linkbar.js').then((m) => m.showLinkBar({ who, side: 'Admin', other: 'Staff', onChange: async () => { await post('/auth/logout').catch(() => {}); try { sessionStorage.setItem('tapin-no-autolink', '1'); } catch { /* fine */ } user = null; header(); viewSignIn(appUser); } })).catch(() => {});
}

// "You are signed in to the app as X. Use X here too?" Either answer is fine; nothing is shared unless they say yes.
function viewLinkApp(appUser) {
  const who = appUser.identifier || appUser.email || appUser.phone;
  const box = h('div', { class: 'card signin-top' });
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  mount(main, h('div', { class: 'narrow' }, box));
  mount(box,
    h('p', { class: 'eyebrow' }, OFFICE ? 'Tap In Office' : 'Organiser'),
    h('h2', { style: 'margin:4px 0 8px' }, 'Use your app account here?'),
    h('p', { class: 'lede' }, `You are signed in to the Tap In app as ${who}. The ${OFFICE ? 'Office' : 'organiser'} console is a separate sign-in. Do you want to use ${who} here too?`),
    h('p', { class: 'hint', style: 'margin-top:8px' }, 'If you choose a different email, your app stays signed in as it is and the two accounts stay apart.'),
    err,
    h('div', { class: 'row', style: 'margin-top:16px;gap:10px;flex-wrap:wrap' },
      h('button', { class: 'btn primary', type: 'button', onclick: async (e) => {
        e.currentTarget.disabled = true; err.hidden = true;
        try { user = (await post('/auth/console/link')).user; header(); location.hash = '#/'; route(); } catch (ex) { err.textContent = ex.message; err.hidden = false; e.target.disabled = false; }
      } }, `Yes, use ${who}`),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => viewSignIn(appUser) }, 'Use a different email or phone')));
}
window.addEventListener('hashchange', () => user && route());

function viewSignIn(appUser = null) {
  // Signing in sits at the very top of the page, with a short reminder of what you get below it.
  const box = h('div', { class: 'card signin-top' });
  const perks = OFFICE
    ? [['Add people by email', 'Staff, contractors and visitors get their pass in the app. Nothing to send.'], ['Set the hours', 'Each group is allowed in at certain entrances, only at certain times.'], ['Selfie check', 'Door staff see a face next to every name.']]
    : [['Sell tickets', 'Limits that cannot oversell, sales windows, and a public page for each event.'], ['Live QR', 'The pass code changes every 30 seconds, so screenshots stop working.'], ['Scan at the gate', 'Staff see a clear admit or refuse, with the face on file.']];
  mount(main, h('div', { class: 'narrow' }, appUser && h('p', { style: 'margin-bottom:10px' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => viewLinkApp(appUser) }, '← Use my app account instead')), box,
    h('div', { class: 'grid three', style: 'margin-top:18px' }, perks.map(([t, d]) => h('div', { class: 'card' }, h('h3', {}, t), h('p', { class: 'muted', style: 'margin-top:4px;font-size:14px' }, d))))));
  signInFlow(box, { title: OFFICE ? 'Tap In Office sign in' : 'Organiser sign in', lede: OFFICE ? 'Sign in with the phone number or email you will manage your office from.' : 'Sign in with the phone number or email you will run events from.', onDone: (u) => { user = u; header(); location.hash = '#/'; route(); } });
}

function route() {
  stopTimer();
  window.scrollTo(0, 0);   // a new page starts at the top, not wherever the last one was scrolled to
  const parts = (location.hash.replace(/^#\/?/, '') || '').split('/').filter(Boolean);
  if (!parts.length) return viewEvents();
  if (parts[0] === 'new') return viewNew('', undefined, OFFICE);
  if (parts[0] === 'developers') return viewDevelopers();
  if (parts[0] === 'e' && parts[1]) return viewEvent(parts[1], parts[2] || 'overview');
  viewEvents();
}


// Two-column layout: sidebar navigation on the left, content on the right.
// On a phone the sidebar becomes a slide-in side bar (the same pattern as the Support console): a menu button opens it,
// a tap outside, a link or Escape closes it. Items may carry { group: 'Reports' } headings between links.
const NAV_ICONS = {
  back: 'M15 5l-7 7 7 7', list: 'M4 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M14 10h5a1 1 0 0 1 1 1v10M3 21h18M8 8h2M8 12h2M8 16h2',
  plus: 'M12 5v14M5 12h14', code: 'M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14', scan: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16',
  home: 'M4 20V8l8-4 8 4v12M9 20v-5h6v5', edit: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4', people: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19a6 6 0 0 1 12 0M16 6a3 3 0 0 1 0 5M18 19a5 5 0 0 0-3-4.6',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', door: 'M5 20V9a7 7 0 0 1 14 0v11M9 20v-8a3 3 0 0 1 6 0v8M3 20h18',
  chart: 'M5 20V10M12 20V4M19 20v-7', note: 'M6 3h9l4 4v14H6zM9 12h7M9 16h5', ticket: 'M4 7h16v10H4zM4 11h16', key: 'M14 10a4 4 0 1 1-1.3-3M13 10H21M18 10v3',
  cal: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z', warn: 'M12 4l9 16H3zM12 10v4M12 17h.01', dot: 'M12 12h.01'
};
function navIcon(text, href) {
  const t = (text || '').toLowerCase();
  const k = t.startsWith('\u2190') ? 'back' : t === 'your events' ? 'cal' : t === 'your offices' ? 'list' : /^new /.test(t) ? 'plus' : t === 'developers' ? 'code' : /scanner/.test(t) ? 'scan' : t === 'overview' ? 'home' : /^message/.test(t) ? 'chat'
    : /edit/.test(t) ? 'edit' : /visitor|who has access|add people|guest list|attendees|departments/.test(t) ? 'people' : /on site/.test(t) ? 'eye' : /check-in|door|gate/.test(t) ? 'door'
    : /attendance|performance|report|sales|feedback/.test(t) ? 'chart' : /ticket|invite/.test(t) ? 'ticket' : /incident/.test(t) ? 'warn' : /access|key/.test(t) ? 'key' : 'dot';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', NAV_ICONS[k]); svg.appendChild(path);
  return h('span', { class: 'ni' }, svg);
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { const o = document.querySelector('.org.drawer-open'); if (o) o.classList.remove('drawer-open'); } });
function layout(items, content) {
  const links = items.filter((i) => i.href);
  const name = (items.find((i) => i.label) || {}).label;
  const here = (links.find((i) => i.on) || links[0] || {}).text;
  const root = h('div', { class: 'org' });
  const set = (v) => { root.classList.toggle('drawer-open', v); menuBtn.setAttribute('aria-expanded', String(v)); };
  const menuBtn = h('button', { class: 'mb', type: 'button', 'aria-label': 'Open menu', 'aria-expanded': 'false', 'aria-controls': 'orgSide', onclick: () => set(true) });
  menuBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10"/></svg>';
  const nav = h('nav', { class: 'side', id: 'orgSide', 'aria-label': 'Sections' },
    h('div', { class: 'side-brand' }, h('span', { class: 'wordmark' }, wordmarkText()), name && h('small', {}, name)),
    items.map((i) => i.label ? h('p', { class: 'eyebrow side-label' }, i.label)
      : i.group ? h('p', { class: 'eyebrow side-group' }, i.group)
      : h('a', { href: i.href, 'aria-current': i.on ? 'page' : null, onclick: () => set(false) }, navIcon(i.text), h('span', {}, i.text.replace(/^\u2190\s*/, '')))));
  root.append(nav, h('div', { class: 'side-scrim', onclick: () => set(false) }),
    h('div', { class: 'side-phone' }, menuBtn, h('div', {}, name && h('small', {}, name), h('b', {}, here || 'Menu'))),
    h('div', { class: 'main' }, content));
  return root;
}
const listNav = (on) => [{ href: '#/', text: OFFICE ? 'Your offices' : 'Your events', on: on === 'list' }, { href: '#/new', text: OFFICE ? 'New office' : 'New event', on: on === 'new' }, { href: '#/developers', text: 'Developers', on: on === 'dev' }, { href: '/gate/', text: 'Open scanner' }];
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const fail = (ex) => {
  if (ex.status === 401) { user = null; boot(); return; }
  mount(main, h('div', { class: 'error' }, ex.message), h('p', { style: 'margin-top:12px' }, h('a', { href: '#/' }, OFFICE ? 'Back to offices' : 'Back to events')));
};

// ---- Events list -------------------------------------------------------------------------------------
async function viewEvents() {
  try {
    const { events } = await get('/events?kind=' + (OFFICE ? 'workplace' : 'event'));
    document.title = (OFFICE ? 'Offices' : 'Events') + (OFFICE ? ' · Tap In Office' : ' · Tap In');
    if (OFFICE) return mount(main, layout(listNav('list'), officeHome(events)));
    mount(main, layout(listNav('list'), h('div', {},
      h('div', { class: 'spread' }, h('h1', { style: 'font-size:34px' }, OFFICE ? 'Your offices' : 'Your events'), h('a', { class: 'btn primary', href: '#/new' }, OFFICE ? 'New office' : 'New event')),
      events.length
        ? h('div', { class: 'grid two', style: 'margin-top:18px' }, events.map((e) => h('a', { class: 'card', href: '#/e/' + e.id, style: 'text-decoration:none;color:inherit' },
            h('p', { class: 'eyebrow' }, e.kind === 'workplace' ? 'Office access' : e.starts_at ? when(e.starts_at, { dateStyle: 'medium' }) : 'Date to be announced'),
            h('h3', { style: 'font-size:20px;margin:4px 0' }, e.name),
            h('p', { class: 'muted' }, [e.venue, e.city].filter(Boolean).join(', ')),
            h('div', { class: 'row', style: 'margin-top:12px' }, h('span', { class: 'chip' }, e.registered + (e.kind === 'workplace' ? ' people' : ' registered')), h('span', { class: 'chip ok' }, e.checked_in + (e.kind === 'workplace' ? ' seen' : ' checked in')), h('span', { class: 'chip' }, e.invites_open + (e.kind === 'workplace' ? ' waiting to join' : ' invites open'))))))
        : h('div', { class: 'card', style: 'margin-top:18px;text-align:center;padding:40px' }, h('p', {}, OFFICE ? 'No offices yet.' : 'No events yet.'), h('a', { class: 'btn primary', style: 'margin-top:14px', href: '#/new' }, OFFICE ? 'Set up your first office' : 'Create your first event')))));
  } catch (ex) { fail(ex); }
}

// Office home in the fintech style: greeting, hero card with live totals, tip, banner, two tiles, then the office list.
const OFF_ICONS = { plus: 'M12 5v14M5 12h14', door: 'M6 20V4h12v16M6 20h12M14 12h.01', people: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M17 8a2.5 2.5 0 1 1 0 5M18 14.5c2 .6 3 2.4 3 5.5', scan: 'M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3M4 12h16' };
function offIcon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', OFF_ICONS[name]); s.appendChild(p); return s;
}
function officeHome(events) {
  const name = String((user && (user.name || user.identifier || user.email)) || '').trim();
  const first = name.includes('@') ? name.split('@')[0] : name.split(/\s+/)[0];
  const initials = (first[0] || 'T').toUpperCase();
  const sum = (k) => events.reduce((n, e) => n + (e[k] || 0), 0);
  const people = sum('registered'), seen = sum('checked_in'), waiting = sum('invites_open');
  const TIP = 'tapin.office.tip.selfie';
  let tipGone = false; try { tipGone = localStorage.getItem(TIP) === '1'; } catch { /* fine */ }
  const tip = tipGone ? null : h('div', { class: 'fin-tip' }, h('i', {}, offIcon('scan')), h('p', {}, 'Door staff see a face next to every name, so a borrowed pass does not get in.'),
    h('button', { type: 'button', 'aria-label': 'Dismiss', onclick: (e) => { try { localStorage.setItem(TIP, '1'); } catch { /* fine */ } e.currentTarget.parentNode.remove(); } }, '\u2715'));
  return h('div', { class: 'fin-stack' },
    h('div', { class: 'res-greet' }, h('span', { class: 'res-av', 'aria-hidden': 'true' }, initials),
      h('div', {}, h('b', { class: 'res-hi' }, first ? 'Hi, ' + first + '.' : 'Hi there.'), h('small', {}, 'Tap In Office \u00b7 ' + events.length + (events.length === 1 ? ' office' : ' offices')))),
    h('div', { class: 'fin-hero' },
      h('div', { class: 'fin-hero-top' }, h('span', { class: 'fin-hero-label' }, 'People seen'), h('a', { class: 'fin-hero-btn', href: '#/new' }, events.length ? 'New office' : 'Set up')),
      h('div', { class: 'fin-hero-num' }, String(seen)),
      h('div', { class: 'fin-hero-sub' }, people + ' people added \u00b7 ' + waiting + ' waiting to join')),
    tip,
    h('div', { class: 'fin-banner' }, h('h3', {}, 'Add your team in one go'), h('span', { class: 'fin-banner-art' }, offIcon('people')),
      h('a', { class: 'fin-pill', href: events.length ? '#/e/' + events[0].id + '/people' : '#/new' }, events.length ? 'Add people' : 'Create an office')),
    h('div', { class: 'fin-tiles' },
      h('a', { class: 'fin-tile', href: '#/new' }, h('i', {}, offIcon('plus')), h('b', {}, 'New office'), h('span', {}, 'Entrances and hours')),
      h('a', { class: 'fin-tile', href: '/gate/' }, h('i', {}, offIcon('scan')), h('b', {}, 'Open scanner'), h('span', {}, 'Check people in'))),
    h('div', { class: 'fin-section' }, h('h3', {}, 'Your offices'), h('span', {}, events.length ? events.length + ' total' : '')),
    events.length
      ? h('div', { class: 'grid two' }, events.map((e) => h('a', { class: 'card', href: '#/e/' + e.id, style: 'text-decoration:none;color:inherit' },
          h('h3', { style: 'font-size:20px;margin:0 0 4px' }, e.name),
          h('p', { class: 'muted' }, [e.venue, e.city].filter(Boolean).join(', ')),
          h('div', { class: 'row', style: 'margin-top:12px' }, h('span', { class: 'chip' }, e.registered + ' people'), h('span', { class: 'chip ok' }, e.checked_in + ' seen'), h('span', { class: 'chip' }, e.invites_open + ' waiting to join')))))
      : h('div', { class: 'card', style: 'text-align:center;padding:30px' }, h('p', {}, 'No offices yet.')));
}

// ---- Developers: API keys and webhook addresses ---------------------------------------------------------------
function viewDevelopers() {
  document.title = 'Developers · Tap In';
  const box = h('div', {});
  mount(main, layout(listNav('dev'), h('div', {}, h('h1', { style: 'font-size:34px' }, 'Developers'), h('p', { class: 'muted', style: 'margin:4px 0 16px' }, 'Connect your own systems to Tap In. Keys belong to the account you are signed in with.'), box)));
  developersPage(box);
}

// ---- Create event -------------------------------------------------------------------------------------
// A wedding, party or launch: one entrance, a free "Guest" ticket, not on the public Play page; then the guest list.
const PRIVATE_DRAFT = { private: true, name: '', venue: '', city: 'Lagos', starts_at: '', zones: ['Entrance'], tiers: [{ name: 'Guest', zones: ['Entrance'], price: '', capacity: '' }], reentry: true, sales_start: '', sales_end: '', secure_qr: false, require_photo: false, listed: false };

function viewNew(err = '', draft, office = false) {
  if (draft && draft.office !== undefined) office = draft.office;
  const isPrivate = !office && !!(draft && draft.private);
  const T = office
    ? { page: 'New office', title: 'Name of the company or office', area: 'Doors', areaOne: 'door', group: 'Access groups', groupOne: 'access group', create: 'Create office', lede: 'Doors are the entrances you scan at. Access groups decide which doors people can open, and when.' }
    : { page: 'New event', title: 'Event name', area: 'Areas', areaOne: 'area', group: 'Ticket types', groupOne: 'ticket type', create: 'Create event', lede: 'Areas are the doors or zones you scan at. Ticket types decide which areas a pass can enter.' };
  document.title = T.page + (OFFICE ? ' · Tap In Office' : ' · Tap In');
  const d = draft || (office
    ? { name: '', venue: '', city: 'Lagos', starts_at: '', zones: ['Front door'], tiers: [{ name: 'Staff', zones: ['Front door'], days: [0, 1, 2, 3, 4], from: '07:00', to: '19:00' }], reentry: true }
    : { name: '', venue: '', city: 'Lagos', starts_at: '', zones: ['Main entrance'], tiers: [{ name: 'General', zones: ['Main entrance'], price: '', capacity: '' }], reentry: false, sales_start: '', sales_end: '', secure_qr: false, require_photo: false, listed: true });
  const name = h('input', { class: 'input', id: 'n', value: d.name, maxlength: '80', required: true });
  const venue = h('input', { class: 'input', id: 'v', value: d.venue, maxlength: '80' });
  const city = h('input', { class: 'input', id: 'c', value: d.city, maxlength: '80' });
  // The date picker will not offer a time that has already passed (the server checks too).
  const starts = h('input', { class: 'input', id: 's', type: 'datetime-local', value: d.starts_at, min: localInput(Date.now() / 1000) });
  const reentry = h('input', { type: 'checkbox', id: 'r', checked: d.reentry });
  const secure = h('input', { type: 'checkbox', id: 'q', checked: !!d.secure_qr });
  const listedBox = h('input', { type: 'checkbox', id: 'ls', checked: d.listed === undefined ? true : !!d.listed });
  const selfie = h('input', { type: 'checkbox', id: 'sf', checked: d.require_photo === undefined ? office : !!d.require_photo });
  const salesStart = h('input', { class: 'input', id: 'ss', type: 'datetime-local', value: d.sales_start || '' });
  const salesEnd = h('input', { class: 'input', id: 'se', type: 'datetime-local', value: d.sales_end || '' });
  // Sales cannot open after the event starts (the server checks too).
  salesStart.max = d.starts_at || '';
  starts.addEventListener('input', () => { salesStart.max = starts.value || ''; });
  const zoneInputs = [];
  const zoneBox = h('div', { class: 'stack' });
  const tierBox = h('div', { class: 'stack' });
  const tiers = d.tiers.map((t) => ({ ...t, zones: new Set(t.zones), price: t.price ?? '', capacity: t.capacity ?? '', days: new Set(t.days ?? [0, 1, 2, 3, 4, 5, 6]), from: t.from ?? '', to: t.to ?? '' }));

  function zoneNames() { return zoneInputs.map((i) => i.value.trim()).filter(Boolean); }
  function drawZones(names) {
    zoneInputs.length = 0;
    zoneBox.replaceChildren(...names.map((z, i) => {
      const inp = h('input', { class: 'input', value: z, maxlength: '60', 'aria-label': T.areaOne + ' name', oninput: () => drawTiers() });
      zoneInputs.push(inp);
      return h('div', { class: 'row' }, h('div', { style: 'flex:1' }, inp), names.length > 1 && h('button', { class: 'btn ghost small', type: 'button', onclick: () => { drawZones(zoneNames().filter((_, j) => j !== i)); drawTiers(); } }, 'Remove'));
    }));
  }
  function drawTiers() {
    const zs = zoneNames();
    tierBox.replaceChildren(...tiers.map((t, i) => h('div', { class: 'tierrow' },
      h('div', { class: 'row' },
        h('div', { style: 'flex:1' }, h('input', { class: 'input', value: t.name, maxlength: '60', 'aria-label': T.groupOne + ' name', oninput: (e) => { t.name = e.target.value; } })),
        !office && h('input', { class: 'input', style: 'width:110px', value: t.price, inputmode: 'decimal', placeholder: 'Free', 'aria-label': 'Price in naira, blank for free', oninput: (e) => { t.price = e.target.value; } }),
        !office && h('input', { class: 'input', style: 'width:110px', value: t.capacity, inputmode: 'numeric', placeholder: 'No limit', 'aria-label': 'Most tickets of this type, blank for no limit', oninput: (e) => { t.capacity = e.target.value; } }),
        tiers.length > 1 && h('button', { class: 'btn ghost small', type: 'button', onclick: () => { tiers.splice(i, 1); drawTiers(); } }, 'Remove')),
      h('div', { class: 'checks' }, zs.map((z) => h('label', {}, h('input', { type: 'checkbox', checked: t.zones.has(z), onchange: (e) => { e.target.checked ? t.zones.add(z) : t.zones.delete(z); } }), z))),
      office && h('div', { style: 'margin-top:10px' },
        h('div', { class: 'checks' }, DAY_NAMES.map((n, di) => h('label', {}, h('input', { type: 'checkbox', checked: t.days.has(di), onchange: (e) => { e.target.checked ? t.days.add(di) : t.days.delete(di); } }), n))),
        h('div', { class: 'row', style: 'margin-top:8px' },
          h('label', { class: 'hint' }, 'From ', h('input', { class: 'input', type: 'time', style: 'width:120px', value: t.from, oninput: (e) => { t.from = e.target.value; } })),
          h('label', { class: 'hint' }, 'Until ', h('input', { class: 'input', type: 'time', style: 'width:120px', value: t.to, oninput: (e) => { t.to = e.target.value; } })),
          h('span', { class: 'hint' }, 'Lagos time. Leave blank for any time.'))))));
  }
  drawZones(d.zones);
  drawTiers();

  const btn = h('button', { class: 'btn primary', type: 'submit' }, T.create);
  mount(main, h('div', { class: 'narrow' },
    h('a', { href: '#/' }, OFFICE ? '← Offices' : '← Events'),
    h('h1', { style: 'font-size:34px;margin:8px 0 4px' }, T.page),
    h('p', { class: 'muted' }, T.lede),
    h('form', {
      onsubmit: async (e) => {
        e.preventDefault();
        btn.disabled = true;
        const zs = zoneNames();
        const body = {
          kind: office ? 'workplace' : 'event',
          name: name.value, venue: venue.value, city: city.value, allow_reentry: reentry.checked,
          starts_at: starts.value && !office ? new Date(starts.value).toISOString() : undefined,
          zones: zs,
          tiers: tiers.map((t) => ({ name: t.name, zones: zs.filter((z) => t.zones.has(z)),
            ...(office ? { days: [...t.days].sort(), from: t.from || undefined, to: t.to || undefined } : { price_kobo: t.price.trim() ? Math.round(parseFloat(t.price) * 100) : 0, capacity: String(t.capacity).trim() || undefined }) })),
          require_photo: selfie.checked,
          listed: office ? undefined : listedBox.checked,
          secure_qr: !office && secure.checked,
          sales_start: !office && salesStart.value ? new Date(salesStart.value).toISOString() : undefined,
          sales_end: !office && salesEnd.value ? new Date(salesEnd.value).toISOString() : undefined
        };
        try {
          const r = await post('/events', body);
          showGateKey(r.event, r.gate_key, () => { location.hash = '#/e/' + r.event.id + (office ? '/people' : isPrivate ? '/guests' : '/invites'); });
        } catch (ex) {
          viewNew(ex.message, { office, private: isPrivate, name: name.value, venue: venue.value, city: city.value, starts_at: starts.value, zones: zs, tiers: tiers.map((t) => ({ name: t.name, zones: [...t.zones], price: t.price, capacity: t.capacity, days: [...t.days], from: t.from, to: t.to })), reentry: reentry.checked, secure_qr: secure.checked, require_photo: selfie.checked, listed: listedBox.checked, sales_start: salesStart.value, sales_end: salesEnd.value });
        }
      }
    },
      !office && h('div', { class: 'notice', style: 'margin-bottom:6px' }, isPrivate
        ? ['Private event: guests get an invitation link, answer the RSVP and show their code at the door. ', h('button', { class: 'linkbtn', type: 'button', onclick: () => viewNew('', null, false) }, 'Switch to a ticketed event')]
        : ['Planning a wedding, party or launch? ', h('button', { class: 'linkbtn', type: 'button', onclick: () => viewNew('', PRIVATE_DRAFT, false) }, 'Start from the private-event setup'), ' (invitations with RSVP and plus-ones, no tickets to sell).']),
      h('div', { class: 'field' }, h('label', { for: 'n' }, isPrivate ? 'Name of the occasion (e.g. Tolu & Ada\u2019s wedding)' : T.title), name),
      h('div', { class: 'grid two' }, h('div', { class: 'field' }, h('label', { for: 'v' }, office ? 'Address or building' : 'Venue'), venue), h('div', { class: 'field' }, h('label', { for: 'c' }, 'City'), city)),
      !office && h('div', { class: 'field' }, h('label', { for: 's' }, 'Starts'), starts),
      h('h3', { style: 'margin-top:22px' }, T.area), zoneBox,
      h('button', { class: 'btn ghost small', style: 'margin-top:8px', type: 'button', onclick: () => { drawZones([...zoneNames(), '']); drawTiers(); } }, 'Add ' + T.areaOne),
      h('h3', { style: 'margin-top:22px' }, T.group), tierBox,
      h('button', { class: 'btn ghost small', style: 'margin-top:8px', type: 'button', onclick: () => { tiers.push({ name: '', zones: new Set(), days: new Set([0, 1, 2, 3, 4, 5, 6]), from: '', to: '', price: '', capacity: '' }); drawTiers(); } }, 'Add ' + T.groupOne),
      !office && h('div', { class: 'grid two', style: 'margin-top:14px' },
        h('div', { class: 'field' }, h('label', { for: 'ss' }, 'Ticket sales open (optional)'), salesStart, h('p', { class: 'hint' }, 'On or before the event starts.')),
        h('div', { class: 'field' }, h('label', { for: 'se' }, 'Ticket sales close (optional)'), salesEnd)),
      !office && h('div', { class: 'checks', style: 'margin-top:20px' },
        h('label', {}, reentry, 'Allow re-entry (a pass can be scanned in again at the same area)'),
        h('label', {}, secure, 'Live QR: the pass code changes every 30 seconds so screenshots stop working (phones need a connection)')),
      !office && h('div', { class: 'checks', style: 'margin-top:14px' }, h('label', {}, listedBox, 'Show this event on the public Play page so people can find it and open its ticket page (untick for a private, invite-only event)')),
      h('div', { class: 'checks', style: 'margin-top:14px' }, h('label', {}, selfie, 'Ask for a selfie when someone adds their pass, and show it to door staff when it is scanned (so they can match the face to the person)')),
      err && h('div', { role: 'alert', class: err ? 'error' : '' }, err),
      h('div', { style: 'margin-top:20px' }, btn))));
}

function showGateKey(event, key, next) {
  mount(main, h('div', { class: 'narrow card' },
    h('p', { class: 'eyebrow' }, event.kind === 'workplace' ? 'Office created' : 'Event created'),
    h('h2', { style: 'margin:4px 0 10px' }, event.name),
    h('p', {}, 'This is the gate key. Put it into the scanner on each door device. ', h('strong', {}, 'It is shown only once'), ' (you can rotate it later to get a new one).'),
    h('div', { class: 'gatekey', style: 'margin:14px 0' }, key),
    h('div', { class: 'row' }, h('button', { class: 'btn ghost', type: 'button', onclick: () => copy(key, 'Gate key copied') }, 'Copy key'),
      h('button', { class: 'btn primary', type: 'button', onclick: next }, 'I have saved it. Continue'))));
}

// ---- One event -----------------------------------------------------------------------------------------
async function viewEvent(id, tab) {
  try {
    const data = await get('/events/' + id);
    document.title = data.event.name + (OFFICE ? ' · Tap In Office' : ' · Tap In');
    const office = data.event.kind === 'workplace';
    if (office !== OFFICE) { location.replace((office ? '/offices/' : '/organiser/') + '#/e/' + id); return; }
    const owner = !data.role || data.role === 'owner';
    // Team members added by the owner see a smaller console: reports, and for security staff the on-site list and incidents.
    const memberTabs = [['attendance', 'Attendance'], ['performance', 'Performance'], ['people', 'Who has access'], ...(data.role === 'security' ? [['onsite', 'On site now']] : []), ['checkin', 'Self check-in'], ['incidents', 'Incidents']];
    const tabs = !owner ? memberTabs : office
      ? [['overview', 'Overview'], ['edit', 'Edit details'], ['visitors', 'Visitors'], ['onsite', 'On site now'], ['checkin', 'Self check-in'], ['attendance', 'Attendance'], ['performance', 'Performance'], ['people', 'Add people'], ['departments', 'Departments'], ['attendees', 'Who has access'], ['incidents', 'Incidents'], ['messages', 'Message staff'], ['team', 'Door staff'], ['access', 'Team access'], ['report', 'Report'], ['gate', 'Doors & key']]
      : [['overview', 'Overview'], ['edit', 'Edit details'], ['tickets', 'Tickets'], ['sales', 'Sales & discounts'], ['guests', 'Guest list'], ['invites', 'Invite codes'], ['attendees', 'Attendees'], ['messages', 'Messages'], ['team', 'Gate team'], ['report', 'Report'], ['feedback', 'Feedback'], ['gate', 'Gate key & rules']];
    if (!tabs.some(([k]) => k === tab)) { location.replace(`#/e/${id}/${tabs[0][0]}`); return; }
    const GROUPS = office
      ? { overview: 'This office', attendance: 'Reports', people: 'Manage' }
      : { overview: 'This event', guests: 'Guests', team: 'Day of' };
    const items = [{ href: '#/', text: OFFICE ? '\u2190 All offices' : '\u2190 All events' }, { label: data.event.name }]
      .concat(tabs.reduce((acc, [k, label]) => { if (owner && GROUPS[k]) acc.push({ group: GROUPS[k] }); acc.push({ href: `#/e/${id}/${k}`, text: label, on: tab === k }); return acc; }, []))
      .concat([{ href: '/gate/', text: 'Open scanner' }]);
    const body = h('div', {});
    mount(main, layout(items, h('div', {},
      eventHero(data, office, id),
      body)));
    ({ overview: tabOverview, onsite: tabOnSite, checkin: tabCheckin, performance: tabPerformance, departments: tabDepartments, incidents: tabIncidents, access: tabTeamAccess, tickets: tabTickets, sales: tabSales, invites: tabInvites, people: owner ? tabPeople : tabPeopleReadOnly, attendees: tabAttendees, messages: tabMessages, team: tabTeam, report: tabReport, feedback: tabFeedback, guests: tabGuests, edit: tabEdit, visitors: tabVisitors, attendance: tabAttendance, gate: tabGate }[tab] || tabOverview)(body, data);
  } catch (ex) { fail(ex); }
}

// The heading of an event or office page in the fintech style: its name on a coloured card with how many have been seen so far.
// A private event run by invitation: its headline number is who has said they are coming, not how many invitations exist.
// Where each number on the Overview leads.
const STAT_LINKS = {
  'Coming': 'guests', 'Not replied yet': 'guests', 'Cannot come': 'guests', '% of those coming checked in': 'attendees',
  'Registered': 'attendees', '% checked in': 'attendees', 'Not yet in': 'attendees', 'Checked in': 'attendees', 'Declined scans': 'report',
  'People with access': 'attendees', 'Seen at a door': 'onsite', 'Not seen yet': 'attendees', 'Refused scans': 'report'
};
const privateRsvp = (data) => data.event.kind !== 'workplace' && !data.event.listed && data.stats && data.stats.rsvp && data.stats.rsvp.invited > 0;
function eventHero(data, office, id) {
  const st = data.stats || {};
  const e = data.event;
  const place = [e.venue, e.city, e.starts_at && when(e.starts_at)].filter(Boolean).join(' \u00b7 ');
  // A private event with only free tickets has no sales page worth sharing: guests come in by invitation.
  const share = !office && (e.listed || (data.tiers || []).some((t) => t.price_kobo > 0));
  return h('div', { class: 'fin-hero compact' },
    h('div', { class: 'fin-hero-top' }, h('h1', { class: 'fin-hero-label' }, e.name),
      share ? h('button', { class: 'fin-hero-btn gate-hero-btn', type: 'button', onclick: () => copy(location.origin + '/e/?id=' + id, 'Sales page link copied') }, 'Copy link')
        : office ? h('a', { class: 'fin-hero-btn', href: '/gate/' }, 'Open scanner') : null),
    st.registered !== undefined && h('div', { class: 'fin-hero-num' }, String(st.checked_in || 0), h('small', {}, office ? ' seen' : ' checked in')),
    h('div', { class: 'fin-hero-sub' }, [st.registered !== undefined ? (office ? `${st.registered} with access` : privateRsvp(data) ? `${st.rsvp.coming_people} coming` : `${st.registered} registered`) : '', place].filter(Boolean).join(' \u00b7 ')));
}

function barRows(rows, label, value, max) {
  return rows.map((r) => h('div', { class: 'bar' }, h('span', {}, r[label]), h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${max ? Math.round((value(r) / max) * 100) : 0}%` })), h('span', { class: 'mono' }, String(value(r)))));
}

function tabOverview(body, data) {
  const s = data.stats;
  const feed = h('div', { class: 'scroll-x' });
  const stats = h('div', {});
  function draw(d) {
    const st = d.stats;
    const vmax = Math.max(1, ...st.entry_volume.map((v) => v.n));
    mount(stats,
      h('div', { class: 'grid cols' },
        (data.event.kind === 'workplace'
          ? [['People with access', st.registered], ['Seen at a door', st.checked_in, true], ['Not seen yet', Math.max(0, st.registered - st.checked_in)], ['Refused scans', st.denied]]
          : privateRsvp({ event: data.event, stats: st })
            ? [['Coming', st.rsvp.coming_people], ['Not replied yet', st.rsvp.pending], ['Cannot come', st.rsvp.no], ['Checked in', st.checked_in, true], ['% of those coming checked in', (st.rsvp.coming_people ? Math.min(100, Math.round((st.checked_in / st.rsvp.coming_people) * 100)) : 0) + '%'], ['Declined scans', st.denied]]
            : [['Registered', st.registered], ['Checked in', st.checked_in, true], ['% checked in', (st.registered ? Math.round((st.checked_in / st.registered) * 100) : 0) + '%'], ['Not yet in', Math.max(0, st.registered - st.checked_in)], ['Declined scans', st.denied]]).map(([l, v, dk]) => {
          // Each number opens the part of the console it comes from (the owner only: team members have fewer tabs).
          const to = (data.role === undefined || data.role === 'owner') && STAT_LINKS[l];
          return h(to ? 'a' : 'div', { class: 'card stat' + (dk ? ' dk' : '') + (to ? ' link' : ''), ...(to ? { href: `#/e/${data.event.id}/${to}`, 'aria-label': `${l}: ${v}. Open` } : {}) }, h('b', {}, String(v)), h('span', {}, l));
        })),
      h('div', { class: 'grid two', style: 'margin-top:14px' },
        h('div', { class: 'card' }, h('h3', {}, data.event.kind === 'workplace' ? 'Entries by door' : 'Entries by area'), barRows(st.by_zone, 'name', (z) => z.granted, Math.max(1, ...st.by_zone.map((z) => z.granted)))),
        h('div', { class: 'card' }, h('h3', {}, data.event.kind === 'workplace' ? 'People by access group' : 'Registered by ticket type'), barRows(st.by_tier, 'name', (t) => t.registered, Math.max(1, ...st.by_tier.map((t) => t.registered))))),
      h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', {}, 'Entries per hour'),
        st.entry_volume.length
          ? h('div', { class: 'bars', role: 'img', 'aria-label': 'Entries per hour' }, st.entry_volume.map((v) => h('i', { title: `${when(v.hour, { hour: 'numeric', weekday: 'short' })}: ${v.n}`, style: `height:${Math.round((v.n / vmax) * 100)}%` })))
          : h('p', { class: 'muted', style: 'margin-top:8px' }, 'No entries yet.')),
      h('p', { class: 'hint', style: 'margin-top:10px' }, `Invites: ${st.invites.unused} unused, ${st.invites.claimed} claimed, ${st.invites.revoked} cancelled.`));
    mount(feed, h('table', {}, h('thead', {}, h('tr', {}, ['When', 'Who', 'Area', 'Result', 'Scanned by'].map((c) => h('th', {}, c)))),
      h('tbody', {}, d.recent.length ? d.recent.map((r) => h('tr', { class: r.result === 'denied' ? 'denied-row' : '' },
        h('td', {}, ago(r.at)), h('td', {}, r.holder || '—', r.tier && h('div', { class: 'hint' }, r.tier)), h('td', {}, r.zone || ''),
        h('td', {}, r.result === 'granted' ? 'Entered' : (reasons[r.reason] || 'Declined')), h('td', { class: 'hint' }, r.steward || 'Shared key'))) : h('tr', {}, h('td', { colspan: '5', class: 'muted' }, 'Nothing scanned yet.')))));
  }
  draw(data);
  body.append(stats, h('h3', { style: 'margin:22px 0 4px' }, 'Live activity ', h('span', { class: 'hint' }, '(updates every 8 seconds)')), feed);
  timer = setInterval(async () => { try { draw(await get('/events/' + data.event.id)); } catch {} }, 8000);
}

function schedText(sc) {
  const d = sc.days;
  const days = d.length === 7 ? 'every day' : d.join() === '0,1,2,3,4' ? 'Mon to Fri' : d.map((i) => DAY_NAMES[i]).join(', ');
  return sc.from === '00:00' && sc.to === '24:00' ? days + ', any time' : `${days}, ${sc.from} to ${sc.to}`;
}

// Add staff, contractors or visitors by phone or email. One per line: "contact, optional name".
async function tabPeople(body, data) {
  const id = data.event.id;
  const group = h('select', { class: 'input', id: 'grp' }, data.tiers.map((t) => h('option', { value: t.id }, `${t.name} (${schedText(t.schedule)})`)));
  const lines = h('textarea', { class: 'input', id: 'ppl', rows: '7', placeholder: 'tolu@company.com, Tolu Adeyemi\n0803 412 7790, Chidi\nngozi@company.com' });
  const until = h('input', { class: 'input', id: 'unt', type: 'datetime-local' });
  let deps = [];
  try { deps = (await get(`/events/${id}/departments`)).departments; } catch { deps = []; }
  const dept = h('select', { class: 'input', id: 'dep' }, h('option', { value: '' }, 'No department'), deps.map((d) => h('option', { value: d.id }, d.name)));
  const out = h('div', {});
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Give access');
  body.append(h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    btn.disabled = true;
    const people = lines.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.search(/[,;\t]/); return i < 0 ? { contact: l } : { contact: l.slice(0, i).trim(), name: l.slice(i + 1).trim() || undefined }; });
    try {
      const r = await post(`/events/${id}/people`, { tier_id: group.value, people, department_id: dept.value || undefined, access_until: until.value ? new Date(until.value).toISOString() : undefined });
      mount(out, h('div', { class: 'card', style: 'margin-top:14px;border-color:var(--signal)' },
        h('h3', {}, `${r.added.length} ${r.added.length === 1 ? 'person' : 'people'} added to ${r.tier}`),
        h('p', { class: 'muted', style: 'margin-top:6px' }, 'They will see the invite in their Tap In app once they sign in with that phone number or email. Nothing to send.'),
        r.skipped.length > 0 && h('div', { class: 'notice warn', style: 'margin-top:10px' }, h('b', {}, `${r.skipped.length} skipped`), r.skipped.map((s) => h('div', {}, `${s.contact}: ${s.reason}`)))));
      if (r.added.length) lines.value = '';
    } catch (ex) {
      mount(out, h('div', { class: 'error', role: 'alert' }, ex.message));
    }
    btn.disabled = false;
  } },
    h('h3', {}, 'Give people access'),
    h('div', { class: 'field' }, h('label', { for: 'grp' }, 'Access group'), group),
    deps.length > 0 && h('div', { class: 'field' }, h('label', { for: 'dep' }, 'Department (optional)'), dept),
    h('div', { class: 'field' }, h('label', { for: 'ppl' }, 'People (one per line: phone or email, then a name if you like)'), lines),
    h('div', { class: 'field' }, h('label', { for: 'unt' }, 'Access ends (optional, for visitors and contractors)'), until),
    h('p', { class: 'hint' }, 'Up to 200 at a time. Remove someone later from \u201cWho has access\u201d and their pass stops working at once.'),
    h('div', { style: 'margin-top:14px' }, btn)), out);
}

// Ticket types: price, limit and how many are issued; sales window; live QR.
// ---- Sales, discounts, orders and refunds (events only) ------------------------------------------------
const CATS = [['', 'Not set'], ['music', 'Music and concerts'], ['festival', 'Festivals'], ['nightlife', 'Nightlife'], ['sports', 'Sports'], ['conference', 'Conferences'], ['exhibition', 'Exhibitions'], ['education', 'Education'], ['networking', 'Business networking'], ['religious', 'Religious gatherings'], ['private', 'Private events'], ['other', 'Other']];
const stat = (label, value) => h('div', { class: 'card stat' }, h('span', {}, label), h('b', { style: 'font-size:26px;font-family:var(--body)' }, value));
const kobo = (k) => '₦' + (k / 100).toLocaleString('en-NG', { minimumFractionDigits: k % 100 ? 2 : 0 });
const ORDER_LABEL = { pending: 'Waiting for payment', paid: 'Paid', fulfilled: 'Paid', failed: 'Failed', expired: 'Expired', review: 'Needs review', refund_due: 'Refund due', refunding: 'Refunding', refunded: 'Refunded' };

async function tabSales(body, data) {
  const id = data.event.id;
  const e = data.event;
  let fin = null, orders = [], discounts = [];
  try { [fin, orders, discounts] = await Promise.all([get(`/events/${id}/finance`), get(`/events/${id}/orders`).then((r) => r.orders), get(`/events/${id}/discounts`).then((r) => r.discounts)]); } catch (ex) { return body.append(h('div', { class: 'error' }, ex.message)); }
  const again = () => viewEvent(id, 'sales');
  const gate = h('div', {});

  // Money actions can ask for the two-step code first.
  const withMfa = async (fn) => {
    try { await fn(); } catch (ex) {
      if (ex.code === 'mfa_required') { mount(gate, h('div', { class: 'card', style: 'margin-bottom:14px' })); mfaVerify(gate.firstChild, { title: 'Confirm it is you', onDone: () => { mount(gate); withMfa(fn); } }); return; }
      toast(ex.code === 'mfa_setup_required' ? 'Turn on two-step sign-in in the app (Account > Two-step sign-in) to refund orders.' : ex.message);
    }
  };

  const finCard = h('div', { class: 'card' }, h('h3', {}, 'Money'),
    h('div', { class: 'grid cols', style: 'margin-top:8px' },
      stat('Paid by buyers', kobo(fin.gross_kobo)), stat('You are owed', kobo(fin.organiser_payable_kobo)), stat('Tap In fees', kobo(fin.commission_kobo))),
    h('p', { class: 'hint', style: 'margin-top:8px' }, fin.reconciled ? 'The books add up.' : 'The books do not add up. Contact support before paying out.'),
    h('p', { class: 'hint' }, 'Payouts are made by the payment provider straight to your bank account once it is connected.'));

  // Where the money goes: the payment provider splits every payment, so Tap In never holds it. Hidden until a provider is connected.
  const payCard = h('div', {});
  (async () => {
    let st; try { st = await get('/payout-account'); } catch { return; }
    if (!st.available && !st.account) return;
    const draw = (acct) => {
      const bank = h('select', { class: 'input', 'aria-label': 'Bank', required: true }, h('option', { value: '' }, 'Loading banks…'));
      const num = h('input', { class: 'input', inputmode: 'numeric', maxlength: '10', placeholder: '10-digit account number', 'aria-label': 'Account number', required: true });
      const biz = h('input', { class: 'input', maxlength: '80', placeholder: 'Name for your ticket sales', value: acct ? acct.business_name : '', 'aria-label': 'Business or event name', required: true });
      const found = h('p', { class: 'hint', role: 'status', style: 'margin-top:6px' });
      get('/payout-account/banks').then((r) => mount(bank, h('option', { value: '' }, 'Choose your bank'), r.banks.map((b) => h('option', { value: b.code }, b.name)))).catch((ex) => { found.textContent = ex.message; });
      const check = async () => {
        found.textContent = '';
        if (!/^\d{10}$/.test(num.value.trim()) || !bank.value) return;
        try { found.textContent = 'Account name: ' + (await post('/payout-account/resolve', { bank_code: bank.value, account_number: num.value.trim() })).account_name; } catch (ex) { found.textContent = ex.message; }
      };
      num.addEventListener('input', check); bank.addEventListener('change', check);
      mount(payCard, h('form', { class: 'card', onsubmit: async (ev) => {
        ev.preventDefault();
        try { await put('/payout-account', { bank_code: bank.value, account_number: num.value.trim(), business_name: biz.value }); toast('Saved'); again(); } catch (ex) { toast(ex.message); }
      } }, h('h3', {}, 'Where your ticket money goes'),
      acct ? h('p', { style: 'margin:6px 0' }, `${acct.account_name} · ${acct.bank_name || 'bank'} ····${acct.account_last4}`) : h('p', { class: 'hint', style: 'margin:6px 0' }, 'Set this up before you sell paid tickets. Each payment is split by the payment provider: our fee to Tap In and the rest straight to this account. Tap In never holds your money.'),
      h('div', { class: 'field' }, h('label', {}, acct ? 'Change bank' : 'Bank'), bank), h('div', { class: 'field' }, h('label', {}, 'Account number'), num), found,
      h('div', { class: 'field' }, h('label', {}, 'Name'), biz),
      h('button', { class: 'btn primary small', style: 'margin-top:12px', type: 'submit' }, acct ? 'Update account' : 'Save account')));
    };
    draw(st.account);
  })();

  const cat = h('select', { class: 'input', 'aria-label': 'Category' }, CATS.map(([v, l]) => h('option', { value: v, selected: (e.category || '') === v }, l)));
  const country = h('input', { class: 'input', maxlength: '2', value: e.country || 'NG', style: 'width:70px;text-transform:uppercase', 'aria-label': 'Country code' });
  const region = h('input', { class: 'input', value: e.region || '', placeholder: 'State or region', 'aria-label': 'State or region' });
  const feeMode = h('select', { class: 'input', 'aria-label': 'Who pays the Tap In fee' },
    h('option', { value: 'pass', selected: e.fee_mode !== 'absorb' }, 'Buyers pay the fee on top of the ticket price'),
    h('option', { value: 'absorb', selected: e.fee_mode === 'absorb' }, 'I absorb the fee (taken from what I am owed)'));
  const transfers = h('input', { type: 'checkbox', checked: e.allow_transfers !== false });
  const resale = h('input', { type: 'checkbox', checked: !!e.allow_resale });
  const settings = h('form', { class: 'card', onsubmit: async (ev) => {
    ev.preventDefault();
    try { await patch('/events/' + id, { category: cat.value || null, country: country.value, region: region.value || null, fee_mode: feeMode.value, allow_transfers: transfers.checked, allow_resale: resale.checked }); toast('Saved'); } catch (ex) { toast(ex.message); }
  } }, h('h3', {}, 'Listing and fees'),
  h('div', { class: 'field' }, h('label', {}, 'Category (helps people find your event)'), cat),
  h('div', { class: 'row', style: 'gap:8px' }, h('div', { class: 'field' }, h('label', {}, 'Country'), country), h('div', { class: 'field', style: 'flex:1' }, h('label', {}, 'State or region'), region)),
  h('div', { class: 'field' }, h('label', {}, 'Tap In fee'), feeMode),
  h('label', { class: 'row', style: 'gap:8px;margin-top:10px' }, transfers, 'Let ticket holders transfer their tickets to someone else'),
  h('label', { class: 'row', style: 'gap:8px;margin-top:10px' }, resale, 'Let ticket holders resell tickets here, never above the original price'),
  h('button', { class: 'btn primary small', style: 'margin-top:12px', type: 'submit' }, 'Save'));

  const code = h('input', { class: 'input', placeholder: 'Code, e.g. EARLY20', maxlength: '20', style: 'text-transform:uppercase', 'aria-label': 'Discount code' });
  const kind = h('select', { class: 'input', 'aria-label': 'Type' }, h('option', { value: 'pct' }, '% off'), h('option', { value: 'amt' }, '₦ off each ticket'));
  const val = h('input', { class: 'input', inputmode: 'decimal', placeholder: 'Amount', style: 'width:100px', 'aria-label': 'Amount off' });
  const uses = h('input', { class: 'input', inputmode: 'numeric', placeholder: 'No limit', style: 'width:100px', 'aria-label': 'How many times it can be used' });
  const dcard = h('div', { class: 'card' }, h('h3', {}, 'Discount codes'),
    discounts.length ? h('div', { class: 'scroll-x' }, h('table', {}, h('thead', {}, h('tr', {}, ['Code', 'Off', 'Used', 'Status', ''].map((c) => h('th', {}, c)))),
      h('tbody', {}, discounts.map((d) => h('tr', {}, h('td', {}, h('strong', {}, d.code)), h('td', {}, d.percent_off ? d.percent_off + '%' : kobo(d.amount_off_kobo)),
        h('td', {}, d.uses + (d.max_uses ? ' / ' + d.max_uses : '')), h('td', {}, d.status),
        h('td', {}, d.status === 'active' && h('button', { class: 'btn small ghost', type: 'button', onclick: async () => { try { await post(`/events/${id}/discounts/${d.id}/revoke`); again(); } catch (ex) { toast(ex.message); } } }, 'Stop'))))))) : h('p', { class: 'hint', style: 'margin:6px 0' }, 'No discount codes yet.'),
    h('form', { class: 'row', style: 'gap:8px;margin-top:12px;flex-wrap:wrap', onsubmit: async (ev) => {
      ev.preventDefault();
      try {
        const n = parseFloat(val.value);
        await post(`/events/${id}/discounts`, { code: code.value, ...(kind.value === 'pct' ? { percent_off: Math.round(n) } : { amount_off_kobo: Math.round(n * 100) }), ...(uses.value ? { max_uses: Number.parseInt(uses.value, 10) } : {}) });
        toast('Code created'); again();
      } catch (ex) { toast(ex.message); }
    } }, code, kind, val, uses, h('button', { class: 'btn primary small', type: 'submit' }, 'Add code')));

  const ocard = h('div', { class: 'card' }, h('h3', {}, 'Orders'),
    orders.length ? h('div', { class: 'scroll-x' }, h('table', {}, h('thead', {}, h('tr', {}, ['When', 'Buyer', 'Ticket', 'Total', 'Status', ''].map((c) => h('th', {}, c)))),
      h('tbody', {}, orders.map((o) => h('tr', {}, h('td', {}, when(o.created_at)), h('td', {}, (o.buyer || '') + ' ', h('span', { class: 'hint' }, o.contact || '')),
        h('td', {}, o.qty + ' × ' + o.tier), h('td', {}, kobo(o.total_kobo)), h('td', {}, ORDER_LABEL[o.status] || o.status),
        h('td', {}, ['fulfilled', 'refund_due'].includes(o.status) && h('button', { class: 'btn small ghost', type: 'button', onclick: () => {
          if (!confirm('Refund this order in full? The tickets will stop working.')) return;
          withMfa(async () => { await post(`/events/${id}/orders/${o.id}/refund`); toast('Refunded'); again(); });
        } }, 'Refund'))))))) : h('p', { class: 'hint', style: 'margin:6px 0' }, 'No paid orders yet. Free tickets and invite codes are not listed here.'));

  body.append(gate, finCard, payCard, h('div', { class: 'grid two', style: 'margin-top:14px' }, settings, dcard), h('div', { style: 'margin-top:14px' }, ocard));
}

async function tabTickets(body, data) {
  const id = data.event.id;
  const local = (sec) => { if (!sec) return ''; const d = new Date(sec * 1000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const perPerson = (value, label) => h('select', { class: 'input', style: 'width:76px', 'aria-label': label },
    [1, 2, 3, 4, 5].map((n) => h('option', { value: n, selected: n === value }, String(n))));
  const afterSelect = (self, value, label) => h('select', { class: 'input', style: 'min-width:150px', 'aria-label': label },
    h('option', { value: '' }, 'On the dates only'),
    ...data.tiers.filter((o) => o.id !== (self && self.id) && o.capacity !== null).map((o) => h('option', { value: o.id, selected: o.id === value }, 'When ' + o.name + ' sells out')));
  const iso = (el) => (el.value ? new Date(el.value).toISOString() : null);
  const rows = data.tiers.map((t) => {
    const cap = h('input', { class: 'input', style: 'width:110px', inputmode: 'numeric', value: t.capacity ?? '', placeholder: 'No limit', 'aria-label': `Limit for ${t.name}` });
    const price = h('input', { class: 'input', style: 'width:110px', inputmode: 'decimal', value: t.price_kobo ? String(t.price_kobo / 100) : '', placeholder: 'Free', 'aria-label': `Price for ${t.name}` });
    const per = perPerson(t.max_per_buyer ?? 2, `Most tickets one person can buy of ${t.name}`);
    const opens = h('input', { class: 'input', type: 'datetime-local', value: local(t.opens_at), 'aria-label': `${t.name} goes on sale at` });
    const closes = h('input', { class: 'input', type: 'datetime-local', value: local(t.closes_at), 'aria-label': `${t.name} stops selling at` });
    const after = afterSelect(t, t.opens_after_tier_id, `${t.name} opens`);
    const left = t.capacity === null ? 'No limit' : Math.max(0, t.capacity - t.issued) + ' left';
    const field = (label, el) => h('label', { class: 'hint', style: 'display:flex;flex-direction:column;gap:4px' }, label, el);
    return h('div', { style: 'border-top:1px solid var(--line);padding:14px 0' },
      h('div', { class: 'row', style: 'justify-content:space-between;align-items:baseline' }, h('strong', {}, t.name), h('span', { class: 'hint' }, t.issued + ' issued · ' + left)),
      h('div', { class: 'row', style: 'margin-top:8px;align-items:flex-end;flex-wrap:wrap;gap:12px' },
        field('Price (₦)', price), field('Limit', cap), field('Per person', per)),
      h('div', { class: 'row', style: 'margin-top:10px;align-items:flex-end;flex-wrap:wrap;gap:12px' },
        field('Goes on sale', opens), field('Stops selling', closes), field('Opens', after),
        h('button', { class: 'btn small primary', type: 'button', onclick: async () => {
          try {
            await patch(`/events/${id}/tiers/${t.id}`, { capacity: cap.value.trim() ? cap.value.trim() : null, price_kobo: price.value.trim() ? Math.round(parseFloat(price.value) * 100) : 0,
              max_per_buyer: Number(per.value), opens_at: iso(opens), closes_at: iso(closes), opens_after_tier_id: after.value || null });
            toast('Saved'); viewEvent(id, 'tickets');
          } catch (ex) { toast(ex.message); }
        } }, 'Save')));
  });
  const start = h('input', { class: 'input', id: 'ts', type: 'datetime-local', value: local(data.event.sales_start) });
  const end = h('input', { class: 'input', id: 'te', type: 'datetime-local', value: local(data.event.sales_end) });
  if (data.event.starts_at) start.max = localInput(data.event.starts_at); // sales cannot open after the event starts
  const secure = h('input', { type: 'checkbox', checked: data.event.secure_qr, onchange: async (e) => {
    try { await patch('/events/' + id, { secure_qr: e.target.checked }); toast('Saved'); } catch (ex) { e.target.checked = !e.target.checked; toast(ex.message); }
  } });
  const waitBox = h('div', {});
  get(`/events/${id}/waitlist`).then((w) => { if (w.total) waitBox.append(h('div', { class: 'notice', style: 'margin-bottom:14px' }, h('b', {}, `${w.total} ${w.total === 1 ? 'person is' : 'people are'} on a waiting list. `),
    w.tiers.filter((t) => t.waiting).map((t) => `${t.name}: ${t.waiting}${t.told ? ` (${t.told} told)` : ''}`).join(' \u00b7 '), h('div', { class: 'hint' }, 'Raise a limit or cancel an unused invite and the first people waiting are told straight away. They still have to buy, so a place is not held for them.'))); }).catch(() => {});
  body.append(waitBox,
    h('div', { class: 'card' }, h('h3', {}, 'Ticket types'),
      h('p', { class: 'hint', style: 'margin:4px 0 8px' }, 'A limit is the most tickets that can be issued (cancelled invites free their place). Price changes apply to tickets sold from now on.'),
      h('p', { class: 'hint', style: 'margin:0 0 8px' }, 'Per person is the most one buyer can take of a type: 2 is usual, and a group type can allow up to 5. To sell in waves (early bird, then regular), give each type its own start and end, or set a type to open when an earlier one sells out. Leave the dates blank to sell any time the event is on sale.'),
      h('div', {}, rows)),
    h('div', { class: 'grid two', style: 'margin-top:14px' },
      h('form', { class: 'card', onsubmit: async (e) => {
        e.preventDefault();
        try { await patch('/events/' + id, { sales_start: start.value ? new Date(start.value).toISOString() : null, sales_end: end.value ? new Date(end.value).toISOString() : null }); toast('Saved'); } catch (ex) { toast(ex.message); }
      } }, h('h3', {}, 'Sales window'),
        h('p', { class: 'hint', style: 'margin:4px 0 8px' }, 'The public page only sells between these times. You can still issue codes yourself outside them.'),
        h('div', { class: 'field' }, h('label', { for: 'ts' }, 'Opens'), start, data.event.starts_at && h('p', { class: 'hint' }, 'On or before the event starts (' + when(data.event.starts_at) + ').')), h('div', { class: 'field' }, h('label', { for: 'te' }, 'Closes'), end),
        h('button', { class: 'btn primary small', style: 'margin-top:12px', type: 'submit' }, 'Save window')),
      h('div', { class: 'card' }, h('h3', {}, 'Live QR'),
        h('p', { class: 'muted', style: 'margin-top:6px' }, 'The pass code changes every 30 seconds, so a screenshot or forwarded picture is useless. Guests need a phone connection at the gate. Printed or screenshotted codes are refused.'),
        h('div', { class: 'checks', style: 'margin-top:10px' }, h('label', {}, secure, 'Use live QR for this event')))),
    buyingProtection(id, !data.role || data.role === 'owner'));
}

// Stops one person buying through many accounts: ask for a verified phone number, and show buyers who paid with the same card.
function buyingProtection(id, owner) {
  const box = h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', {}, 'Buying protection'), h('p', { class: 'muted' }, 'Loading\u2026'));
  get(`/events/${id}/buying-rules`).then((r) => {
    const on = h('input', { type: 'checkbox', id: 'bp-phone', checked: r.require_phone, disabled: !owner, onchange: async (e) => { try { await patch(`/events/${id}/buying-rules`, { require_phone: e.target.checked }); toast(e.target.checked ? 'Buyers now need a verified phone number.' : 'Buyers no longer need a phone number.'); } catch (ex) { toast(ex.message); e.target.checked = !e.target.checked; } } });
    mount(box, h('h3', {}, 'Buying protection'),
      h('p', { class: 'hint', style: 'margin:4px 0 8px' }, 'One person can open many accounts to get around the per-person limit. These help.'),
      h('label', { class: 'row', for: 'bp-phone', style: 'gap:8px' }, on, h('span', {}, 'Require a verified phone number to get tickets')),
      h('p', { class: 'hint' }, r.sms_ready ? 'Buyers add and confirm their phone with a text code, and one number can only belong to one account. Phone numbers cost money, so this is the strongest barrier against fake accounts.' : 'Text messages are not set up on Tap In yet, so this cannot be turned on. It unlocks once they are.'),
      h('h4', { style: 'margin-top:14px' }, 'Same card, different accounts'),
      r.shared_cards.length ? r.shared_cards.map((g) => h('div', { class: 'card', style: 'margin-top:8px' }, h('p', {}, h('strong', {}, `${g.accounts} accounts, ${g.tickets} tickets, one card`)),
        h('table', {}, h('tbody', {}, g.orders.map((o) => h('tr', {}, h('td', {}, o.buyer), h('td', { class: 'hint' }, o.contact || ''), h('td', {}, o.qty + (o.qty === 1 ? ' ticket' : ' tickets'))))))))
        : h('p', { class: 'muted', style: 'margin-top:6px' }, 'None. If different accounts pay with the same card you are alerted and they are listed here. You can refund an order from Sales.'));
  }).catch((ex) => mount(box, h('h3', {}, 'Buying protection'), h('p', { class: 'muted' }, ex.message)));
  return box;
}

function csvCell(v) { const s = String(v ?? ''); return /^[=+\-@\t\r]/.test(s) ? `"'${s.replace(/"/g, '""')}"` : /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }

async function tabInvites(body, data) {
  const id = data.event.id;
  const tier = h('select', { class: 'input', id: 'tier' }, data.tiers.map((t) => h('option', { value: t.id }, t.name)));
  const count = h('input', { class: 'input', id: 'cnt', type: 'number', min: '1', max: '500', value: '20' });
  const label = h('input', { class: 'input', id: 'lbl', maxlength: '60', placeholder: 'e.g. Sponsors' });
  const bound = h('input', { class: 'input', id: 'bnd', placeholder: 'Optional: only this phone or email can claim it' });
  const out = h('div', {});
  const list = h('div', { class: 'scroll-x', style: 'margin-top:12px' });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Generate codes');
  const form = h('form', { class: 'card', onsubmit: async (e) => {
    e.preventDefault();
    btn.disabled = true;
    try {
      const n = Number(count.value);
      const r = await post(`/events/${id}/invites`, { tier_id: tier.value, count: bound.value.trim() ? 1 : n, label: label.value, bound_to: bound.value.trim() || undefined });
      const text = r.codes.join('\n');
      mount(out, h('div', { class: 'card', style: 'margin-top:14px;border-color:var(--signal)' },
        h('h3', {}, `${r.codes.length} ${r.tier} code${r.codes.length === 1 ? '' : 's'} created`),
        h('p', { class: 'notice warn' }, 'Download or copy these now. For security we keep only a scrambled version, so we cannot show them again.'),
        h('div', { class: 'codebox', style: 'margin-top:10px', tabindex: '0' }, text),
        h('div', { class: 'row', style: 'margin-top:10px' },
          h('button', { class: 'btn small', type: 'button', onclick: () => copy(text, 'Codes copied') }, 'Copy all'),
          h('button', { class: 'btn small primary', type: 'button', onclick: () => download(`${data.event.prefix}-${r.tier.replace(/\W+/g, '-')}-codes.csv`, 'code,ticket_type,label\n' + r.codes.map((c) => [c, r.tier, r.label || ''].map(csvCell).join(',')).join('\n') + '\n') }, 'Download CSV'))));
      loadList();
    } catch (ex) {
      mount(out, h('div', { class: 'error', role: 'alert' }, ex.message));
    }
    btn.disabled = false;
  } },
    h('h3', {}, 'Generate invite codes'),
    h('div', { class: 'grid two' },
      h('div', { class: 'field' }, h('label', { for: 'tier' }, 'Ticket type'), tier),
      h('div', { class: 'field' }, h('label', { for: 'cnt' }, 'How many (up to 500)'), count)),
    h('div', { class: 'grid two' },
      h('div', { class: 'field' }, h('label', { for: 'lbl' }, 'Label (for your records)'), label),
      h('div', { class: 'field' }, h('label', { for: 'bnd' }, 'Tie to one person'), bound)),
    h('p', { class: 'hint', style: 'margin-top:8px' }, 'Tying a code to a phone or email makes one code, and it appears in that person’s app after they sign in.'),
    h('div', { style: 'margin-top:14px' }, btn));
  body.append(form, out, h('h3', { style: 'margin-top:24px' }, 'All codes'), list);

  async function loadList() {
    try {
      const r = await get(`/events/${id}/invites?limit=100`);
      mount(list, h('table', {}, h('thead', {}, h('tr', {}, ['Ends in', 'Type', 'Label', 'Status', ''].map((c) => h('th', {}, c)))),
        h('tbody', {}, r.invites.map((i) => h('tr', {},
          h('td', { class: 'mono' }, '…' + i.code_hint), h('td', {}, i.tier), h('td', {}, i.label || (i.bound_identifier ? 'For ' + i.bound_identifier : '')),
          h('td', {}, h('span', { class: 'chip ' + (i.status === 'claimed' ? 'ok' : i.status === 'revoked' ? 'bad' : '') }, i.status === 'claimed' ? 'Claimed by ' + (i.claimed_by || 'someone') : i.status === 'revoked' ? 'Cancelled' : 'Unused')),
          h('td', {}, i.status === 'unused' && h('button', { class: 'btn danger small', type: 'button', onclick: async () => { try { await post(`/events/${id}/invites/${i.id}/revoke`); loadList(); } catch (ex) { toast(ex.message); } } }, 'Cancel')))))));
      if (!r.invites.length) mount(list, h('p', { class: 'muted' }, 'No codes yet.'));
    } catch (ex) { mount(list, h('div', { class: 'error' }, ex.message)); }
  }
  loadList();
}

async function tabAttendees(body, data) {
  const id = data.event.id;
  const box = h('div', { class: 'scroll-x' });
  body.append(box);
  async function load() {
    try {
      const { attendees } = await get(`/events/${id}/attendees`);
      const office = data.event.kind === 'workplace';
      // People added by phone or email who have not signed in yet.
      const pending = office ? (await get(`/events/${id}/invites?status=unused&limit=200`)).invites.filter((i) => i.bound_identifier) : [];
      mount(box,
        h('div', { class: 'row', style: 'margin-bottom:10px' }, h('span', { class: 'chip' }, attendees.length + (office ? ' with access' : ' passes')), pending.length > 0 && h('span', { class: 'chip' }, pending.length + ' invited'),
          attendees.length > 0 && h('button', { class: 'btn small ghost', type: 'button', onclick: () => download('attendees.csv', 'name,contact,ticket_type,status,registered,first_entry\n' + attendees.map((a) => [a.name, a.contact, a.tier, a.status, a.registered_at ? new Date(a.registered_at * 1000).toISOString() : '', a.first_entry ? new Date(a.first_entry * 1000).toISOString() : ''].map(csvCell).join(',')).join('\n') + '\n') }, 'Download CSV')),
        h('table', {}, h('thead', {}, h('tr', {}, [data.event.kind === 'workplace' ? 'Name' : 'Name', 'Contact', data.event.kind === 'workplace' ? 'Group' : 'Ticket', ...(data.event.require_photo ? ['Photo'] : []), data.event.kind === 'workplace' ? 'Last 7 days' : 'Entered', ''].map((c) => h('th', {}, c)))),
          h('tbody', {}, pending.map((i) => h('tr', {},
            h('td', {}, i.label || '—'), h('td', { class: 'mono' }, i.bound_identifier), h('td', {}, i.tier),
            h('td', {}, h('span', { class: 'chip' }, 'Invited, not signed in yet')),
            h('td', {}, h('button', { class: 'btn danger small', type: 'button', onclick: async () => { try { await post(`/events/${id}/invites/${i.id}/revoke`); load(); } catch (ex) { toast(ex.message); } } }, 'Cancel')))),
            attendees.length || pending.length ? attendees.map((a) => h('tr', {},
            h('td', {}, a.name || '—'), h('td', { class: 'mono' }, a.contact || ''), h('td', {}, a.tier, a.expires_at && h('div', { class: 'hint' }, (a.expires_at * 1000 < Date.now() ? 'Expired ' : 'Until ') + when(a.expires_at, { dateStyle: 'medium', timeStyle: 'short' }))),
            ...(data.event.require_photo ? [h('td', {}, a.has_photo ? h('span', { class: 'chip ok' }, 'On file') : h('span', { class: 'chip bad' }, 'Missing'))] : []),
            h('td', {}, a.status === 'revoked' ? h('span', { class: 'chip bad' }, 'Cancelled') : a.first_entry ? h('span', { class: 'chip ok' }, when(a.first_entry, { timeStyle: 'short', dateStyle: 'short' })) : h('span', { class: 'muted' }, 'Not yet')),
            h('td', {}, a.status === 'active' && h('button', { class: 'btn danger small', type: 'button', onclick: async () => { if (!confirm(`Cancel ${a.name || 'this'} pass? They will be refused at the gate.`)) return; try { await post(`/events/${id}/passes/${a.id}/revoke`); load(); } catch (ex) { toast(ex.message); } } }, 'Cancel pass')))) : h('tr', {}, h('td', { colspan: '5', class: 'muted' }, office ? 'Nobody has access yet.' : 'Nobody has added a pass yet.')))));
    } catch (ex) { mount(box, h('div', { class: 'error' }, ex.message)); }
  }
  load();
}

function tabGate(body, data) {
  const id = data.event.id;
  const keyBox = h('div', {});
  const reentry = h('input', { type: 'checkbox', checked: data.event.allow_reentry, onchange: async (e) => {
    try { await patch('/events/' + id, { allow_reentry: e.target.checked }); toast('Saved'); } catch (ex) { e.target.checked = !e.target.checked; toast(ex.message); }
  } });
  const listedOn = h('input', { type: 'checkbox', checked: data.event.listed, onchange: async (e) => {
    try { await patch('/events/' + id, { listed: e.target.checked }); toast('Saved'); } catch (ex) { e.target.checked = !e.target.checked; toast(ex.message); }
  } });
  const selfieOn = h('input', { type: 'checkbox', checked: data.event.require_photo, onchange: async (e) => {
    try { await patch('/events/' + id, { require_photo: e.target.checked }); toast('Saved'); } catch (ex) { e.target.checked = !e.target.checked; toast(ex.message); }
  } });
  body.append(h('div', { class: 'grid two' },
    h('div', { class: 'card' }, h('h3', {}, 'Shared gate key (backup)'),
      h('p', { class: 'muted', style: 'margin-top:6px' }, 'Anyone with this key can scan, and their scans are not linked to a name. Give each person their own scanner link under ', h('a', { href: `#/e/${id}/team` }, data.event.kind === 'workplace' ? 'Door staff' : 'Gate team'), ' instead, and keep this for emergencies. We only keep a scrambled copy, so a lost key is replaced, not recovered. Current key ends in ', h('strong', { class: 'mono' }, data.event.gate_key_hint || '????'), '.'),
      keyBox,
      h('button', { class: 'btn danger', style: 'margin-top:12px', type: 'button', onclick: async () => {
        if (!confirm('Create a new gate key? The old one stops working immediately on every scanner.')) return;
        try { const r = await post(`/events/${id}/gate-key`); mount(keyBox, h('div', { class: 'gatekey', style: 'margin-top:12px' }, r.gate_key), h('button', { class: 'btn ghost small', style: 'margin-top:8px', type: 'button', onclick: () => copy(r.gate_key, 'Gate key copied') }, 'Copy key')); } catch (ex) { toast(ex.message); }
      } }, 'Create a new gate key')),
    h('div', { class: 'card' }, h('h3', {}, data.event.kind === 'workplace' ? 'Hours' : 'Rules'),
      data.event.kind === 'workplace'
        ? h('div', { style: 'margin-top:10px' }, data.tiers.map((t) => h('p', { style: 'margin-bottom:6px' }, h('strong', {}, t.name), ' \u00b7 ', schedText(t.schedule))), h('p', { class: 'hint', style: 'margin-top:8px' }, 'Staff can come and go as often as they like inside these hours (Lagos time).'))
        : h('div', {}, h('div', { class: 'checks', style: 'margin-top:10px' }, h('label', {}, reentry, 'Allow re-entry at the same area'), h('label', {}, listedOn, 'Show on the public Play page')),
      h('p', { class: 'hint', style: 'margin-top:8px' }, 'Off means each pass gets in once per area. Applies to scans from now on.')),
      h('a', { class: 'btn primary', style: 'margin-top:14px', href: '/gate/' }, 'Open gate scanner')),
    h('div', { class: 'card' }, h('h3', {}, 'Selfie check'),
      h('p', { class: 'muted', style: 'margin-top:6px' }, 'People add a selfie when they claim a pass. Door staff see it next to their name on every scan, so they match the face to the person, not just a name. Without it, a pass shared by screenshot looks identical to the real one.'),
      h('div', { class: 'checks', style: 'margin-top:10px' }, h('label', {}, selfieOn, 'Require a selfie and show it at the gate')),
      h('p', { class: 'hint', style: 'margin-top:8px' }, 'Turn it on before people claim. Anyone who already has a pass without a photo shows as "No photo on file" so staff can check ID. Photos are only shown to staff scanning for this event, are never listed or downloadable, and people can delete theirs any time.'))));
}

// ---- Gate team: one scanner link per steward, so every scan is traced to a person ----------------------
async function tabTeam(body, data) {
  const id = data.event.id;
  const office = data.event.kind === 'workplace';
  const who = office ? 'door staff member' : 'steward';
  const name = h('input', { class: 'input', id: 'stn', maxlength: '60', autocomplete: 'off', placeholder: office ? 'e.g. Musa, front desk' : 'e.g. Ada, Gate A' });
  const fresh = h('div', {});
  const list = h('div', { class: 'scroll-x' });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Add and get scanner link');

  function drawList(rows) {
    mount(list, rows.length
      ? h('table', {}, h('thead', {}, h('tr', {}, ['Name', 'Status', 'Last seen', 'Let in', 'Refused', ''].map((c) => h('th', {}, c)))),
          h('tbody', {}, rows.map((r) => h('tr', { class: r.revoked_at ? 'muted' : '' },
            h('td', {}, h('strong', {}, r.name), h('div', { class: 'hint mono' }, 'Key ends ' + r.key_hint)),
            h('td', {}, r.revoked_at ? h('span', { class: 'chip' }, 'Removed') : h('span', { class: 'chip ok' }, 'Active')),
            h('td', {}, r.last_seen_at ? ago(r.last_seen_at) : 'Not yet'),
            h('td', { class: 'mono' }, String(r.admits)), h('td', { class: 'mono' }, String(r.refusals)),
            h('td', {}, !r.revoked_at && h('button', { class: 'btn danger small', type: 'button', onclick: async () => {
              if (!confirm(`Remove ${r.name}? Their scanner stops working at the next scan. Their past scans stay in the report.`)) return;
              try { drawList((await post(`/events/${id}/stewards/${r.id}/revoke`, {})).stewards); toast('Removed'); } catch (ex) { toast(ex.message); }
            } }, 'Remove'))))))
      : h('p', { class: 'muted', style: 'margin-top:8px' }, `No ${who}s yet. Add one above.`));
  }

  function showKey(st, key) {
    const link = `${location.origin}/gate/#k=${encodeURIComponent(key)}`;
    const msg = `Your Tap In scanner for ${data.event.name}. Open this on the phone you will scan with: ${link}`;
    mount(fresh, h('div', { class: 'card stkey' },
      h('div', { class: 'qrbox' }, qrSvg(link, 'Scanner link for ' + st.name)),
      h('div', {},
        h('h3', {}, `Scanner link for ${st.name}`),
        h('p', { class: 'muted', style: 'margin-top:6px' }, `${st.name} scans this QR code with the phone they will use at the ${office ? 'door' : 'gate'}, or opens the link. The scanner signs in as them and stays signed in on that phone.`),
        h('div', { class: 'notice warn', style: 'margin-top:10px' }, 'This is shown once. If it is lost, remove them and add them again.'),
        h('div', { class: 'row', style: 'margin-top:12px' },
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => copy(link, 'Link copied') }, 'Copy link'),
          h('a', { class: 'btn ghost small', href: 'https://wa.me/?text=' + encodeURIComponent(msg), target: '_blank', rel: 'noopener' }, 'Send on WhatsApp'),
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => mount(fresh) }, 'Done')))));
  }

  body.append(
    h('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault();
      btn.disabled = true;
      try {
        const r = await post(`/events/${id}/stewards`, { name: name.value });
        name.value = '';
        showKey(r.steward, r.key);
        drawList((await get(`/events/${id}/stewards`)).stewards);
      } catch (ex) { mount(fresh, h('div', { class: 'error', role: 'alert' }, ex.message)); }
      btn.disabled = false;
    } },
      h('h3', {}, office ? 'Door staff' : 'Gate team'),
      h('p', { class: 'muted', style: 'margin-top:6px' }, `Give each ${who} their own scanner link. Every scan is then recorded with their name, so the report shows who let in whom, and you can switch off one person without changing everyone else's scanner.`),
      h('div', { class: 'field' }, h('label', { for: 'stn' }, 'Name'), name),
      h('div', { style: 'margin-top:12px' }, btn)),
    fresh,
    h('h3', { style: 'margin:22px 0 4px' }, office ? 'Your door staff' : 'Your gate team'),
    list);
  try { drawList((await get(`/events/${id}/stewards`)).stewards); } catch (ex) { mount(list, h('div', { class: 'error' }, ex.message)); }
}

// ---- Report: entries, speed, refusals, value protected, each steward's lane, and what to look at --------
const GROUPS = [
  ['fake', 'Fake or unreadable codes', 'Codes Tap In never issued.'],
  ['reused', 'Tickets used again', 'A ticket shown after it already got someone in: shared screenshots, tickets passed back out.'],
  ['screenshot', 'Screenshots and old codes', 'A copy of the code instead of the live pass.'],
  ['cancelled', 'Cancelled tickets', 'Tickets you cancelled or refunded.'],
  ['wrong_area', 'Wrong area', 'A real ticket at an area it does not include.'],
  ['timing', 'Wrong time', 'Outside the allowed hours, or after the pass expired.']
];
const naira = (kobo) => '₦' + Math.round(kobo / 100).toLocaleString('en-NG');
const clock = (t) => when(t, { timeStyle: 'short' });

// What people said after the event: the average, how it split, what stood out, and their comments (never their names).
async function tabFeedback(body, data) {
  const id = data.event.id;
  mount(body, h('p', { class: 'muted' }, 'Loading feedback\u2026'));
  let r;
  try { r = await get(`/events/${id}/feedback`); } catch (ex) { return mount(body, h('div', { class: 'error' }, ex.message)); }
  const owner = !data.role || data.role === 'owner';
  const on = h('input', { type: 'checkbox', checked: r.on, id: 'fb-on', onchange: async (e) => { try { await patch(`/events/${id}/feedback`, { on: e.target.checked }); toast(e.target.checked ? 'People who came will be asked how it was.' : 'Feedback is off for this event.'); } catch (ex) { toast(ex.message); e.target.checked = !e.target.checked; } } });
  const max = Math.max(1, ...r.distribution);
  mount(body,
    h('div', { class: 'grid cols' },
      h('div', { class: 'card stat' }, h('b', {}, r.average === null ? '\u2014' : r.average + ' / 5'), h('span', {}, 'Average rating')),
      h('div', { class: 'card stat' }, h('b', {}, String(r.count)), h('span', {}, r.attended ? `Answers from ${r.attended} who came${r.response_rate !== null ? ' (' + r.response_rate + '%)' : ''}` : 'Answers')),
      h('div', { class: 'card stat' }, h('b', {}, r.happy_pct === null ? '\u2014' : r.happy_pct + '%'), h('span', {}, 'Loved it (5 stars)')),
      h('div', { class: 'card stat' }, h('b', {}, r.unhappy_pct === null ? '\u2014' : r.unhappy_pct + '%'), h('span', {}, 'Unhappy (1 to 3)'))),
    h('p', { class: 'hint', style: 'margin:8px 0' }, r.on ? 'Everyone who was scanned in is asked once, a few hours after the event starts. Answers are anonymous.' : 'Feedback is turned off, so nobody is being asked.'),
    owner && h('label', { class: 'row', for: 'fb-on', style: 'gap:8px;margin-bottom:12px' }, on, h('span', {}, 'Ask people who came how it was')),
    r.count === 0 ? h('div', { class: 'card' }, h('p', { class: 'muted' }, 'No answers yet. They start arriving after the event.')) : [
      h('div', { class: 'card' }, h('h3', {}, 'How it split'),
        [5, 4, 3, 2, 1].map((n) => h('div', { class: 'row', style: 'gap:10px;align-items:center;margin:6px 0' }, h('span', { style: 'width:44px' }, n + ' \u2605'),
          h('div', { style: 'flex:1;background:var(--line);border-radius:6px;height:12px;overflow:hidden' }, h('div', { style: `width:${Math.round((r.distribution[n - 1] / max) * 100)}%;height:100%;background:var(--signal)` })), h('span', { style: 'width:32px;text-align:right' }, String(r.distribution[n - 1]))))),
      r.tags.length > 0 && h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', {}, 'What stood out'),
        h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:8px' }, r.tags.map((t) => h('span', { class: 'chip ' + (t.negative ? 'warn' : 'ok') }, `${t.label} \u00b7 ${t.count}`)))),
      r.tiers.length > 1 && h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', {}, 'By ticket type'),
        h('table', {}, h('tbody', {}, r.tiers.map((t) => h('tr', {}, h('td', {}, h('strong', {}, t.name)), h('td', {}, t.average + ' / 5'), h('td', { class: 'hint' }, t.count + (t.count === 1 ? ' answer' : ' answers'))))))),
      r.comments.length > 0 && h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', {}, `Comments (${r.comments.length})`),
        r.comments.map((c) => h('div', { style: 'padding:10px 0;border-top:1px solid var(--line)' }, h('div', { class: 'hint' }, '\u2605'.repeat(c.rating) + ' \u00b7 ' + (c.group || '') + ' \u00b7 ' + when(c.at, { dateStyle: 'medium' })), h('p', { style: 'margin:4px 0 0;white-space:pre-wrap' }, c.text))))]);
}

async function tabReport(body, data) {
  const id = data.event.id;
  const office = data.event.kind === 'workplace';
  mount(body, h('p', { class: 'muted' }, 'Building the report…'));
  let r;
  try { r = await get(`/events/${id}/report`); } catch (ex) { return mount(body, h('div', { class: 'error' }, ex.message)); }
  const t = r.totals;
  const gmax = Math.max(1, ...GROUPS.map(([k]) => r.refusals.by_group[k] || 0));
  const smax = Math.max(1, ...r.speed.series.points.map((p) => p.n));
  const bucket = r.speed.series.bucket_secs >= 3600 ? `${r.speed.series.bucket_secs / 3600} hour` : `${r.speed.series.bucket_secs / 60} minutes`;
  const lanes = r.stewards.concat(r.shared_key ? [{ name: 'Shared gate key', shared: true, ...r.shared_key }] : []);

  mount(body, h('div', { class: 'report' },
    h('div', { class: 'spread noprint' },
      h('p', { class: 'hint' }, 'Generated ' + when(r.generated_at) + (t.first_entry ? ` · entries from ${clock(t.first_entry)} to ${clock(t.last_entry)}` : '')),
      h('div', { class: 'row' },
        h('a', { class: 'btn ghost small', href: `/api/events/${id}/scans.csv?area=console`, download: '' }, 'Download every scan (CSV)'),
        h('button', { class: 'btn primary small', type: 'button', onclick: () => window.print() }, 'Print or save as PDF'))),
    h('h2', { class: 'printonly' }, data.event.name + ' · Report'),

    h('div', { class: 'grid cols', style: 'margin-top:12px' },
      [[office ? 'People seen' : 'Came in', `${t.came} of ${t.issued}`, `${t.attendance_pct}% ${office ? 'of people with access' : 'of tickets'}`, true],
       ['Refused attempts', String(r.fraud.attempts), 'fake, reused, screenshot or cancelled'],
       ...(office ? [] : [['Value protected', r.fraud.est_value_kobo === null ? '—' : naira(r.fraud.est_value_kobo), r.fraud.est_value_kobo === null ? 'no paid tickets to estimate from' : `estimate: ${r.fraud.value_attempts} attempts × ${naira(r.fraud.avg_ticket_kobo)} average ticket`]]),
       ['Busiest minute', t.admits ? `${r.speed.peak_per_min} / min` : '—', r.speed.peak_at ? 'at ' + clock(r.speed.peak_at) : 'no entries yet']]
        .map(([l, v, sub, dk]) => h('div', { class: 'card stat' + (dk ? ' dk' : '') }, h('b', {}, v), h('span', {}, l), h('small', {}, sub)))),

    r.flags.length > 0 && h('div', { class: 'card flags', style: 'margin-top:14px' }, h('h3', {}, 'Worth a look'),
      h('ul', {}, r.flags.map((f) => h('li', { class: f.level }, f.text))),
      h('p', { class: 'hint', style: 'margin-top:8px' }, 'These are prompts to check, not proof that anyone did anything wrong.')),

    h('div', { class: 'grid two', style: 'margin-top:14px' },
      h('div', { class: 'card' }, h('h3', {}, `What was refused (${t.refusals})`),
        GROUPS.map(([k, label, help]) => h('div', { class: 'bar', title: help }, h('span', {}, label), h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${Math.round(((r.refusals.by_group[k] || 0) / gmax) * 100)}%` })), h('span', { class: 'mono' }, String(r.refusals.by_group[k] || 0)))),
        h('p', { class: 'hint', style: 'margin-top:8px' }, 'Counts are attempts, not people: one person may try more than once.')),
      h('div', { class: 'card' }, h('h3', {}, 'Entries over time'),
        r.speed.series.points.length
          ? [h('div', { class: 'bars', role: 'img', 'aria-label': 'Entries over time' }, r.speed.series.points.map((p) => h('i', { title: `${clock(p.t)}: ${p.n}`, style: `height:${Math.round((p.n / smax) * 100)}%` }))),
             h('p', { class: 'hint', style: 'margin-top:6px' }, `Each bar is ${bucket}. ${t.admits} entries${t.reentries ? `, ${t.reentries} of them re-entries` : ''}. Average ${r.speed.avg_per_active_min} a minute while the gate was busy.`)]
          : h('p', { class: 'muted', style: 'margin-top:8px' }, 'No entries yet.'))),

    h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', {}, office ? 'Door staff' : 'Each lane (steward)'),
      lanes.length
        ? h('div', { class: 'scroll-x' }, h('table', {}, h('thead', {}, h('tr', {}, ['Who', 'Let in', 'Refused', 'Refused %', 'Busiest minute', 'Average / busy minute', 'First – last'].map((c) => h('th', {}, c)))),
            h('tbody', {}, lanes.map((l) => h('tr', {},
              h('td', {}, h('strong', {}, l.name), l.removed && h('span', { class: 'hint' }, ' (removed)'), l.shared && h('div', { class: 'hint' }, 'not linked to a person')),
              h('td', { class: 'mono' }, String(l.admits)), h('td', { class: 'mono' }, String(l.refusals)), h('td', { class: 'mono' }, l.refusal_rate + '%'),
              h('td', { class: 'mono' }, l.admits ? l.peak_per_min + ' / min' : '—'), h('td', { class: 'mono' }, l.admits ? String(l.avg_per_active_min) : '—'),
              h('td', { class: 'hint' }, l.first_at ? `${clock(l.first_at)} – ${clock(l.last_at)}` : '—'))))))
        : h('p', { class: 'muted', style: 'margin-top:8px' }, 'No scans yet. Add your gate team so each lane shows up here.')),

    h('div', { class: 'grid two', style: 'margin-top:14px' },
      h('div', { class: 'card' }, h('h3', {}, office ? 'By door' : 'By area'),
        h('table', {}, h('thead', {}, h('tr', {}, ['Area', 'Let in', 'Refused', 'Busiest minute'].map((c) => h('th', {}, c)))),
          h('tbody', {}, r.zones.map((z) => h('tr', {}, h('td', {}, z.name), h('td', { class: 'mono' }, String(z.admits)), h('td', { class: 'mono' }, String(z.refusals)), h('td', { class: 'mono' }, z.admits ? z.peak_per_min + ' / min' : '—')))))),
      h('div', { class: 'card' }, h('h3', {}, office ? 'By access group' : 'By ticket type'),
        h('table', {}, h('thead', {}, h('tr', {}, [office ? 'Group' : 'Ticket', office ? 'People' : 'Issued', office ? 'Seen' : 'Came', '%'].map((c) => h('th', {}, c)))),
          h('tbody', {}, r.tiers.map((x) => h('tr', {}, h('td', {}, x.name), h('td', { class: 'mono' }, String(x.issued)), h('td', { class: 'mono' }, String(x.came)), h('td', { class: 'mono' }, x.pct + '%'))))))),

    r.guest_list && h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', {}, 'Guest list'),
      h('p', { class: 'muted', style: 'margin-top:6px' }, `${r.guest_list.invitations} invitation${r.guest_list.invitations === 1 ? '' : 's'} (${r.guest_list.rsvp_yes} said yes) and ${r.guest_list.imported} imported ticket${r.guest_list.imported === 1 ? '' : 's'}; ${r.guest_list.arrived} arrived. They are included in the numbers above.`)),
    h('p', { class: 'hint', style: 'margin-top:14px' },
      office ? '' : 'Value protected is an estimate: refused fake, reused and screenshot attempts multiplied by the average paid ticket price. ',
      `No-shows: ${t.no_shows}. Cancelled ${office ? 'passes' : 'tickets'}: ${t.cancelled}.`,
      r.truncated ? ' This event has more scans than the report reads at once; the CSV has them all up to the same limit.' : '')));
}

// ---- Guest list: invitations (no account, RSVP, plus-ones) and tickets imported from another platform ----
// A small CSV reader: quoted fields, commas, semicolons or tabs.
function parseCsv(text) {
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const sep = (firstLine.match(/\t/g) || []).length > (firstLine.match(/,/g) || []).length ? '\t' : (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some(Boolean));
}
// Find the code, name and ticket-type columns from a header row; without one, assume code, name, type.
function importRows(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const head = rows[0].map((x) => x.toLowerCase());
  const find = (words) => head.findIndex((x) => words.some((w) => x.includes(w)));
  let code = find(['code', 'barcode', 'ticket id', 'ticket number', 'ticket no', 'reference', 'ref']);
  const hasHeader = code >= 0 || find(['name']) >= 0;
  if (!hasHeader) return rows.map((r) => ({ code: r[0], name: r[1], tier: r[2] }));
  const name = find(['full name', 'attendee', 'name', 'buyer', 'guest']);
  const first = head.indexOf('first name'), last = head.indexOf('last name');
  const tier = find(['ticket type', 'ticket class', 'tier', 'category', 'type']);
  if (code < 0) code = 0;
  return rows.slice(1).map((r) => ({
    code: r[code],
    name: first >= 0 ? [r[first], r[last]].filter(Boolean).join(' ') : name >= 0 ? r[name] : '',
    tier: tier >= 0 && tier !== code ? r[tier] : ''
  }));
}
const waNumber = (contact) => (contact && contact.startsWith('+') ? contact.slice(1) : '');

async function tabGuests(body, data) {
  const id = data.event.id;
  const tierSelect = (sel) => h('select', { class: 'input' }, data.tiers.map((t) => h('option', { value: t.id, selected: t.id === sel }, t.name)));
  const summary = h('div', {});
  const listBox = h('div', {});
  let all = [];
  let filter = 'all';
  let search = '';
  const invMsg = (ev, g) => `You're invited to ${data.event.name}${data.event.starts_at ? ' on ' + when(data.event.starts_at, { dateStyle: 'full' }) : ''}. Open your invitation, let us know if you're coming, and show your code at the door: ${g.link}`;

  async function load() {
    const r = await get(`/events/${id}/guests`);
    all = r.guests;
    const s = r.summary;
    mount(summary, h('div', { class: 'grid cols', style: 'margin-top:22px' },
      [['Invitations', `${s.invitations}`, `${s.invited_people} ${s.invited_people === 1 ? 'person' : 'people'}`, true],
       ['Coming', `${s.yes}`, `${s.yes_people} ${s.yes_people === 1 ? 'person' : 'people'}`],
       ['Can’t come', `${s.no}`, ''],
       ['No reply yet', `${s.pending}`, ''],
       ['Imported tickets', `${s.imported}`, 'from other platforms'],
       ['Wristbands', `${s.wristbands}`, 'made for guests'],
       ['Arrived', `${s.arrived}`, 'scanned in']].map(([l, v, sub, dk]) => h('div', { class: 'card stat' + (dk ? ' dk' : '') }, h('b', {}, v), h('span', {}, l), sub && h('small', {}, sub)))));
    drawList();
  }

  function drawList() {
    const q = search.trim().toLowerCase();
    const rows = all.filter((g) => {
      if (filter === 'invite' && g.kind !== 'invite') return false;
      if (filter === 'import' && !(g.kind === 'import' && !g.wristband_of)) return false;
      if (filter === 'band' && !g.wristband_of) return false;
      if (filter === 'yes' && g.rsvp !== 'yes') return false;
      if (filter === 'pending' && !(g.kind === 'invite' && g.rsvp === 'pending')) return false;
      if (filter === 'arrived' && !g.entered_at) return false;
      return !q || g.name.toLowerCase().includes(q) || (g.table_label || '').toLowerCase().includes(q) || (g.code_hint || '').toLowerCase().includes(q);
    });
    const tabs = [['all', 'All'], ['invite', 'Invitations'], ['yes', 'Coming'], ['pending', 'No reply'], ['import', 'Imported'], ['band', 'Wristbands'], ['arrived', 'Arrived']];
    mount(listBox,
      h('div', { class: 'spread', style: 'gap:10px;flex-wrap:wrap' },
        h('div', { class: 'row' }, tabs.map(([k, l]) => h('button', { class: 'btn small ' + (filter === k ? 'primary' : 'ghost'), type: 'button', onclick: () => { filter = k; drawList(); } }, l))),
        h('input', { class: 'input', style: 'max-width:240px', type: 'search', placeholder: 'Search name, table or code', value: search, 'aria-label': 'Search guests', oninput: (e) => { search = e.target.value; const pos = e.target.selectionStart; drawList(); const el = listBox.querySelector('input[type=search]'); el.focus(); el.setSelectionRange(pos, pos); } })),
      rows.length
        ? h('div', { class: 'scroll-x', style: 'margin-top:10px' }, h('table', {},
            h('thead', {}, h('tr', {}, ['Guest', 'Party', 'Table', 'Reply', 'Arrived', ''].map((c) => h('th', {}, c)))),
            h('tbody', {}, rows.slice(0, 1000).map((g) => h('tr', { class: g.status === 'revoked' ? 'muted' : '' },
              h('td', {}, h('strong', {}, g.name), h('div', { class: 'hint' }, g.wristband_of ? `Wristband${g.wb_seats > 1 ? ` ${g.wb_seat} of ${g.wb_seats}` : ''} · code ends ${g.code_hint} · ${g.tier}` : g.kind === 'import' ? `Imported ticket · code ends ${g.code_hint} · ${g.tier}` : `${g.tier}${g.contact ? ' · ' + g.contact : ''}`)),
              h('td', { class: 'mono' }, g.kind === 'invite' && g.rsvp === 'yes' && g.attending ? `${g.attending} of ${g.party_size}` : String(g.party_size)),
              h('td', {}, g.table_label || ''),
              h('td', {}, g.status === 'revoked' ? h('span', { class: 'chip' }, 'Cancelled') : g.kind === 'import' ? '' : g.rsvp === 'yes' ? h('span', { class: 'chip ok' }, 'Coming') : g.rsvp === 'no' ? h('span', { class: 'chip bad' }, 'Not coming') : h('span', { class: 'chip' }, 'No reply')),
              h('td', {}, g.entered_at ? clock(g.entered_at) : ''),
              h('td', { class: 'row', style: 'gap:6px;flex-wrap:nowrap' },
                g.status === 'active' && g.link && h('button', { class: 'btn ghost small', type: 'button', onclick: () => copy(g.link, 'Invitation link copied') }, 'Copy link'),
                g.status === 'active' && g.link && h('a', { class: 'btn ghost small', target: '_blank', rel: 'noopener', href: `https://wa.me/${waNumber(g.contact)}?text=${encodeURIComponent(invMsg(null, g))}` }, 'WhatsApp'),
                g.status === 'active' && h('button', { class: 'btn danger small', type: 'button', onclick: async () => {
                  if (!confirm(`Cancel ${g.name}'s ${g.kind === 'invite' ? 'invitation' : 'ticket'}? Their code stops working at the door.`)) return;
                  try { await post(`/events/${id}/guests/${g.id}/revoke`, {}); toast('Cancelled'); load(); } catch (ex) { toast(ex.message); }
                } }, 'Cancel')))))),
            rows.length > 1000 && h('p', { class: 'hint' }, `Showing the first 1,000 of ${rows.length}. Search to narrow it down.`))
        : h('p', { class: 'muted', style: 'margin-top:12px' }, all.length ? 'Nobody matches.' : 'No guests yet. Invite people below, or import a list.'),
      all.some((g) => g.kind === 'invite' && g.status === 'active') && h('button', { class: 'btn ghost small', style: 'margin-top:10px', type: 'button', onclick: () => {
        const lines = [['Name', 'Phone or email', 'Party size', 'Table', 'Reply', 'Invitation link'].join(',')]
          .concat(all.filter((g) => g.kind === 'invite' && g.status === 'active').map((g) => [g.name, g.contact, g.party_size, g.table_label, g.rsvp, g.link].map(csvCell).join(',')));
        download(`${data.event.name.replace(/[^\w]+/g, '-').toLowerCase()}-invitations.csv`, lines.join('\r\n') + '\r\n');
      } }, 'Download invitation links (CSV)'));
  }

  // Invite guests
  const invTier = tierSelect(data.tiers[0] && data.tiers[0].id);
  const invLines = h('textarea', { class: 'input', rows: '6', id: 'gl', placeholder: 'Adaeze Okafor, 0803 412 7790, 3, Table 4\nBayo Ade, bayo@example.com\nAunty Nkechi, , 2' });
  const invOut = h('div', {});
  const invBtn = h('button', { class: 'btn primary', type: 'submit' }, 'Create invitations');
  // Import a list
  const impTier = tierSelect(data.tiers[0] && data.tiers[0].id);
  const impText = h('textarea', { class: 'input', rows: '5', id: 'il', placeholder: 'Ticket code, Name, Ticket type\nTIX-88812-AB, Chidi Nwosu, VIP\nTIX-99001-CD, Ngozi Eze, Regular' });
  const impFile = h('input', { type: 'file', accept: '.csv,.txt,text/csv', class: 'input', 'aria-label': 'CSV file to import' });
  impFile.onchange = async () => { const f = impFile.files && impFile.files[0]; if (f) impText.value = await f.text(); };
  const impOut = h('div', {});
  const impBtn = h('button', { class: 'btn primary', type: 'submit' }, 'Import list');

  // Wristbands: one per person, only for confirmed guests (replied yes, hold a pass, or hold an imported ticket)
  const wbShow = (c) => `${c.slice(0, 2)}-${c.slice(2, 7)}-${c.slice(7)}`;
  const wbBox = h('div', {});
  const wbOut = h('div', {});
  let wbPeople = [];
  let wbPick = new Set();
  let wbQuery = '';
  let wbShowAll = false;
  const wbKey = (p) => p.kind + ':' + p.id;
  async function loadWb() {
    try { wbPeople = (await get(`/events/${id}/wristbands`)).people; } catch (ex) { return mount(wbBox, h('div', { class: 'error' }, ex.message)); }
    wbPick = new Set([...wbPick].filter((k) => wbPeople.some((p) => wbKey(p) === k && !p.entered)));
    drawWb();
  }
  function wbSheet(r) {
    const stub = (w) => h('div', { class: 'wb' },
      h('div', { class: 'wb-qr' }, qrSvg(w.code, `Wristband for ${w.name}`)),
      h('div', { class: 'wb-info' },
        h('b', {}, w.name),
        h('span', {}, [w.table, w.tier].filter(Boolean).join(' · ')),
        w.seats > 1 && h('span', {}, `${w.seat} of ${w.seats}`),
        h('code', {}, wbShow(w.code)),
        h('small', {}, data.event.name)));
    const sheet = h('div', { class: 'wb-sheet' }, r.wristbands.map(stub));
    mount(wbOut,
      h('div', { class: 'notice noprint', style: 'margin-top:12px' }, `${r.wristbands.length} wristband${r.wristbands.length === 1 ? '' : 's'} ready. Their phone invitation or pass no longer opens the gate: the wristband does. You can reprint these any time from this list.`),
      h('div', { class: 'row noprint', style: 'margin-top:10px' },
        h('button', { class: 'btn primary small', type: 'button', onclick: () => {
          // Print a copy placed straight under <body>, with everything else hidden, so cards and sidebars cannot move it.
          const copy = sheet.cloneNode(true);
          copy.id = 'wb-print';
          document.body.append(copy);
          document.body.classList.add('printing-wb');
          window.addEventListener('afterprint', () => { document.body.classList.remove('printing-wb'); copy.remove(); }, { once: true });
          window.print();
        } }, 'Print sheet'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => {
          const lines = [['Name', 'Table', 'Ticket type', 'Wristband', 'Code'].join(',')].concat(r.wristbands.map((w) => [w.name, w.table, w.tier, `${w.seat} of ${w.seats}`, wbShow(w.code)].map(csvCell).join(',')));
          download(`${data.event.name.replace(/[^\w]+/g, '-').toLowerCase()}-wristbands.csv`, lines.join('\r\n') + '\r\n');
        } }, 'Download codes (CSV)')),
      sheet);
  }
  async function wbMake(people) {
    try {
      const r = await post(`/events/${id}/wristbands`, { people: people.map((p) => ({ kind: p.kind, id: p.id })) });
      wbSheet(r);
      wbPick.clear();
      await loadWb();
      await load();
    } catch (ex) { mount(wbOut, h('div', { class: 'error', role: 'alert' }, ex.message)); }
  }
  function drawWb() {
    const q = wbQuery.trim().toLowerCase();
    const shown = wbPeople.filter((p) => (wbShowAll || p.made < p.seats) && (!q || p.name.toLowerCase().includes(q) || (p.table || '').toLowerCase().includes(q)));
    const pickable = shown.filter((p) => !p.entered);
    const picked = wbPeople.filter((p) => wbPick.has(wbKey(p)));
    const count = picked.reduce((n, p) => n + p.seats, 0);
    const state = (p) => p.entered ? h('span', { class: 'chip' }, 'Already inside')
      : p.made >= p.seats ? h('span', { class: 'chip ok' }, p.seats > 1 ? `${p.made} of ${p.seats} made` : 'Made')
      : p.made > 0 ? h('span', { class: 'chip' }, `${p.made} of ${p.seats} made`) : h('span', { class: 'chip' }, 'Not made');
    mount(wbBox,
      !wbPeople.length
        ? h('p', { class: 'muted', style: 'margin-top:12px' }, 'No confirmed guests yet. People appear here once they reply Yes to an invitation, claim a pass, or have an imported ticket.')
        : h('div', {},
          h('div', { class: 'spread', style: 'margin-top:12px;gap:10px;flex-wrap:wrap' },
            h('div', { class: 'row' },
              h('label', { class: 'hint', style: 'display:flex;gap:6px;align-items:center' }, h('input', { type: 'checkbox', checked: wbShowAll, onchange: (e) => { wbShowAll = e.target.checked; drawWb(); } }), 'Also show people who already have wristbands'),
              h('button', { class: 'btn ghost small', type: 'button', onclick: () => { pickable.forEach((p) => wbPick.add(wbKey(p))); drawWb(); } }, 'Select all shown'),
              wbPick.size > 0 && h('button', { class: 'btn ghost small', type: 'button', onclick: () => { wbPick.clear(); drawWb(); } }, 'Clear')),
            h('input', { class: 'input', style: 'max-width:240px', type: 'search', placeholder: 'Search name or table', value: wbQuery, 'aria-label': 'Search confirmed guests', oninput: (e) => { wbQuery = e.target.value; const pos = e.target.selectionStart; drawWb(); const el = wbBox.querySelector('input[type=search]'); el.focus(); el.setSelectionRange(pos, pos); } })),
          shown.length
            ? h('div', { class: 'scroll-x', style: 'margin-top:10px' }, h('table', {},
                h('thead', {}, h('tr', {}, ['', 'Guest', 'Table', 'Ticket', 'Wristbands', ''].map((c) => h('th', {}, c)))),
                h('tbody', {}, shown.slice(0, 500).map((p) => h('tr', {},
                  h('td', {}, h('input', { type: 'checkbox', disabled: p.entered, checked: wbPick.has(wbKey(p)), 'aria-label': 'Select ' + p.name, onchange: (e) => { e.target.checked ? wbPick.add(wbKey(p)) : wbPick.delete(wbKey(p)); drawWb(); } })),
                  h('td', {}, h('strong', {}, p.name), h('div', { class: 'hint' }, p.source)),
                  h('td', {}, p.table || ''),
                  h('td', {}, p.tier),
                  h('td', { class: 'mono' }, String(p.seats)),
                  h('td', {}, state(p)))))),
                shown.length > 500 && h('p', { class: 'hint' }, `Showing the first 500 of ${shown.length}. Search to narrow it down.`))
            : h('p', { class: 'muted', style: 'margin-top:12px' }, q ? 'Nobody matches.' : 'Everyone confirmed already has their wristbands.'),
          h('div', { style: 'margin-top:12px' },
            h('button', { class: 'btn primary', type: 'button', disabled: !wbPick.size, onclick: async (e) => { e.target.disabled = true; await wbMake(picked); } },
              wbPick.size ? `Make ${count} wristband${count === 1 ? '' : 's'} for ${wbPick.size} ${wbPick.size === 1 ? 'person' : 'people'}` : 'Select guests to make wristbands'))));
  }
  const wbCard = h('div', { class: 'card', style: 'margin-top:14px' },
    h('h3', {}, 'Wristbands'),
    h('p', { class: 'muted', style: 'margin-top:4px' }, 'A physical way in instead of a phone or paper ticket, made only for confirmed guests: people who replied Yes, hold a Tap In pass, or hold an imported ticket. Each person gets their own wristband with their name, so a party of 3 gets 3. Once someone has wristbands, their phone invitation or pass stops opening the gate, so nobody gets in twice.'),
    wbBox, wbOut);

  // The guest list comes first; the totals and the forms to add people sit below it.
  body.append(listBox, summary,
    h('div', { class: 'grid two', style: 'margin-top:22px' },
      h('form', { class: 'card', onsubmit: async (e) => {
        e.preventDefault();
        const guests = invLines.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
          const [name, contact, party, table] = l.split(/[,;\t]/).map((x) => x.trim());
          return { name, contact: contact || undefined, party_size: party || undefined, table: table || undefined };
        });
        if (!guests.length) return mount(invOut, h('div', { class: 'error' }, 'Add at least one guest, one per line.'));
        invBtn.disabled = true;
        try {
          const r = await post(`/events/${id}/guests`, { tier_id: invTier.value, guests });
          mount(invOut, h('div', { class: 'notice', style: 'margin-top:12px' }, `${r.added.length} invitation${r.added.length === 1 ? '' : 's'} created. Send each guest their link from the list below (Copy link or WhatsApp).`,
            r.skipped.length > 0 && h('div', { style: 'margin-top:6px' }, h('b', {}, `${r.skipped.length} skipped: `), r.skipped.map((x) => `line ${x.line}${x.name ? ' (' + x.name + ')' : ''}: ${x.reason}`).join('; '))));
          if (r.added.length) invLines.value = '';
          await load();
        } catch (ex) { mount(invOut, h('div', { class: 'error', role: 'alert' }, ex.message)); }
        invBtn.disabled = false;
      } },
        h('h3', {}, 'Invite guests'),
        h('p', { class: 'muted', style: 'margin-top:4px' }, 'For weddings, parties and launches. Each guest gets a link: no app or account. They tell you if they are coming and how many, and show the code on that page at the door. One scan lets their whole party in.'),
        h('div', { class: 'field' }, h('label', {}, 'Guests get'), invTier),
        h('div', { class: 'field' }, h('label', { for: 'gl' }, 'One guest per line: name, phone or email (optional), party size (optional), table (optional)'), invLines),
        h('div', { style: 'margin-top:12px' }, invBtn), invOut),
      h('form', { class: 'card', onsubmit: async (e) => {
        e.preventDefault();
        const rows = importRows(impText.value).filter((r) => r.code);
        if (!rows.length) return mount(impOut, h('div', { class: 'error' }, 'No ticket codes found. Paste the list or choose a CSV file.'));
        impBtn.disabled = true;
        let imported = 0; const skipped = [];
        try {
          for (let i = 0; i < rows.length; i += 1000) {
            mount(impOut, h('p', { class: 'hint', style: 'margin-top:10px' }, `Importing ${Math.min(i + 1000, rows.length)} of ${rows.length}…`));
            const r = await post(`/events/${id}/guests/import`, { tier_id: impTier.value, rows: rows.slice(i, i + 1000) });
            imported += r.imported;
            skipped.push(...r.skipped.map((x) => ({ ...x, line: x.line + i })));
          }
          mount(impOut, h('div', { class: 'notice', style: 'margin-top:12px' }, `${imported} ticket${imported === 1 ? '' : 's'} imported. The gate scanner now accepts their codes.`,
            skipped.length > 0 && h('div', { style: 'margin-top:6px' }, h('b', {}, `${skipped.length} skipped: `), skipped.slice(0, 20).map((x) => `row ${x.line}: ${x.reason}`).join('; '), skipped.length > 20 ? '…' : '')));
          if (imported) { impText.value = ''; impFile.value = ''; }
          await load();
        } catch (ex) { mount(impOut, h('div', { class: 'error', role: 'alert' }, ex.message)); }
        impBtn.disabled = false;
      } },
        h('h3', {}, 'Import tickets sold elsewhere'),
        h('p', { class: 'muted', style: 'margin-top:4px' }, 'Selling on another platform, Instagram or by bank transfer? Export the buyer list and import it here. The gate scanner then checks those printed codes like Tap In tickets: each works once per area, fakes are refused, and every scan is in your report.'),
        h('div', { class: 'field' }, h('label', {}, 'Ticket type when the list does not say'), impTier),
        h('div', { class: 'field' }, h('label', {}, 'CSV file'), impFile),
        h('div', { class: 'field' }, h('label', { for: 'il' }, 'Or paste the list (a header row with "code", "name" and "ticket type" helps)'), impText),
        h('p', { class: 'hint' }, 'Codes are stored scrambled. A ticket type in the list that matches one of yours by name is used; otherwise the one chosen above.'),
        h('div', { style: 'margin-top:12px' }, impBtn), impOut)),
    wbCard);
  try { await load(); } catch (ex) { mount(summary, h('div', { class: 'error' }, ex.message)); }
  loadWb();
}

// ---- Edit details: name, place and date; areas; ticket types (or access groups and their hours) ----------
const localInput = (sec) => { if (!sec) return ''; const d = new Date(sec * 1000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

function tabEdit(body, data) {
  const id = data.event.id;
  const office = data.event.kind === 'workplace';
  const W = office
    ? { area: 'Doors', areaOne: 'door', type: 'Access groups', typeOne: 'access group' }
    : { area: 'Areas', areaOne: 'area', type: 'Ticket types', typeOne: 'ticket type' };
  const again = (msg) => { toast(msg || 'Saved'); viewEvent(id, 'edit'); };
  const act = (fn, msg) => async (e) => { if (e && e.preventDefault) e.preventDefault(); try { await fn(); again(msg); } catch (ex) { toast(ex.message); } };

  // 1. Basics
  const name = h('input', { class: 'input', id: 'en', value: data.event.name, maxlength: '80', required: true });
  const venue = h('input', { class: 'input', id: 'ev', value: data.event.venue || '', maxlength: '80' });
  const city = h('input', { class: 'input', id: 'ec', value: data.event.city || '', maxlength: '60' });
  // No past dates. An event that has already started keeps its date (the picker would otherwise refuse to save it).
  const started = data.event.starts_at && data.event.starts_at * 1000 < Date.now();
  const starts = h('input', { class: 'input', id: 'es', type: 'datetime-local', value: localInput(data.event.starts_at), min: started ? null : localInput(Date.now() / 1000) });
  const basics = h('form', { class: 'card', onsubmit: act(() => patch('/events/' + id, {
    name: name.value, venue: venue.value, city: city.value,
    ...(office ? {} : { starts_at: starts.value ? new Date(starts.value).toISOString() : null })
  })) },
    h('h3', {}, office ? 'Office details' : 'Event details'),
    h('div', { class: 'field' }, h('label', { for: 'en' }, office ? 'Name of the company or office' : 'Event name'), name),
    h('div', { class: 'grid two' }, h('div', { class: 'field' }, h('label', { for: 'ev' }, office ? 'Address or building' : 'Venue'), venue), h('div', { class: 'field' }, h('label', { for: 'ec' }, 'City'), city)),
    !office && h('div', { class: 'field' }, h('label', { for: 'es' }, 'Starts'), starts, started && h('p', { class: 'hint' }, 'This event has started. You can keep this date or move it later, but not earlier than now.')),
    h('p', { class: 'hint', style: 'margin-top:8px' }, 'Changes show straight away on passes, invitations and the sales page. Tickets and codes already issued keep working.'),
    h('div', { style: 'margin-top:12px' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save details')));

  // 1b. Cover picture: shown on the Play page and as the event's slide in the Events app. Cropped to 4:5 and re-encoded here, so it is small
  // and carries no camera data (the server checks the bytes again).
  const coverFile = h('input', { type: 'file', accept: 'image/*', id: 'cv', class: 'sr' });
  coverFile.addEventListener('change', async () => {
    const f = coverFile.files && coverFile.files[0]; if (!f) return;
    try {
      const bmp = await createImageBitmap(f), W = 1000, H = 1250, c = document.createElement('canvas'); c.width = W; c.height = H;
      const k = Math.max(W / bmp.width, H / bmp.height), sw = W / k, sh = H / k;
      c.getContext('2d').drawImage(bmp, (bmp.width - sw) / 2, (bmp.height - sh) / 2, sw, sh, 0, 0, W, H);
      let q = 0.82, url = c.toDataURL('image/jpeg', q);
      while (url.length > 330000 && q > 0.4) { q -= 0.1; url = c.toDataURL('image/jpeg', q); }
      await put('/events/' + id + '/cover', { image: url }); again('Cover picture saved');
    } catch (ex) { toast(ex.message || 'That picture could not be used. Try a JPEG or PNG.'); }
  });
  const cover = !office && h('div', { class: 'card' }, h('h3', {}, 'Cover picture'),
    h('p', { class: 'muted', style: 'margin-top:4px' }, 'The picture people see first: on the Play page and as this event’s full-screen slide in the Tap In app. A portrait photo works best. It is cropped to 4:5.'),
    h('div', { class: 'row', style: 'margin-top:10px;align-items:center;gap:14px' },
      data.event.has_cover && data.event.listed && h('img', { src: '/api/public/events/' + id + '/cover?t=' + Date.now(), alt: 'Cover picture', style: 'width:80px;height:100px;object-fit:cover;border-radius:12px;border:1px solid var(--line)' }),
      h('label', { class: 'btn ghost small', for: 'cv' }, data.event.has_cover ? 'Change picture' : 'Add a picture'), coverFile,
      data.event.has_cover && h('button', { class: 'btn ghost small', type: 'button', onclick: act(() => del('/events/' + id + '/cover'), 'Cover picture removed') }, 'Remove'),
      data.event.has_cover && !data.event.listed && h('span', { class: 'hint' }, 'Saved. It shows once the event is listed on the Play page.')));

  // 2. Areas / doors
  const newZone = h('input', { class: 'input', maxlength: '40', placeholder: office ? 'e.g. Server room' : 'e.g. VIP lounge', 'aria-label': 'New ' + W.areaOne });
  const zones = h('div', { class: 'card' }, h('h3', {}, W.area),
    h('p', { class: 'muted', style: 'margin-top:4px' }, `The ${W.areaOne}s you scan at. ${office ? 'A door' : 'An area'} can be removed until someone has been scanned there.`),
    h('div', { class: 'stack', style: 'margin-top:10px' }, data.zones.map((z) => {
      const inp = h('input', { class: 'input', value: z.name, maxlength: '40', 'aria-label': W.areaOne + ' name' });
      return h('div', { class: 'row', style: 'flex-wrap:nowrap' }, h('div', { style: 'flex:1' }, inp),
        h('button', { class: 'btn ghost small', type: 'button', onclick: act(() => patch(`/events/${id}/zones/${z.id}`, { name: inp.value })) }, 'Rename'),
        data.zones.length > 1 && h('button', { class: 'btn danger small', type: 'button', onclick: act(async () => { if (!confirm(`Remove "${z.name}"?`)) throw new Error('Not removed'); await del(`/events/${id}/zones/${z.id}`); }, 'Removed') }, 'Remove'));
    })),
    h('form', { class: 'row', style: 'margin-top:12px;flex-wrap:nowrap', onsubmit: act(() => post(`/events/${id}/zones`, { name: newZone.value }), 'Added') },
      h('div', { style: 'flex:1' }, newZone), h('button', { class: 'btn primary small', type: 'submit' }, 'Add ' + W.areaOne)));

  // 3. Ticket types / access groups
  const zoneChecks = (selected) => {
    const set = new Set(selected);
    return { set, el: h('div', { class: 'checks' }, data.zones.map((z) => h('label', {}, h('input', { type: 'checkbox', checked: set.has(z.id), onchange: (e) => { e.target.checked ? set.add(z.id) : set.delete(z.id); } }), z.name))) };
  };
  const scheduleInputs = (sc) => {
    const days = new Set(sc ? sc.days : [0, 1, 2, 3, 4]);
    const from = h('input', { class: 'input', type: 'time', value: sc ? sc.from : '07:00', 'aria-label': 'From' });
    const to = h('input', { class: 'input', type: 'time', value: sc ? (sc.to === '24:00' ? '23:59' : sc.to) : '19:00', 'aria-label': 'To' });
    return {
      value: () => ({ days: [...days].sort(), from: from.value, to: to.value === '23:59' ? '24:00' : to.value }),
      el: h('div', {}, h('div', { class: 'checks', style: 'margin-top:6px' }, DAY_NAMES.map((n, di) => h('label', {}, h('input', { type: 'checkbox', checked: days.has(di), onchange: (e) => { e.target.checked ? days.add(di) : days.delete(di); } }), n))),
        h('div', { class: 'row', style: 'margin-top:6px' }, h('span', { class: 'hint' }, 'From'), from, h('span', { class: 'hint' }, 'to'), to),
        h('p', { class: 'hint' }, 'A night shift can end earlier than it starts (for example 22:00 to 06:00). It counts towards the day it begins.'))
    };
  };
  const types = h('div', { class: 'card' }, h('h3', {}, W.type),
    h('p', { class: 'muted', style: 'margin-top:4px' }, `Rename a ${W.typeOne} or change which ${W.areaOne}s it opens${office ? ' and when' : ''}. Changes apply to everyone holding it at their next scan.${office ? '' : ' Prices and limits are on the Tickets tab.'}`),
    h('div', { class: 'stack', style: 'margin-top:10px' }, data.tiers.map((t) => {
      const nm = h('input', { class: 'input', value: t.name, maxlength: '40', 'aria-label': W.typeOne + ' name' });
      const zc = zoneChecks(t.zone_ids);
      const sc = office && scheduleInputs(t.schedule);
      return h('div', { class: 'tierrow' }, nm,
        h('div', {}, h('span', { class: 'hint' }, `Opens these ${W.areaOne}s:`), zc.el),
        sc && sc.el,
        h('div', { class: 'row' },
          h('button', { class: 'btn primary small', type: 'button', onclick: act(() => patch(`/events/${id}/tiers/${t.id}`, { name: nm.value, zone_ids: [...zc.set], ...(office ? sc.value() : {}) })) }, 'Save'),
          data.tiers.length > 1 && h('button', { class: 'btn danger small', type: 'button', onclick: act(async () => { if (!confirm(`Remove "${t.name}"?`)) throw new Error('Not removed'); await del(`/events/${id}/tiers/${t.id}`); }, 'Removed') }, 'Remove'),
          h('span', { class: 'hint' }, `${t.issued} issued`)));
    })));

  const addName = h('input', { class: 'input', maxlength: '40', placeholder: office ? 'e.g. Cleaners' : 'e.g. VIP', 'aria-label': 'New ' + W.typeOne + ' name' });
  const addZones = zoneChecks(data.zones.length === 1 ? [data.zones[0].id] : []);
  const addPrice = h('input', { class: 'input', style: 'width:120px', inputmode: 'decimal', placeholder: 'Free', 'aria-label': 'Price in naira' });
  const addCap = h('input', { class: 'input', style: 'width:120px', inputmode: 'numeric', placeholder: 'No limit', 'aria-label': 'Limit' });
  const addSc = office && scheduleInputs(null);
  const addPer = h('select', { class: 'input', style: 'width:150px', 'aria-label': 'Most tickets one person can buy' },
    [1, 2, 3, 4, 5].map((n) => h('option', { value: n, selected: n === 2 }, n === 5 ? '5 (group ticket)' : String(n))));
  const addOpens = h('input', { class: 'input', type: 'datetime-local', 'aria-label': 'Goes on sale at' });
  const addCloses = h('input', { class: 'input', type: 'datetime-local', 'aria-label': 'Stops selling at' });
  const addAfter = h('select', { class: 'input', 'aria-label': 'Opens when' }, h('option', { value: '' }, 'On the dates only'),
    ...data.tiers.filter((o) => o.capacity !== null).map((o) => h('option', { value: o.id }, 'When ' + o.name + ' sells out')));
  const isoOf = (el) => (el.value ? new Date(el.value).toISOString() : null);
  const add = h('form', { class: 'card', onsubmit: act(() => post(`/events/${id}/tiers`, {
    name: addName.value, zone_ids: [...addZones.set],
    ...(office ? addSc.value() : { price_kobo: addPrice.value.trim() ? Math.round(parseFloat(addPrice.value) * 100) : 0, capacity: addCap.value.trim() || undefined,
      max_per_buyer: Number(addPer.value), opens_at: isoOf(addOpens), closes_at: isoOf(addCloses), opens_after_tier_id: addAfter.value || null })
  }), 'Added') },
    h('h3', {}, 'Add a ' + W.typeOne),
    h('div', { class: 'field' }, h('label', {}, 'Name'), addName),
    h('div', { class: 'field' }, h('label', {}, `Opens these ${W.areaOne}s`), addZones.el),
    office ? h('div', { class: 'field' }, h('label', {}, 'Days and hours'), addSc.el)
      : h('div', { class: 'row', style: 'margin-top:10px' }, h('label', { class: 'hint' }, 'Price (₦)'), addPrice, h('label', { class: 'hint' }, 'Limit'), addCap),
    !office && h('div', { class: 'field' }, h('label', {}, 'Most tickets one person can buy'), addPer,
      h('p', { class: 'hint' }, 'Usually 2. For a group ticket, choose 5.')),
    !office && h('div', { class: 'field' }, h('label', {}, 'Sell in waves (optional, for early bird and similar)'),
      h('div', { class: 'row' }, h('label', { class: 'hint' }, 'Goes on sale'), addOpens, h('label', { class: 'hint' }, 'Stops selling'), addCloses),
      h('div', { style: 'margin-top:8px' }, addAfter)),
    h('div', { style: 'margin-top:12px' }, h('button', { class: 'btn primary', type: 'submit' }, 'Add ' + W.typeOne)));

  body.append(basics, cover || '', h('div', { class: 'grid two', style: 'margin-top:14px' }, zones, add), h('div', { style: 'margin-top:14px' }, types));
}

// ---- Visitors (Tap In Office): one-tap visitor links, and everyone who came, invited or walk-in ------
async function tabVisitors(body, data) {
  const id = data.event.id;
  const guess = data.tiers.find((t) => /visit|guest/i.test(t.name)) || data.tiers[0];
  const group = h('select', { class: 'input', id: 'vg' }, data.tiers.map((t) => h('option', { value: t.id, selected: guess && t.id === guess.id }, t.name)));
  const name = h('input', { class: 'input', id: 'vn', maxlength: '80', required: true });
  const contact = h('input', { class: 'input', id: 'vc', inputmode: 'tel', placeholder: 'So you can send the link on WhatsApp' });
  const host = h('input', { class: 'input', id: 'vh', maxlength: '80', placeholder: 'e.g. Tolu, Finance' });
  const purpose = h('input', { class: 'input', id: 'vp', maxlength: '120', placeholder: 'Optional' });
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const from = h('input', { class: 'input', id: 'vf', type: 'datetime-local', value: localInput(Date.now() / 1000), min: localInput(today.getTime() / 1000) });
  const end = new Date(); end.setHours(23, 59, 0, 0);
  const until = h('input', { class: 'input', id: 'vu', type: 'datetime-local', value: localInput(end.getTime() / 1000) });
  const out = h('div', {});
  const list = h('div', {});
  let show = 'today';
  const wa = (v) => `https://wa.me/${v.contact && v.contact.startsWith('+') ? v.contact.slice(1) : ''}?text=${encodeURIComponent(`Your visitor pass for ${data.event.name}${v.host ? ' (visiting ' + v.host + ')' : ''}. Show this at the door: ${v.link}`)}`;

  async function load() {
    const { visitors } = await get(`/events/${id}/visitors`);
    const now = Date.now() / 1000;
    const eod = end.getTime() / 1000;
    const sod = today.getTime() / 1000;
    // Today: visits that overlap today. Upcoming: start after today. Past: ended before today.
    const rows = visitors.filter((v) => show === 'today' ? v.valid_from <= eod && v.valid_until > sod : show === 'upcoming' ? v.valid_from > eod : v.valid_until <= sod);
    const label = (v) => v.status === 'revoked' ? h('span', { class: 'chip' }, 'Cancelled') : v.entered_at ? h('span', { class: 'chip ok' }, 'Arrived ' + clock(v.entered_at)) : v.valid_until <= now ? h('span', { class: 'chip' }, 'Did not come') : h('span', { class: 'chip' }, 'Expected');
    mount(list,
      h('div', { class: 'row', style: 'margin:22px 0 8px' }, [['today', 'Today'], ['upcoming', 'Upcoming'], ['past', 'Past 30 days']].map(([k, l]) => h('button', { class: 'btn small ' + (show === k ? 'primary' : 'ghost'), type: 'button', onclick: () => { show = k; load(); } }, l))),
      rows.length ? h('div', { class: 'scroll-x' }, h('table', {},
        h('thead', {}, h('tr', {}, ['Visitor', 'Visiting', 'When', 'Status', ''].map((c) => h('th', {}, c)))),
        h('tbody', {}, rows.map((v) => h('tr', { class: v.status === 'revoked' ? 'muted' : '' },
          h('td', {}, h('strong', {}, v.name), h('div', { class: 'hint' }, (v.walk_in ? 'Walk-in' : 'Invited') + ' · ' + v.tier + (v.contact ? ' · ' + v.contact : ''))),
          h('td', {}, v.host || '', v.purpose && h('div', { class: 'hint' }, v.purpose)),
          h('td', { class: 'hint' }, `${when(v.valid_from, { dateStyle: 'medium', timeStyle: 'short' })} – ${clock(v.valid_until)}`),
          h('td', {}, label(v)),
          h('td', { class: 'row', style: 'gap:6px;flex-wrap:nowrap' },
            v.status === 'active' && v.valid_until > now && h('button', { class: 'btn ghost small', type: 'button', onclick: () => copy(v.link, 'Visitor link copied') }, 'Copy link'),
            v.status === 'active' && v.valid_until > now && h('a', { class: 'btn ghost small', target: '_blank', rel: 'noopener', href: wa(v) }, 'WhatsApp'),
            v.status === 'active' && v.valid_until > now && h('button', { class: 'btn danger small', type: 'button', onclick: async () => {
              if (!confirm(`Cancel ${v.name}'s visitor pass?`)) return;
              try { await post(`/events/${id}/guests/${v.id}/revoke`, {}); toast('Cancelled'); load(); } catch (ex) { toast(ex.message); }
            } }, 'Cancel')))))))
        : h('p', { class: 'muted' }, show === 'today' ? 'No visitors today yet. Invite one above, or check in a walk-in on the door scanner.' : 'None.'));
  }

  body.append(
    h('form', { class: 'card', onsubmit: async (e) => {
      e.preventDefault();
      try {
        const r = await post(`/events/${id}/visitors`, { tier_id: group.value, name: name.value, contact: contact.value || undefined, host: host.value || undefined, purpose: purpose.value || undefined,
          valid_from: from.value ? new Date(from.value).toISOString() : undefined, valid_until: until.value ? new Date(until.value).toISOString() : undefined });
        const v = r.visitor;
        mount(out, h('div', { class: 'notice', style: 'margin-top:12px' }, `Visitor pass ready for ${v.name}. Send them the link: they open it on their phone and show the code at the door. No app or account.`,
          h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => copy(v.link, 'Visitor link copied') }, 'Copy link'), h('a', { class: 'btn primary small', target: '_blank', rel: 'noopener', href: wa(v) }, 'Send on WhatsApp'))));
        name.value = ''; contact.value = ''; purpose.value = '';
        load();
      } catch (ex) { mount(out, h('div', { class: 'error', role: 'alert' }, ex.message)); }
    } },
      h('h3', {}, 'Invite a visitor'),
      h('p', { class: 'muted', style: 'margin-top:4px' }, 'They get a link with their pass: no app, no account. It works only during the visit, at the doors their group opens. Walk-ins are checked in on the door scanner and appear here too.'),
      h('div', { class: 'grid two' }, h('div', { class: 'field' }, h('label', { for: 'vn' }, 'Visitor name'), name), h('div', { class: 'field' }, h('label', { for: 'vc' }, 'Phone or email'), contact)),
      h('div', { class: 'grid two' }, h('div', { class: 'field' }, h('label', { for: 'vh' }, 'Visiting'), host), h('div', { class: 'field' }, h('label', { for: 'vp' }, 'Reason'), purpose)),
      h('div', { class: 'grid two' }, h('div', { class: 'field' }, h('label', { for: 'vf' }, 'From'), from), h('div', { class: 'field' }, h('label', { for: 'vu' }, 'Until'), until)),
      h('div', { class: 'field' }, h('label', { for: 'vg' }, 'Group (decides which doors)'), group),
      h('div', { style: 'margin-top:12px' }, h('button', { class: 'btn primary', type: 'submit' }, 'Create visitor pass')), out),
    list);
  try { await load(); } catch (ex) { mount(list, h('div', { class: 'error' }, ex.message)); }
}

// ---- Attendance (offices): who came in, when they arrived, who was late, visitors; CSV for HR or payroll ----
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function attendanceRange(preset) {
  const t = new Date(); t.setHours(12, 0, 0, 0);
  const day = (offset) => { const d = new Date(t); d.setDate(d.getDate() + offset); return d; };
  const mondayOffset = -((t.getDay() + 6) % 7);
  if (preset === 'week') return [ymd(day(mondayOffset)), ymd(t)];
  if (preset === 'lastweek') return [ymd(day(mondayOffset - 7)), ymd(day(mondayOffset - 1))];
  if (preset === 'month') return [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), ymd(t)];
  if (preset === 'lastmonth') return [ymd(new Date(t.getFullYear(), t.getMonth() - 1, 1)), ymd(new Date(t.getFullYear(), t.getMonth(), 0))];
  return [ymd(day(-6)), ymd(t)];
}

async function tabAttendance(body, data) {
  const id = data.event.id;
  let preset = 'week';
  let [from, to] = attendanceRange(preset);
  let grace = 15;
  const fromIn = h('input', { class: 'input', type: 'date', value: from, style: 'width:auto', 'aria-label': 'From' });
  const toIn = h('input', { class: 'input', type: 'date', value: to, style: 'width:auto', 'aria-label': 'To' });
  const graceIn = h('input', { class: 'input', type: 'number', min: '0', max: '240', value: String(grace), style: 'width:90px', 'aria-label': 'Grace minutes' });
  const presets = h('div', { class: 'row noprint' });
  const out = h('div', {});
  let dept = '';
  const deptSel = h('select', { class: 'input', style: 'width:auto', 'aria-label': 'Department', onchange: (e) => { dept = e.target.value; load(); } }, h('option', { value: '' }, 'All departments'));
  let deptsKnown = false;
  const qs = () => `from=${from}&to=${to}&grace=${grace}${dept ? '&department=' + encodeURIComponent(dept) : ''}`;

  function drawPresets() {
    mount(presets, [['week', 'This week'], ['last7', 'Last 7 days'], ['lastweek', 'Last week'], ['month', 'This month'], ['lastmonth', 'Last month']].map(([k, l]) =>
      h('button', { class: 'btn small ' + (preset === k ? 'primary' : 'ghost'), type: 'button', onclick: () => { preset = k; [from, to] = attendanceRange(k); fromIn.value = from; toIn.value = to; drawPresets(); load(); } }, l)));
  }

  async function load() {
    mount(out, h('p', { class: 'muted', style: 'margin-top:14px' }, 'Working it out…'));
    let r;
    try { r = await get(`/events/${id}/attendance?${qs()}`); } catch (ex) { return mount(out, h('div', { class: 'error', style: 'margin-top:14px' }, ex.message)); }
    if (!deptsKnown && r.by_department.some((d) => d.department !== '(none)')) {
      deptsKnown = true;
      for (const d of r.by_department) deptSel.append(h('option', { value: d.department }, d.department === '(none)' ? 'No department' : d.department));
    }
    const s = r.summary;
    const showGrid = r.days.length <= 14;
    const dmax = Math.max(1, ...r.days.map((d) => d.expected || d.present));
    mount(out,
      h('div', { class: 'grid cols', style: 'margin-top:14px' },
        [['Came in', `${s.came_in} of ${s.people_with_access}`, 'people with access', true], ['On an average workday', String(s.avg_present), 'people in'], ['Late arrivals', String(s.late_arrivals), `after start time + ${r.grace} min`], ['Visitors', String(s.visitors), 'arrived']]
          .map(([l, v, sub, dk]) => h('div', { class: 'card stat' + (dk ? ' dk' : '') }, h('b', {}, v), h('span', {}, l), h('small', {}, sub)))),
      s.not_set_up > 0 && h('p', { class: 'hint', style: 'margin-top:8px' }, `${s.not_set_up} ${s.not_set_up === 1 ? 'person has' : 'people have'} been given access but not added their pass yet, so they are not counted.`),
      h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', {}, 'Each day'),
        h('div', { class: 'bars att-bars', role: 'img', 'aria-label': 'People in each day' }, r.days.map((d) => h('i', { title: `${d.weekday} ${d.date}: ${d.present} in of ${d.expected} expected, ${d.late} late`, style: `height:${Math.round((d.present / dmax) * 100)}%` }))),
        h('div', { class: 'scroll-x' }, h('table', { style: 'margin-top:8px' },
          h('thead', {}, h('tr', {}, ['Day', 'Expected', 'In', 'Late', 'Visitors'].map((c) => h('th', {}, c)))),
          h('tbody', {}, r.days.map((d) => h('tr', { class: d.expected ? '' : 'muted' }, h('td', {}, `${d.weekday} ${d.date.slice(5)}`), h('td', { class: 'mono' }, String(d.expected)), h('td', { class: 'mono' }, String(d.present)), h('td', { class: 'mono' }, String(d.late)), h('td', { class: 'mono' }, String(d.visitors)))))))),
      r.by_department.some((d) => d.department !== '(none)') && !dept && h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', {}, 'By department'),
        h('div', { class: 'scroll-x' }, h('table', { style: 'margin-top:8px' }, h('thead', {}, h('tr', {}, ['Department', 'People', 'Days in', 'Attendance', 'Late days'].map((c) => h('th', {}, c)))),
          h('tbody', {}, r.by_department.map((d) => h('tr', {}, h('td', {}, h('strong', {}, d.department === '(none)' ? 'No department' : d.department)), h('td', { class: 'mono' }, String(d.people)), h('td', { class: 'mono' }, `${d.days_present}/${d.expected_days}`), h('td', { class: 'mono' }, d.attendance_pct === null ? '—' : d.attendance_pct + '%'), h('td', { class: 'mono' }, String(d.late_days)))))))),
      h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', {}, 'People'),
        h('p', { class: 'hint', style: 'margin-top:4px' }, 'First scan of the day is the arrival time. There is no exit scan, so "last seen" is the last time they used a door, not when they left.' + (showGrid ? '' : ' Pick 14 days or fewer to see arrival times day by day.')),
        r.people.length ? h('div', { class: 'scroll-x' }, h('table', { class: 'att-table' },
          h('thead', {}, h('tr', {}, ['Name', 'Department', 'Group', 'Days in', 'Late', 'Avg arrival', ...(showGrid ? r.days.map((d) => `${d.weekday} ${d.date.slice(8)}`) : [])].map((c) => h('th', {}, c)))),
          h('tbody', {}, r.people.map((p) => h('tr', { class: p.status === 'active' ? '' : 'muted' },
            h('td', {}, h('strong', {}, p.name), p.status !== 'active' && h('div', { class: 'hint' }, 'access removed')),
            h('td', {}, p.department || '—', p.employee_ref && h('div', { class: 'hint' }, p.employee_ref)),
            h('td', {}, p.group, p.starts && h('div', { class: 'hint' }, 'starts ' + p.starts)),
            h('td', { class: 'mono' }, `${p.days_present}/${p.expected_days}`, p.attendance_pct !== null && h('div', { class: 'hint' }, p.attendance_pct + '%')),
            h('td', { class: 'mono' }, String(p.late_days)),
            h('td', { class: 'mono' }, p.avg_arrival || '—'),
            ...(showGrid ? r.days.map((d) => { const x = p.days[d.date]; return h('td', { class: 'mono att-cell' + (x && x.late ? ' late' : '') + (x ? '' : ' off'), title: x ? `${x.first} to ${x.last}, ${x.scans} scan${x.scans === 1 ? '' : 's'}${x.late ? ', late' : ''}` : 'Not in' }, x ? x.first : '·'); }) : []))))))
          : h('p', { class: 'muted', style: 'margin-top:8px' }, 'Nobody has access yet. Add people first.')),
      h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', {}, `Visitors (${r.visitors.length})`),
        r.visitors.length ? h('div', { class: 'scroll-x' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Date', 'Visitor', 'Visiting', 'How', 'Arrived'].map((c) => h('th', {}, c)))),
          h('tbody', {}, r.visitors.map((v) => h('tr', {}, h('td', {}, v.date.slice(5)), h('td', {}, h('strong', {}, v.name), v.purpose && h('div', { class: 'hint' }, v.purpose)), h('td', {}, v.host || ''), h('td', {}, v.walk_in ? 'Walk-in' : 'Invited'), h('td', { class: 'mono' }, v.arrived || 'Did not arrive'))))))
          : h('p', { class: 'muted', style: 'margin-top:8px' }, 'No visitors in this period.')));
  }

  const csv = (type, label) => h('a', { class: 'btn ghost small', href: `/api/events/${id}/attendance.csv?type=${type}&${qs()}&area=console`, download: '', onclick: (e) => { e.currentTarget.href = `/api/events/${id}/attendance.csv?type=${type}&${qs()}&area=console`; } }, label);
  drawPresets();
  body.append(
    h('div', { class: 'card noprint' },
      h('div', { class: 'spread', style: 'flex-wrap:wrap;gap:10px' }, h('h3', {}, 'Attendance'), h('button', { class: 'btn ghost small', type: 'button', onclick: () => window.print() }, 'Print or save as PDF')),
      h('div', { style: 'margin-top:10px' }, presets),
      h('form', { class: 'row', style: 'margin-top:10px;flex-wrap:wrap', onsubmit: (e) => { e.preventDefault(); from = fromIn.value; to = toIn.value; grace = Math.max(0, Math.min(240, parseInt(graceIn.value, 10) || 0)); preset = ''; drawPresets(); load(); } },
        h('span', { class: 'hint' }, 'From'), fromIn, h('span', { class: 'hint' }, 'to'), toIn,
        h('span', { class: 'hint' }, 'Late after start time +'), graceIn, h('span', { class: 'hint' }, 'min'), deptSel,
        h('button', { class: 'btn primary small', type: 'submit' }, 'Show')),
      h('div', { class: 'row', style: 'margin-top:12px' }, h('span', { class: 'hint' }, 'Download (CSV):'), csv('daily', 'Daily attendance'), csv('summary', 'Summary per person'), csv('visitors', 'Visitor log'))),
    h('h2', { class: 'printonly' }, data.event.name + ' · Attendance'),
    out);
  load();
}

boot();

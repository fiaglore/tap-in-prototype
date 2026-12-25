// A guest's invitation, opened from the link the host sent. No account: the link itself is the key.
// The guest answers the RSVP (and how many of their party are coming) and shows the QR code at the door.
import { h, mount, when } from '/js/dom.js';
import { get, post } from '/js/api.js';
import { qrSvg } from '/js/qr.js';

const root = document.getElementById('root');
const token = decodeURIComponent(location.hash.slice(1));
let wallet = {};

// Wallet buttons, once Apple or Google Wallet is set up.
function walletRow() {
  if (!wallet.apple && !wallet.google) return null;
  const q = '?t=' + encodeURIComponent(token);
  const google = async (e) => {
    e.currentTarget.disabled = true;
    try { location.href = (await get('/invitation/wallet/google' + q)).url; } catch (ex) { e.currentTarget.disabled = false; alert(ex.message); }
  };
  return h('div', { class: 'row', style: 'margin-top:12px;justify-content:center' },
    wallet.apple && h('a', { class: 'btn ghost small', href: '/api/invitation/wallet/apple' + q }, 'Add to Apple Wallet'),
    wallet.google && h('button', { class: 'btn ghost small', type: 'button', onclick: google }, 'Save to Google Wallet'));
}

function fail(title, message) {
  mount(root, h('div', { class: 'inv-head' }, h('h1', {}, title), h('p', { class: 'muted' }, message)));
}

// A visitor pass (Tap In Office): who they are visiting, when the pass works, and the QR. No RSVP.
function renderVisitor(d) {
  const e = d.event, g = d.guest;
  shown = d.messages ? d.messages.length : 0;
  document.title = `${e.name} · Visitor pass`;
  const place = [e.venue, e.city].filter(Boolean).join(', ');
  const window_ = g.valid_from && g.valid_until ? `${when(g.valid_from)} to ${when(g.valid_until, { timeStyle: 'short' })}` : '';
  mount(root,
    h('div', { class: 'inv-head' },
      h('p', { class: 'eyebrow' }, 'Visitor pass'),
      h('h1', {}, e.name),
      place && h('p', { class: 'when' }, place)),
    h('div', { class: 'card inv-card' },
      h('p', { class: 'dear' }, 'For ', h('strong', {}, g.name)),
      g.host && h('p', { class: 'party' }, 'Visiting ', h('strong', {}, g.host), g.purpose ? ` \u00b7 ${g.purpose}` : ''),
      window_ && h('p', { class: 'party' }, 'Valid ' + window_)),
    h('div', { class: 'card entry' },
      h('h3', {}, 'Show this at the door'),
      h('div', { class: 'qr' }, qrSvg(d.code, 'Visitor pass for ' + g.name)),
      h('p', { class: 'code' }, d.code),
      h('p', { class: 'hint', style: 'margin-top:10px' }, 'Keep this link, or take a screenshot. It only works during your visit, and only for you.'),
      walletRow()));
}

// Alerts: ask this browser to wake when the host sends a message. The browser's service worker (/notify-sw.js) then fetches the text
// with this invitation's token, which is kept in this browser only (IndexedDB), so it can be shown even with the page closed.
const b64uBytes = (x) => Uint8Array.from(atob(x.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const canAlert = () => !window.TapInNative && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
function keepToken(t) {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open('tapin-guest', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('kv');
      open.onsuccess = () => {
        const tx = open.result.transaction('kv', 'readwrite'), st = tx.objectStore('kv'), get_ = st.get('tokens');
        get_.onsuccess = () => { const list = (get_.result || []).filter((x) => x !== t); list.unshift(t); st.put(list.slice(0, 5), 'tokens'); };
        tx.oncomplete = () => resolve(true); tx.onerror = () => resolve(false);
      };
      open.onerror = () => resolve(false);
    } catch { resolve(false); }
  });
}
async function alertsOn() {
  const { public_key } = await get('/push/key');
  if (!public_key) throw new Error('Alerts are not available yet.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in your browser settings, then try again.');
  await keepToken(token);
  await navigator.serviceWorker.register('/notify-sw.js', { scope: '/' });
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(public_key) });
  const j = sub.toJSON();
  await post('/invitation/push', { token, endpoint: j.endpoint, keys: j.keys });
}
async function alertsOff() {
  const reg = await navigator.serviceWorker.getRegistration('/notify-sw.js').catch(() => null);
  const sub = reg && await reg.pushManager.getSubscription();
  if (sub) { const endpoint = sub.endpoint; await sub.unsubscribe().catch(() => {}); await post('/invitation/push/off', { token, endpoint }).catch(() => {}); }
}
function alertsCard() {
  if (!canAlert()) return null;
  const box = h('div', { class: 'card inv-alerts' });
  if (Notification.permission === 'denied') return mount(box, h('div', {}, h('b', {}, 'Alerts are blocked in this browser'), h('p', { class: 'hint' }, 'Allow notifications for this site in your browser settings to hear when the host sends news. Messages still show here.'))) || box;
  async function draw() {
    const reg = await navigator.serviceWorker.getRegistration('/notify-sw.js').catch(() => null);
    const on = Notification.permission === 'granted' && !!(reg && await reg.pushManager.getSubscription());
    const btn = h('button', { class: 'btn small ' + (on ? 'ghost' : 'primary'), type: 'button' }, on ? 'Alerts on. Turn off' : 'Turn on alerts');
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try { if (on) await alertsOff(); else await alertsOn(); } catch (ex) { mount(box, h('div', { class: 'error', role: 'alert' }, ex.message), btn); btn.disabled = false; return; }
      draw();
    });
    mount(box, h('div', {}, h('b', {}, 'Get an alert when the host sends news'), h('p', { class: 'hint' }, on ? 'This browser will tell you about new messages from the host, even when this page is closed.' : 'We will tell this browser when the host sends a message, such as a change of time or place.')), btn);
  }
  draw();
  return box;
}

function render(d, note = '') {
  if (d.kind === 'visitor') return renderVisitor(d);
  const e = d.event, g = d.guest;
  document.title = `${e.name} · Your invitation`;
  const place = [e.venue, e.city].filter(Boolean).join(', ');
  const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
  const howMany = h('select', { class: 'input', 'aria-label': 'How many of you are coming' },
    Array.from({ length: g.party_size }, (_, i) => i + 1).map((n) => h('option', { value: n, selected: n === (g.attending || g.party_size) }, people(n))));
  const msg = h('div', { role: 'status' }, note && h('div', { class: 'notice', style: 'margin-top:12px' }, note));

  async function answer(response, btn) {
    btn.disabled = true;
    try {
      const r = await post('/invitation/rsvp', { token, response, attending: response === 'yes' ? Number(howMany.value) : undefined });
      render(r, response === 'yes' ? 'Thank you. The host knows you are coming.' : 'Thank you for letting the host know.');
    } catch (ex) {
      btn.disabled = false;
      mount(msg, h('div', { class: 'error', role: 'alert' }, ex.message));
    }
  }
  const yes = h('button', { class: 'btn primary', type: 'button', 'aria-pressed': String(g.rsvp === 'yes'), onclick: (ev) => answer('yes', ev.currentTarget) }, g.rsvp === 'yes' ? 'Coming ✓' : 'I’m coming');
  const no = h('button', { class: 'btn ghost', type: 'button', 'aria-pressed': String(g.rsvp === 'no'), onclick: (ev) => answer('no', ev.currentTarget) }, g.rsvp === 'no' ? 'Not coming' : 'I can’t make it');

  mount(root,
    // A light nudge for guests who have never used Tap In: the logo at the top left leads to the rest of it.
    h('a', { class: 'explore', href: '/' }, h('span', { 'aria-hidden': 'true' }, '↖'), ' New to Tap In? Tap the logo to explore'),
    h('div', { class: 'inv-head' },
      h('p', { class: 'eyebrow' }, 'You’re invited'),
      h('h1', {}, e.name),
      h('p', { class: 'when' }, [e.starts_at && when(e.starts_at), place].filter(Boolean).join(' · '))),
    alertsCard(),
    d.messages && d.messages.length > 0 && h('div', { class: 'card inv-msgs' }, h('h3', {}, 'Messages from the host'),
      d.messages.map((m) => h('div', { class: 'inv-msg' }, h('b', {}, m.title), h('p', {}, m.body), h('small', {}, new Date(m.created_at * 1000).toLocaleString('en-GB', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' }))))),
    h('div', { class: 'card inv-card' },
      h('p', { class: 'dear' }, 'For ', h('strong', {}, g.name)),
      h('p', { class: 'party' }, g.party_size > 1 ? `This invitation is for up to ${people(g.party_size)}.` : 'This invitation is for one person.', g.table ? ` Your table: ${g.table}.` : ''),
      h('h3', { style: 'margin-top:16px' }, 'Will you be there?'),
      g.party_size > 1 && h('div', { class: 'howmany' }, h('span', {}, 'How many of you?'), howMany),
      h('div', { class: 'rsvp-row' }, yes, no),
      msg),
    d.code ? h('div', { class: 'card entry' },
      h('h3', {}, 'Your entry code'),
      h('p', { class: 'muted', style: 'margin-top:4px' }, g.party_size > 1 ? 'Show this at the door. One scan lets your whole party in.' : 'Show this at the door.'),
      h('div', { class: 'qr' }, qrSvg(d.code, 'Entry code for ' + g.name)),
      h('p', { class: 'code' }, d.code),
      h('p', { class: 'hint', style: 'margin-top:10px' }, 'Keep this link, or take a screenshot of the code. ' + (e.reentry ? 'You can come and go with it.' : 'It works once at each entrance.') + ' Please do not share it: it is only for you and your party.'),
      walletRow())
    : h('div', { class: 'card entry' },
      h('h3', {}, 'Your entry code'),
      h('p', { class: 'muted', style: 'margin-top:4px' }, 'For security, your entry code is not shown until the day of the event. Open this link again on the day to see it.'),
      h('p', { class: 'hint', style: 'margin-top:10px' }, d.entry && d.entry.opens_at
        ? 'It will appear here from ' + new Date(d.entry.opens_at * 1000).toLocaleDateString('en-GB', { timeZone: 'Africa/Lagos', dateStyle: 'full' }) + '. Keep this link.'
        : 'The host has not set the date yet. Keep this link.')));
}

// Coming back to this tab (or tapping a notification) shows what is new.
let shown = -1;
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !token) return;
  try { const d = await post('/invitation', { token }); if (d.messages && d.messages.length !== shown) render(d); } catch { /* keep what is on screen */ }
});

(async function start() {
  try { wallet = (await get('/config')).wallet || {}; } catch {}
  if (!token) return fail('Invitation not found', 'This link is incomplete. Open the full link the host sent you.');
  try { render(await post('/invitation', { token })); }
  catch (ex) {
    if (ex.status === 410) fail('Invitation cancelled', ex.message);
    else if (ex.status === 429) fail('Please wait', ex.message);
    else fail('Invitation not found', ex.message);
  }
})();

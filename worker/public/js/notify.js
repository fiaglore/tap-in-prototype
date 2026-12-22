// The notification bell: an unread badge, a panel with the list, and settings (what to hear about, and browser push).
// Shared by the app, the consoles and the public pages. It removes itself when nobody is signed in.
import { h, mount, toast, ago } from '/js/dom.js';
import { get, post, put } from '/js/api.js';

const NS = 'http://www.w3.org/2000/svg';
const POLL_MS = 60_000;
const native = () => document.documentElement.classList.contains('is-native');

if (!document.getElementById('notify-css')) {
  const l = document.createElement('link');
  l.id = 'notify-css'; l.rel = 'stylesheet'; l.href = '/css/notify.css?v=2';
  document.head.append(l);
}

function bellIcon() {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  for (const d of ['M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8', 'M10.3 20a2 2 0 0 0 3.4 0']) {
    const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p);
  }
  return svg;
}
const b64uBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const pushSupported = () => !native() && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export async function currentSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/notify-sw.js').catch(() => null) || await navigator.serviceWorker.getRegistration('/').catch(() => null);
  return reg ? reg.pushManager.getSubscription() : null;
}
export async function turnOnPush() {
  const { public_key } = await get('/push/key');
  if (!public_key) throw new Error('Browser notifications are not available yet.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked for this site. Allow them in your browser settings, then try again.');
  await navigator.serviceWorker.register('/notify-sw.js', { scope: '/' });
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(public_key) });
  const j = sub.toJSON();
  await post('/me/push/subscribe', { endpoint: j.endpoint, keys: j.keys });
}
async function turnOffPush() {
  const sub = await currentSub();
  if (sub) { const endpoint = sub.endpoint; await sub.unsubscribe().catch(() => {}); await post('/me/push/unsubscribe', { endpoint }).catch(() => {}); }
}

// Put a bell in `slot` (an element to replace, or to append into when `into` is true).
export function mountBell(slot, { into = false } = {}) {
  const badge = h('span', { class: 'badge', hidden: true });
  const btn = h('button', { class: 'bell', type: 'button', 'aria-label': 'Notifications', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, bellIcon(), badge);
  let panel = null, timer = null, unread = 0, gone = false;
  if (into) slot.append(btn); else slot.replaceWith(btn);

  const setUnread = (n) => {
    unread = n; badge.hidden = !n; badge.textContent = n > 9 ? '9+' : String(n);
    btn.setAttribute('aria-label', n ? `Notifications, ${n} unread` : 'Notifications');
  };
  async function poll() {
    if (gone || document.hidden) return;
    try { setUnread((await get('/me/notifications')).unread); }
    catch (ex) { if (ex.status === 401) { gone = true; clearInterval(timer); close(); btn.remove(); } }
  }
  function close() { if (panel) { panel.remove(); panel = null; btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onOutside, true); } }
  const onKey = (e) => { if (e.key === 'Escape') { close(); btn.focus(); } };
  const onOutside = (e) => { if (panel && !panel.contains(e.target) && !btn.contains(e.target)) close(); };

  async function open() {
    if (panel) return close();
    panel = h('div', { class: 'notify-panel', role: 'dialog', 'aria-label': 'Notifications' });
    document.body.append(panel);
    btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onOutside, true);
    await showList();
  }

  async function showList() {
    let data;
    try { data = await get('/me/notifications'); } catch (ex) { return panel && mount(panel, h('p', { class: 'notify-empty' }, ex.message)); }
    if (!panel) return;
    setUnread(data.unread);
    const go = async (n) => {
      if (!n.read) { post('/me/notifications/read', { ids: [n.id] }).catch(() => {}); }
      close();
      if (n.url) { const u = new URL(n.url, location.origin); if (u.origin === location.origin) { if (u.pathname === location.pathname) { location.href = u.href; if (u.hash) location.reload(); } else location.href = u.href; } }
      else poll();
    };
    mount(panel,
      h('header', {}, h('h3', {}, 'Notifications'), h('div', { class: 'row' },
        data.unread > 0 && h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { await post('/me/notifications/read', { all: true }).catch(() => {}); showList(); } }, 'Mark all read'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: showPrefs }, 'Settings'))),
      data.notifications.length
        ? h('ul', { class: 'notify-list' }, data.notifications.map((n) => h('li', {}, h('button', { class: 'notify-item' + (n.read ? '' : ' unread'), type: 'button', onclick: () => go(n) }, h('strong', {}, n.title), n.body && h('span', {}, n.body), h('time', {}, ago(n.at))), n.kind === 'event.message' && n.event_id && h('button', { class: 'btn ghost small notify-mute', type: 'button', onclick: async (e) => { const b = e.currentTarget; const want = !n.muted; try { await post(`/events/${n.event_id}/messages/mute`, { muted: want }); data.notifications.forEach((x) => { if (x.event_id === n.event_id) x.muted = want; }); b.textContent = want ? 'Messages muted. Undo' : 'Mute messages from this event'; n.muted = want; toast(want ? 'Muted. You will not get more messages from this event.' : 'Unmuted'); } catch (ex) { toast(ex.message); } } }, n.muted ? 'Messages muted. Undo' : 'Mute messages from this event'))))
        : h('p', { class: 'notify-empty' }, 'Nothing yet. Check-ins, pass changes, ticket news and office alerts show up here.'));
  }

  async function showPrefs() {
    let p, sub = null;
    try { p = await get('/me/notifications/prefs'); sub = await currentSub(); } catch (ex) { return toast(ex.message); }
    if (!panel) return;
    const toggle = (topic, field, value) => h('input', { type: 'checkbox', checked: value, 'aria-label': `${topic.label}: ${field === 'in_app' ? 'show in my notifications' : 'send to this ' + (native() ? 'phone' : 'browser')}`, onchange: async (e) => {
      try { await put('/me/notifications/prefs', { topic: topic.topic, [field]: e.target.checked }); } catch (ex) { e.target.checked = !e.target.checked; toast(ex.message); }
    } });
    const status = h('p', { class: 'hint', role: 'status', style: 'margin-top:8px' });
    const pushRow = native()
      ? (p.native_push_available && window.TapInNative && window.TapInNative.enablePush
        ? (() => {
          const b = h('button', { class: 'btn primary small', type: 'button', style: 'margin-top:12px', hidden: true }, 'Turn on phone notifications');
          const note = h('p', { class: 'hint', style: 'margin-top:6px' }, 'Checking…');
          window.TapInNative.pushState().then((st) => {
            if (st === 'granted') note.textContent = 'This phone will be told when something new arrives. Turn them off for a topic in the table above, or in the phone\'s settings.';
            else if (st === 'denied') note.textContent = 'Notifications are blocked for this app. Allow them in the phone\'s settings for Tap In, then come back.';
            else if (st === 'prompt' || st === 'prompt-with-rationale') { b.hidden = false; note.textContent = 'You will be asked for permission.'; }
            else note.textContent = 'Phone notifications are not available in this version of the app.';
          });
          b.onclick = async () => { b.disabled = true; const ok = await window.TapInNative.enablePush(); if (ok) showPrefs(); else { status.textContent = 'Notifications were not allowed.'; b.disabled = false; } };
          return h('div', {}, b, note);
        })()
        : h('p', { class: 'hint', style: 'margin-top:12px' }, 'Phone notifications are not switched on yet. New items appear here.'))
      : !pushSupported() || !p.push_available
        ? h('p', { class: 'hint', style: 'margin-top:12px' }, p.push_available === false ? 'Browser notifications are not switched on for this site yet.' : 'This browser cannot show notifications while the site is closed.')
        : (() => {
          const on = !!sub && Notification.permission === 'granted';
          const b = h('button', { class: 'btn ' + (on ? 'ghost' : 'primary') + ' small', type: 'button', style: 'margin-top:12px' }, on ? 'Turn off browser notifications' : 'Turn on browser notifications');
          b.onclick = async () => {
            b.disabled = true;
            try { if (on) await turnOffPush(); else await turnOnPush(); showPrefs(); } catch (ex) { status.textContent = ex.message; b.disabled = false; }
          };
          return h('div', {}, b, h('p', { class: 'hint', style: 'margin-top:6px' }, on ? 'This browser will be told when something new arrives. The message itself is fetched from Tap In, not sent through the browser maker.' : 'You will be asked for permission. This applies to this browser only.'));
        })();
    mount(panel,
      h('header', {}, h('h3', {}, 'Notification settings'), h('button', { class: 'btn ghost small', type: 'button', onclick: showList }, 'Back')),
      h('div', { class: 'notify-prefs' },
        h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Topic'), h('th', {}, 'Show'), h('th', {}, native() ? 'Phone' : 'Browser'))),
          h('tbody', {}, p.topics.map((t) => h('tr', {}, h('td', {}, t.label), h('td', {}, toggle(t, 'in_app', t.in_app)), h('td', {}, toggle(t, 'push', t.push)))))),
        pushRow, status));
  }

  btn.onclick = open;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  window.addEventListener('focus', poll);
  timer = setInterval(poll, POLL_MS);
  poll();
  return btn;
}

// Two small cards that help a phone get the most out of Tap In Residence: install it, and turn on notifications so a visitor's arrival
// reaches a closed app. Both only appear when they can help.
import { h, mount, toast } from '/js/dom.js';
import { get } from '/js/api.js';

const native = () => document.documentElement.classList.contains('is-native');
const KEY = 'res-prompt-dismissed';
const dismissed = (k) => { try { return Number(localStorage.getItem(KEY + ':' + k) || 0) > Date.now(); } catch { return false; } };
const dismiss = (k) => { try { localStorage.setItem(KEY + ':' + k, String(Date.now() + 7 * 86400 * 1000)); } catch { /* fine */ } };

// "Install on this phone": a button where the browser offers it, plain steps where it does not (iPhone, other browsers).
export function installCard({ compact = false } = {}) {
  if (native() || !window.TapInstall) return null;
  const T = window.TapInstall;
  if (compact && T.standalone()) return null;   // already installed: nothing to suggest on the home screen
  const body = h('div', {});
  const draw = () => {
    if (T.standalone()) return mount(body, h('p', { class: 'muted' }, 'Tap In Residence is installed on this device.'));
    if (T.canPrompt()) return mount(body, h('p', { class: 'muted' }, 'Add it to your home screen. It opens full screen like any other app, with no browser bars.'), h('button', { class: 'btn primary', type: 'button', style: 'margin-top:10px', onclick: async () => { if (await T.prompt()) toast('Installed'); } }, 'Install Tap In Residence'));
    mount(body, h('p', { class: 'muted' }, T.ios
      ? 'On iPhone: tap the Share button in Safari, then Add to Home Screen. Installing is also what lets iPhone send you notifications.'
      : 'Open your browser menu and choose Install app or Add to Home screen.'));
  };
  draw();
  window.addEventListener('tapin:install', draw);
  return h('div', { class: 'card pad' }, h('h3', {}, compact ? 'Install the app' : 'Install on this phone'), body);
}

// "Get told when a visitor arrives": asks the browser for permission and subscribes this device. Hidden once it is on, or when this
// browser cannot do it (it then says why, and what to do).
export async function notifyCard() {
  if (dismissed('notify')) return null;
  if (native()) return nativeNotifyCard();
  let n;
  try { n = await import('/js/notify.js'); } catch { return null; }
  const T = window.TapInstall;
  const card = (title, ...kids) => h('div', { class: 'card pad prompt' }, h('h3', {}, title), ...kids,
    h('button', { class: 'btn ghost small', type: 'button', style: 'margin-top:10px', onclick: (e) => { dismiss('notify'); e.target.closest('.prompt').remove(); } }, 'Not now'));
  if (!n.pushSupported()) {
    // iPhones only allow notifications for an app that is on the home screen.
    if (T && T.ios && !T.standalone()) return card('Get told when visitors arrive', h('p', { class: 'muted' }, 'On iPhone, add Tap In Residence to your home screen first (Share, then Add to Home Screen), open it from there, and turn notifications on.'));
    return null;
  }
  let prefs;
  try { prefs = await get('/me/notifications/prefs'); } catch { return null; }
  if (!prefs.push_available) return null;
  const sub = await n.currentSub().catch(() => null);
  if (sub && Notification.permission === 'granted') return null;
  if (Notification.permission === 'denied') return card('Notifications are blocked', h('p', { class: 'muted' }, 'This browser is blocking notifications for Tap In. Allow them in the browser or phone settings for this site, then come back.'));
  const note = h('p', { class: 'hint', role: 'status' });
  return card('Get told when visitors arrive',
    h('p', { class: 'muted' }, 'Turn on notifications and this phone will buzz when your visitor reaches the gate, even when the app is closed.'),
    h('button', { class: 'btn primary', type: 'button', style: 'margin-top:10px', onclick: async (e) => {
      e.target.disabled = true; note.textContent = '';
      try { await n.turnOnPush(); e.target.closest('.prompt').remove(); toast('Notifications are on'); } catch (ex) { note.textContent = ex.message; e.target.disabled = false; }
    } }, 'Turn on notifications'), note);
}

// Inside the phone app: ask Android (or iPhone) for permission to notify, once, and only when the server can send phone notifications.
async function nativeNotifyCard() {
  const N = window.TapInNative;
  if (!N || !N.pushState || !N.enablePush) return null;
  let prefs;
  try { prefs = await get('/me/notifications/prefs'); } catch { return null; }
  if (!prefs.native_push_available) return null;
  const st = await N.pushState();
  const card = (title, ...kids) => h('div', { class: 'card pad prompt' }, h('h3', {}, title), ...kids);
  if (st === 'denied') return card('Notifications are blocked', h('p', { class: 'muted' }, 'Allow notifications for Tap In Residence in the phone\'s settings to be told when a visitor reaches the gate.'));
  if (st !== 'prompt' && st !== 'prompt-with-rationale') return null;
  const note = h('p', { class: 'hint', role: 'status' });
  return card('Get told when visitors arrive',
    h('p', { class: 'muted' }, 'Turn on notifications and this phone will buzz when your visitor reaches the gate, or when the gate needs you to approve someone, even when the app is closed.'),
    h('button', { class: 'btn primary', type: 'button', style: 'margin-top:10px', onclick: async (e) => {
      e.target.disabled = true;
      if (await N.enablePush()) { e.target.closest('.prompt').remove(); toast('Notifications are on'); } else { note.textContent = 'Notifications were not allowed.'; e.target.disabled = false; }
    } }, 'Turn on notifications'), note,
    h('button', { class: 'btn ghost small', type: 'button', style: 'margin-top:10px', onclick: (e) => { dismiss('notify'); e.target.closest('.prompt').remove(); } }, 'Not now'));
}

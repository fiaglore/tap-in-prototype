// The shell shared by the three sides of Tap In Residence (Resident, Security, Manager): sign-in, reusing an account that is already
// signed in on another side, the view tabs, and the Account view. Each side's own file supplies its views.
//
// Resident is the "app" sign-in and Security and Manager share the "console" sign-in (see src/lib/session.js), so a person who is both a
// resident and a manager does not sign in twice: the account already signed in on the other side is reused, with a strip that says so.
import { h, mount } from '/js/dom.js';
import { api, get, post } from '/js/api.js';
import { signInFlow } from '/js/auth-ui.js';
import { installCard } from '/residence/prompts.js';

const root = document.getElementById('root');
export const SIDES = {
  resident: { label: 'Resident', href: '/resident/', area: 'app', blurb: 'Invite visitors and approve at the gate' },
  security: { label: 'Security', href: '/security/', area: 'console', blurb: 'The gate screen' },
  manager: { label: 'Manager', href: '/manager/', area: 'console', blurb: 'Run your estate' }
};
const optedOut = () => { try { return sessionStorage.getItem('tapin-no-autolink') === '1'; } catch { return false; } };
const optOut = () => { try { sessionStorage.setItem('tapin-no-autolink', '1'); } catch { /* fine */ } };
const optIn = () => { try { sessionStorage.removeItem('tapin-no-autolink'); } catch { /* fine */ } };
const who = (u) => (u && (u.identifier || u.email || u.phone)) || '';

async function meOnThisSide() {
  try { return await get('/residence/me'); } catch (ex) { if (ex.status === 401) return null; throw ex; }
}

// Someone signed in on the other side of this device is the same person: reuse that account, no email link.
async function reuseOtherSide(side) {
  if (optedOut()) return null;
  const other = SIDES[side].area === 'app' ? 'console' : 'app';
  try {
    await get('/residence/me', { 'X-Tap-In-Area': other });
    await post(SIDES[side].area === 'app' ? '/auth/app/link' : '/auth/console/link');
    return await meOnThisSide();
  } catch { return null; }
}

export async function startSide({ side, title, tabs, defaultTab, build }) {
  const cfg = SIDES[side];
  document.title = `${cfg.label} · Tap In Residence`;
  let me;
  try {
    me = await meOnThisSide();
    if (!me) {
      const linked = await reuseOtherSide(side);
      if (linked) {
        me = linked;
        const other = cfg.area === 'app' ? 'Security or Manager' : 'Resident';
        import('/js/linkbar.js').then((m) => m.showLinkBar({ who: who(me.user), side: cfg.label, other, onChange: async () => { await stopPhonePush(); await post('/auth/logout').catch(() => {}); optOut(); showSignIn(); } })).catch(() => {});
      }
    }
  } catch (ex) {
    return mount(root, h('div', { class: 'card pad' }, h('p', { class: 'error' }, ex.message), h('button', { class: 'btn primary', type: 'button', onclick: () => location.reload() }, 'Try again')));
  }
  if (!me) return showSignIn();
  show(me);

  function showSignIn() {
    const box = h('div', { class: 'card pad narrow' });
    mount(root, h('p', { class: 'eyebrow' }, 'Tap In Residence · ' + cfg.label), box,
      h('p', { class: 'hint', style: 'margin-top:14px' }, h('a', { href: '/residence/start/' }, '← Choose a different side')));
    signInFlow(box, { title: cfg.label + ' sign in', lede: cfg.area === 'app' ? 'Sign in with the phone number or email your estate manager has on file for you.' : 'Sign in with the phone number or email your estate has on file for you.', nameHint: 'Your estate manager and the gate staff use your name to know who you are.', onDone: async () => { optIn(); location.reload(); } });
  }

  function show(me) {
    const ctx = { me, side, cfg, root, refreshMe: async () => { ctx.me = (await meOnThisSide()) || ctx.me; return ctx.me; }, go: (id) => { location.hash = '#' + id; } };
    // The bell shows arrivals (residents) and alerts (managers).
    const slot = document.getElementById('bell-slot');
    if (slot) import('/js/notify.js').then((m) => m.mountBell(slot)).catch(() => {});
    const ids = tabs.map((t) => t.id).concat('me');
    const nav = h('nav', { class: 'res-tabs', 'aria-label': 'Sections' });
    const body = h('div', { class: 'stack' });
    // A greeting row, like a banking app: who you are, and which side of Tap In Residence this is.
    const first = String(me.user.name || '').trim().split(/\s+/)[0];
    const initials = (String(me.user.name || '').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2) || who(me.user).slice(0, 1) || '?').toUpperCase();
    const head = h('div', { class: 'res-greet' }, h('span', { class: 'res-av', 'aria-hidden': 'true' }, initials),
      h('div', {}, h('b', { class: 'res-hi' }, first ? 'Hi, ' + first + '.' : 'Hi there.'), h('small', {}, 'Tap In Residence · ' + title)));
    mount(root, head, nav, body);
    let seq = 0;
    async function route() {
      const id = ids.includes(location.hash.slice(1)) ? location.hash.slice(1) : defaultTab;
      const mine = ++seq;
      mount(nav, tabs.concat({ id: 'me', label: 'Account' }).map((t) => h('a', { href: '#' + t.id, 'aria-current': t.id === id ? 'page' : null }, t.label)));
      window.dispatchEvent(new CustomEvent('tapin:tab', { detail: { area: id } }));
      mount(body, h('p', { class: 'muted' }, 'Loading…'));
      try {
        const view = id === 'me' ? accountView(ctx) : await build(ctx, id);
        if (mine === seq) mount(body, view);
      } catch (ex) {
        if (mine !== seq) return;
        if (ex.status === 401) return location.reload();
        mount(body, h('div', { class: 'card pad' }, h('p', { class: 'error', role: 'alert' }, ex.message), h('button', { class: 'btn ghost', type: 'button', onclick: route }, 'Try again')));
      }
    }
    window.addEventListener('hashchange', route);
    ctx.rerender = route;
    route();
  }
}

// What to show when this person has no place on this side: say why, and offer the sides they do have.
export function noAccess(ctx, text) {
  const { me, side } = ctx;
  const others = Object.keys(SIDES).filter((s) => s !== side && me.sides[s]);
  return h('div', { class: 'card pad' },
    h('h2', {}, 'No ' + SIDES[side].label.toLowerCase() + ' access yet'),
    h('p', { class: 'muted', style: 'margin-top:6px' }, text),
    h('p', { class: 'hint', style: 'margin-top:8px' }, 'You are signed in as ' + who(me.user) + '. If your estate has you under a different phone number or email, use that one.'),
    h('div', { class: 'row', style: 'margin-top:14px;gap:10px;flex-wrap:wrap' },
      others.map((s) => h('a', { class: 'btn primary', href: SIDES[s].href }, 'Open ' + SIDES[s].label)),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => signOut(true) }, 'Use a different email')));
}

// This phone must stop ringing for the person who is leaving (the phone app only).
const stopPhonePush = () => (window.TapInNative && window.TapInNative.disablePush ? window.TapInNative.disablePush().catch(() => {}) : Promise.resolve());

async function signOut() {
  await stopPhonePush();
  await post('/auth/logout').catch(() => {});
  optOut();
  location.reload();
}

function accountView(ctx) {
  const { me, side } = ctx;
  const others = Object.keys(SIDES).filter((s) => s !== side && (me.sides[s] || s === 'manager'));
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  const del = h('input', { class: 'input', type: 'text', placeholder: 'Type DELETE', 'aria-label': 'Type DELETE to confirm', autocomplete: 'off' });
  return h('div', { class: 'stack' },
    h('div', { class: 'card pad who-card' }, h('div', {}, h('h2', {}, me.user.name || 'You'), h('p', { class: 'muted' }, who(me.user)))),
    others.length > 0 && h('div', { class: 'card pad' }, h('h3', {}, 'Other sides'), h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap;margin-top:10px' }, others.map((s) => h('a', { class: 'btn ghost', href: SIDES[s].href }, SIDES[s].label)),
      h('a', { class: 'btn ghost', href: '/residence/start/' }, 'Choose a side'))),
    installCard(),
    h('div', { class: 'card pad' }, h('button', { class: 'btn ghost', type: 'button', onclick: signOut }, 'Sign out')),
    h('details', { class: 'card pad' }, h('summary', {}, 'Delete my account'),
      h('p', { class: 'muted', style: 'margin-top:8px' }, 'This removes your name and contact details from Tap In, ends your place in any estate and signs you out everywhere. It cannot be undone. If you set up an estate, ask us to hand it over first.'),
      h('div', { class: 'searchbar' }, del, h('button', { class: 'btn ghost', type: 'button', onclick: async (e) => {
        err.hidden = true; e.target.disabled = true;
        try { await api('DELETE', '/me', { confirm: del.value.trim() }); optOut(); location.reload(); } catch (ex) { err.textContent = ex.message; err.hidden = false; e.target.disabled = false; }
      } }, 'Delete')), err));
}

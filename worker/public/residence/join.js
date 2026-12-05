// Register as a resident from the link your estate manager sent (on WhatsApp, say). You sign in, choose your house, and the manager
// approves you. The link on its own gives no access: it only lets you ask.
import { h, mount } from '/js/dom.js';
import { get, post } from '/js/api.js';
import { signInFlow } from '/js/auth-ui.js';

const root = document.getElementById('root');
const KEY = 'res-join';
const SHAPE = /^[0-9A-Za-z]{22}(~[0-9A-Za-z]{10})?$/;
const ROLES = [['owner', 'I own this house'], ['tenant', 'I rent it'], ['member', 'I live here with family']];

// The link's code is in the address after the #, which stays on the person's device. It is also kept here, because signing in by an
// emailed link comes back to this page without it.
let raw = decodeURIComponent(location.hash.slice(1));
if (!SHAPE.test(raw)) { try { raw = localStorage.getItem(KEY) || ''; } catch { raw = ''; } }
const [token, presetUnit] = SHAPE.test(raw) ? raw.split('~') : ['', ''];
if (token) { try { localStorage.setItem(KEY, raw); } catch { /* fine */ } }

const bad = (msg) => mount(root, h('div', { class: 'card pad narrow' }, h('h2', {}, 'This link is not working'), h('p', { class: 'muted', style: 'margin-top:6px' }, msg || 'Ask your estate manager to send you a new one.'),
  h('p', { class: 'hint', style: 'margin-top:12px' }, h('a', { href: '/residence/start/' }, 'Already registered? Open Tap In Residence'))));

async function main() {
  if (!token) return bad('The address is incomplete. Open the link your estate manager sent you.');
  let info;
  try { info = (await post('/residence/join/info', { token })).estate; } catch (ex) { return bad(ex.status === 404 ? null : ex.message); }
  document.title = `Join ${info.name} · Tap In Residence`;
  let me = null;
  try { me = await get('/residence/me'); } catch (ex) { if (ex.status !== 401) return bad(ex.message); }
  if (!me) return signIn(info);
  return form(info, me);
}

function intro(info, ...kids) {
  return h('div', { class: 'stack' }, h('div', { class: 'card pad' }, h('p', { class: 'eyebrow' }, 'Tap In Residence'), h('h1', { style: 'font-size:clamp(26px,6vw,36px)' }, `Join ${info.name}`), info.city && h('p', { class: 'muted' }, info.city),
    h('p', { class: 'muted', style: 'margin-top:8px' }, 'Register as a resident so you can invite visitors with a one-word pass. Your estate manager checks and approves every request.')), ...kids);
}

function signIn(info) {
  const box = h('div', { class: 'card pad' });
  mount(root, intro(info, box));
  signInFlow(box, { title: 'Sign in to continue', lede: 'Use the phone number or email you want your estate to know you by.', nameHint: 'Your estate manager sees your name when you ask to join.', onDone: () => location.reload() });
}

async function form(info, me) {
  const here = me.resident.filter((r) => r.estate.name === info.name);
  const waiting = (me.requests || []).filter((r) => r.estate === info.name && r.status === 'pending');
  if (waiting.length) return done(info, waiting[0].house, true);
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  let unit = null, role = 'owner';
  const q = h('input', { class: 'input', id: 'jn-house', placeholder: 'Your house number or name', autocomplete: 'off', 'aria-label': 'Your house' });
  const list = h('div', { class: 'house-list', role: 'listbox', 'aria-label': 'Matching houses' });
  const roles = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Your place in the house' });
  const submit = h('button', { class: 'btn primary', type: 'submit', disabled: true }, 'Ask to join');
  const paintRoles = () => mount(roles, ROLES.map(([id, label]) => h('button', { type: 'button', class: 'segbtn', role: 'radio', 'aria-checked': String(role === id), onclick: () => { role = id; paintRoles(); } }, label)));
  const pick = (x) => { unit = x; q.value = x.label; submit.disabled = false; mount(list); };
  let timer = 0;
  const search = async () => {
    unit = null; submit.disabled = true;
    const text = q.value.trim();
    if (!text) return mount(list);
    try {
      const { houses } = await post('/residence/join/houses', { token, q: text });
      const exact = houses.find((x) => x.label.toLowerCase() === text.toLowerCase());
      if (exact) unit = exact; submit.disabled = !unit;
      mount(list, houses.length ? houses.map((x) => h('button', { type: 'button', class: 'chip pick', role: 'option', 'aria-pressed': String(unit && unit.id === x.id), onclick: () => pick(x) }, x.label)) : h('p', { class: 'hint' }, 'No house with that name. Check it, or ask your manager.'));
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  };
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 200); });
  paintRoles();
  mount(root, intro(info,
    here.length > 0 && h('div', { class: 'card pad' }, h('p', {}, `You are already registered at ${here.map((r) => r.unit.label).join(', ')}.`), h('a', { class: 'btn primary', style: 'margin-top:10px', href: '/resident/' }, 'Open Resident')),
    h('form', { class: 'card pad stack', onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true; submit.disabled = true;
      try { await post('/residence/join/request', { token, unit_id: unit.id, role }); done(info, unit.label, false); } catch (ex) { err.textContent = ex.message; err.hidden = false; submit.disabled = !unit; }
    } },
    h('p', { class: 'hint' }, `Signed in as ${me.user.name || me.user.identifier}.`),
    h('div', { class: 'field' }, h('label', { for: 'jn-house' }, 'Which house?'), q, list),
    h('div', { class: 'field' }, h('label', {}, 'You are'), roles), err, h('div', {}, submit))));
  if (presetUnit) {
    try { const { houses } = await post('/residence/join/houses', { token, unit_id: presetUnit }); if (houses[0]) pick(houses[0]); } catch { /* they can type it */ }
  }
}

function done(info, house, again) {
  try { localStorage.removeItem(KEY); } catch { /* fine */ }
  mount(root, intro(info, h('div', { class: 'card pad done' }, h('p', { class: 'eyebrow' }, again ? 'Already asked' : 'Request sent'), h('h2', {}, house),
    h('p', { class: 'muted', style: 'margin-top:6px' }, 'Your estate manager has been told. You will see a notice here as soon as you are approved, and Resident will open with your house.'),
    h('a', { class: 'btn primary', style: 'margin-top:12px', href: '/resident/' }, 'Go to Resident'))));
}

main();

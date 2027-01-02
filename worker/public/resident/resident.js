// Resident side: your home, your visitors and the word for each, a form to invite someone new, and your regulars.
// The visitor gets only a word. The server never shows that word to security or the manager; this page is the only place it appears.
import { h, mount, toast, copy, when } from '/js/dom.js';
import { get, post, patch, del } from '/js/api.js';
import { noAccess, startSide } from '/residence/side.js';
import { installCard, notifyCard } from '/residence/prompts.js';
import { noticesView } from '/residence/notices.js';
import { chatPanel } from '/residence/chat.js';
import { finHero } from '/residence/fin.js';
import { parcelCard } from '/residence/parcels.js';
import { naira, day, dayTime, clock, segments } from '/residence/services.js';
import { CATEGORIES, reportCard } from '/residence/reports.js';

const TYPES = [['guest', 'Guest'], ['delivery', 'Delivery'], ['contractor', 'Contractor']];
const MODES = [['single', 'One entry', 'Works once, then stops.'], ['reentry', 'In and out', 'Works as many times as needed during the visit.'], ['standing', 'Standing access', 'No end time. Cancel it when you want it to stop.']];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const typeLabel = (t) => (TYPES.find((x) => x[0] === t) || [, t])[1];
const modeLabel = (m) => (MODES.find((x) => x[0] === m) || [, m])[1];
const hhmm = (sec) => new Date(sec * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const err = () => h('div', { class: 'error', role: 'alert', hidden: true });
const show = (box, ex) => { box.textContent = ex.message || 'Something went wrong.'; box.hidden = false; };
const localInput = (sec) => { const d = new Date(sec * 1000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const fromLocal = (v) => Math.floor(new Date(v).getTime() / 1000);

// What the resident sends the visitor. Words travel by message; there is no link and no code.
function inviteText(v, place) {
  const where = place ? `${place.estate.name}, ${place.unit.label}` : v.house;
  const until = v.valid_until ? ` It works until ${when(v.valid_until)}.` : '';
  return `Hello${v.name ? ' ' + v.name : ''}. When you reach the gate of ${where}, tell security you are visiting ${v.house} and say the word "${v.word}".${until}`;
}

function visitCard(v, place, reload) {
  const live = v.status === 'active';
  const state = live ? (v.valid_from > Date.now() / 1000 ? 'Upcoming' : 'Active') : v.status === 'used' ? 'Used' : v.status === 'cancelled' ? 'Cancelled' : 'Ended';
  return h('div', { class: 'card pad visit' + (live ? '' : ' over') },
    h('div', { class: 'row', style: 'justify-content:space-between;gap:8px;align-items:flex-start' },
      h('div', {}, h('b', {}, v.name || typeLabel(v.type)), h('div', { class: 'muted small' }, `${typeLabel(v.type)} · ${v.headcount} ${v.headcount === 1 ? 'person' : 'people'} · ${modeLabel(v.entry_mode)}`)),
      h('span', { class: 'chip ' + (live ? 'ok' : '') }, state)),
    live && v.word && h('button', { class: 'word', type: 'button', 'aria-label': 'Copy the word ' + v.word, onclick: () => copy(v.word, 'Word copied') }, v.word),
    h('p', { class: 'muted small' }, (v.valid_until ? `${when(v.valid_from)} to ${when(v.valid_until)}` : `From ${when(v.valid_from)}, no end`) + (v.company ? ` · ${v.company}` : '') + (v.plate ? ` · ${v.plate}` : '')),
    v.entries > 0 && h('p', { class: 'arrived' }, `Arrived ${hhmm(v.last_entry)}${v.entries > 1 ? ` (${v.entries} entries)` : ''}`),
    live && h('div', { class: 'row', style: 'gap:8px;margin-top:8px;flex-wrap:wrap' },
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => copy(inviteText(v, place), 'Message copied') }, 'Copy message for your visitor'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: async (e) => {
        if (!confirm('Cancel this visit? The word stops working at once.')) return;
        e.target.disabled = true;
        try { await post(`/residence/visits/${v.id}/cancel`, {}); reload(); } catch (ex) { toast(ex.message); e.target.disabled = false; }
      } }, 'Cancel visit')));
}

// Someone at the gate that the gate cannot decide on: the first resident to answer decides.
function requestCard(q, reload) {
  const box = err();
  const answer = (verb) => async (e) => {
    const row = e.target.closest('.card'); row.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try { await post(`/residence/requests/${q.id}/${verb}`, {}); toast(verb === 'approve' ? 'Approved. The gate has been told.' : 'Denied. The gate has been told.'); reload(); }
    catch (ex) { show(box, ex); row.querySelectorAll('button').forEach((b) => { b.disabled = false; }); if (ex.status === 409 || ex.status === 404) setTimeout(reload, 1500); }
  };
  return h('div', { class: 'card pad request', role: 'alertdialog', 'aria-label': 'Someone is at the gate' },
    h('p', { class: 'eyebrow' }, 'At the gate · ' + q.house), h('h3', {}, q.text),
    q.visitor && h('p', { class: 'muted' }, `Your visitor: ${q.visitor}`),
    q.note && h('p', {}, h('b', {}, 'The gate says: '), q.note),
    h('p', { class: 'hint' }, 'Only approve someone you know. You have a few minutes to answer.'),
    box, h('div', { class: 'row', style: 'gap:8px' }, h('button', { class: 'btn primary grow', type: 'button', onclick: answer('approve') }, 'Approve'), h('button', { class: 'btn ghost grow', type: 'button', onclick: answer('deny') }, 'Deny')));
}

// Small line icons for the home screen's cards.
const ICONS = { plus: 'M12 5v14M5 12h14', chat: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5', shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', home: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6', door: 'M6 20V4h12v16M6 20h12M14 12h.01', eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z' };
function icon(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); if (cls) s.setAttribute('class', cls);
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONS[name]); s.appendChild(p); return s;
}
const TIP_KEY = 'tapin.res.tip.private';
const tipSeen = () => { try { return localStorage.getItem(TIP_KEY) === '1'; } catch { return false; } };
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() / 1000; };

// The top of the home screen: where you live, the big number (visits that are on), and the latest arrival.
function heroBlock(resident, visits) {
  const now = Date.now() / 1000, today = startOfToday();
  const live = visits.filter((v) => v.status === 'active');
  const arrived = visits.filter((v) => v.entries > 0 && v.last_entry >= today).length;
  const upcoming = live.filter((v) => v.valid_from > now).length;
  const latest = visits.filter((v) => v.entries > 0).sort((a, b) => b.last_entry - a.last_entry)[0];
  const r = resident[0];
  return h('div', { class: 'fin-stack' },
    h('div', { class: 'fin-strip' },
      h('div', { class: 'fin-strip-top' }, h('span', { class: 'fin-strip-name' }, h('i', {}, icon('home')), r.estate.name + (r.estate.city ? ' · ' + r.estate.city : '')), h('span', { class: 'fin-strip-role' }, r.unit.label + ' · ' + r.role)),
      h('div', { class: 'fin-hero' },
        h('div', { class: 'fin-hero-top' }, h('span', { class: 'fin-hero-label' }, 'Active visits'), h('a', { class: 'fin-hero-btn', href: '#new' }, 'New visit')),
        h('div', { class: 'fin-hero-num' }, String(live.length)),
        h('div', { class: 'fin-hero-sub' }, `${arrived} arrived today · ${upcoming} upcoming`))),
    resident.length > 1 && h('p', { class: 'fin-also' }, 'Also: ' + resident.slice(1).map((x) => `${x.unit.label}, ${x.estate.name}`).join(' · ')),
    latest && h('div', { class: 'fin-row' },
      h('div', { class: 'fin-row-top' }, h('b', {}, latest.name || typeLabel(latest.type)), h('span', {}, 'Arrived ' + hhmm(latest.last_entry))),
      h('p', {}, `${typeLabel(latest.type)} · ${latest.headcount} ${latest.headcount === 1 ? 'person' : 'people'}${latest.entries > 1 ? ` · ${latest.entries} entries` : ''} · ${latest.house}`)));
}
// The tip, banner and two big shortcuts under it.
function shortcuts() {
  const tip = h('div', { class: 'fin-tip' }, h('i', {}, icon('shield')),
    h('p', {}, 'Only you see your visitors and their words. Security checks a word at the gate but is never shown it, and neither is your manager.'),
    h('button', { type: 'button', 'aria-label': 'Dismiss', onclick: () => { try { localStorage.setItem(TIP_KEY, '1'); } catch { /* fine */ } tip.remove(); } }, '✕'));
  return h('div', { class: 'fin-stack' },
    !tipSeen() && tip,
    h('div', { class: 'fin-banner' }, h('div', { class: 'fin-banner-art', 'aria-hidden': 'true' }, icon('door')), h('h3', {}, 'Let your visitors in without a call'), h('a', { class: 'fin-pill', href: '#new' }, 'Create a visit')),
    h('div', { class: 'fin-tiles' },
      h('a', { class: 'fin-tile', href: '#new' }, h('i', {}, icon('plus')), h('b', {}, 'New visit'), h('span', {}, 'Invite someone in seconds.')),
      h('a', { class: 'fin-tile', href: '#security' }, h('i', {}, icon('chat')), h('b', {}, 'Security chat'), h('span', {}, 'Message the gate directly.'))));
}

async function homeView(ctx) {
  const { resident } = ctx.me;
  if (!resident.length) {
    // Someone who registered from a link and is waiting for their manager to approve them.
    const waiting = (ctx.me.requests || []).filter((r) => r.status === 'pending');
    if (waiting.length) return h('div', { class: 'card pad' }, h('p', { class: 'eyebrow' }, 'Waiting for approval'), waiting.map((r) => h('h2', {}, `${r.house}, ${r.estate}`)),
      h('p', { class: 'muted', style: 'margin-top:6px' }, 'Your estate manager has been told. This page opens with your home as soon as they approve you. You will get a notice too.'));
    const declined = (ctx.me.requests || []).filter((r) => r.status === 'declined');
    return noAccess(ctx, (declined.length ? `Your request for ${declined[0].house} was not approved. Check with your estate manager. ` : '') + 'Your estate manager adds residents by phone number or email, or you can register from the link they send. Ask them to add the one you signed in with, and your home will appear here.');
  }
  const list = h('div', { class: 'stack' });
  const hero = h('div', { class: 'fin-stack' });
  const asks = h('div', { class: 'stack', 'aria-live': 'assertive' });
  const parcelNote = h('div');
  const chargeNote = h('div');
  get('/residence/parcels').then(({ waiting }) => { if (waiting) mount(parcelNote, h('a', { class: 'card pad parcel-banner', href: '#parcels' }, h('span', {}, h('b', {}, waiting + (waiting === 1 ? ' parcel is' : ' parcels are') + ' waiting at the gate'), h('br'), h('span', { class: 'hint' }, 'Tap to see them')), h('span', { class: 'chip warn' }, 'Parcels'))); }).catch(() => {});
  get('/residence/charges').then((c) => { if (c.owing) mount(chargeNote, h('a', { class: 'card pad parcel-banner', href: '#estate' }, h('span', {}, h('b', {}, 'You owe ' + naira(c.owed_kobo)), h('br'), h('span', { class: 'hint' }, c.overdue ? c.overdue + ' overdue. Tap to see.' : 'Service charges. Tap to see.')), h('span', { class: 'chip ' + (c.overdue ? 'bad' : 'warn') }, 'Estate'))); }).catch(() => {});
  let timer = 0;
  const drawAsks = async () => { try { const { requests } = await get('/residence/requests'); mount(asks, requests.map((q) => requestCard(q, drawAsks))); } catch { /* keep what is shown */ } };
  drawAsks();
  const draw = async () => {
    try {
      const { visits } = await get('/residence/visits');
      const place = (v) => resident.find((r) => r.unit.label === v.house) || resident[0];
      const live = visits.filter((v) => v.status === 'active'), past = visits.filter((v) => v.status !== 'active');
      mount(hero, heroBlock(resident, visits));
      mount(list,
        h('div', { class: 'fin-section' }, h('h3', {}, 'Your visitors'), past.length > 0 && h('span', {}, past.length + ' recent')),
        live.length ? live.map((v) => visitCard(v, place(v), draw)) : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'No visitors yet. Choose New visit to invite someone. They get a single word to say at the gate.')),
        past.length > 0 && h('h3', { style: 'margin-top:8px' }, 'Recent'),
        past.map((v) => visitCard(v, place(v), draw)));
    } catch (ex) { if (ex.status === 401) location.reload(); }
  };
  await draw();
  // Arrivals show up while the page is open (there is no phone push yet): look again every 15 seconds, only while it is on screen.
  timer = setInterval(() => { if (!list.isConnected) { clearInterval(timer); return; } if (!document.hidden) draw(); }, 15000);
  // Requests from the gate are time-limited, so they are looked for more often.
  const askTimer = setInterval(() => { if (!asks.isConnected) { clearInterval(askTimer); return; } if (!document.hidden) drawAsks(); }, 4000);
  const prompts = h('div', { class: 'stack' });
  notifyCard().then((c) => { if (c) prompts.append(c); });
  return h('div', { class: 'stack' },
    asks,
    chargeNote,
    parcelNote,
    hero,
    shortcuts(),
    prompts,
    list,
    h('div', { class: 'stack' }, installCard({ compact: true })));
}

async function newVisitView(ctx) {
  const { resident } = ctx.me;
  if (!resident.length) return noAccess(ctx, 'Your estate manager adds residents by phone number or email.');
  const box = err();
  const st = { type: 'guest', mode: 'single', word: null, own: false, unit: resident[0].unit.id };
  const unitSel = resident.length > 1 && h('select', { class: 'input', id: 'nv-house', 'aria-label': 'House', onchange: (e) => { st.unit = e.target.value; loadWords(); } }, resident.map((r) => h('option', { value: r.unit.id }, `${r.unit.label} · ${r.estate.name}`)));
  const name = h('input', { class: 'input', id: 'nv-name', maxlength: '60', placeholder: 'Name (optional)', 'aria-label': 'Visitor name' });
  const count = h('input', { class: 'input', id: 'nv-count', type: 'number', min: '1', max: '50', value: '1', inputmode: 'numeric', 'aria-label': 'How many people' });
  const eod = () => { const d = new Date(); d.setHours(23, 59, 0, 0); return Math.floor(d.getTime() / 1000); };
  const from = h('input', { class: 'input', id: 'nv-from', type: 'datetime-local', value: localInput(Math.floor(Date.now() / 1000)), 'aria-label': 'Starts' });
  const until = h('input', { class: 'input', id: 'nv-until', type: 'datetime-local', value: localInput(eod()), 'aria-label': 'Ends' });
  const untilField = h('div', { class: 'field' }, h('label', { for: 'nv-until' }, 'Ends'), until);
  const company = h('input', { class: 'input', id: 'nv-company', maxlength: '60', placeholder: 'Company', 'aria-label': 'Company' });
  const plate = h('input', { class: 'input', id: 'nv-plate', maxlength: '12', placeholder: 'Plate number (optional)', 'aria-label': 'Plate number', autocapitalize: 'characters' });
  const days = DAYS.map((d, i) => h('label', { class: 'chip pick' }, h('input', { type: 'checkbox', value: String(i), checked: i < 5 }), ' ' + d));
  const hf = h('input', { class: 'input', type: 'time', value: '08:00', 'aria-label': 'Works from' }), ht = h('input', { class: 'input', type: 'time', value: '17:00', 'aria-label': 'Works until' });
  const contractor = h('div', { class: 'stack', hidden: true }, h('p', { class: 'hint' }, 'Contractors only: the gate shows the company and plate so they can be matched to the vehicle.'), company, plate,
    h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, days), h('div', { class: 'row', style: 'gap:8px' }, hf, ht));
  const typeRow = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Type of visit' });
  const modeRow = h('div', { class: 'stack', role: 'radiogroup', 'aria-label': 'Entry' });
  const modeHint = h('p', { class: 'hint' });
  const wordRow = h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' });
  const ownInput = h('input', { class: 'input', id: 'nv-word', maxlength: '30', placeholder: 'Your own word, at least 6 letters', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'Your own word', hidden: true });
  let suggestions = [];

  const paint = () => {
    mount(typeRow, TYPES.map(([id, label]) => h('button', { type: 'button', class: 'segbtn', role: 'radio', 'aria-checked': String(st.type === id), onclick: () => { st.type = id; contractor.hidden = id !== 'contractor'; if (id === 'delivery' && st.mode === 'single') until.value = localInput(Math.floor(Date.now() / 1000) + 12 * 3600); paint(); } }, label)));
    mount(modeRow, MODES.map(([id, label]) => h('button', { type: 'button', class: 'modebtn', role: 'radio', 'aria-checked': String(st.mode === id), onclick: () => { st.mode = id; untilField.hidden = id === 'standing'; paint(); } }, h('b', {}, label), h('span', {}, ({ single: 'Works once, then stops.', reentry: 'In and out as often as needed during the visit.', standing: 'No end time. Cancel it when you want it to stop.' })[id]))));
    mount(wordRow, suggestions.map((w) => h('button', { type: 'button', class: 'chip pick word-chip', 'aria-pressed': String(!st.own && st.word === w), onclick: () => { st.own = false; st.word = w; ownInput.hidden = true; paint(); } }, w)),
      h('button', { type: 'button', class: 'btn ghost small', onclick: loadWords }, 'Other words'),
      h('button', { type: 'button', class: 'btn ghost small', 'aria-pressed': String(st.own), onclick: () => { st.own = !st.own; ownInput.hidden = !st.own; if (st.own) ownInput.focus(); paint(); } }, st.own ? 'Use a suggestion' : 'Choose my own'));
    modeHint.textContent = '';
  };
  async function loadWords() {
    try { suggestions = (await get('/residence/words/suggest?unit_id=' + st.unit)).words; st.word = suggestions[0] || null; st.own = false; ownInput.hidden = true; } catch (ex) { suggestions = []; }
    paint();
  }
  await loadWords();

  const done = (v) => {
    const place = resident.find((r) => r.unit.id === st.unit) || resident[0];
    mount(ctx.root.querySelector('.stack') || ctx.root, h('div', { class: 'card pad done' },
      h('p', { class: 'eyebrow' }, 'Visit created'), h('h2', {}, v.name || typeLabel(v.type)),
      h('p', { class: 'muted' }, 'Give your visitor this word. They say it at the gate.'),
      h('button', { class: 'word big', type: 'button', onclick: () => copy(v.word, 'Word copied') }, v.word),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:10px' },
        h('button', { class: 'btn primary', type: 'button', onclick: () => copy(inviteText(v, place), 'Message copied') }, 'Copy message for your visitor'),
        h('a', { class: 'btn ghost', href: '#home' }, 'Done'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => ctx.rerender() }, 'Another visit')),
      h('p', { class: 'hint', style: 'margin-top:10px' }, 'You can see this word again under Your visitors until the visit ends.')));
  };

  return h('form', { class: 'card pad stack', onsubmit: async (e) => {
    e.preventDefault(); box.hidden = true;
    const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
    const body = { unit_id: st.unit, type: st.type, name: name.value, headcount: Number(count.value), entry_mode: st.mode, from: fromLocal(from.value) };
    if (st.mode !== 'standing') body.until = fromLocal(until.value);
    if (st.own) body.word = ownInput.value; else if (st.word) body.word = st.word;
    if (st.type === 'contractor') Object.assign(body, { company: company.value, plate: plate.value, days: days.filter((l) => l.firstChild.checked).map((l) => Number(l.firstChild.value)), hours_from: hf.value, hours_to: ht.value });
    try { done((await post('/residence/visits', body)).visit); } catch (ex) { show(box, ex); btn.disabled = false; }
  } },
  h('h2', {}, 'Invite a visitor'),
  unitSel,
  h('div', { class: 'field' }, h('label', {}, 'Who is coming'), typeRow),
  h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, h('div', { class: 'field grow' }, h('label', { for: 'nv-name' }, 'Name'), name), h('div', { class: 'field', style: 'width:110px' }, h('label', { for: 'nv-count' }, 'People'), count)),
  contractor,
  h('div', { class: 'field' }, h('label', {}, 'Entry'), modeRow),
  h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, h('div', { class: 'field grow' }, h('label', { for: 'nv-from' }, 'Starts'), from), untilField),
  h('div', { class: 'field' }, h('label', {}, 'Their word'), wordRow, ownInput,
    h('p', { class: 'hint' }, 'The visitor says this word at the gate. Your own word needs at least 6 letters, cannot be a common word, and cannot already be in use at your house.')),
  box, h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Create visit')));
}

// ----- Regulars: people you let in again and again -----
const KINDS = [['family', 'Family'], ['help', 'House help'], ['driver', 'Driver'], ['delivery', 'Regular delivery'], ['other', 'Other']];
const kindLabel = (k) => (KINDS.find((x) => x[0] === k) || [, 'Regular'])[1];
const scheduleText = (s) => {
  const d = s.days.join(',');
  const days = s.days.length === 7 ? 'Every day' : d === '0,1,2,3,4' ? 'Mon to Fri' : d === '0,1,2,3,4,5' ? 'Mon to Sat' : d === '5,6' ? 'Weekends' : s.days.map((i) => DAYS[i]).join(', ');
  return s.from === '00:00' && s.to === '24:00' ? days + ', any time' : `${days}, ${s.from} to ${s.to}`;
};
function regularMessage(r, place) {
  const where = place ? `${place.estate.name}, ${r.house}` : r.house;
  return `Hello ${r.name}. When you reach the gate of ${where}, tell security you are visiting ${r.house} and say the word "${r.word}". It works ${scheduleText(r.schedule).replace(/^Every day, any time$/, 'any day, any time')}.`;
}

// One form for adding and for editing.
function regularForm({ initial, submitLabel, withWord, onSubmit, onCancel }) {
  const i = initial || { name: '', kind: 'help', headcount: 1, plate: '', schedule: { days: [0, 1, 2, 3, 4], from: '08:00', to: '17:00' } };
  const box = err();
  let kind = i.kind;
  const name = h('input', { class: 'input', maxlength: '60', required: true, value: i.name, placeholder: 'Name', 'aria-label': 'Name' });
  const count = h('input', { class: 'input', type: 'number', min: '1', max: '20', value: String(i.headcount), inputmode: 'numeric', 'aria-label': 'How many people usually come' });
  const plate = h('input', { class: 'input', maxlength: '12', value: i.plate || '', placeholder: 'Plate number (optional)', 'aria-label': 'Plate number', autocapitalize: 'characters' });
  const days = DAYS.map((d, n) => h('label', { class: 'chip pick' }, h('input', { type: 'checkbox', value: String(n), checked: i.schedule.days.includes(n) }), ' ' + d));
  const from = h('input', { class: 'input', type: 'time', value: i.schedule.from === '00:00' ? '00:00' : i.schedule.from, 'aria-label': 'From' });
  const to = h('input', { class: 'input', type: 'time', value: i.schedule.to === '24:00' ? '23:59' : i.schedule.to, 'aria-label': 'Until' });
  const own = withWord && h('input', { class: 'input', maxlength: '30', placeholder: 'Choose your own word (optional)', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'Their word' });
  const kinds = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Who they are' });
  const paint = () => mount(kinds, KINDS.map(([id, label]) => h('button', { type: 'button', class: 'segbtn', role: 'radio', 'aria-checked': String(kind === id), onclick: () => { kind = id; paint(); } }, label)));
  paint();
  return h('form', { class: 'card pad stack', onsubmit: async (e) => {
    e.preventDefault(); box.hidden = true;
    const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
    const body = { name: name.value, kind, headcount: Number(count.value), plate: plate.value, days: days.filter((l) => l.firstChild.checked).map((l) => Number(l.firstChild.value)), hours_from: from.value, hours_to: to.value === '23:59' && i.schedule.to === '24:00' ? '' : to.value };
    if (withWord && own.value.trim()) body.word = own.value;
    try { await onSubmit(body); } catch (ex) { show(box, ex); btn.disabled = false; }
  } },
  h('div', { class: 'field' }, h('label', {}, 'Name'), name),
  h('div', { class: 'field' }, h('label', {}, 'Who they are'), kinds),
  h('div', { class: 'row', style: 'gap:10px;flex-wrap:wrap' }, h('div', { class: 'field grow' }, h('label', {}, 'Plate'), plate), h('div', { class: 'field', style: 'width:110px' }, h('label', {}, 'People'), count)),
  h('div', { class: 'field' }, h('label', {}, 'Days they can come'), h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, days)),
  h('div', { class: 'row', style: 'gap:10px' }, h('div', { class: 'field grow' }, h('label', {}, 'From'), from), h('div', { class: 'field grow' }, h('label', {}, 'Until'), to)),
  own && h('div', { class: 'field' }, h('label', {}, 'Their word'), own, h('p', { class: 'hint' }, 'Leave empty and we choose an easy one. It stays the same every time, until you change it. At least 6 letters.')),
  box,
  h('div', { class: 'row', style: 'gap:8px' }, h('button', { class: 'btn primary', type: 'submit' }, submitLabel), onCancel && h('button', { class: 'btn ghost', type: 'button', onclick: onCancel }, 'Cancel')));
}

async function regularsView(ctx) {
  const { resident } = ctx.me;
  if (!resident.length) return noAccess(ctx, 'Your estate manager adds residents by phone number or email.');
  const place = resident[0];
  const root = h('div', { class: 'stack' });
  const hhmm2 = (sec) => new Date(sec * 1000).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  async function draw(editing = null, justAdded = null) {
    const { regulars, max } = await get('/residence/regulars');
    const card = (r) => editing === r.id
      ? regularForm({ initial: r, submitLabel: 'Save', onCancel: () => draw(), onSubmit: async (b) => { await patch('/residence/regulars/' + r.id, b); toast('Saved'); draw(); } })
      : h('div', { class: 'card pad visit' + (r.paused ? ' over' : '') },
        h('div', { class: 'row', style: 'justify-content:space-between;gap:8px;align-items:flex-start' },
          h('div', {}, h('b', {}, r.name), h('div', { class: 'muted small' }, `${r.kind_label} · ${r.house}${r.plate ? ' · ' + r.plate : ''}`)),
          h('span', { class: 'chip ' + (r.paused ? '' : 'ok') }, r.paused ? 'Paused' : 'Active')),
        h('button', { class: 'word', type: 'button', 'aria-label': 'Copy the word ' + r.word, onclick: () => copy(r.word, 'Word copied') }, r.word),
        h('p', { class: 'muted small' }, scheduleText(r.schedule) + (r.headcount > 1 ? ` · ${r.headcount} people` : '')),
        r.last_entry && h('p', { class: 'arrived' }, `Last here ${hhmm2(r.last_entry)} (${r.entries} ${r.entries === 1 ? 'time' : 'times'})`),
        h('div', { class: 'row', style: 'gap:8px;margin-top:8px;flex-wrap:wrap' },
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => copy(regularMessage(r, place), 'Message copied') }, 'Copy message'),
          h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { try { await post(`/residence/regulars/${r.id}/pause`, { paused: !r.paused }); draw(); } catch (ex) { toast(ex.message); } } }, r.paused ? 'Resume' : 'Pause'),
          h('button', { class: 'btn ghost small', type: 'button', onclick: () => draw(r.id) }, 'Edit'),
          h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { if (!confirm('Give ' + r.name + ' a new word? The old one stops working at once, so send them the new one.')) return; try { await post(`/residence/regulars/${r.id}/word`, {}); toast('New word'); draw(); } catch (ex) { toast(ex.message); } } }, 'New word'),
          h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { if (!confirm('Remove ' + r.name + '? Their word stops working at once.')) return; try { await del('/residence/regulars/' + r.id); draw(); } catch (ex) { toast(ex.message); } } }, 'Remove')));
    const adding = regulars.length < max && h('details', { class: 'card pad', open: !regulars.length || undefined }, h('summary', {}, 'Add a regular'),
      h('div', { style: 'margin-top:10px' }, regularForm({ withWord: true, submitLabel: 'Add regular', onSubmit: async (b) => { const r = await post('/residence/regulars', b); draw(null, r.regular); } })));
    mount(root,
      h('h2', {}, 'Regulars'),
      h('p', { class: 'muted' }, 'People who come again and again: house help, a driver, family. Each keeps one word that does not run out, and can only come on the days and hours you choose.'),
      justAdded && h('div', { class: 'card pad done' }, h('p', { class: 'eyebrow' }, 'Added'), h('h2', {}, justAdded.name), h('p', { class: 'muted' }, 'Give them this word. They say it at the gate each time.'),
        h('button', { class: 'word big', type: 'button', onclick: () => copy(justAdded.word, 'Word copied') }, justAdded.word),
        h('div', { class: 'row', style: 'gap:8px;margin-top:10px' }, h('button', { class: 'btn primary', type: 'button', onclick: () => copy(regularMessage(justAdded, place), 'Message copied') }, 'Copy message for them'), h('button', { class: 'btn ghost', type: 'button', onclick: () => draw() }, 'Done'))),
      regulars.length ? regulars.map(card) : !adding && h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'No regulars yet.')),
      adding, h('p', { class: 'hint' }, `You can keep up to ${max}. Only you see their words. Security checks a word at the gate but is never shown it.`));
  }
  await draw();
  return root;
}

// Message the gate. One conversation per estate; any guard on duty can answer. Guards are not named.
async function securityView(ctx) {
  const { resident } = ctx.me;
  if (!resident.length) return noAccess(ctx, 'Your estate manager adds residents by phone number or email.');
  const estates = [...new Map(resident.map((r) => [r.estate.id, r.estate])).values()];
  const pick = h('select', { class: 'input', 'aria-label': 'Estate' }, estates.map((e) => h('option', { value: e.id }, e.name)));
  const holder = h('div', { class: 'stack' });
  const open = () => {
    const eid = pick.value;
    mount(holder, chatPanel({
      theirs: 'Security',
      quick: ['Please let my visitor in', 'Is my delivery at the gate?', 'Someone is at my gate'],
      placeholder: 'Message the gate',
      load: async () => (await get('/residence/chat?estate=' + eid)).messages,
      send: (body) => post('/residence/chat', { estate_id: eid, body })
    }));
  };
  pick.addEventListener('change', open); open();
  return h('div', { class: 'stack' }, h('h2', {}, 'Message security'), estates.length > 1 && pick,
    h('p', { class: 'muted' }, 'For anything about your gate. Not for emergencies: call the gate or your emergency number. Messages are erased after 30 days.'), holder);
}

// Estate: what your house owes (service charges) and booking the estate's amenities.
let estateSec = 'charges';
async function estateView(ctx) {
  if (!ctx.me.resident.length) return noAccess(ctx, 'Your estate manager adds residents by phone number or email.');
  const body = h('div', { class: 'stack' });
  const draw = async () => {
    try { mount(body, estateSec === 'book' ? await bookSection(ctx, draw) : await chargesSection()); }
    catch (ex) { mount(body, h('div', { class: 'card pad' }, h('p', { class: 'error' }, ex.message))); }
  };
  const head = h('div', {});
  const paintHead = () => mount(head, segments([['charges', 'Service charges'], ['book', 'Book a facility']], estateSec, (id) => { estateSec = id; paintHead(); draw(); }));
  paintHead(); await draw();
  return h('div', { class: 'stack' }, head, body);
}
async function chargesSection() {
  const r = await get('/residence/charges');
  const chip = (c) => c.status === 'paid' ? h('span', { class: 'chip ok' }, 'Paid') : c.status === 'waived' ? h('span', { class: 'chip' }, 'Waived') : c.overdue ? h('span', { class: 'chip bad' }, 'Overdue') : h('span', { class: 'chip warn' }, 'Due');
  return h('div', { class: 'stack' },
    finHero({ label: 'You owe', num: naira(r.owed_kobo), sub: r.owing ? `${r.owing} ${r.owing === 1 ? 'charge' : 'charges'}${r.overdue ? ' \u00b7 ' + r.overdue + ' overdue' : ''}` : 'Nothing due. Thank you.' }),
    h('p', { class: 'hint' }, 'Pay your estate manager by cash or bank transfer. They mark it paid here and you get a notice.'),
    r.charges.length ? r.charges.map((c) => h('div', { class: 'card pad' },
      h('div', { class: 'row', style: 'justify-content:space-between;gap:8px;align-items:flex-start' },
        h('div', {}, h('p', { class: 'eyebrow' }, [c.estate, 'House ' + c.unit_label].join(' \u00b7 ')), h('h3', {}, c.title), h('p', { style: 'font-weight:700;margin-top:4px' }, naira(c.amount_kobo))), chip(c)),
      c.details && h('p', { class: 'muted', style: 'margin-top:6px' }, c.details),
      h('p', { class: 'hint', style: 'margin-top:6px' }, c.status === 'paid' ? `Paid ${day(c.paid_at)}${c.method ? ' by ' + c.method : ''}` : c.status === 'waived' ? 'Waived' : 'Due ' + day(c.due_at))))
      : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'No service charges yet. When your estate manager sets one, it shows here and you are alerted.')));
}
async function bookSection(ctx, redraw) {
  const r = await get('/residence/amenities');
  let picked = null;
  const panel = h('div', {});
  const open = (a) => {
    const houses = r.houses.filter((x) => x.estate_id === a.estate_id);
    const houseSel = h('select', { class: 'input', 'aria-label': 'House' }, houses.map((x) => h('option', { value: x.unit_id }, 'House ' + x.label)));
    const today = new Date(), max = new Date(Date.now() + a.advance_days * 86400000);
    const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const date = h('input', { class: 'input', type: 'date', min: iso(today), max: iso(max), value: iso(today), 'aria-label': 'Date' });
    const grid = h('div', { class: 'slots' }), note = h('p', { class: 'hint' }), err = h('div', { class: 'error', role: 'alert', hidden: true });
    const confirm = h('button', { class: 'btn primary', type: 'button', disabled: true }, 'Book it');
    const load = async () => {
      picked = null; confirm.disabled = true; err.hidden = true;
      try {
        const s = await get(`/residence/amenities/${a.id}/slots?date=${date.value}&unit=${houseSel.value}`);
        note.textContent = s.reason || (s.house_today >= s.per_house_day ? `House ${s.house} has used its ${s.per_house_day} ${s.per_house_day === 1 ? 'slot' : 'slots'} for this day.` : '');
        mount(grid, s.slots.map((sl) => h('button', { type: 'button', disabled: sl.past || (sl.left === 0 && !sl.mine), 'aria-pressed': 'false', onclick: (e) => { picked = sl; grid.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false')); e.currentTarget.setAttribute('aria-pressed', 'true'); confirm.disabled = false; } },
          clock(sl.starts_at) + ' \u2013 ' + clock(sl.ends_at), h('small', {}, sl.mine ? 'Yours' : sl.past ? 'Passed' : sl.left === 0 ? 'Full' : a.capacity > 1 ? sl.left + ' left' : 'Free'))));
      } catch (ex) { mount(grid); err.textContent = ex.message; err.hidden = false; }
    };
    date.addEventListener('change', load); houseSel.addEventListener('change', load);
    confirm.addEventListener('click', async () => {
      if (!picked) return; confirm.disabled = true;
      try { await post(`/residence/amenities/${a.id}/book`, { starts_at: picked.starts_at, unit_id: houseSel.value }); toast('Booked'); redraw(); }
      catch (ex) { err.textContent = ex.message; err.hidden = false; load(); }
    });
    mount(panel, h('div', { class: 'card pad', style: 'display:grid;gap:8px' }, h('h3', {}, 'Book ' + a.name), houses.length > 1 && houseSel, date, grid, note, err,
      h('div', { class: 'row', style: 'gap:8px' }, confirm, h('button', { class: 'btn ghost', type: 'button', onclick: () => mount(panel) }, 'Close'))));
    load(); panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  return h('div', { class: 'stack' },
    finHero({ label: 'Your bookings', num: r.bookings.length, sub: r.bookings.length ? 'Next: ' + r.bookings[0].amenity + ', ' + dayTime(r.bookings[0].starts_at) : 'Book the hall, court or pool for your house' }),
    panel,
    r.bookings.length > 0 && h('div', { class: 'card pad' }, h('h3', {}, 'Coming up'), r.bookings.map((b) => h('div', { class: 'svc-row' },
      h('div', {}, h('b', {}, b.amenity), h('div', { class: 'hint' }, dayTime(b.starts_at) + ' \u00b7 House ' + b.unit_label)),
      h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { if (!confirm('Cancel this booking?')) return; try { await post(`/residence/bookings/${b.id}/cancel`, {}); toast('Cancelled'); redraw(); } catch (ex) { alert(ex.message); } } }, 'Cancel')))),
    h('div', { class: 'fin-section' }, h('h3', {}, 'Facilities'), h('span', {}, r.amenities.length ? r.amenities.length + ' available' : '')),
    r.amenities.length ? r.amenities.map((a) => h('div', { class: 'card pad' },
      h('div', { class: 'row', style: 'justify-content:space-between;gap:8px;align-items:center' },
        h('div', {}, h('p', { class: 'eyebrow' }, a.estate), h('h3', {}, a.name), h('p', { class: 'hint' }, `${String(Math.floor(a.open_min / 60)).padStart(2, '0')}:${String(a.open_min % 60).padStart(2, '0')} to ${String(Math.floor(a.close_min / 60)).padStart(2, '0')}:${String(a.close_min % 60).padStart(2, '0')} \u00b7 ${a.slot_min} min slots`)),
        h('button', { class: 'btn primary small', type: 'button', onclick: () => open(a) }, 'Book')),
      a.details && h('p', { class: 'muted', style: 'margin-top:6px' }, a.details)))
      : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'Your estate manager has not set up any facilities to book yet.')));
}

// Parcels the gate is holding for your house.
async function parcelsView(ctx) {
  if (!ctx.me.resident.length) return noAccess(ctx, 'Your estate manager adds residents by phone number or email.');
  const { parcels, waiting } = await get('/residence/parcels');
  return h('div', { class: 'stack' },
    finHero({ label: 'Waiting at the gate', num: waiting, sub: waiting ? 'Collect from security. Take an ID or this screen.' : 'Nothing waiting. You are told the moment security logs one.' }),
    parcels.length ? parcels.map((p) => parcelCard(p)) : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'No parcels. Security logs deliveries left at the gate and you are alerted here.')));
}

// Report a problem to the estate manager, and follow what happens to it.
async function reportsView(ctx) {
  const { resident } = ctx.me;
  if (!resident.length) return noAccess(ctx, 'Your estate manager adds residents by phone number or email.');
  const estates = [...new Map(resident.map((r) => [r.estate.id, r.estate])).values()];
  const { reports } = await get('/residence/reports');
  const open = reports.filter((r) => r.status !== 'resolved').length;
  let cat = 'other';
  const cats = h('div', { class: 'report-cats', role: 'group', 'aria-label': 'What is it about' });
  const drawCats = () => mount(cats, ...Object.entries(CATEGORIES).map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(k === cat), onclick: () => { cat = k; drawCats(); } }, l)));
  drawCats();
  const estate = h('select', { class: 'input', 'aria-label': 'Estate' }, estates.map((e) => h('option', { value: e.id }, e.name)));
  const title = h('input', { class: 'input', maxlength: '100', required: true, placeholder: 'e.g. Streetlight out near block C', 'aria-label': 'Title' });
  const details = h('textarea', { class: 'input', rows: '3', maxlength: '1000', placeholder: 'More detail (optional): where, since when', 'aria-label': 'Details' });
  const urgent = h('input', { type: 'checkbox' });
  const er = err();
  const form = h('form', { class: 'card pad', style: 'display:grid;gap:8px', onsubmit: async (e) => {
    e.preventDefault(); er.hidden = true;
    const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
    try { await post('/residence/reports', { estate_id: estate.value, category: cat, title: title.value, details: details.value, urgent: urgent.checked }); toast('Sent to your estate manager'); ctx.rerender(); }
    catch (ex) { show(er, ex); btn.disabled = false; }
  } }, h('h3', {}, 'Report a problem'), estates.length > 1 && estate, cats, title, details,
    h('label', { class: 'row', style: 'gap:8px;align-items:center' }, urgent, 'This is urgent'),
    h('p', { class: 'hint' }, 'Not for emergencies: call your emergency number or the gate.'), er,
    h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Send to the estate manager')));
  return h('div', { class: 'stack' },
    finHero({ label: 'Open reports', num: open, sub: reports.length ? `${reports.length - open} resolved \u00b7 you are told when the manager updates one` : 'Tell your estate manager about a problem', button: { text: 'Report one', onclick: () => title.scrollIntoView({ behavior: 'smooth', block: 'center' }) || title.focus() } }),
    form,
    h('div', { class: 'fin-section' }, h('h3', {}, 'Your reports'), h('span', {}, reports.length ? reports.length + ' total' : '')),
    reports.length ? reports.map((r) => reportCard(r)) : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'Nothing reported yet.')));
}

startSide({
  side: 'resident', title: 'Your home', defaultTab: 'home',
  tabs: [{ id: 'home', label: 'Home' }, { id: 'new', label: 'New visit' }, { id: 'regulars', label: 'Regulars' }, { id: 'security', label: 'Security' }, { id: 'estate', label: 'Estate' }, { id: 'parcels', label: 'Parcels' }, { id: 'reports', label: 'Reports' }, { id: 'notices', label: 'Notices' }],
  build: (ctx, id) => (id === 'estate' ? estateView(ctx) : id === 'parcels' ? parcelsView(ctx) : id === 'reports' ? reportsView(ctx) : id === 'new' ? newVisitView(ctx) : id === 'security' ? securityView(ctx) : id === 'regulars' ? regularsView(ctx) : id === 'notices' ? noticesView() : homeView(ctx))
});

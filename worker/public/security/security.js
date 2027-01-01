// Security side: the gate. The guard picks the house, types what the visitor says, and is told valid or not valid. The guard is never
// shown the word. Checking a word needs a connection (the word cannot be on the phone), but letting people in is saved on the phone and
// sent again until the server has it, so a dropped signal does not lose or double an entry.
import { h, mount, toast } from '/js/dom.js';
import { get, post } from '/js/api.js';
import { noAccess, startSide } from '/residence/side.js';
import { housePicker } from '/residence/picker.js';
import { noticesView } from '/residence/notices.js';
import { chatPanel } from '/residence/chat.js';
import { finHero } from '/residence/fin.js';
import { parcelCard } from '/residence/parcels.js';

const QUEUE = 'res-gate-queue';
const queue = () => { try { return JSON.parse(localStorage.getItem(QUEUE) || '[]'); } catch { return []; } };
const saveQueue = (q) => { try { localStorage.setItem(QUEUE, JSON.stringify(q)); } catch { /* the phone refused storage: entries are then sent at once or not at all */ } };
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
const hhmm = (sec) => new Date(sec * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const KEY = 'res-guard-estate';
const ICONS = { log: 'M5 4h14v16H5zM9 9h6M9 13h6M9 17h4', chat: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5' };
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONS[name]); s.appendChild(p); return s;
}
// The top of the gate screen in the fintech style: how today is going at the gate, and two ways to the log and the messages.
function gateHero(estate) {
  const num = h('div', { class: 'fin-hero-num' }, '\u2014'), sub = h('div', { class: 'fin-hero-sub' }, 'Counting the last 24 hours\u2026');
  const unread = h('span', {}, 'Residents writing to the gate');
  const hero = h('div', { class: 'fin-hero' },
    h('div', { class: 'fin-hero-top' }, h('span', { class: 'fin-hero-label' }, 'Let in, last 24 hours'), h('a', { class: 'fin-hero-btn', href: '#log' }, 'See the log')), num, sub);
  const tiles = h('div', { class: 'fin-tiles' },
    h('a', { class: 'fin-tile', href: '#log' }, h('i', {}, icon('log')), h('b', {}, 'Gate log'), h('span', {}, 'Who came and went')),
    h('a', { class: 'fin-tile', href: '#messages' }, h('i', {}, icon('chat')), h('b', {}, 'Messages'), unread));
  get(`/residence/estates/${estate.id}/gate/log`).then(({ log }) => {
    const people = log.filter((r) => r.kind === 'entry').reduce((n, r) => n + (r.arrived || 0), 0);
    const away = log.filter((r) => r.kind === 'refused' || r.kind === 'not_valid' || r.kind === 'locked').length;
    num.textContent = String(people);
    sub.textContent = `${log.filter((r) => r.kind === 'entry').length} visits \u00b7 ${away} turned away or not valid`;
  }).catch(() => { sub.textContent = 'Could not load the count. Check your signal.'; });
  get(`/residence/estates/${estate.id}/chat`).then(({ threads }) => {
    const n = threads.filter((t) => t.unread).length;
    unread.textContent = n ? `${n} new ${n === 1 ? 'message' : 'messages'}` : 'No new messages';
  }).catch(() => {});
  return [hero, tiles, h('div', { class: 'fin-section' }, h('h3', {}, 'Check a visitor'), h('span', {}, estate.name))];
}

// Entries waiting to be sent. Sent in order; one that fails for a reason other than "no signal" is dropped and reported, so it cannot block the rest.
let flushing = false;
async function flush(estateId, say) {
  if (flushing) return;
  flushing = true;
  try {
    for (const item of queue().filter((q) => q.estate === estateId)) {
      try {
        await post(`/residence/estates/${item.estate}/gate/admit`, { ticket: item.ticket, headcount: item.headcount, confirmed: item.confirmed, request_id: item.request_id, client_id: item.id });
        saveQueue(queue().filter((q) => q.id !== item.id));
      } catch (ex) {
        if (ex.status === 0) break;           // still no signal: keep it and stop
        if (ex.status === 401) break;         // signed out: keep it for when they sign in
        saveQueue(queue().filter((q) => q.id !== item.id));
        say && say(`An entry could not be recorded: ${ex.message}`);
      }
    }
  } finally { flushing = false; }
}

async function gateView(ctx) {
  const { security } = ctx.me;
  if (!security.length) return noAccess(ctx, 'An estate manager adds security staff by phone number or email. Ask yours to add the one you signed in with.');
  let estate = security.find((e) => e.id === (() => { try { return sessionStorage.getItem(KEY); } catch { return null; } })()) || security[0];
  const base = () => '/residence/estates/' + estate.id;
  const estatePick = security.length > 1 && h('select', { class: 'input', 'aria-label': 'Estate', onchange: (e) => { estate = security.find((x) => x.id === e.target.value); try { sessionStorage.setItem(KEY, estate.id); } catch { /* fine */ } houses.reload(); reset(); location.reload(); } }, security.map((x) => h('option', { value: x.id, selected: x.id === estate.id }, x.name)));

  let unit = null;                              // { id, label } once a house is picked
  const houses = housePicker({ id: 'g-house', label: 'House', placeholder: 'Choose the house', load: (q) => get(`${base()}/gate/houses?q=${encodeURIComponent(q)}`), onChange: (x) => { unit = x; if (x) word.focus(); } });
  const word = h('input', { class: 'input big', id: 'g-word', placeholder: 'What the visitor says', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'What the visitor says', type: 'text' });
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  const result = h('div', { 'aria-live': 'assertive' });
  const notice = h('div', { role: 'status', 'aria-live': 'polite' });
  const go = h('button', { class: 'btn primary block', type: 'submit' }, 'Check');

  const paintQueue = () => {
    const n = queue().filter((q) => q.estate === estate.id).length;
    mount(notice, n > 0 && h('div', { class: 'queue-note' }, `${n} ${n === 1 ? 'entry is' : 'entries are'} saved on this phone and will be sent when the signal is back.`));
  };
  const say = (m) => toast(m);
  const reset = () => { houses.clear(); word.value = ''; mount(result); err.hidden = true; houses.focus(); paintQueue(); };

  // ---- Ask the resident (approve / deny in the app) ----
  // body: { reason, headcount, ticket?, unit_id?/house?, note? }. Waits for the first resident to answer; an approval is used once, for that number.
  async function askResident(body, label) {
    mount(result, h('div', { class: 'answer time' }, h('h2', {}, 'Asking the resident…')));
    let r;
    try { r = (await post(`${base()}/gate/requests`, body)).request; }
    catch (ex) {
      const phone = ex.status === 409 && ex.code === 'no_resident_reachable';
      return mount(result, h('div', { class: 'answer invalid' }, h('h2', {}, phone ? 'Phone the resident' : 'Could not ask'), h('p', {}, ex.status === 0 ? 'No signal. Try again, or phone the resident.' : ex.message),
        h('button', { class: 'btn ghost block', type: 'button', onclick: reset }, 'Done')));
    }
    let gone = false;
    const left = h('span', {});
    const stopAsk = async () => { gone = true; try { await post(`${base()}/gate/requests/${r.id}/cancel`, {}); } catch { /* it ran out or was answered */ } reset(); };
    mount(result, h('div', { class: 'answer time', role: 'status' }, h('h2', {}, 'Waiting for the resident'),
      h('p', {}, `${label} has been asked about ${body.headcount} ${body.headcount === 1 ? 'person' : 'people'} at the gate.`), h('p', { class: 'hint' }, left),
      h('button', { class: 'btn ghost block', type: 'button', onclick: stopAsk }, 'Cancel')));
    const tick = async () => {
      if (gone || !result.isConnected) return;
      left.textContent = 'The request lasts a few minutes. Keep the visitor waiting at the gate.';
      try {
        const q = (await get(`${base()}/gate/requests/${r.id}`)).request;
        if (q.status === 'approved') return approvedView(r, body, label);
        if (q.status === 'denied') return mount(result, h('div', { class: 'answer invalid' }, h('h2', {}, 'Denied'), h('p', {}, 'The resident said no. Do not let them in.'), h('button', { class: 'btn ghost block', type: 'button', onclick: reset }, 'Done')));
        if (q.status !== 'pending') return mount(result, h('div', { class: 'answer time' }, h('h2', {}, 'No answer'), h('p', {}, 'Nobody answered in time. Ask again, or phone the resident.'),
          h('button', { class: 'btn primary block', type: 'button', onclick: () => askResident(body, label) }, 'Ask again'), h('button', { class: 'btn ghost block', type: 'button', onclick: reset }, 'Done')));
      } catch { /* no signal: keep trying */ }
      setTimeout(tick, 3000);
    };
    setTimeout(tick, 2000);
  }
  function approvedView(r, body, label) {
    const go2 = h('button', { class: 'btn primary block', type: 'button' }, `Let in ${body.headcount} ${body.headcount === 1 ? 'person' : 'people'}`);
    go2.addEventListener('click', async () => {
      go2.disabled = true;
      const item = { id: newId(), estate: estate.id, ticket: body.ticket, headcount: body.headcount, request_id: r.id };
      saveQueue(queue().concat(item)); paintQueue();
      await flush(estate.id, say);
      if (queue().some((q) => q.id === item.id)) { mount(result, h('div', { class: 'answer time' }, h('h2', {}, 'Saved'), h('p', {}, 'No signal. This entry is saved on this phone and will be sent as soon as it is back. You can let the visitor in.'))); setTimeout(reset, 4000); }
      else { mount(result, h('div', { class: 'answer valid' }, h('h2', {}, 'Let in'), h('p', {}, `${body.headcount} ${body.headcount === 1 ? 'person' : 'people'} · ${label}`))); setTimeout(reset, 2200); }
      paintQueue();
    });
    mount(result, h('div', { class: 'answer valid', role: 'status' }, h('h2', {}, 'Approved'), h('p', {}, `The resident of ${label} approved ${body.headcount} ${body.headcount === 1 ? 'person' : 'people'}.`), go2));
  }

  // A visitor with no word: the guard says who they are, and the house is asked.
  const noWordNote = h('input', { class: 'input', id: 'g-note', placeholder: 'Who they say they are', maxlength: '80', autocomplete: 'off', 'aria-label': 'Who the visitor says they are' });
  const noWordCount = h('input', { class: 'input', id: 'g-count', type: 'number', min: '1', max: '50', value: '1', inputmode: 'numeric', 'aria-label': 'How many people' });
  const noWordBtn = h('button', { class: 'btn ghost block', type: 'button', onclick: () => {
    if (!houses.input.value.trim()) { err.textContent = 'Enter the house first.'; err.hidden = false; return; }
    if (noWordNote.value.trim().length < 3) { err.textContent = 'Say who the visitor says they are, so the resident has something to go on.'; err.hidden = false; return; }
    err.hidden = true;
    askResident({ reason: 'no_word', ...(unit ? { unit_id: unit.id } : { house: houses.input.value }), headcount: Number(noWordCount.value) || 1, note: noWordNote.value.trim() }, unit ? unit.label : houses.input.value.trim());
  } }, 'Ask the resident');
  const noWord = h('details', { class: 'noword' }, h('summary', {}, 'Visitor has no word?'),
    h('p', { class: 'hint' }, 'Pick the house above, say who they are and how many, and the resident can approve or deny in the app.'),
    h('div', { class: 'row', style: 'gap:8px' }, h('div', { class: 'grow' }, noWordNote), h('div', { style: 'width:84px' }, noWordCount)), noWordBtn);

  function showValid(r) {
    const v = r.visit, expected = v.expected_headcount;
    let arrived = expected;
    const out = h('output', {}, String(arrived));
    const confirm = h('input', { type: 'checkbox', id: 'g-confirm' });
    const confirmRow = h('label', { class: 'chip pick', hidden: true }, confirm, ' Or: the resident confirmed this number by phone');
    const letIn = h('button', { class: 'btn primary block', type: 'button' }, 'Let in');
    const askBtn = h('button', { class: 'btn primary block', type: 'button', hidden: true, onclick: () => askResident({ reason: 'headcount', ticket: r.ticket, headcount: arrived }, r.house) }, 'Ask the resident in the app');
    const sync = () => { out.textContent = String(arrived); const differs = arrived !== expected; confirmRow.hidden = !differs; if (!differs) confirm.checked = false; letIn.disabled = differs && !confirm.checked; askBtn.hidden = !differs; warn.hidden = !differs; };
    const warn = h('p', { class: 'hint', hidden: true, style: 'color:var(--warn);font-weight:700' }, `The resident said ${expected}. If the number is different, the resident must approve it.`);
    confirm.addEventListener('change', sync);
    const step = (d) => () => { arrived = Math.min(50, Math.max(1, arrived + d)); sync(); };
    letIn.addEventListener('click', async () => {
      letIn.disabled = true;
      const item = { id: newId(), estate: estate.id, ticket: r.ticket, headcount: arrived, confirmed: confirm.checked ? 'called' : undefined };
      saveQueue(queue().concat(item)); paintQueue();
      await flush(estate.id, say);
      const stillWaiting = queue().some((q) => q.id === item.id);
      if (stillWaiting) { mount(result, h('div', { class: 'answer time' }, h('h2', {}, 'Saved'), h('p', {}, 'No signal. This entry is saved on this phone and will be sent as soon as it is back. You can let the visitor in.'))); setTimeout(reset, 4000); }
      else { mount(result, h('div', { class: 'answer valid' }, h('h2', {}, 'Let in'), h('p', {}, `${arrived} ${arrived === 1 ? 'person' : 'people'} · ${r.house}`))); setTimeout(reset, 2200); }
      paintQueue();
    });
    mount(result, h('div', { class: 'answer valid' },
      h('h2', {}, 'Valid'), h('p', {}, h('b', {}, r.house), v.name ? ' · ' + v.name : ''),
      h('p', { class: 'muted' }, `${v.type_label} · expects ${expected} ${expected === 1 ? 'person' : 'people'}`),
      (v.company || (v.regular && v.plate)) && h('p', {}, [v.company, v.plate].filter(Boolean).join(' · ')),
      h('div', { class: 'field' }, h('label', {}, 'How many arrived?'), h('div', { class: 'counter' }, h('button', { type: 'button', 'aria-label': 'One fewer', onclick: step(-1) }, '−'), out, h('button', { type: 'button', 'aria-label': 'One more', onclick: step(1) }, '+'))),
      warn, askBtn, confirmRow, letIn,
      h('button', { class: 'btn ghost block', type: 'button', onclick: async () => { try { await post(`${base()}/gate/refuse`, { ticket: r.ticket }); } catch { /* still turn them away */ } toast('Turned away and logged'); reset(); } }, 'Turn away')));
    sync();
  }

  const form = h('form', { class: 'gate-form', onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true; mount(result);
    if (!houses.input.value.trim() || !word.value.trim()) { err.textContent = 'Enter the house and what the visitor says.'; err.hidden = false; return; }
    go.disabled = true;
    try {
      const r = await post(`${base()}/gate/check`, unit ? { unit_id: unit.id, word: word.value } : { house: houses.input.value, word: word.value });
      if (r.result === 'valid') showValid(r);
      else if (r.result === 'locked') mount(result, h('div', { class: 'answer locked' }, h('h2', {}, 'Locked'), h('p', {}, r.message), h('p', { class: 'hint' }, 'The resident has been told. Wait a few minutes before checking another word at this house, or ask the resident to approve the visitor.'),
        h('button', { class: 'btn primary block', type: 'button', onclick: () => askResident({ reason: 'locked', ...(unit ? { unit_id: unit.id } : { house: houses.input.value }), headcount: Number(noWordCount.value) || 1, note: undefined }, r.house) }, 'Ask the resident in the app')));
      else if (r.why === 'time' || r.why === 'paused') mount(result, h('div', { class: 'answer time' }, h('h2', {}, r.why === 'paused' ? 'Paused' : 'Not valid now'), h('p', {}, r.message),
        h('p', { class: 'hint' }, 'To let them in anyway, use Visitor has no word? below and the resident can approve or deny in the app.')));
      else mount(result, h('div', { class: 'answer invalid' }, h('h2', {}, 'Not valid'), h('p', {}, r.tries_left > 0 ? `${r.tries_left} ${r.tries_left === 1 ? 'try' : 'tries'} left for ${r.house}.` : `${r.house} is now locked for a few minutes. The resident has been told.`)));
      word.value = r.result === 'valid' ? word.value : '';
    } catch (ex) {
      err.textContent = ex.status === 0 ? 'No signal. A word can only be checked with a connection. Try again when you are back online.' : ex.message; err.hidden = false;
    }
    go.disabled = false;
  } }, houses.el, word, err, go, result);

  // Entries saved while offline are sent when the phone is back online, and whenever this screen is open.
  window.addEventListener('online', () => flush(estate.id, say).then(paintQueue));
  const retry = setInterval(() => { if (!form.isConnected) { clearInterval(retry); return; } flush(estate.id, say).then(paintQueue); }, 10000);
  flush(estate.id, say).then(paintQueue);
  paintQueue();
  return h('div', { class: 'stack' }, ...gateHero(estate), estatePick, notice, h('div', { class: 'card pad' }, form, noWord));
}

async function logView(ctx) {
  const { security } = ctx.me;
  if (!security.length) return noAccess(ctx, 'An estate manager adds security staff by phone number or email.');
  let estate = security[0];
  try { estate = security.find((e) => e.id === sessionStorage.getItem(KEY)) || estate; } catch { /* fine */ }
  const { log } = await get(`/residence/estates/${estate.id}/gate/log`);
  const entries = log.filter((r) => r.kind === 'entry');
  const people = entries.reduce((n, r) => n + (r.arrived || 0), 0);
  const away = log.filter((r) => r.kind === 'refused' || r.kind === 'not_valid' || r.kind === 'locked').length;
  return h('div', { class: 'stack' },
    finHero({ label: 'Let in, last 24 hours', num: people, sub: `${entries.length} ${entries.length === 1 ? "visit" : "visits"} \u00b7 ${away} turned away or not valid` }),
    h('div', { class: 'fin-section' }, h('h3', {}, 'Gate log'), h('span', {}, estate.name)),
    log.length ? h('div', { class: 'list' }, log.map((r) => h('div', { class: 'logrow' }, h('span', { class: 't' }, hhmm(r.at)),
      h('div', { class: 'grow' }, h('b', {}, `${r.text}${r.house ? ' · ' + r.house : ''}`), h('span', { class: 's' }, [r.name || (r.type ? r.type : ''), r.arrived ? `${r.arrived} in` + (r.expected && r.expected !== r.arrived ? ` (expected ${r.expected})` : '') : '', r.confirmed_text ? r.confirmed_text : ''].filter(Boolean).join(' · ')))))) : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'Nothing at the gate yet today.')));
}

// Parcels: log one for a house, and hand it over when it is collected.
const COURIERS = ['DHL', 'Jumia', 'GIG', 'Bolt Food', 'Glovo', 'Other'];
async function parcelsView(ctx) {
  const { security } = ctx.me;
  if (!security.length) return noAccess(ctx, 'An estate manager adds security staff by phone number or email.');
  let estate = security[0];
  try { estate = security.find((e) => e.id === sessionStorage.getItem(KEY)) || estate; } catch { /* fine */ }
  const base = '/residence/estates/' + estate.id;
  const { parcels, waiting } = await get(base + '/parcels');
  let unit = null, courier = '';
  const houses = housePicker({ id: 'p-house', label: 'House', placeholder: 'Choose the house', load: (q) => get(`${base}/gate/houses?q=${encodeURIComponent(q)}`), onChange: (x) => { unit = x; } });
  const chips = h('div', { class: 'report-cats', role: 'group', 'aria-label': 'Courier' });
  const drawChips = () => mount(chips, ...COURIERS.map((c) => h('button', { type: 'button', 'aria-pressed': String(courier === c), onclick: () => { courier = courier === c ? '' : c; drawChips(); } }, c)));
  drawChips();
  const desc = h('input', { class: 'input', maxlength: '120', placeholder: 'What it looks like (optional): brown box, envelope', 'aria-label': 'Description' });
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  const form = h('form', { class: 'card pad', style: 'display:grid;gap:8px', onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true;
    if (!unit) { err.textContent = 'Choose the house first.'; err.hidden = false; return; }
    const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
    try { const r = await post(base + '/parcels', { unit_id: unit.id, courier: courier === 'Other' ? '' : courier, description: desc.value }); toast(r.told ? 'Logged. The house has been told.' : 'Logged. Nobody at that house has the app yet.'); ctx.rerender(); }
    catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
  } }, h('h3', {}, 'Log a parcel'), houses.el, chips, desc, err, h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Log and tell the house')));
  const card = (p) => parcelCard(p, p.status === 'waiting' && h('div', { class: 'row', style: 'gap:8px;margin-top:10px' },
    h('button', { class: 'btn primary small', type: 'button', onclick: async (e) => { const by = prompt('Collected by (optional)') ; if (by === null) return; e.target.disabled = true; try { await post(`${base}/parcels/${p.id}/collect`, { by }); toast('Handed over'); ctx.rerender(); } catch (ex) { alert(ex.message); e.target.disabled = false; } } }, 'Handed over')));
  return h('div', { class: 'stack' },
    finHero({ label: 'Parcels waiting', num: waiting, sub: estate.name }),
    form,
    h('div', { class: 'fin-section' }, h('h3', {}, 'At the gate'), h('span', {}, parcels.length ? parcels.length + ' shown' : '')),
    parcels.length ? parcels.map(card) : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'No parcels waiting.')));
}

// Messages from residents. The list of conversations, then one conversation. Any guard of the estate can answer; names are not shown.
async function messagesView(ctx) {
  const { security } = ctx.me;
  if (!security.length) return noAccess(ctx, 'An estate manager adds security staff by phone number or email.');
  let estate = security[0];
  try { estate = security.find((e) => e.id === sessionStorage.getItem(KEY)) || estate; } catch { /* fine */ }
  const base = `/residence/estates/${estate.id}/chat`;
  const root = h('div', { class: 'stack' });
  const ago = (t) => { const d = Math.max(0, Math.round(Date.now() / 1000 - t)); return d < 3600 ? Math.max(1, Math.round(d / 60)) + ' min' : d < 86400 ? Math.round(d / 3600) + ' h' : Math.round(d / 86400) + ' d'; };
  async function showList() {
    const { threads } = await get(base);
    const fresh = threads.filter((t) => t.unread).length;
    mount(root,
      finHero({ label: 'Messages from residents', num: fresh, sub: fresh ? (fresh === 1 ? 'conversation waiting for a reply' : 'conversations waiting for a reply') : `${threads.length} ${threads.length === 1 ? 'conversation' : 'conversations'}, all answered` }),
      h('div', { class: 'fin-section' }, h('h3', {}, 'Conversations'), h('span', {}, estate.name)),
      threads.length ? h('div', { class: 'card pad' }, threads.map((t) => h('button', { type: 'button', class: 'thread-item', onclick: () => showThread(t) },
        h('div', { class: 'grow' }, h('b', {}, [t.house, t.name].filter(Boolean).join(' · ')), h('span', { class: 's' }, (t.last_from === 'security' ? 'You: ' : '') + (t.last || ''))),
        h('span', { class: 'muted small' }, ago(t.at)), t.unread && h('span', { class: 'chip warn' }, 'New'))))
        : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'No messages. When a resident writes to the gate, it shows here and you get an alert.')));
  }
  function showThread(t) {
    mount(root, h('button', { class: 'btn ghost small', type: 'button', onclick: showList }, '← All messages'), h('h2', {}, [t.house, t.name].filter(Boolean).join(' · ')),
      chatPanel({
        theirs: 'Other guard', placeholder: 'Reply to ' + (t.name || 'the resident'),
        quick: ['Visitor is at the gate', 'Your visitor has been let in', 'Delivery rider is here'],
        load: async () => (await get(`${base}/${t.id}`)).messages,
        send: (body) => post(`${base}/${t.id}`, { body })
      }));
  }
  await showList();
  const timer = setInterval(() => { if (!root.isConnected) { clearInterval(timer); return; } if (!document.hidden && root.querySelector('.thread-item, .coming')) showList().catch(() => {}); }, 10000);
  return root;
}

startSide({
  side: 'security', title: 'The gate', defaultTab: 'gate',
  tabs: [{ id: 'gate', label: 'Gate' }, { id: 'log', label: 'Log' }, { id: 'parcels', label: 'Parcels' }, { id: 'messages', label: 'Messages' }, { id: 'notices', label: 'Notices' }],
  build: (ctx, id) => (id === 'parcels' ? parcelsView(ctx) : id === 'log' ? logView(ctx) : id === 'notices' ? noticesView() : id === 'messages' ? messagesView(ctx) : gateView(ctx))
});

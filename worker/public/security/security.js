// Security side: the gate. The guard picks the house, types what the visitor says, and is told valid or not valid. The guard is never
// shown the word. Checking a word needs a connection (the word cannot be on the phone), but letting people in is saved on the phone and
// sent again until the server has it, so a dropped signal does not lose or double an entry.
import { h, mount, toast } from '/js/dom.js';
import { get, post } from '/js/api.js';
import { noAccess, startSide } from '/residence/side.js';
import { housePicker } from '/residence/picker.js';
import { noticesView } from '/residence/notices.js';
import { chatPanel } from '/residence/chat.js';

const QUEUE = 'res-gate-queue';
const queue = () => { try { return JSON.parse(localStorage.getItem(QUEUE) || '[]'); } catch { return []; } };
const saveQueue = (q) => { try { localStorage.setItem(QUEUE, JSON.stringify(q)); } catch { /* the phone refused storage: entries are then sent at once or not at all */ } };
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
const hhmm = (sec) => new Date(sec * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const KEY = 'res-guard-estate';

// Entries waiting to be sent. Sent in order; one that fails for a reason other than "no signal" is dropped and reported, so it cannot block the rest.
let flushing = false;
async function flush(estateId, say) {
  if (flushing) return;
  flushing = true;
  try {
    for (const item of queue().filter((q) => q.estate === estateId)) {
      try {
        await post(`/residence/estates/${item.estate}/gate/admit`, { ticket: item.ticket, headcount: item.headcount, confirmed: item.confirmed, client_id: item.id });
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
  const estatePick = security.length > 1 && h('select', { class: 'input', 'aria-label': 'Estate', onchange: (e) => { estate = security.find((x) => x.id === e.target.value); try { sessionStorage.setItem(KEY, estate.id); } catch { /* fine */ } houses.reload(); reset(); } }, security.map((x) => h('option', { value: x.id, selected: x.id === estate.id }, x.name)));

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

  function showValid(r) {
    const v = r.visit, expected = v.expected_headcount;
    let arrived = expected;
    const out = h('output', {}, String(arrived));
    const confirm = h('input', { type: 'checkbox', id: 'g-confirm' });
    const confirmRow = h('label', { class: 'chip pick', hidden: true }, confirm, ' The resident confirmed this number by phone');
    const letIn = h('button', { class: 'btn primary block', type: 'button' }, 'Let in');
    const sync = () => { out.textContent = String(arrived); const differs = arrived !== expected; confirmRow.hidden = !differs; if (!differs) confirm.checked = false; letIn.disabled = differs && !confirm.checked; warn.hidden = !differs; askMore.hidden = arrived <= expected; askMore.textContent = `Ask the resident to approve ${arrived}`; };
    const warn = h('p', { class: 'hint', hidden: true, style: 'color:var(--warn);font-weight:700' }, `The resident said ${expected}. If the number is different, ask them first.`);
    const askMore = h('button', { class: 'btn primary block', type: 'button', hidden: true, onclick: async (e) => { e.target.disabled = true; try { await sendAsk({ ticket: r.ticket, headcount: arrived }); } catch (ex) { toast(ex.status === 0 ? 'No signal. Phone the resident instead.' : ex.message); e.target.disabled = false; } } }, 'Ask the resident to approve');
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
      (v.company || (v.regular && v.plate)) && h('p', {}, `${v.company || ''}${v.company && v.plate ? ' · ' : ''}${v.plate || ''}`),
      h('div', { class: 'field' }, h('label', {}, 'How many arrived?'), h('div', { class: 'counter' }, h('button', { type: 'button', 'aria-label': 'One fewer', onclick: step(-1) }, '−'), out, h('button', { type: 'button', 'aria-label': 'One more', onclick: step(1) }, '+'))),
      warn, askMore, confirmRow, letIn,
      h('button', { class: 'btn ghost block', type: 'button', onclick: async () => { try { await post(`${base()}/gate/refuse`, { ticket: r.ticket }); } catch { /* still turn them away */ } toast('Turned away and logged'); reset(); } }, 'Turn away')));
    sync();
  }

  // ----- Ask the resident (approve / deny) -----
  // Used when a visitor has no valid word, when the house is locked, or when more people came than the resident said.
  const mmss = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  const askButton = (label = 'Ask the resident') => h('button', { class: 'btn primary block', type: 'button', onclick: () => startAsk() }, label);

  function startAsk() {
    const houseText = houses.input.value.trim();
    if (!houseText) { err.textContent = 'Choose the house first.'; err.hidden = false; houses.focus(); return; }
    err.hidden = true;
    const who = h('input', { class: 'input', maxlength: '60', placeholder: 'Name of the visitor', 'aria-label': 'Name of the visitor' });
    const note = h('input', { class: 'input', maxlength: '80', placeholder: 'What they say they came for (optional)', 'aria-label': 'What they came for' });
    const count = h('input', { class: 'input', type: 'number', min: '1', max: '50', value: '1', inputmode: 'numeric', 'aria-label': 'How many people' });
    const box = h('div', { class: 'error', role: 'alert', hidden: true });
    mount(result, h('form', { class: 'answer time', onsubmit: async (e) => {
      e.preventDefault(); box.hidden = true;
      const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
      try { await sendAsk({ ...(unit ? { unit_id: unit.id } : { house: houseText }), name: who.value, note: note.value, headcount: Number(count.value) }); }
      catch (ex) { box.textContent = ex.status === 0 ? 'No signal. Phone the resident instead.' : ex.message; box.hidden = false; btn.disabled = false; }
    } }, h('h2', {}, 'Ask the resident'), h('p', {}, 'The residents of ' + houseText + ' get an alert with Allow and Deny.'), who, note,
    h('div', { class: 'field' }, h('label', {}, 'How many people?'), count), box,
    h('button', { class: 'btn primary block', type: 'submit' }, 'Send to the resident'),
    h('button', { class: 'btn ghost block', type: 'button', onclick: () => mount(result) }, 'Cancel')));
    who.focus();
  }

  async function sendAsk(body) {
    const { request } = await post(`${base()}/gate/ask`, body);
    waitFor(request, body.ticket);
  }

  // Wait for the answer, looking every few seconds while this screen is open.
  function waitFor(q, ticket) {
    const box = h('div', { class: 'answer time', 'aria-live': 'assertive' });
    mount(result, box);
    const who = q.name || q.note || 'the visitor';
    const done = (ms) => setTimeout(reset, ms);
    const paint = (s) => {
      box.className = 'answer ' + (s.state === 'approved' ? 'valid' : s.state === 'denied' ? 'invalid' : 'time');
      if (s.state === 'pending') {
        mount(box, h('h2', {}, 'Waiting'), h('p', {}, `${s.house}: ${who}, ${s.headcount} ${s.headcount === 1 ? 'person' : 'people'}. The resident has ${mmss(s.seconds_left)} to answer.`),
          h('button', { class: 'btn ghost block', type: 'button', onclick: async () => { try { await post(`${base()}/gate/ask/${q.id}/cancel`, {}); } catch { /* it will run out */ } stopped = true; toast('Request withdrawn'); reset(); } }, 'Withdraw'));
      } else if (s.state === 'approved') {
        const go = h('button', { class: 'btn primary block', type: 'button' }, `Let in ${s.headcount} ${s.headcount === 1 ? 'person' : 'people'}`);
        const say2 = h('div', { class: 'error', role: 'alert', hidden: true });
        go.addEventListener('click', async () => {
          go.disabled = true; say2.hidden = true;
          try {
            if (s.kind === 'headcount') await post(`${base()}/gate/admit`, { ticket, headcount: s.headcount, request_id: s.id, client_id: newId() });
            else await post(`${base()}/gate/ask/${s.id}/admit`, { headcount: s.headcount, client_id: newId() });
            mount(box, h('h2', {}, 'Let in'), h('p', {}, `${s.headcount} ${s.headcount === 1 ? 'person' : 'people'} · ${s.house}`)); box.className = 'answer valid'; done(2200);
          } catch (ex) {
            say2.textContent = ex.status === 0 ? 'No signal. Try again in a moment.' : ex.code === 'ticket_expired' ? 'The word check has expired. Check the word again; the approval still holds for a few minutes.' : ex.message; say2.hidden = false; go.disabled = false;
          }
        });
        mount(box, h('h2', {}, 'Allowed'), h('p', {}, `The resident allowed ${who} at ${s.house}.`), say2, go, h('button', { class: 'btn ghost block', type: 'button', onclick: reset }, 'Cancel'));
      } else if (s.state === 'denied') {
        mount(box, h('h2', {}, 'Denied'), h('p', {}, `The resident said no. Do not let ${who} in. This is logged.`), h('button', { class: 'btn ghost block', type: 'button', onclick: reset }, 'Done'));
      } else if (s.state === 'used') {
        mount(box, h('h2', {}, 'Already let in'), h('p', {}, 'This approval was used.'), h('button', { class: 'btn ghost block', type: 'button', onclick: reset }, 'Done'));
      } else {
        mount(box, h('h2', {}, 'No answer'), h('p', {}, 'The resident did not answer in time. Phone them, or ask again.'), ticket ? null : h('button', { class: 'btn primary block', type: 'button', onclick: () => startAsk() }, 'Ask again'), h('button', { class: 'btn ghost block', type: 'button', onclick: reset }, 'Done'));
      }
    };
    let stopped = false;
    const started = Date.now();
    paint({ ...q, state: 'pending' });
    const poll = async () => {
      if (stopped || !box.isConnected) return;
      try {
        const { request: s } = await get(`${base()}/gate/ask/${q.id}`);
        if (stopped || !box.isConnected) return;
        if (s.state === 'pending') { paint({ ...s, seconds_left: Math.max(0, q.expires_at - Math.floor(Date.now() / 1000)) }); setTimeout(poll, 2500); return; }
        stopped = true; paint(s);
      } catch (ex) { if (ex.status === 401) return; if (Date.now() - started < 6 * 60000) setTimeout(poll, 4000); }
    };
    setTimeout(poll, 2000);
  }

  const form = h('form', { class: 'gate-form', onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true; mount(result);
    if (!houses.input.value.trim() || !word.value.trim()) { err.textContent = 'Enter the house and what the visitor says.'; err.hidden = false; return; }
    go.disabled = true;
    try {
      const r = await post(`${base()}/gate/check`, unit ? { unit_id: unit.id, word: word.value } : { house: houses.input.value, word: word.value });
      if (r.result === 'valid') showValid(r);
      else if (r.result === 'locked') mount(result, h('div', { class: 'answer locked' }, h('h2', {}, 'Locked'), h('p', {}, r.message), h('p', { class: 'hint' }, 'The resident has been told. Wait a few minutes before checking another word at this house.'), askButton('Ask the resident to confirm the visitor')));
      else if (r.why === 'time' || r.why === 'paused') mount(result, h('div', { class: 'answer time' }, h('h2', {}, r.why === 'paused' ? 'Paused' : 'Not valid now'), h('p', {}, r.message), askButton()));
      else mount(result, h('div', { class: 'answer invalid' }, h('h2', {}, 'Not valid'), h('p', {}, r.tries_left > 0 ? `${r.tries_left} ${r.tries_left === 1 ? 'try' : 'tries'} left for ${r.house}.` : `${r.house} is now locked for a few minutes. The resident has been told.`), askButton('Ask the resident to confirm the visitor')));
      word.value = r.result === 'valid' ? word.value : '';
    } catch (ex) {
      err.textContent = ex.status === 0 ? 'No signal. A word can only be checked with a connection. Try again when you are back online.' : ex.message; err.hidden = false;
    }
    go.disabled = false;
  } }, houses.el, word, err, go, h('button', { class: 'btn ghost block', type: 'button', onclick: () => startAsk() }, 'No word? Ask the resident'), result);

  // Entries saved while offline are sent when the phone is back online, and whenever this screen is open.
  window.addEventListener('online', () => flush(estate.id, say).then(paintQueue));
  const retry = setInterval(() => { if (!form.isConnected) { clearInterval(retry); return; } flush(estate.id, say).then(paintQueue); }, 10000);
  flush(estate.id, say).then(paintQueue);
  paintQueue();
  return h('div', { class: 'stack' }, estatePick || h('p', { class: 'eyebrow' }, 'On duty at ' + estate.name), notice, h('div', { class: 'card pad' }, form));
}

async function logView(ctx) {
  const { security } = ctx.me;
  if (!security.length) return noAccess(ctx, 'An estate manager adds security staff by phone number or email.');
  let estate = security[0];
  try { estate = security.find((e) => e.id === sessionStorage.getItem(KEY)) || estate; } catch { /* fine */ }
  const { log } = await get(`/residence/estates/${estate.id}/gate/log`);
  return h('div', { class: 'stack' }, h('p', { class: 'eyebrow' }, estate.name + ' · last 24 hours'),
    log.length ? h('div', { class: 'list' }, log.map((r) => h('div', { class: 'logrow' }, h('span', { class: 't' }, hhmm(r.at)),
      h('div', { class: 'grow' }, h('b', {}, `${r.text}${r.house ? ' · ' + r.house : ''}`), h('span', { class: 's' }, [r.name || (r.type ? r.type : ''), r.arrived ? `${r.arrived} in` + (r.expected && r.expected !== r.arrived ? ` (expected ${r.expected})` : '') : '', r.confirmed_by ? 'phoned resident' : ''].filter(Boolean).join(' · ')))))) : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'Nothing at the gate yet today.')));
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
    mount(root, h('p', { class: 'eyebrow' }, estate.name), h('h2', {}, 'Messages'),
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
  tabs: [{ id: 'gate', label: 'Gate' }, { id: 'log', label: 'Log' }, { id: 'messages', label: 'Messages' }, { id: 'notices', label: 'Notices' }],
  build: (ctx, id) => (id === 'log' ? logView(ctx) : id === 'notices' ? noticesView() : id === 'messages' ? messagesView(ctx) : gateView(ctx))
});

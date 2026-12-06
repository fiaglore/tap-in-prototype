// A small chat panel shared by the resident ("Security") and the gate ("Messages"). Polls while it is on screen; no sockets.
import { h, mount } from '/js/dom.js';

const hhmm = (t) => new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const day = (t) => new Date(t * 1000).toLocaleDateString([], { day: 'numeric', month: 'short' });

// load() -> messages [{id, from: 'me'|'resident'|'security', body, at}]; send(text) -> posts one. quick: canned lines the sender can tap.
export function chatPanel({ load, send, quick = [], theirs = 'Security', placeholder = 'Write a message' }) {
  const list = h('div', { class: 'chat-list', role: 'log', 'aria-live': 'polite' });
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  const box = h('textarea', { class: 'input', rows: '2', maxlength: '500', placeholder, 'aria-label': 'Message' });
  const btn = h('button', { class: 'btn primary', type: 'submit' }, 'Send');
  let last = '';
  async function draw(force) {
    try {
      const msgs = await load();
      const sig = msgs.map((m) => m.id).join(',');
      if (sig === last && !force) return;
      last = sig;
      const nearEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
      let prev = '';
      mount(list, msgs.length ? msgs.map((m) => {
        const d = day(m.at), head = d !== prev ? (prev = d, h('div', { class: 'chat-day' }, d)) : null;
        return [head, h('div', { class: 'chat-msg ' + (m.from === 'me' ? 'mine' : 'theirs') },
          m.from !== 'me' && h('span', { class: 'chat-who' }, m.from === 'resident' ? 'Resident' : theirs), h('p', {}, m.body), h('span', { class: 'chat-at' }, hhmm(m.at)))];
      }) : h('p', { class: 'muted', style: 'padding:12px' }, 'No messages yet.'));
      if (nearEnd || force) list.scrollTop = list.scrollHeight;
    } catch (ex) { if (ex.status === 401) location.reload(); }
  }
  async function post(text) {
    const body = text.trim();
    if (!body) return;
    err.hidden = true; btn.disabled = true;
    try { await send(body); box.value = ''; await draw(true); } catch (ex) { err.textContent = ex.message || 'Could not send.'; err.hidden = false; }
    btn.disabled = false;
  }
  const form = h('form', { class: 'chat-form', onsubmit: (e) => { e.preventDefault(); post(box.value); } },
    quick.length > 0 && h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, quick.map((q) => h('button', { type: 'button', class: 'chip pick', onclick: () => post(q) }, q))),
    box, err, h('div', {}, btn));
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); post(box.value); } });
  const root = h('div', { class: 'card pad chat' }, list, form);
  draw(true);
  const timer = setInterval(() => { if (!root.isConnected) { clearInterval(timer); return; } if (!document.hidden) draw(false); }, 5000);
  return root;
}

// "Messages": the owner of an event or office writes to the people who hold a pass, or to a group of them. It reaches their Tap In inbox
// and phone. A confirm step says exactly how many people will get it. Kept apart from organiser.js, which is already very large.
import { h, mount, toast, ago } from '/js/dom.js';
import { get, post } from '/js/api.js';

const fail = (box, ex) => mount(box, h('div', { class: 'error', role: 'alert' }, ex.message || String(ex)));

// A small confirm box (not window.confirm: it has to say who and how many, and look like the rest of the console).
function confirmBox({ title, text, yes, no }) {
  return new Promise((resolve) => {
    const keep = h('button', { class: 'btn ghost', type: 'button' }, no);
    const go = h('button', { class: 'btn primary', type: 'button' }, yes);
    const box = h('div', { class: 'msg-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h3', {}, title), h('p', {}, text), h('div', { class: 'msg-dlg-actions' }, go, keep), h('small', {}, 'A message cannot be taken back once it is sent.'));
    const scrim = h('div', { class: 'msg-scrim' }, box);
    const done = (v) => { document.removeEventListener('keydown', esc); scrim.remove(); resolve(v); };
    const esc = (e) => { if (e.key === 'Escape') done(false); };
    keep.addEventListener('click', () => done(false)); go.addEventListener('click', () => done(true));
    scrim.addEventListener('click', (e) => { if (e.target === scrim) done(false); });
    document.addEventListener('keydown', esc);
    document.body.append(scrim); keep.focus();
  });
}

export async function tabMessages(body, data) {
  const id = data.event.id;
  const office = data.event.kind === 'workplace';
  const owner = !data.role || data.role === 'owner';
  const who = office ? 'staff' : 'attendees';
  const box = h('div', {});
  const formBox = h('div', {});
  body.append(box, formBox);
  let info = null;

  async function load() {
    let res;
    try { [res, info] = await Promise.all([get(`/events/${id}/messages`), get(`/events/${id}/messages/audiences`)]); } catch (ex) { return fail(box, ex); }
    const rows = res.messages;
    const todayCount = rows.filter((m) => m.created_at > Date.now() / 1000 - 86400).length;
    const last = rows[0];
    box.replaceChildren(
      h('div', { class: 'fin-hero compact' },
        h('div', { class: 'fin-hero-top' }, h('span', { class: 'fin-hero-label' }, office ? 'Messages to staff' : 'Messages to attendees'),
          owner && h('button', { class: 'fin-hero-btn', type: 'button', onclick: () => openForm() }, 'New message')),
        h('div', { class: 'fin-hero-num' }, String(rows.length), h('small', {}, rows.length === 1 ? ' sent' : ' sent')),
        h('div', { class: 'fin-hero-sub' }, last ? `Last: ${ago(last.created_at)} \u00b7 read by ${pct(last)}` : `Nothing sent yet. ${owner ? 'You can send up to ' + res.per_day + ' a day.' : ''}`)),
      h('div', { class: 'fin-section' }, h('h3', {}, 'Sent messages'), h('span', {}, owner ? `${Math.max(0, res.per_day - todayCount)} left today` : '')),
      rows.length ? h('div', { class: 'msg-list' }, rows.map((m) => h('div', { class: 'msg-row' },
        h('i', { 'aria-hidden': 'true' }),
        h('div', {}, h('b', {}, m.title), h('span', {}, `${m.audience_label} \u00b7 ${m.recipients} ${m.recipients === 1 ? 'person' : 'people'} \u00b7 ${ago(m.created_at)}`), h('p', {}, m.body)),
        h('em', {}, m.recipients ? pct(m) + ' read' : '')))) : h('p', { class: 'hint' }, 'Messages you send show here, with how many people have read them.'),
      h('p', { class: 'hint', style: 'margin-top:12px' }, `People get it in their Tap In inbox and as a phone alert. Anyone who has turned off ${office ? 'office' : 'event'} alerts in their settings is skipped.`));
  }
  const pct = (m) => (m.recipients ? Math.round((m.read / m.recipients) * 100) + '%' : '0%');

  function openForm() {
    if (!info) return;
    let pick = 'all';
    const chips = h('div', { class: 'msg-chips', role: 'group', 'aria-label': 'Send to' });
    const draw = () => chips.replaceChildren(...info.audiences.map((a) => h('button', { class: 'msg-chip', type: 'button', 'aria-pressed': String(a.key === pick), disabled: a.count === 0, onclick: () => { pick = a.key; draw(); update(); } }, `${a.label} \u00b7 ${a.count}`)));
    const title = h('input', { class: 'input', maxlength: '80', required: true, placeholder: office ? 'e.g. Fire drill at 2 pm' : 'e.g. Doors now open at 6 pm', 'aria-label': 'Title' });
    const text = h('textarea', { class: 'input', rows: '4', maxlength: '300', required: true, placeholder: 'What do people need to know?', 'aria-label': 'Message' });
    const counter = h('small', {}, '0 / 300');
    text.addEventListener('input', () => { counter.textContent = `${text.value.length} / 300`; });
    const push = h('input', { type: 'checkbox', checked: true });
    const mail = h('input', { type: 'checkbox', disabled: !info.email_ready });
    const err = h('div', { class: 'error', role: 'alert', hidden: true });
    const send = h('button', { class: 'btn primary', type: 'submit' }, '');
    const count = () => (info.audiences.find((a) => a.key === pick) || {}).count || 0;
    const update = () => { send.textContent = `Review and send to ${count()} ${count() === 1 ? 'person' : 'people'}`; };
    const form = h('form', { class: 'card msg-form', onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true;
      const n = count(), a = info.audiences.find((x) => x.key === pick);
      if (!(await confirmBox({ title: `Send to ${n} ${n === 1 ? 'person' : 'people'}?`, text: `\u201c${title.value.trim()}\u201d goes to ${a.label.toLowerCase()} right now.`, yes: `Send to ${n} ${n === 1 ? 'person' : 'people'}`, no: 'Keep editing' }))) return;
      send.disabled = true;
      try {
        const r = await post(`/events/${id}/messages`, { audience: pick, title: title.value, body: text.value, push: push.checked, email: mail.checked && !mail.disabled, expect: n });
        toast(`Sent to ${r.message.recipients} ${r.message.recipients === 1 ? 'person' : 'people'}`);
        formBox.replaceChildren(); await load();
      } catch (ex) {
        err.textContent = ex.message; err.hidden = false; send.disabled = false;
        if (ex.status === 409) { try { info = await get(`/events/${id}/messages/audiences`); draw(); update(); } catch { /* keep the old numbers */ } }
      }
    } },
      h('h3', {}, office ? 'Message staff' : 'New message'),
      h('div', { class: 'field' }, h('label', {}, 'Send to'), chips),
      h('div', { class: 'field' }, h('label', {}, 'Title'), title),
      h('div', { class: 'field' }, h('label', { class: 'spread' }, h('span', {}, 'Message'), counter), text),
      h('div', { class: 'msg-how' }, h('label', {}, h('span', {}, 'In the Tap In app'), h('input', { type: 'checkbox', checked: true, disabled: true })),
        h('label', {}, h('span', {}, 'Phone alert'), push),
        h('label', {}, h('span', {}, 'Email too', !info.email_ready && h('small', {}, ' (email is not set up yet)')), mail)),
      err, h('div', { class: 'row', style: 'gap:8px;margin-top:10px' }, send, h('button', { class: 'btn ghost', type: 'button', onclick: () => formBox.replaceChildren() }, 'Cancel')));
    draw(); update();
    formBox.replaceChildren(form); title.focus();
    form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  await load();
}

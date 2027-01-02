// Add and verify a phone number on a signed-in account (some events need one to get tickets).
import { h, mount } from '/js/dom.js';
import { post } from '/js/api.js';

export function phoneVerify(root, { title = 'Add your phone number', lede = 'This event needs a verified phone number. We text you a code.', onDone, onCancel }) {
  let phone = '';
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  const say = (m) => { err.textContent = m; err.hidden = !m; };
  function stepPhone() {
    const input = h('input', { class: 'input', type: 'tel', inputmode: 'tel', autocomplete: 'tel', placeholder: '0803 412 7790', 'aria-label': 'Phone number', required: true });
    mount(root, h('form', { class: 'card pad', style: 'display:grid;gap:10px', onsubmit: async (e) => {
      e.preventDefault(); say('');
      const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
      try { const r = await post('/me/phone/request', { phone: input.value }); phone = input.value; stepCode(r.dev_code); }
      catch (ex) { say(ex.message); btn.disabled = false; }
    } }, h('h2', {}, title), h('p', { class: 'muted' }, lede), input, err,
      h('div', { class: 'row', style: 'gap:8px' }, h('button', { class: 'btn primary', type: 'submit' }, 'Text me a code'), onCancel && h('button', { class: 'btn ghost', type: 'button', onclick: onCancel }, 'Not now'))));
    input.focus();
  }
  function stepCode(dev) {
    const input = h('input', { class: 'input', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', placeholder: '6-digit code', 'aria-label': 'Code', required: true });
    mount(root, h('form', { class: 'card pad', style: 'display:grid;gap:10px', onsubmit: async (e) => {
      e.preventDefault(); say('');
      const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
      try { await post('/me/phone/verify', { phone, code: input.value }); onDone(); }
      catch (ex) { say(ex.message); btn.disabled = false; }
    } }, h('h2', {}, 'Enter the code'), h('p', { class: 'muted' }, 'We sent a code to ' + phone + '.' + (dev ? ' (Test mode: ' + dev + ')' : '')), input, err,
      h('div', { class: 'row', style: 'gap:8px' }, h('button', { class: 'btn primary', type: 'submit' }, 'Verify'), h('button', { class: 'btn ghost', type: 'button', onclick: stepPhone }, 'Use a different number'))));
    input.focus();
  }
  stepPhone();
}

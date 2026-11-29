// Tap In for Business: one person can be both Staff and Admin. Moving between the two reuses the account that is already signed in,
// so there is no sign-in link to wait for. This strip says so, and offers a different email for this side.
import { h } from '/js/dom.js';

export function showLinkBar({ who, side, other, onChange }) {
  const old = document.getElementById('linkbar');
  if (old) old.remove();
  const bar = h('div', { id: 'linkbar', role: 'status', class: 'notice', style: 'background:var(--deep);color:var(--fg);border:1px solid var(--line);position:fixed;z-index:70;left:10px;right:10px;top:max(10px,env(safe-area-inset-top));max-width:520px;margin:0 auto;box-shadow:0 12px 34px rgba(0,0,0,.35);display:flex;gap:10px;align-items:flex-start' },
    h('div', { style: 'flex:1' },
      h('strong', {}, `Signed in as ${who}`),
      h('div', { class: 'hint', style: 'margin-top:2px' }, `Same account as ${other}. Use a different email for ${side}?`),
      h('div', { class: 'row', style: 'margin-top:8px;gap:8px' },
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => { bar.remove(); onChange(); } }, 'Use a different email'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: () => bar.remove() }, 'Keep it'))),
    h('button', { class: 'btn ghost small', type: 'button', 'aria-label': 'Dismiss', onclick: () => bar.remove() }, '×'));
  document.body.append(bar);
  setTimeout(() => { if (bar.isConnected) bar.remove(); }, 14000);
}

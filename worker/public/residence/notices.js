// The estate notice board, read-only: shown to residents and to the gate. Managers post from their own page.
import { h } from '/js/dom.js';
import { get } from '/js/api.js';

export const when = (t) => new Date(t * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });

export function noticeCard(n, actions) {
  return h('div', { class: 'card pad notice' },
    h('div', { class: 'row', style: 'justify-content:space-between;gap:8px;align-items:flex-start' },
      h('div', {}, h('p', { class: 'eyebrow' }, [n.estate, when(n.created_at)].filter(Boolean).join(' · ')), h('h3', {}, n.title)),
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, n.pinned && h('span', { class: 'chip warn' }, 'Pinned'), n.audience === 'residents' && h('span', { class: 'chip' }, 'Residents only'))),
    n.body && h('p', { style: 'white-space:pre-wrap;margin:6px 0 0' }, n.body),
    n.expires_at && h('p', { class: 'hint', style: 'margin-top:6px' }, 'Up until ' + when(n.expires_at)),
    actions);
}

export async function noticesView() {
  const { notices } = await get('/residence/notices');
  return h('div', { class: 'stack' }, h('h2', {}, 'Notices'),
    notices.length ? notices.map((n) => noticeCard(n)) : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'No notices right now. When your estate manager posts one, it shows here and you get an alert.')));
}

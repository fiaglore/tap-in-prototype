// Parcel log cards, shared by the gate and the residents.
import { h } from '/js/dom.js';

const when = (t) => new Date(t * 1000).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function parcelCard(p, actions) {
  const done = p.status === 'collected';
  return h('div', { class: 'card pad parcel' + (done ? ' done' : '') },
    h('div', { class: 'row', style: 'justify-content:space-between;gap:8px;align-items:flex-start' },
      h('div', {}, h('p', { class: 'eyebrow' }, [p.house ? 'House ' + p.house : '', p.estate, when(p.created_at)].filter(Boolean).join(' \u00b7 ')), h('h3', {}, [p.courier, p.description].filter(Boolean).join(' \u00b7 ') || 'Parcel')),
      h('span', { class: 'chip ' + (done ? 'ok' : 'warn') }, done ? 'Collected' : 'At the gate')),
    done && h('p', { class: 'hint', style: 'margin-top:6px' }, 'Collected ' + when(p.collected_at) + (p.collected_by ? ' by ' + p.collected_by : '')),
    actions);
}

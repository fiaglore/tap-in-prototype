// Resident reports: the resident sends one, the manager moves it along. The card is shared so both sides read it the same way.
import { h } from '/js/dom.js';

export const CATEGORIES = { security: 'Security', power: 'Power', water: 'Water', roads: 'Roads and drainage', waste: 'Waste', noise: 'Noise and nuisance', other: 'Something else' };
export const STATUS = { open: ['Received', ''], in_progress: ['Being handled', 'warn'], resolved: ['Resolved', 'ok'] };
const day = (t) => new Date(t * 1000).toLocaleDateString([], { day: 'numeric', month: 'short' });

export function reportCard(r, { manager = false, actions = null } = {}) {
  const [label, tone] = STATUS[r.status] || [r.status, ''];
  return h('div', { class: 'card pad report' + (r.status === 'resolved' ? ' done' : '') },
    h('div', { class: 'row', style: 'justify-content:space-between;gap:8px;align-items:flex-start' },
      h('div', {}, h('p', { class: 'eyebrow' }, [r.category_label, manager ? (r.house ? 'House ' + r.house : '') + (r.reporter ? ' \u00b7 ' + r.reporter : '') : r.estate, day(r.created_at)].filter(Boolean).join(' \u00b7 ')), h('h3', {}, r.title)),
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;justify-content:flex-end' }, r.urgent && r.status !== 'resolved' && h('span', { class: 'chip bad' }, 'Urgent'), h('span', { class: 'chip ' + tone }, label))),
    r.details && h('p', { style: 'white-space:pre-wrap;margin:6px 0 0' }, r.details),
    r.note && h('p', { class: 'report-note' }, h('b', {}, manager ? 'Your note: ' : 'Estate manager: '), r.note),
    actions);
}

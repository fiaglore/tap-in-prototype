// Shared by the resident and manager pages: money and time formatting, and the little switch between sections.
import { h } from '/js/dom.js';

export const naira = (k) => '\u20A6' + (k / 100).toLocaleString('en-NG', { minimumFractionDigits: k % 100 ? 2 : 0 });
export const day = (t) => new Date(t * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
export const clock = (t) => new Date(t * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
export const dayTime = (t) => new Date(t * 1000).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const minText = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
export const toMin = (s) => { const [a, b] = String(s || '0:0').split(':'); return (+a || 0) * 60 + (+b || 0); };

// A row of buttons that picks one section. options: [[id, label]]
export function segments(options, current, onPick) {
  return h('div', { class: 'seg', role: 'tablist' }, options.map(([id, label]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === current), class: id === current ? 'on' : '', onclick: () => onPick(id) }, label)));
}

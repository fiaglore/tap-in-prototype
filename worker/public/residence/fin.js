// The hero card used across the Residence screens (the same look as the Resident home): a label, one big number, a line under it and an optional button.
import { h } from '/js/dom.js';

export function finHero({ label, num, sub, button }) {
  const btn = button && (button.href
    ? h('a', { class: 'fin-hero-btn', href: button.href }, button.text)
    : h('button', { class: 'fin-hero-btn', type: 'button', onclick: button.onclick }, button.text));
  return h('div', { class: 'fin-hero' },
    h('div', { class: 'fin-hero-top' }, h('span', { class: 'fin-hero-label' }, label), btn),
    h('div', { class: 'fin-hero-num' }, String(num)),
    h('div', { class: 'fin-hero-sub' }, sub));
}

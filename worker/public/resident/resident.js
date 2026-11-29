// Resident side. Phase 1: your homes. (Visitors, regulars and approvals come with the next phases.)
import { h } from '/js/dom.js';
import { noAccess, startSide } from '/residence/side.js';

startSide({
  side: 'resident', title: 'Your home', tabs: [{ id: 'home', label: 'Home' }], defaultTab: 'home',
  build: async (ctx) => {
    const { resident } = ctx.me;
    if (!resident.length) return noAccess(ctx, 'Your estate manager adds residents by phone number or email. Ask them to add the one you signed in with, and your home will appear here.');
    return h('div', { class: 'stack' },
      resident.map((r) => h('div', { class: 'card pad' },
        h('p', { class: 'eyebrow' }, r.estate.name + (r.estate.city ? ' · ' + r.estate.city : '')),
        h('h2', {}, r.unit.label), h('span', { class: 'chip tag-role' }, r.role))),
      h('div', { class: 'card pad coming' }, h('h3', {}, 'Visitors'), h('p', { class: 'muted', style: 'margin-top:6px' }, 'Inviting visitors with a one-word pass, and approving people at the gate, is the next release. Nothing for you to do yet.')),
      h('p', { class: 'hint' }, 'You see only your own home. Other residents cannot see your name or your visitors. Your estate manager can see who lives in each house.'));
  }
});

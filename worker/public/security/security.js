// Security side. Phase 1: which estates you guard. (The gate screen arrives in the next phase.)
import { h } from '/js/dom.js';
import { noAccess, startSide } from '/residence/side.js';

startSide({
  side: 'security', title: 'The gate', tabs: [{ id: 'gate', label: 'Gate' }], defaultTab: 'gate',
  build: async (ctx) => {
    const { security } = ctx.me;
    if (!security.length) return noAccess(ctx, 'An estate manager adds security staff by phone number or email. Ask yours to add the one you signed in with.');
    return h('div', { class: 'stack' },
      security.map((e) => h('div', { class: 'card pad' }, h('p', { class: 'eyebrow' }, 'On duty at'), h('h2', {}, e.name), e.city && h('p', { class: 'muted' }, e.city))),
      h('div', { class: 'card pad coming' }, h('h3', {}, 'Gate screen'), h('p', { class: 'muted', style: 'margin-top:6px' }, 'Checking visitors in (the house and the word they say) is the next release. Guards will never see the word, only whether it is valid and who it is for.')));
  }
});

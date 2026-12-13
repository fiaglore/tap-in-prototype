// The Events app's home: one full-screen event at a time, swiped up like a reel. Each slide is the event's cover picture (or generated
// colour art when the organiser has not added one), what it is, when and where, the price and a Get ticket button. Category chips filter it.
import { h, mount, wordmarkText } from '/js/dom.js';
import { get } from '/js/api.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CATEGORY_LABEL = { music: 'Music', festival: 'Festivals', nightlife: 'Nightlife', sports: 'Sports', conference: 'Talks', exhibition: 'Exhibitions', education: 'Education', networking: 'Networking', religious: 'Faith', private: 'Private', other: 'Other' };
const naira = (kobo) => (kobo > 0 ? 'From ₦' + (kobo / 100).toLocaleString('en-NG') : 'Free entry');
const hash = (s) => { let x = 7; for (const c of String(s)) x = (x * 31 + c.charCodeAt(0)) >>> 0; return x; };
const when = (sec) => {
  if (!sec) return 'Date to be announced';
  const d = new Date(sec * 1000), h12 = d.getHours() % 12 || 12;
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} · ${h12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
};
// With no picture, each event still gets its own colours, so no two slides look the same.
function art(e) {
  const a = hash(e.id) % 360, b = (a + 70 + (hash(e.name) % 90)) % 360, c = (a + 200) % 360;
  return `radial-gradient(60% 40% at 20% 18%,hsl(${a} 85% 55% / .85),transparent 70%),radial-gradient(55% 40% at 85% 40%,hsl(${b} 85% 55% / .7),transparent 70%),radial-gradient(70% 45% at 40% 78%,hsl(${c} 80% 45% / .75),transparent 72%),#12081c`;
}
const ICON = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.appendChild(p); return s; };

export function startReel(box) {
  document.body.classList.add('reel-mode');
  const f = { q: '', category: '' };
  let facets = [], seq = 0, searchOpen = false;
  const top = h('div', { class: 'reel-top' });
  const rail = h('div', { class: 'reel-rail', 'aria-hidden': 'true' });
  box.before(top); box.after(rail);

  function slide(e, i, n) {
    const state = e.sold_out ? 'Sold out' : e.sales === 'upcoming' ? 'Sales open soon' : e.sales === 'closed' ? 'Sales closed' : '';
    const canBuy = !e.sold_out && e.sales !== 'closed';
    const bg = e.cover
      ? h('img', { class: 'sl-img', src: e.cover, alt: '', loading: i < 2 ? 'eager' : 'lazy', decoding: 'async' })
      : h('div', { class: 'sl-art', style: 'background:' + art(e) });
    return h('article', { class: 'slide', 'data-i': String(i), 'aria-label': e.name },
      bg, h('div', { class: 'sl-shade' }),
      h('div', { class: 'sl-body' },
        h('div', { class: 'sl-tags' }, e.category && h('span', {}, CATEGORY_LABEL[e.category] || e.category), state && h('span', { class: 'hot' }, state)),
        h('h2', {}, e.name),
        h('p', { class: 'sl-line' }, ICON('M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z'), when(e.starts_at)),
        [e.venue, e.city].filter(Boolean).length ? h('p', { class: 'sl-line' }, ICON('M12 21s-6-5.2-6-10a6 6 0 0 1 12 0c0 4.8-6 10-6 10zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'), [e.venue, e.city].filter(Boolean).join(', ')) : null,
        h('div', { class: 'sl-buy' },
          canBuy ? h('a', { class: 'sl-cta', href: '/e/?id=' + encodeURIComponent(e.id) }, 'Get ticket') : h('a', { class: 'sl-cta off', href: '/e/?id=' + encodeURIComponent(e.id) }, state || 'Details'),
          e.from_kobo !== null && e.from_kobo !== undefined && h('b', {}, naira(e.from_kobo))),
        i === 0 && n > 1 && h('p', { class: 'sl-hint' }, 'Swipe up for the next event')));
  }

  function chips() {
    const chip = (label, val) => h('button', { type: 'button', class: 'rchip', 'aria-pressed': f.category === val ? 'true' : 'false', onclick: () => { f.category = val; load(); } }, label);
    const q = h('input', { class: 'rsearch', type: 'search', placeholder: 'Search events, venues, cities', 'aria-label': 'Search events', value: f.q, enterkeyhint: 'search' });
    let t = null; q.addEventListener('input', () => { f.q = q.value.trim(); clearTimeout(t); t = setTimeout(load, 300); });
    mount(top,
      h('div', { class: 'reel-bar' }, h('a', { class: 'reel-logo', href: '/', 'aria-label': 'Tap In' }, wordmarkText()),
        h('button', { type: 'button', class: 'ricon', 'aria-label': 'Search', 'aria-expanded': String(searchOpen), onclick: () => { searchOpen = !searchOpen; chips(); if (searchOpen) document.querySelector('.rsearch').focus(); } }, ICON('M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5'))),
      searchOpen && q,
      h('div', { class: 'rchips', role: 'group', 'aria-label': 'Categories' }, chip('All', ''), facets.map((c) => chip(CATEGORY_LABEL[c] || c, c))));
  }

  function dots(n, at) {
    mount(rail, Array.from({ length: Math.min(n, 12) }, (_, k) => h('i', { class: k === at ? 'on' : '' })));
  }
  box.addEventListener('scroll', () => {
    const i = Math.round(box.scrollTop / Math.max(1, box.clientHeight));
    const on = rail.querySelector('.on'); const dotsAll = [...rail.children];
    if (dotsAll[i] && dotsAll[i] !== on) { if (on) on.classList.remove('on'); dotsAll[i].classList.add('on'); }
    const hint = box.querySelector('.sl-hint'); if (hint && box.scrollTop > 40) hint.remove();
  }, { passive: true });

  function load() {
    const mine = ++seq, qs = new URLSearchParams();
    for (const [k, v] of Object.entries(f)) if (v) qs.set(k, v);
    get('/public/events' + (qs.toString() ? '?' + qs : '')).then((r) => {
      if (mine !== seq) return;
      const same = JSON.stringify(facets) === JSON.stringify(r.facets.categories);
      facets = r.facets.categories;
      if (!same || !top.firstChild) { const focused = document.activeElement && document.activeElement.classList.contains('rsearch'); if (!focused) chips(); }
      box.scrollTop = 0;
      if (!r.events.length) {
        dots(0, 0);
        return mount(box, h('section', { class: 'slide empty' }, h('div', { class: 'sl-art', style: 'background:' + art({ id: 'none', name: 'none' }) }), h('div', { class: 'sl-shade' }),
          h('div', { class: 'sl-body' }, h('h2', {}, f.q || f.category ? 'Nothing matches' : 'No upcoming events yet'),
            h('p', { class: 'sl-line' }, f.q || f.category ? 'Try another category or search.' : 'Check back soon, or run your own.'),
            f.q || f.category ? h('button', { type: 'button', class: 'sl-cta', onclick: () => { f.q = ''; f.category = ''; searchOpen = false; load(); chips(); } }, 'Clear filters') : h('a', { class: 'sl-cta', href: '/organiser/' }, 'Organiser sign in'))));
      }
      mount(box, r.events.map((e, i) => slide(e, i, r.events.length)));
      dots(r.events.length, 0);
    }).catch((ex) => mount(box, h('div', { class: 'error', style: 'margin:90px 20px' }, ex.message || 'Could not load events. Try again.')));
  }
  load();
}

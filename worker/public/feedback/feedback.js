// "How was it?" Opened from the bell after an event. Needs the app sign-in (people who came have a pass, so they have one).
import { h, mount, toast } from '/js/dom.js';
import { get, post } from '/js/api.js';

const root = document.getElementById('root');
const id = decodeURIComponent(location.hash.slice(1));
const head = (ev) => [h('a', { class: 'btn ghost small', href: '/app/#passes', style: 'margin-bottom:10px' }, 'Back'), h('div', { class: 'inv-head' }, h('p', { class: 'eyebrow' }, 'Tap In'), h('h1', {}, ev ? ev.name : 'How was it?'))];

async function start() {
  if (!id) return mount(root, ...head(), h('div', { class: 'card pad' }, h('p', {}, 'Open this from the notification after the event.')));
  let r;
  try { r = await get(`/events/${encodeURIComponent(id)}/my-feedback`); }
  catch (ex) {
    if (ex.status === 401) return mount(root, ...head(), h('div', { class: 'card pad' }, h('p', {}, 'Sign in to the Tap In app first, then open this again.'), h('a', { class: 'btn primary', href: '/app/' }, 'Open Tap In')));
    return mount(root, ...head(), h('div', { class: 'card pad' }, h('p', { class: 'error' }, ex.message)));
  }
  if (!r.can_rate) return mount(root, ...head(r.event), h('div', { class: 'card pad' }, h('p', {}, r.attended ? 'The organiser is not collecting feedback for this event.' : 'Feedback is for people who came to the event.')));
  let rating = r.given ? r.given.rating : 0; const tags = new Set(r.given ? r.given.tags : []);
  const stars = h('div', { class: 'fb-stars', role: 'group', 'aria-label': 'Rating' });
  const drawStars = () => mount(stars, ...[1, 2, 3, 4, 5].map((n) => h('button', { type: 'button', class: n <= rating ? 'on' : '', 'aria-label': n + (n === 1 ? ' star' : ' stars'), 'aria-pressed': String(n === rating), onclick: () => { rating = n; drawStars(); } }, '\u2605')));
  drawStars();
  const tagBox = h('div', { class: 'fb-tags', role: 'group', 'aria-label': 'What stood out' });
  const drawTags = () => mount(tagBox, ...Object.entries(r.tags).map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(tags.has(k)), onclick: () => { tags.has(k) ? tags.delete(k) : tags.add(k); drawTags(); } }, l)));
  drawTags();
  const note = h('textarea', { class: 'input', rows: '3', maxlength: '600', placeholder: 'Anything else? (optional)', 'aria-label': 'Comment' }, r.given && r.given.comment || '');
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  mount(root, ...head(r.event), h('form', { class: 'card pad', onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true;
    if (!rating) { err.textContent = 'Tap a star first.'; err.hidden = false; return; }
    const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
    try { await post(`/events/${encodeURIComponent(id)}/feedback`, { rating, tags: [...tags], comment: note.value }); done(r.event); }
    catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
  } }, h('p', { class: 'muted', style: 'text-align:center' }, r.given ? 'You already answered. You can change it.' : 'How was it? The organiser sees your answer but not your name.'), stars,
    h('p', { class: 'eyebrow' }, 'What stood out?'), tagBox, note, err, h('div', { style: 'margin-top:12px' }, h('button', { class: 'btn primary block', type: 'submit' }, 'Send'))));
}
function done(ev) { mount(root, ...head(ev), h('div', { class: 'card pad fb-done' }, h('h2', {}, 'Thank you'), h('p', { class: 'muted' }, 'Your answer has gone to the organiser.'), h('a', { class: 'btn primary', href: '/app/#passes' }, 'Back to my passes'))); }
start();

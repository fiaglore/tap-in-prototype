// A compact house picker: one field with a drop-down arrow. Open it to see the estate's houses in a short scrolling list (about six rows
// tall, however many houses there are), or type to narrow it. Used by residents joining from a link and by the guard at the gate.
//
//   const p = housePicker({ id: 'jn-house', label: 'Your house', load: (q) => post(...).then(r => r), onChange: (house) => ... });
//   parent.append(p.el); p.selected() -> { id, label } | null; p.select(house); p.focus();
//
// load(q) answers { houses: [{ id, label }], total }. With nothing typed it returns the whole list (up to a few hundred), and the
// picker filters it on the phone as people type, so it works on a weak signal. For a bigger estate it asks again with what was typed.
import { h, mount } from '/js/dom.js';

export function housePicker({ id, label = 'House', placeholder = 'Choose a house', load, onChange = () => {} }) {
  let all = [], total = 0, shown = [], selected = null, open = false, active = -1, loaded = false, timer = 0, seq = 0;
  const listId = id + '-list';
  const input = h('input', { class: 'input picker-input', id, type: 'text', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': listId, 'aria-autocomplete': 'list', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder, 'aria-label': label });
  const caret = h('button', { class: 'picker-caret', type: 'button', tabindex: '-1', 'aria-label': 'Show houses' });
  const list = h('ul', { class: 'picker-list', id: listId, role: 'listbox', 'aria-label': label });
  const note = h('p', { class: 'picker-note', 'aria-live': 'polite' });
  const panel = h('div', { class: 'picker-panel', hidden: true }, list, note);
  const el = h('div', { class: 'picker' }, h('div', { class: 'picker-box' }, input, caret), panel);

  const sameName = (t) => all.find((x) => x.label.toLowerCase() === t.toLowerCase());
  const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}/\- ]+/gu, ' ').replace(/\s+/g, ' ').trim();

  function filter(text) {
    const q = norm(text);
    const base = !q ? all : all.filter((x) => norm(x.label).includes(q));
    return base.sort ? base.slice().sort((a, b) => (norm(b.label) === q) - (norm(a.label) === q) || (norm(b.label).startsWith(q)) - (norm(a.label).startsWith(q)) || 0) : base;
  }
  function paint() {
    input.setAttribute('aria-expanded', String(open)); panel.hidden = !open; caret.classList.toggle('up', open);
    if (!open) return;
    mount(list, shown.length ? shown.map((x, i) => h('li', { role: 'option', id: id + '-o' + i, class: 'picker-opt' + (i === active ? ' active' : ''), 'aria-selected': String(selected && selected.id === x.id), onpointerdown: (e) => { e.preventDefault(); choose(x); } }, x.label)) : h('li', { class: 'picker-none', role: 'presentation' }, 'No house with that name. Check it, or ask your manager.'));
    note.textContent = total > shown.length && shown.length ? `Showing ${shown.length} of ${total}. Type to narrow it down.` : (total > 8 ? `${shown.length} of ${total} houses. Type to narrow it down.` : '');
    input.setAttribute('aria-activedescendant', active >= 0 ? id + '-o' + active : '');
    const a = list.children[active]; if (a && a.scrollIntoView) a.scrollIntoView({ block: 'nearest' });
  }
  async function refresh(text) {
    const mine = ++seq;
    const q = text.trim();
    // Everything is on the phone already: filter it there. A bigger estate asks again for what was typed.
    if (loaded && (!q || total <= all.length)) { shown = filter(text); }
    else {
      try { const r = await load(q); if (mine !== seq) return; shown = r.houses; total = r.total; if (!q) { all = r.houses; loaded = true; } } catch { if (mine !== seq) return; shown = filter(text); }
    }
    active = shown.length ? 0 : -1;
    paint();
  }
  async function ensure() {
    if (loaded) return;
    try { const r = await load(''); all = r.houses; total = r.total; loaded = true; } catch { /* the first look failed: typing asks again */ }
  }
  function choose(x) { selected = x; input.value = x.label; open = false; paint(); onChange(x); }
  function show() { open = true; ensure().then(() => refresh(selected ? '' : input.value)); }

  input.addEventListener('focus', () => { if (!open) show(); input.select && input.select(); });
  input.addEventListener('click', () => { if (!open) show(); });
  input.addEventListener('input', () => {
    if (selected) { selected = null; onChange(null); }
    const exact = sameName(input.value.trim());
    open = true;
    clearTimeout(timer); timer = setTimeout(async () => { await ensure(); await refresh(input.value); const again = sameName(input.value.trim()); if (again) { selected = again; onChange(again); } }, 120);
    if (exact) { selected = exact; onChange(exact); }
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) show(); else { active = Math.min(shown.length - 1, active + 1); paint(); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); paint(); }
    else if (e.key === 'Enter' && open && active >= 0 && shown[active]) { e.preventDefault(); choose(shown[active]); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); open = false; paint(); }
    else if (e.key === 'Tab') { open = false; paint(); }
  });
  caret.addEventListener('click', () => { if (open) { open = false; paint(); } else { input.focus(); show(); } });
  document.addEventListener('pointerdown', (e) => { if (open && !el.contains(e.target)) { open = false; paint(); } });

  return { el, input, selected: () => selected, focus: () => input.focus(), select: (x) => { if (x) { selected = x; input.value = x.label; open = false; paint(); onChange(x); } }, reload: () => { loaded = false; all = []; shown = []; total = 0; },
    clear: () => { selected = null; input.value = ''; open = false; paint(); onChange(null); } };
}

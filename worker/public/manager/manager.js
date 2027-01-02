// Manager side: set up an estate (houses, residents, security) and see how many people have signed in.
import { h, mount, toast, download, copy } from '/js/dom.js';
import { get, patch, post, del } from '/js/api.js';
import { startSide } from '/residence/side.js';
import { finHero } from '/residence/fin.js';
import { noticeCard } from '/residence/notices.js';
import { reportCard } from '/residence/reports.js';
import { naira, day, dayTime, clock, minText, toMin, segments } from '/residence/services.js';
import { inviteMessage, currentIndex, advance } from '/residence/invite-messages.js';

const KEY = 'res-estate';
const ICONS = { people: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M17 8a2.5 2.5 0 1 1 0 5M18 14.5c2 .6 3 2.4 3 5.5', log: 'M5 4h14v16H5zM9 9h6M9 13h6M9 17h4' };
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONS[name]); s.appendChild(p); return s;
}
// The top of the Estate tab in the fintech style: how many people have signed in, and two ways to the work you do most.
const estateHero = (c) => [
  h('div', { class: 'fin-hero' },
    h('div', { class: 'fin-hero-top' }, h('span', { class: 'fin-hero-label' }, 'Residents signed in'), h('a', { class: 'fin-hero-btn', href: '#people' }, 'Add people')),
    h('div', { class: 'fin-hero-num' }, `${c.claimed}`, h('small', { style: 'font-size:20px;font-weight:700;opacity:.8' }, ` / ${c.residents}`)),
    h('div', { class: 'fin-hero-sub' }, `${c.units} houses \u00b7 ${c.security} security \u00b7 ${c.managers} ${c.managers === 1 ? 'manager' : 'managers'}`)),
  h('div', { class: 'fin-tiles' },
    h('a', { class: 'fin-tile', href: '#people' }, h('i', {}, icon('people')), h('b', {}, 'People'), h('span', {}, 'Add and manage residents')),
    h('a', { class: 'fin-tile', href: '#log' }, h('i', {}, icon('log')), h('b', {}, 'Gate log'), h('span', {}, 'Who came and went')))];
const remembered = () => { try { return sessionStorage.getItem(KEY); } catch { return null; } };
const remember = (id) => { try { sessionStorage.setItem(KEY, id); } catch { /* fine */ } };
const field = (label, input, hint) => h('div', { class: 'field' }, h('label', {}, label, input), hint && h('p', { class: 'hint' }, hint));
const fail = (box, ex) => { box.textContent = ex.message || 'Something went wrong.'; box.hidden = false; };

// The link residents register from. The code after the # never reaches our servers' logs. A link can name a house so it is already chosen.
const joinUrl = (token, unitId) => `${location.origin}${/^residence\./i.test(location.hostname) ? '/join/' : '/residence/join/'}#${token}${unitId ? '~' + unitId : ''}`;
const whatsapp = (text) => 'https://wa.me/?text=' + encodeURIComponent(text);
// A friendly message, a different one each time it is shared. A house-specific share adds the house name in front.
const joinMessage = (estate, link, house, index) => (house ? `${house}: ` : '') + inviteMessage({ estate, link }, index);

// Everything on this side needs an estate. Pick the remembered one, or ask to set one up.
async function currentEstate(ctx) {
  const { estates } = await get('/residence/estates');
  ctx.estates = estates;
  if (!estates.length) return null;
  return estates.find((e) => e.id === remembered()) || estates[0];
}

function createEstateCard(ctx, first) {
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  const name = h('input', { class: 'input', maxlength: '80', required: true, placeholder: 'Palm Court Estate' });
  const city = h('input', { class: 'input', maxlength: '60', placeholder: 'Lagos' });
  const address = h('input', { class: 'input', maxlength: '160', placeholder: 'Street or area (optional)' });
  return h('form', { class: 'card pad', onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true;
    const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
    try { const r = await post('/residence/estates', { name: name.value, city: city.value, address: address.value }); remember(r.estate.id); ctx.go('estate'); ctx.rerender(); }
    catch (ex) { fail(err, ex); btn.disabled = false; }
  } },
  h('h2', {}, first ? 'Set up your estate' : 'Set up another estate'),
  h('p', { class: 'muted', style: 'margin:6px 0 12px' }, 'Start with the name. You add houses, residents and security next.'),
  field('Estate or block name', name), field('City', city), field('Address', address), err,
  h('div', { style: 'margin-top:14px' }, h('button', { class: 'btn primary', type: 'submit' }, 'Create estate')));
}

async function estateView(ctx) {
  const est = await currentEstate(ctx);
  if (!est) return createEstateCard(ctx, true);
  const [{ estate }, { units }, { staff }, join] = await Promise.all([get('/residence/estates/' + est.id), get('/residence/estates/' + est.id + '/units'), get('/residence/estates/' + est.id + '/staff'), get('/residence/estates/' + est.id + '/join')]);
  const c = estate.counts;
  const reload = () => ctx.rerender();

  const picker = ctx.estates.length > 1 && h('select', { class: 'input', 'aria-label': 'Estate', onchange: (e) => { remember(e.target.value); reload(); } },
    ctx.estates.map((x) => h('option', { value: x.id, selected: x.id === estate.id }, x.name)));
  const steps = [[c.units > 0, 'Add the houses or flats'], [c.residents > 0, 'Add residents (People tab)'], [c.security > 0, 'Add your security team'], [c.claimed > 0, 'Residents sign in with the phone or email you listed']];

  // ----- houses -----
  const unitText = h('textarea', { class: 'input', rows: '4', placeholder: '1\n2\n12 Palm Close\nFlat 3B', 'aria-label': 'Houses, one per line' });
  const unitErr = h('div', { class: 'error', role: 'alert', hidden: true });
  const filter = h('input', { class: 'input', type: 'search', placeholder: 'Find a house', 'aria-label': 'Find a house' });
  const list = h('div', { class: 'list' });
  const drawUnits = () => {
    const q = filter.value.trim().toLowerCase();
    const shown = units.filter((u) => !q || u.label.toLowerCase().includes(q));
    mount(list, shown.length ? shown.slice(0, 150).map((u) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('b', {}, u.label), h('span', {}, u.residents ? `${u.residents} ${u.residents === 1 ? 'person' : 'people'}, ${u.claimed} signed in` : 'Empty')),
      join.enabled && h('a', { class: 'btn ghost small', href: whatsapp(joinMessage(estate.name, joinUrl(join.token, u.id), u.label)), target: '_blank', rel: 'noopener', 'aria-label': 'Invite someone to ' + u.label + ' on WhatsApp', onclick: () => setTimeout(advance, 0) }, 'WhatsApp'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
        const label = prompt('New name for this house', u.label);
        if (label === null || !label.trim() || label.trim() === u.label) return;
        try { await patch(`/residence/estates/${estate.id}/units/${u.id}`, { label }); reload(); } catch (ex) { alert(ex.message); }
      } }, 'Rename'),
      !u.residents && h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
        if (!confirm('Delete ' + u.label + '?')) return;
        try { await del(`/residence/estates/${estate.id}/units/${u.id}`); reload(); } catch (ex) { alert(ex.message); }
      } }, 'Delete'))).concat(shown.length > 150 ? [h('p', { class: 'hint' }, `Showing 150 of ${shown.length}. Search to narrow it down.`)] : [])
      : h('p', { class: 'muted' }, units.length ? 'No house matches.' : 'No houses yet.'));
  };
  filter.addEventListener('input', drawUnits); drawUnits();

  // ----- team -----
  const sContact = h('input', { class: 'input', required: true, placeholder: 'Phone or email', 'aria-label': 'Phone or email' });
  const sName = h('input', { class: 'input', maxlength: '80', placeholder: 'Name (optional)', 'aria-label': 'Name' });
  const sRole = h('select', { class: 'input', 'aria-label': 'Role' }, h('option', { value: 'security' }, 'Security (gate)'), h('option', { value: 'manager' }, 'Manager'));
  const sErr = h('div', { class: 'error', role: 'alert', hidden: true });

  return h('div', { class: 'stack' },
    ...estateHero(c),
    h('div', { class: 'card pad' },
      picker || h('p', { class: 'eyebrow' }, 'Your estate'),
      h('h2', {}, estate.name), (estate.city || estate.address) && h('p', { class: 'muted' }, [estate.address, estate.city].filter(Boolean).join(', ')),
      steps.some(([d]) => !d) && h('ul', { class: 'steps-todo', 'aria-label': 'Setup' }, steps.map(([d, t]) => h('li', { class: d ? 'done' : '' }, h('span', { class: 'tick', 'aria-hidden': 'true' }, d ? '✓' : ''), h('span', {}, t))))),
    editEstateCard(estate, reload),
    inviteCard(estate, join, reload, ctx),
    h('div', { class: 'card pad' }, h('h3', {}, 'Houses and flats'),
      h('p', { class: 'muted', style: 'margin:4px 0 10px' }, 'One per line. Houses are also created when you import residents, so you can skip this and go to People.'),
      unitText, unitErr,
      h('div', { style: 'margin-top:10px' }, h('button', { class: 'btn primary', type: 'button', onclick: async (e) => {
        unitErr.hidden = true; e.target.disabled = true;
        try {
          const r = await post(`/residence/estates/${estate.id}/units`, { text: unitText.value });
          toast(`${r.added} added` + (r.skipped.length ? `, ${r.skipped.length} already there` : '')); reload();
        } catch (ex) { fail(unitErr, ex); e.target.disabled = false; }
      } }, 'Add houses')),
      h('div', { class: 'searchbar' }, filter), list),
    h('div', { class: 'card pad' }, h('h3', {}, 'Gate staff and managers'),
      h('p', { class: 'muted', style: 'margin:4px 0 10px' }, 'They sign in with the phone or email you enter. Security see the gate screen; managers can do everything on this page.'),
      h('div', { class: 'list' }, staff.map((s) => h('div', { class: 'item' },
        h('div', { class: 'grow' }, h('b', {}, s.name || s.contact), h('span', {}, (s.name ? s.contact + ' · ' : '') + s.role)),
        h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
          if (!confirm('Remove ' + (s.name || s.contact) + ' as ' + s.role + '?')) return;
          try { await post(`/residence/estates/${estate.id}/staff/${s.id}/remove`, {}); reload(); } catch (ex) { alert(ex.message); }
        } }, 'Remove')))),
      h('form', { style: 'margin-top:12px;display:grid;gap:8px', onsubmit: async (e) => {
        e.preventDefault(); sErr.hidden = true;
        try { await post(`/residence/estates/${estate.id}/staff`, { contact: sContact.value, name: sName.value, role: sRole.value }); reload(); } catch (ex) { fail(sErr, ex); }
      } }, sContact, sName, sRole, sErr, h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Add')))),
    h('details', { class: 'card pad' }, h('summary', {}, 'Set up another estate'), h('div', { style: 'margin-top:10px' }, createEstateCard(ctx, false))));
}

// Change the estate's name, city or address.
function editEstateCard(estate, reload) {
  const name = h('input', { class: 'input', maxlength: '80', required: true, value: estate.name, 'aria-label': 'Estate or block name' });
  const city = h('input', { class: 'input', maxlength: '60', value: estate.city || '', 'aria-label': 'City' });
  const address = h('input', { class: 'input', maxlength: '160', value: estate.address || '', 'aria-label': 'Address' });
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  return h('details', { class: 'card pad' }, h('summary', {}, 'Edit estate details'),
    h('form', { style: 'margin-top:10px;display:grid;gap:8px', onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true;
      const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
      try { await patch('/residence/estates/' + estate.id, { name: name.value, city: city.value, address: address.value }); toast('Saved'); reload(); } catch (ex) { fail(err, ex); btn.disabled = false; }
    } }, field('Estate or block name', name), field('City', city), field('Address', address), err,
    h('p', { class: 'hint' }, 'Residents see the new name straight away, in their app and in alerts.'),
    h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Save'))));
}

// The link to share with residents so they register themselves.
function inviteCard(estate, join, reload, ctx) {
  const link = joinUrl(join.token);
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  const act = (fn) => async (e) => { e.target.disabled = true; err.hidden = true; try { await fn(); reload(); } catch (ex) { fail(err, ex); e.target.disabled = false; } };
  // The message that will go out. Sharing it, or asking for another, moves to the next of the rotation.
  let index = currentIndex();
  const text = () => inviteMessage({ estate: estate.name, link }, index);
  const preview = h('p', { class: 'invite-preview', 'aria-live': 'polite' });
  const wa = h('a', { class: 'btn primary', target: '_blank', rel: 'noopener', onclick: () => setTimeout(next, 0) }, 'Share on WhatsApp');
  const paint = () => { preview.textContent = text(); wa.href = whatsapp(text()); };
  const next = () => { index = advance(); paint(); };
  paint();
  return h('div', { class: 'card pad' }, h('h3', {}, 'Invite residents'),
    h('p', { class: 'muted', style: 'margin:4px 0 10px' }, 'Send residents a link. They sign in, choose their house, and you approve them. The link alone gives no access.'),
    join.pending > 0 && h('p', { style: 'margin:0 0 10px' }, h('a', { class: 'chip warn', href: '#people' }, `${join.pending} waiting for your approval`)),
    join.enabled ? [
      h('input', { class: 'input', readonly: true, value: link, 'aria-label': 'Registration link', onfocus: (e) => e.target.select() }),
      preview,
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:10px' },
        wa,
        h('button', { class: 'btn ghost', type: 'button', onclick: () => { copy(text(), 'Message copied'); next(); } }, 'Copy message'),
        h('button', { class: 'btn ghost', type: 'button', onclick: () => copy(link, 'Link copied') }, 'Copy link'),
        h('button', { class: 'btn ghost', type: 'button', onclick: next }, 'Different message')),
      h('details', { style: 'margin-top:12px' }, h('summary', {}, 'More'),
        h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:10px' },
          h('button', { class: 'btn ghost small', type: 'button', onclick: act(async () => { if (!confirm('Make a new link? The old one stops working at once, wherever it was shared.')) throw new Error('Not changed.'); await post(`/residence/estates/${estate.id}/join/rotate`, {}); }) }, 'Make a new link'),
          h('button', { class: 'btn ghost small', type: 'button', onclick: act(() => post(`/residence/estates/${estate.id}/join`, { enabled: false })) }, 'Turn the link off')),
        h('p', { class: 'hint', style: 'margin-top:8px' }, 'Anyone with the link can ask to join, so check each request before you approve it.'))]
    : [h('p', { class: 'muted' }, 'The link is off.'), h('button', { class: 'btn primary', type: 'button', style: 'margin-top:8px', onclick: act(() => post(`/residence/estates/${estate.id}/join`, { enabled: true })) }, 'Turn it on')],
    err);
}

// People who used the link and are waiting for a manager.
async function requestsCard(est, reload) {
  const { requests } = await get(`/residence/estates/${est.id}/join/requests`);
  if (!requests.length) return null;
  const ago = (t) => { const d = Math.max(0, Math.round(Date.now() / 1000 - t)); return d < 3600 ? Math.max(1, Math.round(d / 60)) + ' min ago' : d < 86400 ? Math.round(d / 3600) + ' h ago' : Math.round(d / 86400) + ' days ago'; };
  return h('div', { class: 'card pad' }, h('h3', {}, `Waiting for approval (${requests.length})`),
    h('p', { class: 'muted', style: 'margin:4px 0 10px' }, 'Check you know each person before you approve them. Approving lets them invite visitors to that house.'),
    h('div', { class: 'list' }, requests.map((r) => {
      const role = h('select', { class: 'input', 'aria-label': 'Role', style: 'width:auto' }, ['owner', 'tenant', 'member'].map((x) => h('option', { value: x, selected: x === r.role }, x[0].toUpperCase() + x.slice(1))));
      const decide = (path, body) => async (e) => { e.target.disabled = true; try { await post(`/residence/estates/${est.id}/join/requests/${r.id}/${path}`, body ? body() : {}); toast(path === 'approve' ? 'Approved' : 'Declined'); reload(); } catch (ex) { alert(ex.message); e.target.disabled = false; reload(); } };
      return h('div', { class: 'item', style: 'flex-wrap:wrap' },
        h('div', { class: 'grow' }, h('b', {}, r.name || r.contact), h('span', {}, `${r.contact} · ${r.house.label} · ${ago(r.at)}` + (r.already_in_house ? ` · ${r.already_in_house} already there` : ''))),
        role, h('button', { class: 'btn primary small', type: 'button', onclick: decide('approve', () => ({ role: role.value })) }, 'Approve'), h('button', { class: 'btn ghost small', type: 'button', onclick: decide('decline') }, 'Decline'));
    })));
}

async function peopleView(ctx) {
  const est = await currentEstate(ctx);
  if (!est) return createEstateCard(ctx, true);
  const base = '/residence/estates/' + est.id;
  const { units } = await get(base + '/units');

  // ----- import -----
  const text = h('textarea', { class: 'input', placeholder: 'contact, house, name, role (optional)\nada@example.com, 12 Palm Close, Ada Obi, owner\n0803 412 7790, 12 Palm Close, Chidi Obi, member', 'aria-label': 'Residents to import' });
  const report = h('div', { class: 'report', role: 'status', 'aria-live': 'polite' });
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  const show = (r) => {
    mount(report,
      h('p', {}, h('b', {}, r.dry_run ? 'Preview: ' : 'Done: '), `${r.added} ${r.dry_run ? 'to add' : 'added'}`, r.returned ? `, ${r.returned} brought back` : '', r.houses_created ? `, ${r.houses_created} new ${r.houses_created === 1 ? 'house' : 'houses'}` : '', r.skipped.length ? `, ${r.skipped.length} skipped` : '', r.errors.length ? `, ${r.errors.length} with problems` : ''),
      r.errors.length > 0 && h('ul', {}, r.errors.slice(0, 20).map((x) => h('li', {}, `Line ${x.line}: ${x.reason}`))),
      r.skipped.length > 0 && h('ul', {}, r.skipped.slice(0, 10).map((x) => h('li', {}, `Line ${x.line}: ${x.reason}`))));
  };
  const run = (dry) => async (e) => {
    err.hidden = true; e.target.disabled = true;
    try { const r = await post(base + '/residents/import', { text: text.value, dry_run: dry }); show(r); if (!dry && (r.added || r.returned)) { toast('Residents imported'); await drawPeople(); } }
    catch (ex) { fail(err, ex); mount(report); }
    e.target.disabled = false;
  };

  // ----- add one -----
  const aContact = h('input', { class: 'input', required: true, placeholder: 'Phone or email', 'aria-label': 'Phone or email' });
  const aHouse = h('input', { class: 'input', required: true, list: 'house-list', placeholder: 'House', 'aria-label': 'House' });
  const aName = h('input', { class: 'input', maxlength: '80', placeholder: 'Name', 'aria-label': 'Name' });
  const aRole = h('select', { class: 'input', 'aria-label': 'Role' }, ['owner', 'tenant', 'member'].map((r) => h('option', { value: r }, r[0].toUpperCase() + r.slice(1))));
  const aErr = h('div', { class: 'error', role: 'alert', hidden: true });

  // ----- list -----
  const q = h('input', { class: 'input', type: 'search', placeholder: 'Search by name, phone, email or house', 'aria-label': 'Search residents' });
  const people = h('div', { class: 'list' });
  let timer = 0;
  async function drawPeople() {
    try {
      const { residents } = await get(base + '/residents?limit=200&q=' + encodeURIComponent(q.value.trim()));
      mount(people, residents.length ? residents.map((r) => h('div', { class: 'item res-item' },
        h('div', { class: 'grow' }, h('b', {}, r.name || r.contact), h('span', {}, (r.name ? r.contact + ' · ' : '') + r.unit.label)),
        h('span', { class: 'chip tag-role' }, r.role), h('span', { class: 'chip ' + (r.claimed ? 'ok' : 'warn') }, r.claimed ? 'Signed in' : 'Not yet'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
          const house = prompt('Move ' + (r.name || r.contact) + ' to which house? (It must already be on the list.)', r.unit.label);
          if (house === null || !house.trim() || house.trim() === r.unit.label) return;
          if (!confirm('Move to ' + house.trim() + '? Visitors they invited for ' + r.unit.label + ' are cancelled.')) return;
          try { await patch(`${base}/residents/${r.id}`, { house }); toast('Moved'); drawPeople(); } catch (ex) { alert(ex.message); }
        } }, 'Move'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
          const name = prompt('Name', r.name || '');
          if (name === null || name.trim() === (r.name || '')) return;
          try { await patch(`${base}/residents/${r.id}`, { name }); drawPeople(); } catch (ex) { alert(ex.message); }
        } }, 'Edit'),
        h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
          if (!confirm('Remove ' + (r.name || r.contact) + ' from ' + r.unit.label + '? They lose access at once.')) return;
          try { await post(`${base}/residents/${r.id}/remove`, {}); drawPeople(); } catch (ex) { alert(ex.message); }
        } }, 'Remove'))).concat(residents.length >= 200 ? [h('p', { class: 'hint' }, 'Showing the first 200. Search to narrow it down.')] : [])
        : h('p', { class: 'muted' }, q.value ? 'Nobody matches.' : 'No residents yet. Paste a list above.'));
    } catch (ex) { mount(people, h('p', { class: 'error' }, ex.message)); }
  }
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(drawPeople, 250); });
  drawPeople();

  const waiting = await requestsCard(est, () => ctx.rerender());
  const counts = (await get(base).catch(() => ({ estate: est }))).estate.counts || {};
  return h('div', { class: 'stack' },
    finHero({ label: 'People in ' + est.name, num: counts.residents ?? '\u2014', sub: `${counts.claimed ?? 0} signed in \u00b7 ${counts.units ?? 0} houses`, button: { text: 'Import', onclick: () => text.scrollIntoView({ behavior: 'smooth', block: 'center' }) } }),
    waiting,
    h('div', { class: 'card pad' }, h('h3', {}, 'Import residents'),
      h('p', { class: 'muted', style: 'margin:4px 0 10px' }, 'Paste a list or a CSV. One person per line: phone or email, house, name, and optionally owner, tenant or member. A first line of column names is fine. Houses that do not exist yet are created. Residents sign in with the phone or email you list and see only their own house.'),
      text, err, report,
      h('div', { class: 'row', style: 'margin-top:10px;gap:10px' }, h('button', { class: 'btn ghost', type: 'button', onclick: run(true) }, 'Preview'), h('button', { class: 'btn primary', type: 'button', onclick: run(false) }, 'Import'))),
    h('details', { class: 'card pad' }, h('summary', {}, 'Add one person'),
      h('datalist', { id: 'house-list' }, units.slice(0, 500).map((u) => h('option', { value: u.label }))),
      h('form', { style: 'margin-top:10px;display:grid;gap:8px', onsubmit: async (e) => {
        e.preventDefault(); aErr.hidden = true;
        try { await post(base + '/residents', { contact: aContact.value, house: aHouse.value, name: aName.value, role: aRole.value }); toast('Added'); aContact.value = ''; aName.value = ''; drawPeople(); } catch (ex) { fail(aErr, ex); }
      } }, aContact, aHouse, aName, aRole, aErr, h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Add')))),
    h('div', { class: 'card pad' }, h('h3', {}, 'Residents'), h('div', { class: 'searchbar' }, q), people));
}

// The record of the gate: who was let in, wrong words, locked houses, and anything the guard turned away. Never shows a word.
async function logView(ctx) {
  const est = await currentEstate(ctx);
  if (!est) return createEstateCard(ctx, true);
  const days = Number(sessionStorage.getItem('res-log-days')) || 7;
  const { log } = await get(`/residence/estates/${est.id}/log?days=${days}`);
  const hh = (t) => new Date(t * 1000).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const sel = h('select', { class: 'input', 'aria-label': 'Period', style: 'width:auto', onchange: (e) => { try { sessionStorage.setItem('res-log-days', e.target.value); } catch { /* fine */ } ctx.rerender(); } },
    [[1, 'Last 24 hours'], [7, 'Last 7 days'], [30, 'Last 30 days']].map(([v, l]) => h('option', { value: v, selected: v === days }, l)));
  const csv = h('button', { class: 'btn ghost small', type: 'button', onclick: async (e) => {
    e.target.disabled = true;
    try {
      const r = await fetch(`/api/residence/estates/${est.id}/log.csv?days=${days}`, { credentials: 'same-origin', headers: { 'X-Tap-In-Area': 'console' } });
      if (!r.ok) throw new Error('Could not download the log.');
      download('tap-in-residence-gate-log.csv', await r.text());
    } catch (ex) { toast(ex.message); }
    e.target.disabled = false;
  } }, 'Download CSV');
  const flag = (r) => r.kind === 'locked' ? 'bad' : r.kind === 'not_valid' || r.kind === 'refused' ? 'warn' : 'ok';
  const entries = log.filter((r) => r.kind === 'entry');
  const people = entries.reduce((n, r) => n + (r.arrived || 0), 0);
  const away = log.filter((r) => r.kind === 'refused' || r.kind === 'not_valid' || r.kind === 'locked').length;
  return h('div', { class: 'stack' },
    finHero({ label: days === 1 ? 'Let in, last 24 hours' : `Let in, last ${days} days`, num: people, sub: `${entries.length} ${entries.length === 1 ? "visit" : "visits"} \u00b7 ${away} turned away, wrong word or locked` }),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;justify-content:space-between' }, sel, csv),
    log.length ? h('div', { class: 'list' }, log.map((r) => h('div', { class: 'logrow' },
      h('span', { class: 't', style: 'min-width:92px' }, hh(r.at)),
      h('div', { class: 'grow' }, h('b', {}, `${r.house || ''}${r.house ? ' · ' : ''}${r.name || (r.type ? r.type : r.text)}`),
        h('span', { class: 's' }, [r.arrived ? `${r.arrived} in` + (r.expected && r.expected !== r.arrived ? ` (expected ${r.expected})` : '') : '', r.confirmed_note || '', r.regular ? 'regular' : '', r.guard ? 'by ' + r.guard : ''].filter(Boolean).join(' · '))),
      h('span', { class: 'chip ' + flag(r) }, r.text)))) : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'Nothing at the gate in this period.')),
    h('p', { class: 'hint' }, 'Wrong words are logged without the word that was said. Entries are kept for 180 days.'));
}

// Edit a notice in place: the card turns into a form. Saving does not alert anyone again.
function editNotice(ctx, est, n, card) {
  const title = h('input', { class: 'input', maxlength: '100', required: true, value: n.title, 'aria-label': 'Title' });
  const body = h('textarea', { class: 'input', rows: '4', maxlength: '1500', 'aria-label': 'Message' }, n.body || '');
  const audience = h('select', { class: 'input', 'aria-label': 'Who sees it' }, [['all', 'Residents and security'], ['residents', 'Residents only']].map(([v, l]) => h('option', { value: v, selected: n.audience === v }, l)));
  const days = h('select', { class: 'input', 'aria-label': 'How long it stays up' }, [['keep', n.expires_at ? 'Keep the current end date' : 'Keep it up until I remove it'], ['', 'Until I remove it'], ['1', '1 day from now'], ['7', '1 week from now'], ['30', '1 month from now']].map(([v, l]) => h('option', { value: v }, l)));
  const pinned = h('input', { type: 'checkbox', checked: n.pinned });
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  mount(card, h('form', { style: 'display:grid;gap:8px', onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true;
    const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
    const change = { title: title.value, body: body.value, audience: audience.value, pinned: pinned.checked };
    if (days.value !== 'keep') change.days = days.value || null;
    try { await patch(`/residence/estates/${est.id}/notices/${n.id}`, change); toast('Saved. Nobody was alerted again.'); ctx.rerender(); } catch (ex) { fail(err, ex); btn.disabled = false; }
  } }, h('h3', {}, 'Edit notice'), title, body, audience, days,
  h('label', { class: 'row', style: 'gap:8px;align-items:center' }, pinned, 'Pin to the top'), err,
  h('div', { class: 'row', style: 'gap:8px' }, h('button', { class: 'btn primary', type: 'submit' }, 'Save'), h('button', { class: 'btn ghost', type: 'button', onclick: () => ctx.rerender() }, 'Cancel'))));
}

// The notice board: post to every resident (and the gate), pin, and take down.
async function noticesView(ctx) {
  const est = await currentEstate(ctx);
  if (!est) return createEstateCard(ctx, true);
  const { notices } = await get(`/residence/estates/${est.id}/notices`);
  const title = h('input', { class: 'input', maxlength: '100', required: true, placeholder: 'Water supply off Saturday 9am to 1pm', 'aria-label': 'Title' });
  const body = h('textarea', { class: 'input', rows: '4', maxlength: '1500', placeholder: 'More detail (optional)', 'aria-label': 'Message' });
  const audience = h('select', { class: 'input', 'aria-label': 'Who sees it' }, h('option', { value: 'all' }, 'Residents and security'), h('option', { value: 'residents' }, 'Residents only'));
  const days = h('select', { class: 'input', 'aria-label': 'How long it stays up' }, [['', 'Until I remove it'], ['1', '1 day'], ['7', '1 week'], ['30', '1 month']].map(([v, l]) => h('option', { value: v }, l)));
  const pinned = h('input', { type: 'checkbox' });
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  const pinnedN = notices.filter((n) => n.pinned).length;
  return h('div', { class: 'stack' },
    finHero({ label: 'Notices up', num: notices.length, sub: notices.length ? `${pinnedN} pinned \u00b7 residents and the gate see them` : 'Nothing posted yet', button: { text: 'Post one', onclick: () => { title.scrollIntoView({ behavior: 'smooth', block: 'center' }); title.focus(); } } }),
    h('form', { class: 'card pad', style: 'display:grid;gap:8px', onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true;
      const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
      try { await post(`/residence/estates/${est.id}/notices`, { title: title.value, body: body.value, audience: audience.value, days: days.value || null, pinned: pinned.checked }); toast('Posted. Residents have been alerted.'); ctx.rerender(); }
      catch (ex) { fail(err, ex); btn.disabled = false; }
    } }, h('h3', {}, 'Post a notice'), title, body, audience, days,
    h('label', { class: 'row', style: 'gap:8px;align-items:center' }, pinned, 'Pin to the top'), err,
    h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Post and alert residents'))),
    notices.length ? notices.map((n) => noticeCard(n, h('div', { class: 'row', style: 'gap:8px;margin-top:10px' },
      h('button', { class: 'btn ghost small', type: 'button', onclick: (e) => editNotice(ctx, est, n, e.target.closest('.notice')) }, 'Edit'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { try { await post(`/residence/estates/${est.id}/notices/${n.id}/pin`, { pinned: !n.pinned }); ctx.rerender(); } catch (ex) { alert(ex.message); } } }, n.pinned ? 'Unpin' : 'Pin'),
      h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { if (!confirm('Take this notice down?')) return; try { await del(`/residence/estates/${est.id}/notices/${n.id}`); ctx.rerender(); } catch (ex) { alert(ex.message); } } }, 'Delete'))))
      : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'Nothing posted yet.')));
}

// Services: service charges, facilities residents can book, and who has booked.
let svcSec = 'charges', openCharge = null;
async function servicesView(ctx) {
  const est = await currentEstate(ctx);
  if (!est) return createEstateCard(ctx, true);
  const body = h('div', { class: 'stack' }), head = h('div', {});
  const draw = async () => {
    try { mount(body, svcSec === 'amenities' ? await amenitiesSection(ctx, est, draw) : svcSec === 'bookings' ? await bookingsSection(est, draw) : await chargesSection(est, draw)); }
    catch (ex) { mount(body, h('div', { class: 'card pad' }, h('p', { class: 'error' }, ex.message))); }
  };
  const paintHead = () => mount(head, segments([['charges', 'Service charges'], ['amenities', 'Facilities'], ['bookings', 'Bookings']], svcSec, (id) => { svcSec = id; paintHead(); draw(); }));
  paintHead(); await draw();
  return h('div', { class: 'stack' }, head, body);
}
async function chargesSection(est, redraw) {
  const { charges, totals, now } = await get(`/residence/estates/${est.id}/charges`);
  const title = h('input', { class: 'input', maxlength: '100', required: true, placeholder: 'Security levy, Q1', 'aria-label': 'Title' });
  const amount = h('input', { class: 'input', type: 'number', min: '1', step: '0.01', required: true, placeholder: 'Amount per house (\u20A6)', 'aria-label': 'Amount per house in naira' });
  const due = h('input', { class: 'input', type: 'date', required: true, 'aria-label': 'Due date' });
  const details = h('input', { class: 'input', maxlength: '500', placeholder: 'What it covers (optional)', 'aria-label': 'Details' });
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  const detail = h('div', {});
  const showDetail = async (c) => {
    openCharge = c.id;
    const d = await get(`/residence/estates/${est.id}/charges/${c.id}`);
    const set = (it, status) => async (e) => { e.target.disabled = true; try { await post(`/residence/estates/${est.id}/charges/${c.id}/items/${it.id}`, { status, method: status === 'paid' ? (prompt('Paid by? cash, transfer or other', 'transfer') || 'cash') : undefined }); toast('Saved'); redraw(); } catch (ex) { alert(ex.message); e.target.disabled = false; } };
    mount(detail, h('div', { class: 'card pad' }, h('h3', {}, d.charge.title + ' \u00b7 ' + naira(d.charge.amount_kobo)),
      d.items.map((it) => h('div', { class: 'svc-row' },
        h('div', {}, h('b', {}, 'House ' + it.unit_label), h('div', { class: 'hint' }, [it.people, it.status === 'paid' ? 'Paid ' + day(it.paid_at) + (it.method ? ' (' + it.method + ')' : '') : it.status === 'waived' ? 'Waived' : ''].filter(Boolean).join(' \u00b7 '))),
        h('div', { class: 'row', style: 'gap:6px' }, it.status === 'due' ? [h('button', { class: 'btn primary small', type: 'button', onclick: set(it, 'paid') }, 'Mark paid'), h('button', { class: 'btn ghost small', type: 'button', onclick: set(it, 'waived') }, 'Waive')] : h('button', { class: 'btn ghost small', type: 'button', onclick: set(it, 'due') }, 'Reopen'))))));
    detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  if (openCharge && charges.find((c) => c.id === openCharge)) showDetail(charges.find((c) => c.id === openCharge));
  return h('div', { class: 'stack' },
    finHero({ label: 'Still to collect', num: naira(totals.owed_kobo), sub: `${naira(totals.collected_kobo)} recorded as paid` }),
    h('form', { class: 'card pad', style: 'display:grid;gap:8px', onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true; const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
      try { await post(`/residence/estates/${est.id}/charges`, { title: title.value, amount_kobo: Math.round(Number(amount.value) * 100), due_date: due.value, details: details.value }); toast('Charge set. Residents have been alerted.'); redraw(); }
      catch (ex) { fail(err, ex); btn.disabled = false; }
    } }, h('h3', {}, 'Set a service charge'), h('p', { class: 'hint' }, 'It applies to every house. Residents see it and are alerted. You record payments as they come in by cash or transfer.'), title, amount, due, details, err, h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Set charge and alert residents'))),
    h('div', { class: 'fin-section' }, h('h3', {}, 'Charges'), h('span', {}, charges.length ? charges.length + ' set' : '')),
    charges.length ? charges.map((c) => h('div', { class: 'card pad' },
      h('div', { class: 'row', style: 'justify-content:space-between;gap:8px;align-items:flex-start' },
        h('div', {}, h('h3', {}, c.title), h('p', { style: 'font-weight:700' }, naira(c.amount_kobo) + ' per house'), h('p', { class: 'hint' }, `Due ${day(c.due_at)}${c.due_at < now && c.outstanding ? ' \u00b7 overdue' : ''}`)),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;justify-content:flex-end' }, h('span', { class: 'chip ok' }, c.paid + ' paid'), c.outstanding > 0 && h('span', { class: 'chip ' + (c.due_at < now ? 'bad' : 'warn') }, c.outstanding + ' to pay'))),
      h('div', { class: 'report-acts' },
        h('button', { class: 'btn primary small', type: 'button', onclick: () => showDetail(c) }, 'Houses'),
        c.outstanding > 0 && h('button', { class: 'btn ghost small', type: 'button', onclick: async (e) => { e.target.disabled = true; try { const r = await post(`/residence/estates/${est.id}/charges/${c.id}/remind`, {}); toast(`Reminded ${r.reminded_houses} ${r.reminded_houses === 1 ? 'house' : 'houses'}`); } catch (ex) { alert(ex.message); } e.target.disabled = false; } }, 'Remind unpaid'),
        c.paid === 0 && h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { if (!confirm('Delete this charge?')) return; try { await del(`/residence/estates/${est.id}/charges/${c.id}`); openCharge = null; redraw(); } catch (ex) { alert(ex.message); } } }, 'Delete'))))
      : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'No charges yet.')),
    detail);
}
const DAYS = [['127', 'Every day'], ['31', 'Weekdays'], ['96', 'Weekends']];
async function amenitiesSection(ctx, est, redraw) {
  const { amenities } = await get(`/residence/estates/${est.id}/amenities`);
  const name = h('input', { class: 'input', maxlength: '60', required: true, placeholder: 'Clubhouse', 'aria-label': 'Name' });
  const details = h('input', { class: 'input', maxlength: '300', placeholder: 'Seats 40, bring your own drinks (optional)', 'aria-label': 'Details' });
  const open = h('input', { class: 'input', type: 'time', value: '08:00', required: true, 'aria-label': 'Opens' });
  const close = h('input', { class: 'input', type: 'time', value: '20:00', required: true, 'aria-label': 'Closes' });
  const slot = h('select', { class: 'input', 'aria-label': 'Slot length' }, [30, 60, 90, 120, 180, 240].map((m) => h('option', { value: m, selected: m === 60 }, m < 60 ? m + ' minutes' : m / 60 + (m === 60 ? ' hour' : m % 60 ? ' hours' : ' hours'))));
  const cap = h('input', { class: 'input', type: 'number', min: '1', max: '200', value: '1', 'aria-label': 'Houses per slot' });
  const perDay = h('input', { class: 'input', type: 'number', min: '1', max: '10', value: '1', 'aria-label': 'Slots per house per day' });
  const days = h('select', { class: 'input', 'aria-label': 'Open on' }, DAYS.map(([v, l]) => h('option', { value: v }, l)));
  const err = h('div', { class: 'error', role: 'alert', hidden: true });
  return h('div', { class: 'stack' },
    finHero({ label: 'Facilities', num: amenities.filter((a) => a.active).length, sub: 'Residents book these from their page' }),
    h('form', { class: 'card pad', style: 'display:grid;gap:8px', onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true; const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
      try { await post(`/residence/estates/${est.id}/amenities`, { name: name.value, details: details.value, open_min: toMin(open.value), close_min: toMin(close.value), slot_min: Number(slot.value), capacity: Number(cap.value), per_house_day: Number(perDay.value), days_mask: Number(days.value) }); toast('Added'); redraw(); }
      catch (ex) { fail(err, ex); btn.disabled = false; }
    } }, h('h3', {}, 'Add a facility'), name, details,
      h('div', { class: 'svc-grid' }, h('label', {}, h('span', { class: 'hint' }, 'Opens'), open), h('label', {}, h('span', { class: 'hint' }, 'Closes'), close), h('label', {}, h('span', { class: 'hint' }, 'Slot length'), slot), h('label', {}, h('span', { class: 'hint' }, 'Open on'), days),
        h('label', {}, h('span', { class: 'hint' }, 'Houses per slot'), cap), h('label', {}, h('span', { class: 'hint' }, 'Slots per house a day'), perDay)), err, h('div', {}, h('button', { class: 'btn primary', type: 'submit' }, 'Add facility'))),
    amenities.length ? amenities.map((a) => h('div', { class: 'card pad' + (a.active ? '' : ' done') },
      h('div', { class: 'row', style: 'justify-content:space-between;gap:8px;align-items:center' },
        h('div', {}, h('h3', {}, a.name), h('p', { class: 'hint' }, `${minText(a.open_min)} to ${minText(a.close_min)} \u00b7 ${a.slot_min} min slots \u00b7 ${a.capacity} ${a.capacity === 1 ? 'house' : 'houses'} per slot \u00b7 ${a.per_house_day} a day each${a.active ? '' : ' \u00b7 switched off'}`)),
        h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { try { await patch(`/residence/estates/${est.id}/amenities/${a.id}`, { active: !a.active }); redraw(); } catch (ex) { alert(ex.message); } } }, a.active ? 'Switch off' : 'Switch on'))))
      : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'No facilities yet. Add the hall, court or pool above.')));
}
async function bookingsSection(est, redraw) {
  const { bookings } = await get(`/residence/estates/${est.id}/bookings`);
  return h('div', { class: 'stack' },
    finHero({ label: 'Upcoming bookings', num: bookings.length, sub: bookings.length ? 'Next: ' + bookings[0].amenity + ', ' + dayTime(bookings[0].starts_at) : 'Nothing booked' }),
    bookings.length ? h('div', { class: 'card pad' }, bookings.map((b) => h('div', { class: 'svc-row' },
      h('div', {}, h('b', {}, b.amenity), h('div', { class: 'hint' }, dayTime(b.starts_at) + ' to ' + clock(b.ends_at) + ' \u00b7 House ' + b.unit_label + (b.booked_by ? ' (' + b.booked_by + ')' : ''))),
      h('button', { class: 'btn ghost small', type: 'button', onclick: async () => { const reason = prompt('Reason for the resident (optional)'); if (reason === null) return; try { await post(`/residence/estates/${est.id}/bookings/${b.id}/cancel`, { reason }); toast('Cancelled. The house has been told.'); redraw(); } catch (ex) { alert(ex.message); } } }, 'Cancel'))))
      : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, 'No bookings yet.')));
}

// Reports from residents: see them, move them along, leave a note (the resident is told).
let reportFilter = 'active';
async function reportsView(ctx) {
  const est = await currentEstate(ctx);
  if (!est) return createEstateCard(ctx, true);
  const { reports, counts } = await get(`/residence/estates/${est.id}/reports`);
  const shown = reports.filter((r) => (reportFilter === 'active' ? r.status !== 'resolved' : reportFilter === 'all' ? true : r.status === reportFilter));
  const urgent = reports.filter((r) => r.urgent && r.status !== 'resolved').length;
  const filters = [['active', 'To do'], ['in_progress', 'Being handled'], ['resolved', 'Resolved'], ['all', 'All']];
  const act = (r) => {
    const note = h('input', { class: 'input', maxlength: '500', placeholder: 'Note to the resident (optional)', value: r.note || '', 'aria-label': 'Note to the resident' });
    const set = (status) => async (e) => { e.target.disabled = true; try { await post(`/residence/estates/${est.id}/reports/${r.id}`, { status, note: note.value }); toast('Updated. The resident has been told.'); ctx.rerender(); } catch (ex) { alert(ex.message); e.target.disabled = false; } };
    return h('div', { class: 'report-acts' }, note,
      r.status !== 'in_progress' && r.status !== 'resolved' && h('button', { class: 'btn ghost small', type: 'button', onclick: set('in_progress') }, 'Being handled'),
      r.status !== 'resolved' ? h('button', { class: 'btn primary small', type: 'button', onclick: set('resolved') }, 'Resolved') : h('button', { class: 'btn ghost small', type: 'button', onclick: set('open') }, 'Reopen'),
      r.status !== 'resolved' && note.value === '' && null);
  };
  return h('div', { class: 'stack' },
    finHero({ label: 'Reports to do', num: counts.open + counts.in_progress, sub: urgent ? `${urgent} urgent \u00b7 ${counts.resolved} resolved` : `${counts.in_progress} being handled \u00b7 ${counts.resolved} resolved` }),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, filters.map(([k, l]) => h('button', { class: 'btn small ' + (reportFilter === k ? 'primary' : 'ghost'), type: 'button', onclick: () => { reportFilter = k; ctx.rerender(); } }, l))),
    shown.length ? shown.map((r) => reportCard(r, { manager: true, actions: act(r) })) : h('div', { class: 'card pad coming' }, h('p', { class: 'muted' }, reports.length ? 'Nothing here.' : 'No reports yet. When a resident reports a problem, you are alerted and it shows here.')));
}

startSide({
  side: 'manager', title: 'Run your estate', defaultTab: 'estate',
  tabs: [{ id: 'estate', label: 'Estate' }, { id: 'people', label: 'People' }, { id: 'services', label: 'Services' }, { id: 'reports', label: 'Reports' }, { id: 'notices', label: 'Notices' }, { id: 'log', label: 'Gate log' }],
  build: (ctx, id) => (id === 'services' ? servicesView(ctx) : id === 'reports' ? reportsView(ctx) : id === 'people' ? peopleView(ctx) : id === 'log' ? logView(ctx) : id === 'notices' ? noticesView(ctx) : estateView(ctx))
});

// Staff performance (Tap In for Business): attendance and punctuality over time, by weekday, arrival time, team and person.
// Charts are plain SVG/HTML with a legend, a hover and keyboard readout, and a table view for every one of them.
import { h, mount } from '/js/dom.js';
import { get } from '/js/api.js';

if (!document.getElementById('perf-css')) {
  const l = document.createElement('link');
  l.id = 'perf-css'; l.rel = 'stylesheet'; l.href = '/css/perf.css?v=4';
  document.head.append(l);
}
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, v);
  for (const k of kids) if (k) n.append(k);
  return n;
};
const fail = (box, ex) => mount(box, h('div', { class: 'error', role: 'alert' }, ex.message || String(ex)));
const P = (v) => (v === null || v === undefined ? '—' : v + '%');
const minutes = (m) => (m === null || m === undefined ? '—' : m === 0 ? 'on time' : m < 0 ? `${-m} min early` : `${m} min late`);
const shortDate = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
const longDate = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const FULL = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
const RATING = { excellent: ['✓', 'Excellent'], good: ['•', 'Good'], attention: ['▲', 'Needs attention'], at_risk: ['●', 'At risk'] };

// One tooltip per chart. Values lead, names follow; everything goes in with textContent.
function tip(box) {
  const t = h('div', { class: 'viz-tip', hidden: true, role: 'status' });
  box.append(t);
  return {
    show(x, y, title, rows) {
      t.replaceChildren(h('div', { class: 't' }, title), ...rows.map((r) => h('div', { class: 'r' }, r.color ? h('i', { style: `border-color:${r.color}` }) : null, h('span', {}, r.name), h('b', {}, r.value))));
      t.hidden = false;
      const w = t.offsetWidth, W = box.clientWidth;
      t.style.left = Math.max(0, Math.min(W - w, x + 14)) + 'px';
      t.style.top = Math.max(0, y - 10) + 'px';
    },
    hide() { t.hidden = true; }
  };
}

// ---- Line chart: attendance and on-time share per working day (one axis, both in %) ----------------------------------
function trendChart(days) {
  const pts = days.filter((d) => d.attendance_pct !== null);
  const box = h('div', { class: 'chartbox' });
  if (pts.length < 2) { box.append(h('p', { class: 'muted', style: 'padding:20px 0' }, 'Not enough working days in this range to draw a trend.')); return box; }
  const W = Math.max(300, box.clientWidth || 640), H = 230, L = 36, R = 16, T = 12, B = 26;
  const x = (i) => L + (i * (W - L - R)) / (pts.length - 1);
  const y = (v) => T + ((100 - v) * (H - T - B)) / 100;
  const svg = el('svg', { class: 'plot', viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: '0', 'aria-label': `Attendance and on-time arrivals by day, ${shortDate(pts[0].date)} to ${shortDate(pts[pts.length - 1].date)}. Use the left and right arrow keys to read each day.` });
  for (const v of [0, 25, 50, 75, 100]) {
    svg.append(el('line', { class: v === 0 ? 'axis' : 'grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }));
    const t = el('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }); t.textContent = v + '%'; svg.append(t);
  }
  const ticks = Math.min(5, pts.length);
  for (let k = 0; k < ticks; k++) {
    const i = Math.round((k * (pts.length - 1)) / Math.max(1, ticks - 1));
    const t = el('text', { x: x(i), y: H - 6, 'text-anchor': k === 0 ? 'start' : k === ticks - 1 ? 'end' : 'middle' }); t.textContent = shortDate(pts[i].date); svg.append(t);
  }
  const series = [
    { key: 'attendance_pct', name: 'In on the day', color: 'var(--viz-1)' },
    { key: 'on_time_pct', name: 'Arrived on time', color: 'var(--viz-2)' }
  ];
  for (const s of series) {
    let d = ''; let started = false;
    pts.forEach((p, i) => { if (p[s.key] === null) { started = false; return; } d += `${started ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p[s.key]).toFixed(1)}`; started = true; });
    svg.append(el('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    const li = pts.length - 1 - [...pts].reverse().findIndex((p) => p[s.key] !== null);
    if (pts[li] && pts[li][s.key] !== null) svg.append(el('circle', { cx: x(li), cy: y(pts[li][s.key]), r: 4, fill: s.color, stroke: 'var(--viz-ring)', 'stroke-width': 2 }));
  }
  const hair = el('line', { class: 'hair', y1: T, y2: H - B, visibility: 'hidden' });
  const dots = series.map((s) => el('circle', { r: 4, fill: s.color, stroke: 'var(--viz-ring)', 'stroke-width': 2, visibility: 'hidden' }));
  svg.append(hair, ...dots);
  box.append(svg);
  const tt = tip(box);
  const at = (i) => {
    const p = pts[i];
    hair.setAttribute('x1', x(i)); hair.setAttribute('x2', x(i)); hair.setAttribute('visibility', 'visible');
    series.forEach((s, k) => { if (p[s.key] === null) dots[k].setAttribute('visibility', 'hidden'); else { dots[k].setAttribute('cx', x(i)); dots[k].setAttribute('cy', y(p[s.key])); dots[k].setAttribute('visibility', 'visible'); } });
    tt.show(x(i), T + 10, longDate(p.date), [
      { color: series[0].color, name: series[0].name, value: `${P(p.attendance_pct)} (${p.present} of ${p.expected})` },
      { color: series[1].color, name: series[1].name, value: P(p.on_time_pct) }
    ]);
  };
  const clear = () => { hair.setAttribute('visibility', 'hidden'); dots.forEach((d) => d.setAttribute('visibility', 'hidden')); tt.hide(); };
  const nearest = (e) => { const r = svg.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; return Math.max(0, Math.min(pts.length - 1, Math.round(((px - L) / (W - L - R)) * (pts.length - 1)))); };
  svg.addEventListener('pointermove', (e) => at(nearest(e)));
  svg.addEventListener('pointerleave', clear);
  let ki = pts.length - 1;
  svg.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); ki = Math.max(0, Math.min(pts.length - 1, ki + (e.key === 'ArrowRight' ? 1 : -1))); at(ki); } if (e.key === 'Escape') clear(); });
  svg.addEventListener('blur', clear);
  return box;
}

// ---- Column chart: one series, one colour, value on the cap, tooltip on each column ----------------------------------------
function columns(items, { max = 100, unit = '%', title }) {
  const box = h('div', { class: 'chartbox' });
  const n = items.length;
  const PLOT = 150; // pixels available for the tallest bar, leaving room above it for its value
  const cols = h('div', { class: 'cols' });
  const tt = tip(box);
  for (const it of items) {
    const col = h('div', { class: 'col', tabindex: '0', role: 'img', 'aria-label': `${it.name}: ${it.value === null ? 'no data' : it.value + unit}${it.detail ? ', ' + it.detail : ''}` },
      it.value === null ? null : h('span', { class: 'num' }, it.value + (unit === '%' ? '%' : '')),
      h('div', { class: 'bar', style: `height:${it.value === null ? 0 : Math.max(2, Math.round((it.value / max) * PLOT))}px` }));
    const show = () => { const r = col.getBoundingClientRect(), b = box.getBoundingClientRect(); tt.show(r.left - b.left + r.width / 2 - 70, 24, it.name, [{ name: title, value: it.value === null ? 'No data' : it.value + unit }, ...(it.detail ? [{ name: 'Detail', value: it.detail }] : [])]); };
    col.addEventListener('pointerenter', show); col.addEventListener('focus', show);
    col.addEventListener('pointerleave', () => tt.hide()); col.addEventListener('blur', () => tt.hide());
    cols.append(col);
  }
  box.append(cols, h('div', { class: 'colnames' }, items.map((it) => h('span', {}, it.name))));
  return box;
}

function plainTable(head, rows) {
  return h('div', { class: 'scroll-x' }, h('table', {}, h('thead', {}, h('tr', {}, head.map((c, i) => h('th', { class: i ? 'num' : '' }, c)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => h('td', { class: i ? 'num' : '' }, String(c))))))));
}

function meter(v) {
  return h('div', { class: 'meter', role: 'img', 'aria-label': v === null ? 'No data' : v + '%' }, h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${v === null ? 0 : v}%` })), h('b', {}, P(v)));
}

export async function tabPerformance(body, data) {
  const id = data.event.id;
  const state = { days: 30, department: '', asTable: false, sort: 'score', dir: 'desc', q: '' };
  const root = h('div', { class: 'viz-root' });
  const content = h('div', { class: 'refresh' });
  body.append(root);
  const host = h('div', {});
  const drawBar = () => mount(host, filters());
  let report = null, departments = [];
  try { departments = (await get(`/events/${id}/departments`)).departments.map((d) => d.name); } catch { /* members may not list departments */ }

  const qs = (extra = '') => `days=${state.days}${state.department ? '&department=' + encodeURIComponent(state.department) : ''}${extra}`;
  const csv = (type, label) => h('a', { class: 'btn ghost small', href: `/api/events/${id}/performance.csv?${qs('&type=' + type)}&area=console`, download: '' }, label);
  const filters = () => h('div', { class: 'filters noprint' },
    h('div', { class: 'seg', role: 'group', 'aria-label': 'Period' }, [[7, '7 days'], [14, '14 days'], [30, '30 days'], [90, '90 days']].map(([n, l]) => h('button', { type: 'button', 'aria-pressed': String(state.days === n), onclick: () => { state.days = n; drawBar(); load(); } }, l))),
    h('select', { class: 'input', 'aria-label': 'Department', style: 'max-width:200px', onchange: (e) => { state.department = e.target.value; drawBar(); load(); } },
      h('option', { value: '' }, 'All departments'), departments.map((d) => h('option', { value: d, selected: state.department === d }, d)), h('option', { value: '(none)', selected: state.department === '(none)' }, 'No department')),
    h('label', { class: 'row', style: 'gap:6px;font-size:13px' }, h('input', { type: 'checkbox', checked: state.asTable, onchange: (e) => { state.asTable = e.target.checked; draw(); } }), 'Show charts as tables'),
    h('span', { style: 'flex:1' }),
    h('span', { class: 'hint' }, 'Download'), csv('people', 'People'), csv('daily', 'By day'), csv('checkins', 'Check-ins'));

  async function load() {
    content.classList.add('loading');
    try { report = await get(`/events/${id}/performance?${qs()}`); } catch (ex) { content.classList.remove('loading'); return fail(content, ex); }
    content.classList.remove('loading');
    draw();
  }

  function delta(v, goodWhenUp, unit, vs) {
    if (v === null || v === undefined) return h('div', { class: 'dlt' }, 'No earlier period to compare');
    if (v === 0) return h('div', { class: 'dlt' }, `No change ${vs}`);
    const good = goodWhenUp ? v > 0 : v < 0;
    return h('div', { class: 'dlt' }, h('span', { class: good ? 'up' : 'down' }, `${v > 0 ? '▲' : '▼'} ${v > 0 ? '+' : ''}${v}${unit}`), ` ${vs}`);
  }

  function draw() {
    if (!report) return;
    const r = report, k = r.kpis;
    const vs = `vs the ${r.range.days} days before`;
    const noData = !k.expected;
    const tiles = h('div', { class: 'tiles kpis' },
      h('div', { class: 'tile hero' }, h('div', { class: 'lbl' }, 'Attendance'), h('div', { class: 'val' }, P(k.attendance_pct)), delta(k.attendance_delta, true, ' pts', vs)),
      h('div', { class: 'tile' }, h('div', { class: 'lbl' }, 'Arrived on time'), h('div', { class: 'val' }, P(k.on_time_pct)), delta(k.on_time_delta, true, ' pts', vs)),
      h('div', { class: 'tile' }, h('div', { class: 'lbl' }, 'Average arrival'), h('div', { class: 'val', style: 'font-size:22px;padding-top:6px' }, minutes(k.avg_arrival_min)), delta(k.arrival_delta, false, ' min', vs)),
      h('div', { class: 'tile' }, h('div', { class: 'lbl' }, 'Reliability score'), h('div', { class: 'val' }, k.avg_score === null ? '—' : k.avg_score), delta(k.score_delta, true, ' pts', vs)),
      h('div', { class: 'tile' }, h('div', { class: 'lbl' }, 'Absences'), h('div', { class: 'val' }, String(k.absent)), h('div', { class: 'dlt' }, `${k.late} late arrivals · ${k.people} people`)));

    const finds = h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', {}, 'What stands out'),
      h('ul', { class: 'finds' }, r.insights.map((i) => h('li', {}, h('span', { class: 'tag ' + i.kind }, i.kind === 'good' ? '✓ Good news' : i.kind === 'attention' ? '▲ Worth a look' : 'Note'), h('span', {}, i.text)))));

    const trendCard = h('div', { class: 'card', style: 'margin-top:14px' },
      h('h3', {}, 'Attendance and punctuality by day'), h('p', { class: 'sub' }, 'Share of people expected in who came in, and share of those who arrived on time. Weekends and days nobody is expected are left out.'),
      state.asTable ? null : h('div', { class: 'legend' }, h('span', {}, h('i', { style: 'border-color:var(--viz-1)' }), 'In on the day'), h('span', {}, h('i', { style: 'border-color:var(--viz-2)' }), 'Arrived on time')));
    const workdays = r.days.filter((d) => d.attendance_pct !== null);
    trendCard.append(state.asTable ? plainTable(['Day', 'Expected', 'In', 'Late', 'In on the day', 'On time'], workdays.map((d) => [`${d.weekday} ${shortDate(d.date)}`, d.expected, d.present, d.late, P(d.attendance_pct), P(d.on_time_pct)])) : trendChart(r.days));

    const wk = r.weekdays.filter((w) => w.expected > 0);
    const weekCard = h('div', { class: 'card' }, h('h3', {}, 'Attendance by weekday'), h('p', { class: 'sub' }, 'Which days people tend to miss.'));
    weekCard.append(state.asTable ? plainTable(['Weekday', 'Expected', 'In', 'Attendance'], wk.map((w) => [FULL[w.weekday], w.expected, w.present, P(w.attendance_pct)]))
      : wk.length ? columns(wk.map((w) => ({ name: w.weekday, value: w.attendance_pct, detail: `${w.present} of ${w.expected} days` })), { title: 'Attendance' }) : h('p', { class: 'muted' }, 'No working days in this range.'));
    const arrTotal = r.arrival.reduce((n, b) => n + b.count, 0);
    const arrCard = h('div', { class: 'card' }, h('h3', {}, 'When people arrive'), h('p', { class: 'sub' }, 'Number of arrivals against the start time of each person’s group.'));
    arrCard.append(state.asTable ? plainTable(['Arrival', 'Arrivals', 'Share'], r.arrival.map((b) => [b.label, b.count, arrTotal ? Math.round((b.count / arrTotal) * 100) + '%' : '—']))
      : arrTotal ? columns(r.arrival.map((b) => ({ name: b.label, value: b.count, detail: Math.round((b.count / arrTotal) * 100) + '% of arrivals' })), { max: Math.max(1, ...r.arrival.map((b) => b.count)), unit: '', title: 'Arrivals' }) : h('p', { class: 'muted' }, 'No timed arrivals in this range.'));

    const compare = (title, list) => h('div', { class: 'card' }, h('h3', {}, title),
      list.length ? h('div', { class: 'scroll-x' }, h('table', { style: 'margin-top:6px' }, h('thead', {}, h('tr', {}, ['Name', 'People', 'Attendance', 'On time', 'Average arrival', 'Score'].map((c, i) => h('th', { class: i && i !== 2 ? 'num' : '' }, c)))),
        h('tbody', {}, list.map((d) => h('tr', {}, h('td', {}, h('strong', {}, d.name)), h('td', { class: 'num' }, String(d.people)), h('td', {}, state.asTable ? P(d.attendance_pct) : meter(d.attendance_pct)), h('td', { class: 'num' }, P(d.on_time_pct)), h('td', { class: 'num' }, minutes(d.avg_arrival_min)), h('td', { class: 'num' }, d.avg_score === null ? '—' : String(d.avg_score)))))))
        : h('p', { class: 'muted' }, 'Nothing to compare.'));

    // People
    const q = state.q.trim().toLowerCase();
    const cmp = { name: (a, b) => a.name.localeCompare(b.name), score: (a, b) => (a.score ?? -1) - (b.score ?? -1), attendance_pct: (a, b) => (a.attendance_pct ?? -1) - (b.attendance_pct ?? -1), on_time_pct: (a, b) => (a.on_time_pct ?? -1) - (b.on_time_pct ?? -1), late: (a, b) => a.late - b.late, absent: (a, b) => a.absent - b.absent, avg_arrival_min: (a, b) => (a.avg_arrival_min ?? -999) - (b.avg_arrival_min ?? -999) }[state.sort];
    const people = r.people.filter((p) => !q || (p.name + ' ' + (p.department || '') + ' ' + (p.employee_ref || '')).toLowerCase().includes(q)).sort((a, b) => cmp(a, b) * (state.dir === 'asc' ? 1 : -1));
    const th = (key, label, num) => h('th', { class: num ? 'num' : '', 'aria-sort': state.sort === key ? (state.dir === 'asc' ? 'ascending' : 'descending') : null }, h('button', { type: 'button', onclick: () => { if (state.sort === key) state.dir = state.dir === 'asc' ? 'desc' : 'asc'; else { state.sort = key; state.dir = key === 'name' || key === 'avg_arrival_min' || key === 'late' || key === 'absent' ? (key === 'name' ? 'asc' : 'desc') : 'desc'; } draw(); } }, label));
    const streak = (p) => (p.absent_streak >= 2 ? `${p.absent_streak} days absent` : p.on_time_streak >= 3 ? `${p.on_time_streak} on time in a row` : '—');
    const rating = (p) => { if (!p.band) return h('span', { class: 'muted' }, 'Too early to rate'); const [ic, lb] = RATING[p.band]; return h('span', { class: 'rate ' + p.band }, h('span', { class: 'ic', 'aria-hidden': 'true' }, ic), `${p.score} · ${lb}`); };
    const search = h('input', { class: 'input search', type: 'search', placeholder: 'Find a person', 'aria-label': 'Find a person', value: state.q, oninput: (e) => { state.q = e.target.value; const pos = e.target.selectionStart; draw(); const n = root.querySelector('input.search'); if (n) { n.focus(); n.setSelectionRange(pos, pos); } } });
    const peopleCard = h('div', { class: 'card', style: 'margin-top:14px' }, h('div', { class: 'spread' }, h('h3', {}, `People (${people.length})`), search),
      people.length ? h('div', { class: 'scroll-x' }, h('table', { style: 'margin-top:6px' }, h('thead', {}, h('tr', {}, th('name', 'Person'), th('score', 'Reliability'), th('attendance_pct', 'Attendance', true), th('on_time_pct', 'On time', true), th('late', 'Late days', true), th('absent', 'Days absent', true), th('avg_arrival_min', 'Average arrival', true), h('th', {}, 'Run'))),
        h('tbody', {}, people.map((p) => h('tr', {}, h('td', {}, h('strong', {}, p.name), h('span', { class: 'sm' }, [p.department, p.employee_ref, p.group].filter(Boolean).join(' · '))), h('td', {}, rating(p)),
          h('td', { class: 'num' }, P(p.attendance_pct)), h('td', { class: 'num' }, P(p.on_time_pct)), h('td', { class: 'num' }, String(p.late)), h('td', { class: 'num' }, String(p.absent)), h('td', { class: 'num' }, minutes(p.avg_arrival_min)), h('td', {}, streak(p)))))))
        : h('p', { class: 'muted', style: 'margin-top:8px' }, 'Nobody matches.'),
      h('p', { class: 'note' }, 'Reliability score: 60% attendance and 40% punctuality over the days each person was expected. People need at least 3 expected days to be rated.'));

    const c = r.checkin;
    const ck = c.self_checkins + c.refused > 0 ? h('div', { class: 'card', style: 'margin-top:14px' }, h('h3', {}, 'Self check-in'),
      h('div', { class: 'tiles', style: 'margin-top:8px' },
        h('div', { class: 'tile' }, h('div', { class: 'lbl' }, 'Self check-ins'), h('div', { class: 'val' }, String(c.self_checkins)), h('div', { class: 'dlt' }, c.share_of_attendance === null ? '' : `${c.share_of_attendance}% of arrivals`)),
        h('div', { class: 'tile' }, h('div', { class: 'lbl' }, 'Selfies asked for'), h('div', { class: 'val' }, String(c.selfies_asked))),
        h('div', { class: 'tile' }, h('div', { class: 'lbl' }, 'Refused attempts'), h('div', { class: 'val' }, String(c.refused)), h('div', { class: 'dlt' }, 'Outside the office or no location')),
        h('div', { class: 'tile' }, h('div', { class: 'lbl' }, 'Weak location fixes'), h('div', { class: 'val' }, String(c.weak_gps))))) : null;

    mount(content,
      noData ? h('div', { class: 'notice' }, 'No expected attendance in this period yet. Once people have passes and working days pass, their numbers appear here.') : null,
      tiles, finds, trendCard,
      h('div', { class: 'two', style: 'margin-top:14px' }, weekCard, arrCard),
      h('div', { style: 'margin-top:14px' }, compare('By department', r.by_department)),
      h('div', { style: 'margin-top:14px' }, compare('By access group', r.by_group)),
      peopleCard, ck,
      h('p', { class: 'note' }, `${longDate(r.range.from)} to ${longDate(r.range.to)}, compared with the ${r.range.days} days before. Grace period: ${r.grace} minutes. ${r.note}`));
  }

  // The filter row sits above everything it scopes and is redrawn only when a choice changes.
  mount(root, host, content);
  drawBar();
  let lastW = 0;
  const ro = new ResizeObserver(() => { if (!document.body.contains(root)) return ro.disconnect(); if (Math.abs(root.clientWidth - lastW) > 40) { lastW = root.clientWidth; draw(); } });
  ro.observe(root);
  await load();
}

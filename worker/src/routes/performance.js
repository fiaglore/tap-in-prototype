// Staff performance analytics for Tap In for Business offices: how attendance and punctuality are doing over time,
// by day, weekday, arrival time, department and access group, and per person, with what changed against the period
// before and a few plain-language findings. Everything comes from entry scans (door scans and self check-ins) and the
// self check-in log. There is no leave or sick-day data yet, so a planned absence counts as an absence.
import { HttpError } from '../lib/util.js';
import { json } from '../lib/http.js';
import { accessibleEvent } from './events.js';
import { minuteInShift, shiftDay } from '../lib/schedule.js';

const MAX_DAYS = 92;
const MAX_SCANS = 400_000;
const GRACE_DEFAULT = 15;
const MIN_FOR_SCORE = 3; // expected days a person needs before they get a reliability score
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_FULL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const weekday = (d) => (d + 3) % 7; // 0 = Monday (1 Jan 1970 was a Thursday)
const dayOfDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? '')); return m ? Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000) : null; };
const dateOfDay = (d) => new Date(d * 86400000).toISOString().slice(0, 10);
const pct = (n, d) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);
const hhmm = (min) => String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
const first = (name) => String(name || 'Unnamed').trim().split(/\s+/)[0];
const band = (score) => (score === null ? null : score >= 90 ? 'excellent' : score >= 75 ? 'good' : score >= 50 ? 'attention' : 'at_risk');

export const ARRIVAL_BUCKETS = [
  { key: 'early', label: '15+ min early' },
  { key: 'on_time', label: 'On time' },
  { key: 'late_30', label: 'Up to 30 min late' },
  { key: 'late_60', label: '30 to 60 min late' },
  { key: 'late_60p', label: 'Over an hour late' }
];

// The numbers for one window, from raw rows. Pure: exported for tests.
//   people:   [{ id, name, group, department, employee_ref, days_mask, from_min, to_min, created_day }]  (active passes only)
//   scans:    [{ at, pass_id }]   granted entries
//   checkins: [{ pass_id, day, status, reason, selfie_required, flags }]
export function computeWindow({ fromDay, toDay, today, nowMin, tz, grace, people, scans, checkins = [] }) {
  const local = (at) => at + tz * 60;
  const dayOf = (at) => Math.floor(local(at) / 86400);
  const minuteOf = (at) => Math.floor(((local(at) % 86400) + 86400) % 86400 / 60);

  const firstAt = new Map();
  const sched = new Map(people.map((p) => [p.id, p]));
  for (const s of scans) {
    const d = sched.has(s.pass_id) ? shiftDay(sched.get(s.pass_id), s.at, tz) : dayOf(s.at); // overnight shifts count towards the day they began
    if (d < fromDay || d > toDay) continue;
    const k = s.pass_id + '|' + d;
    if (!firstAt.has(k) || s.at < firstAt.get(k)) firstAt.set(k, s.at);
  }
  const selfDays = new Set(checkins.filter((c) => c.status === 'ok').map((c) => c.pass_id + '|' + c.day));
  const ckByPass = new Map();
  for (const c of checkins) { if (!ckByPass.has(c.pass_id)) ckByPass.set(c.pass_id, []); ckByPass.get(c.pass_id).push(c); }

  const perDay = new Map(); // day -> { expected, present, late }
  const perWeekday = Array.from({ length: 7 }, () => ({ expected: 0, present: 0 }));
  const buckets = Object.fromEntries(ARRIVAL_BUCKETS.map((b) => [b.key, 0]));
  const rows = [];

  for (const p of people) {
    const always = p.days_mask === 127 && p.from_min === 0 && p.to_min === 1440;
    let expected = 0, present = 0, late = 0, deltaSum = 0, deltaN = 0, worstLate = 0, self = 0, extra = 0;
    const seq = []; // eligible expected days in order: { present, late }
    for (let d = fromDay; d <= toDay; d++) {
      if (d < p.created_day) continue;
      const at = firstAt.get(p.id + '|' + d);
      const scheduled = !!(p.days_mask & (1 << weekday(d)));
      if (!scheduled) { if (at !== undefined) extra++; continue; }
      // Today only counts once the person's start time (and grace) has passed, or if they are already in.
      const eligible = d < today || (d === today && (at !== undefined || (!always && nowMin !== undefined && nowMin >= p.from_min + grace)));
      if (!eligible) continue;
      expected++;
      const day = perDay.get(d) || { expected: 0, present: 0, late: 0 };
      day.expected++; perWeekday[weekday(d)].expected++;
      let isLate = false;
      if (at !== undefined) {
        present++; day.present++; perWeekday[weekday(d)].present++;
        if (selfDays.has(p.id + '|' + d)) self++;
        if (!always) {
          const delta = minuteInShift(p, minuteOf(at)) - p.from_min; // negative = early
          deltaSum += delta; deltaN++;
          isLate = delta > grace;
          if (isLate) { late++; day.late++; worstLate = Math.max(worstLate, delta); }
          buckets[delta <= -15 ? 'early' : delta <= grace ? 'on_time' : delta <= 30 ? 'late_30' : delta <= 60 ? 'late_60' : 'late_60p']++;
        }
      }
      perDay.set(d, day);
      seq.push({ present: at !== undefined, late: isLate });
    }
    // Streaks over the expected days, newest last.
    let onTimeStreak = 0;
    for (let i = seq.length - 1; i >= 0 && seq[i].present && !seq[i].late; i--) onTimeStreak++;
    let absentNow = 0;
    for (let i = seq.length - 1; i >= 0 && !seq[i].present; i--) absentNow++;
    let absentLongest = 0, run = 0;
    for (const s of seq) { run = s.present ? 0 : run + 1; absentLongest = Math.max(absentLongest, run); }

    const onTimeDays = present - late;
    const attendance = pct(present, expected);
    const onTimeRate = always ? null : pct(onTimeDays, present);
    const score = expected >= MIN_FOR_SCORE
      ? Math.round(100 * (0.6 * (present / expected) + 0.4 * (always ? present / expected : present ? onTimeDays / present : 0)))
      : null;
    const cks = ckByPass.get(p.id) || [];
    rows.push({
      id: p.id, name: p.name || 'Unnamed', group: p.group, department: p.department || null, employee_ref: p.employee_ref || null,
      starts: always ? null : hhmm(p.from_min),
      expected, present, absent: expected - present, late, on_time_days: onTimeDays, extra_days: extra,
      attendance_pct: attendance, on_time_pct: onTimeRate,
      avg_arrival_min: deltaN ? Math.round(deltaSum / deltaN) : null, worst_late_min: worstLate || null,
      on_time_streak: onTimeStreak, absent_streak: absentNow, longest_absence: absentLongest,
      score, band: band(score),
      self_checkins: self,
      refused: cks.filter((c) => c.status === 'rejected').length,
      weak_gps: cks.filter((c) => c.status === 'ok' && String(c.flags).includes('weak_gps')).length,
      selfies_asked: cks.filter((c) => c.status === 'ok' && c.selfie_required).length,
      _always: always
    });
  }

  const sum = (list, f) => list.reduce((n, r) => n + f(r), 0);
  const rollup = (list) => {
    const expected = sum(list, (r) => r.expected), present = sum(list, (r) => r.present), late = sum(list, (r) => r.late);
    const punctual = list.filter((r) => !r._always);
    const pPresent = sum(punctual, (r) => r.present), pLate = sum(punctual, (r) => r.late);
    const timed = punctual.filter((r) => r.avg_arrival_min !== null);
    const deltaN = sum(timed, (r) => r.present), deltaSum = sum(timed, (r) => r.avg_arrival_min * r.present);
    const scored = list.filter((r) => r.score !== null);
    return {
      people: list.length, expected, present, absent: expected - present, late,
      attendance_pct: pct(present, expected), on_time_pct: pPresent ? pct(pPresent - pLate, pPresent) : null,
      avg_arrival_min: deltaN ? Math.round(deltaSum / deltaN) : null,
      avg_score: scored.length ? Math.round(sum(scored, (r) => r.score) / scored.length) : null
    };
  };
  const overall = rollup(rows);
  const groupBy = (key, none) => {
    const m = new Map();
    for (const r of rows) { const k = r[key] || none; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    return [...m].map(([name, list]) => ({ name, ...rollup(list) })).sort((a, b) => a.name.localeCompare(b.name));
  };

  const days = [];
  for (let d = fromDay; d <= toDay; d++) {
    const x = perDay.get(d);
    days.push({ date: dateOfDay(d), weekday: DAY_NAMES[weekday(d)], expected: x ? x.expected : 0, present: x ? x.present : 0, late: x ? x.late : 0,
      attendance_pct: x ? pct(x.present, x.expected) : null, on_time_pct: x && x.present ? pct(x.present - x.late, x.present) : null });
  }
  const allCk = checkins;
  const okCk = allCk.filter((c) => c.status === 'ok');
  return {
    overall,
    days,
    weekdays: perWeekday.map((w, i) => ({ weekday: DAY_NAMES[i], expected: w.expected, present: w.present, attendance_pct: pct(w.present, w.expected) })),
    arrival: ARRIVAL_BUCKETS.map((b) => ({ ...b, count: buckets[b.key] })),
    by_department: groupBy('department', '(none)'),
    by_group: groupBy('group', '(none)'),
    people: rows.map(({ _always, ...r }) => r),
    checkin: {
      self_checkins: okCk.length, share_of_attendance: pct(sum(rows, (r) => r.self_checkins), overall.present),
      refused: allCk.filter((c) => c.status === 'rejected').length, weak_gps: okCk.filter((c) => String(c.flags).includes('weak_gps')).length,
      selfies_asked: okCk.filter((c) => c.selfie_required).length
    }
  };
}

// Plain-language findings, most useful first. Each is { kind: 'good' | 'attention' | 'info', text }.
export function insightsFor(cur, prev) {
  const out = [];
  const o = cur.overall;
  if (!o.expected) return [{ kind: 'info', text: 'There is no attendance to report for this period yet.' }];
  if (prev && prev.overall.present > 0 && prev.overall.attendance_pct !== null && o.attendance_pct !== null) {
    const d = Math.round((o.attendance_pct - prev.overall.attendance_pct) * 10) / 10;
    if (d >= 3) out.push({ kind: 'good', text: `Attendance is up ${d} points on the period before (${prev.overall.attendance_pct}% to ${o.attendance_pct}%).` });
    else if (d <= -3) out.push({ kind: 'attention', text: `Attendance is down ${-d} points on the period before (${prev.overall.attendance_pct}% to ${o.attendance_pct}%).` });
  }
  const wd = cur.weekdays.filter((w) => w.expected >= 3 && w.attendance_pct !== null);
  if (wd.length >= 2) {
    const low = wd.reduce((a, b) => (b.attendance_pct < a.attendance_pct ? b : a));
    if (o.attendance_pct - low.attendance_pct >= 5) out.push({ kind: 'attention', text: `${DAY_FULL[DAY_NAMES.indexOf(low.weekday)]}s are the weakest day: ${low.attendance_pct}% attendance, against ${o.attendance_pct}% overall.` });
  }
  if (o.on_time_pct !== null) {
    const worst = cur.by_department.filter((d) => d.people >= 2 && d.on_time_pct !== null && d.name !== '(none)')
      .reduce((a, b) => (!a || b.on_time_pct < a.on_time_pct ? b : a), null);
    if (worst && o.on_time_pct - worst.on_time_pct >= 8) out.push({ kind: 'attention', text: `${worst.name} is the least punctual team: ${worst.on_time_pct}% on time, against ${o.on_time_pct}% overall.` });
    const best = cur.by_department.filter((d) => d.people >= 2 && d.attendance_pct !== null && d.name !== '(none)')
      .reduce((a, b) => (!a || b.attendance_pct > a.attendance_pct ? b : a), null);
    if (best && best.attendance_pct - o.attendance_pct >= 5) out.push({ kind: 'good', text: `${best.name} leads on attendance at ${best.attendance_pct}%.` });
  }
  const repeat = cur.people.filter((p) => p.late >= 3).sort((a, b) => b.late - a.late);
  if (repeat.length) out.push({ kind: 'attention', text: `${repeat.length} ${repeat.length === 1 ? 'person was' : 'people were'} late three or more times: ${repeat.slice(0, 3).map((p) => `${first(p.name)} (${p.late})`).join(', ')}${repeat.length > 3 ? ` and ${repeat.length - 3} more` : ''}.` });
  const away = cur.people.filter((p) => p.absent_streak >= 3);
  if (away.length) out.push({ kind: 'attention', text: `${away.length} ${away.length === 1 ? 'person has' : 'people have'} missed their last three or more working days: ${away.slice(0, 3).map((p) => `${first(p.name)} (${p.absent_streak})`).join(', ')}${away.length > 3 ? ` and ${away.length - 3} more` : ''}.` });
  const perfect = cur.people.filter((p) => p.expected >= 5 && p.present === p.expected && p.late === 0);
  if (perfect.length) out.push({ kind: 'good', text: `${perfect.length} ${perfect.length === 1 ? 'person' : 'people'} had perfect attendance and were never late.` });
  if (cur.checkin.refused >= 3) out.push({ kind: 'attention', text: `${cur.checkin.refused} self check-in attempts were refused for being outside the office or sending no location. Review them under Self check-in.` });
  return out.slice(0, 6);
}

const withDelta = (cur, prev, key) => (prev && cur[key] !== null && prev[key] !== null ? Math.round((cur[key] - prev[key]) * 10) / 10 : null);

// Reads the rows and builds the full report for a window, with the previous window of the same length for comparison.
async function load(env, user, params, url) {
  const ev = await accessibleEvent(env, user, params.id);
  if (ev.kind !== 'workplace') throw new HttpError(400, 'not_an_office', 'Performance reports are for Tap In for Business offices.');
  const { tz_offset_min: tz } = await env.DB.prepare('SELECT tz_offset_min FROM events WHERE id = ?1').bind(ev.id).first();
  const nowSecs = Math.floor(Date.now() / 1000);
  const today = Math.floor((nowSecs + tz * 60) / 86400);
  const nowMin = Math.floor(((nowSecs + tz * 60) % 86400) / 60);
  const toDay = Math.min(dayOfDate(url.searchParams.get('to')) ?? today, today);
  const span = Number.parseInt(url.searchParams.get('days') ?? '30', 10);
  const fromDay = dayOfDate(url.searchParams.get('from')) ?? toDay - ((span >= 1 && span <= MAX_DAYS ? span : 30) - 1);
  if (fromDay > toDay) throw new HttpError(400, 'invalid_range', 'The start date must be on or before the end date.');
  const len = toDay - fromDay + 1;
  if (len > MAX_DAYS) throw new HttpError(400, 'invalid_range', `Choose up to ${MAX_DAYS} days at a time.`);
  const g = Number.parseInt(url.searchParams.get('grace') ?? String(GRACE_DEFAULT), 10);
  const grace = Number.isInteger(g) && g >= 0 && g <= 240 ? g : GRACE_DEFAULT;
  const dept = (url.searchParams.get('department') || '').trim().slice(0, 60);
  const prevFrom = fromDay - len;
  const startAt = prevFrom * 86400 - tz * 60;
  const endAt = (toDay + 1) * 86400 - tz * 60;

  const [peopleRaw, scans, checkins] = await Promise.all([
    env.DB.prepare(
      `SELECT p.id, p.created_at, u.name, t.name AS "group", t.days_mask, t.from_min, t.to_min, d.name AS department, i.employee_ref
       FROM passes p JOIN users u ON u.id = p.user_id JOIN tiers t ON t.id = p.tier_id
       LEFT JOIN invites i ON i.id = p.invite_id LEFT JOIN departments d ON d.id = i.department_id
       WHERE p.event_id = ?1 AND p.status = 'active'`
    ).bind(ev.id).all(),
    env.DB.prepare(`SELECT at, pass_id FROM scans WHERE event_id = ?1 AND result = 'granted' AND pass_id IS NOT NULL AND at >= ?2 AND at < ?3 ORDER BY at LIMIT ${MAX_SCANS}`).bind(ev.id, startAt, endAt).all(),
    env.DB.prepare('SELECT pass_id, day, status, reason, selfie_required, flags FROM checkins WHERE event_id = ?1 AND day >= ?2 AND day <= ?3').bind(ev.id, prevFrom, toDay).all()
  ]);
  let people = peopleRaw.results.map((p) => ({ ...p, created_day: Math.floor((p.created_at + tz * 60) / 86400) }));
  if (dept) people = people.filter((p) => (dept === '(none)' ? !p.department : p.department === dept));
  const ids = new Set(people.map((p) => p.id));
  const scansIn = scans.results.filter((s) => ids.has(s.pass_id));
  const cksIn = checkins.results.filter((c) => ids.has(c.pass_id));
  const win = (f, t) => computeWindow({ fromDay: f, toDay: t, today, nowMin, tz, grace, people, scans: scansIn, checkins: cksIn.filter((c) => c.day >= f && c.day <= t) });
  const cur = win(fromDay, toDay);
  const prev = win(prevFrom, fromDay - 1);
  const o = cur.overall, po = prev.overall.expected && prev.overall.present > 0 ? prev.overall : null;
  return {
    ev,
    report: {
      range: { from: dateOfDay(fromDay), to: dateOfDay(toDay), days: len }, grace, department_filter: dept || null,
      kpis: { ...o, attendance_delta: withDelta(o, po, 'attendance_pct'), on_time_delta: withDelta(o, po, 'on_time_pct'), arrival_delta: withDelta(o, po, 'avg_arrival_min'), score_delta: withDelta(o, po, 'avg_score') },
      previous: po ? { from: dateOfDay(prevFrom), to: dateOfDay(fromDay - 1), attendance_pct: po.attendance_pct, on_time_pct: po.on_time_pct } : null,
      days: cur.days, weekdays: cur.weekdays, arrival: cur.arrival,
      by_department: cur.by_department, by_group: cur.by_group,
      people: cur.people.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.name.localeCompare(b.name)),
      checkin: cur.checkin,
      insights: insightsFor(cur, po ? prev : null),
      note: 'Based on entry scans and self check-ins. Leave and sick days are not tracked yet, so a planned absence counts as an absence. Scores need at least 3 expected days.'
    }
  };
}

// GET /api/events/:id/performance?days=30  (or from=YYYY-MM-DD&to=YYYY-MM-DD)&department&grace
export async function performance({ env, user, params, url }) {
  return json((await load(env, user, params, url)).report, 200, { 'Cache-Control': 'no-store' });
}

const cell = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s; // a name cannot start a formula; real numbers (like -5) are left alone
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const csv = (rows, file) => new Response(rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n', {
  headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
});

// GET /api/events/:id/performance.csv?type=people|daily|checkins&from&to&department
export async function performanceCsv({ env, user, params, url }) {
  const { ev, report: r } = await load(env, user, params, url);
  const type = ['people', 'daily', 'checkins'].includes(url.searchParams.get('type')) ? url.searchParams.get('type') : 'people';
  const file = `tap-in-${(ev.prefix || 'office').toLowerCase()}-performance-${type}-${r.range.from}-to-${r.range.to}.csv`;
  if (type === 'daily') {
    return csv([['Date', 'Day', 'Expected', 'In', 'Late', 'Attendance %', 'On time %']].concat(r.days.map((d) => [d.date, d.weekday, d.expected, d.present, d.late, d.attendance_pct ?? '', d.on_time_pct ?? ''])), file);
  }
  if (type === 'checkins') {
    const tz = (await env.DB.prepare('SELECT tz_offset_min FROM events WHERE id = ?1').bind(ev.id).first()).tz_offset_min;
    const from = dayOfDate(r.range.from), to = dayOfDate(r.range.to);
    const rows = (await env.DB.prepare(
      `SELECT c.at, c.day, c.status, c.reason, c.accuracy_m, c.distance_m, c.selfie_chance, c.selfie_required, c.flags, u.name, i.employee_ref, d.name AS department
       FROM checkins c JOIN passes p ON p.id = c.pass_id JOIN users u ON u.id = c.user_id
       LEFT JOIN invites i ON i.id = p.invite_id LEFT JOIN departments d ON d.id = i.department_id
       WHERE c.event_id = ?1 AND c.day >= ?2 AND c.day <= ?3 ORDER BY c.at LIMIT 20000`
    ).bind(ev.id, from, to).all()).results;
    const dept = r.department_filter;
    const keep = dept ? rows.filter((x) => (dept === '(none)' ? !x.department : x.department === dept)) : rows;
    const time = (at) => new Date((at + tz * 60) * 1000).toISOString().slice(11, 16);
    return csv([['Date', 'Time', 'Name', 'Employee ID', 'Department', 'Result', 'Reason refused', 'Distance (m)', 'Location accuracy (m)', 'Selfie asked', 'Chance of selfie %', 'Flags']]
      .concat(keep.map((x) => [dateOfDay(x.day), time(x.at), x.name, x.employee_ref, x.department, x.status === 'ok' ? 'Checked in' : 'Refused', x.reason, x.distance_m, x.accuracy_m, x.selfie_required ? 'Yes' : 'No', x.selfie_chance, x.flags])), file);
  }
  return csv([['Name', 'Employee ID', 'Department', 'Group', 'Starts', 'Reliability score', 'Rating', 'Days expected', 'Days in', 'Days absent', 'Attendance %', 'Late days', 'On time %', 'Average arrival (min vs start)', 'Worst lateness (min)', 'On-time streak', 'Current absence run', 'Self check-ins', 'Refused attempts']]
    .concat(r.people.map((p) => [p.name, p.employee_ref, p.department, p.group, p.starts, p.score, p.band, p.expected, p.present, p.absent, p.attendance_pct, p.late, p.on_time_pct, p.avg_arrival_min, p.worst_late_min, p.on_time_streak, p.absent_streak, p.self_checkins, p.refused])), file);
}

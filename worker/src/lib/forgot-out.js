// Tap In Office: who is still scanned in after their shift ended. A person is "in" when their latest granted entry since the shift began
// has no exit after it. Shifts are access groups (tiers) with a start and end time; all-day groups have no end, so nobody is flagged for them.
const weekday = (d) => (d + 3) % 7; // 0 = Monday

// Returns [{ pass_id, user_id, name, tier, entry_at, shift_end }] for one office at `now`.
export async function forgotten(env, o, now) {
  const found = [];
  const off = o.tz_offset_min * 60;
  const day = Math.floor((now + off) / 86400);
  const nowMin = Math.floor(((now + off) % 86400) / 60);
  const tiers = (await env.DB.prepare('SELECT id, name, days_mask, from_min, to_min FROM tiers WHERE event_id = ?1 AND NOT (days_mask = 127 AND from_min = 0 AND to_min = 1440)').bind(o.id).all()).results;
  for (const t of tiers) {
    const overnight = t.from_min >= t.to_min;
    // A day shift belongs to today; an overnight shift that ends this morning began yesterday.
    const startDay = overnight ? day - 1 : day;
    if (!(t.days_mask & (1 << weekday(startDay)))) continue;
    const endAt = (overnight ? day : day) * 86400 - off + t.to_min * 60;
    if (now < endAt + o.exit_delay_min * 60) continue;
    if (overnight ? nowMin >= t.from_min : false) continue; // the next overnight shift has started
    const since = startDay * 86400 - off;
    const rows = (await env.DB.prepare(
      `SELECT p.id AS pass_id, p.user_id, u.name, (SELECT MAX(s.at) FROM scans s WHERE s.pass_id = p.id AND s.result = 'granted' AND s.at >= ?3) AS entry_at
       FROM passes p JOIN users u ON u.id = p.user_id
       WHERE p.event_id = ?1 AND p.tier_id = ?2 AND p.status = 'active' AND (p.expires_at IS NULL OR p.expires_at > ?4)
         AND EXISTS (SELECT 1 FROM scans s WHERE s.pass_id = p.id AND s.result = 'granted' AND s.at >= ?3)
         AND NOT EXISTS (SELECT 1 FROM exits x WHERE x.pass_id = p.id AND x.at >= (SELECT MAX(s.at) FROM scans s WHERE s.pass_id = p.id AND s.result = 'granted' AND s.at >= ?3))
       ORDER BY u.name LIMIT 300`
    ).bind(o.id, t.id, since, now).all()).results;
    for (const r of rows) found.push({ ...r, tier: t.name, shift_end: Math.max(endAt, r.entry_at + 60) });
  }
  return found;
}

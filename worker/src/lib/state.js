// A few named facts about the service, kept in system_state (migration 0030) so the support console can say what happened lately.
// Writing never breaks the request that triggered it, and a missing table (migration not yet applied) just reads as "nothing known".
import { nowSec } from './util.js';

export async function setState(env, key, value = {}) {
  try {
    await env.DB.prepare('INSERT INTO system_state (key, value, at) VALUES (?1, ?2, ?3) ON CONFLICT (key) DO UPDATE SET value = excluded.value, at = excluded.at')
      .bind(String(key).slice(0, 60), JSON.stringify(value).slice(0, 500), nowSec()).run();
  } catch { /* the console just will not know */ }
}
export async function getState(env, key) {
  try {
    const r = await env.DB.prepare('SELECT value, at FROM system_state WHERE key = ?1').bind(key).first();
    return r ? { ...JSON.parse(r.value), at: r.at } : null;
  } catch { return null; }
}
export async function clearState(env, key) {
  try { await env.DB.prepare('DELETE FROM system_state WHERE key = ?1').bind(key).run(); } catch { /* nothing to clear */ }
}

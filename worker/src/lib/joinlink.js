// The estate's join link: how a manager invites residents to register themselves (shared on WhatsApp, for example).
// The link carries the estate id and a keyed check value. It is worked out, never stored, so a copy of the database holds no working
// link, and "make a new link" (join_gen + 1) kills the old one. The link only lets someone ask; a manager approves each person.
import { base32, hmacBytes, safeEqual } from './util.js';

const SHAPE = /^([0-9A-Z]{10})([0-9A-Z]{12})$/;

export async function joinToken(env, estate) {
  const mac = base32(await hmacBytes(env.SECRET_PEPPER, `joinlink|${estate.id}|${estate.join_gen}`)).slice(0, 12);
  return estate.id + mac;
}

// The estate this link belongs to, or null (a wrong, switched-off or replaced link all look the same).
export async function estateForToken(env, raw) {
  const m = SHAPE.exec(String(raw ?? '').trim().toUpperCase());
  if (!m) return null;
  const e = await env.DB.prepare('SELECT * FROM estates WHERE id = ?1').bind(m[1]).first();
  if (!e || !e.join_enabled) return null;
  return safeEqual(await joinToken(env, e), m[1] + m[2]) ? e : null;
}

// The messages a manager sends residents with the join link. Friendly and short, and rotated: each share uses the next one, so a
// WhatsApp group does not see the same words over and over. Plain functions so they can be tried and tested without a page.
export const INVITE_MESSAGES = [
  ({ estate, link }) => `Hey! 👋 ${estate} now has Tap In Residence. Your visitors just say one word at the gate and they're in. Visit the link to join the estate: ${link}`,
  ({ estate, link }) => `Your visitors are about to get a secret word 🤫 Tap the link, tell us which house is yours, and ${estate}'s gate will know who's welcome: ${link}`,
  ({ estate, link }) => `Hi neighbour 🏡 Come and set up your home on Tap In Residence for ${estate}. Takes a minute, and I'll approve you as soon as I see it: ${link}`
];

const KEY = 'res-invite-message';
const count = INVITE_MESSAGES.length;

// Which message is next. Remembered on this device so the rotation carries on between visits.
export function currentIndex() {
  try { const n = Number(localStorage.getItem(KEY)); return Number.isInteger(n) && n >= 0 ? n % count : 0; } catch { return 0; }
}
export function advance() {
  const next = (currentIndex() + 1) % count;
  try { localStorage.setItem(KEY, String(next)); } catch { /* the device refused storage: it just starts again from the first */ }
  return next;
}
export const inviteMessage = (ctx, index = currentIndex()) => INVITE_MESSAGES[((index % count) + count) % count](ctx);

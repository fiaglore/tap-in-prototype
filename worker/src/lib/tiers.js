// Support tiers: who on the team may do what in the console. One table, enforced on the server for every /api/admin route (index.js),
// so a new route is covered the day it is added; the page only hides what a tier cannot use.
//
//   owner     the STAFF_IDENTIFIERS secret: everything, including the team and deleting accounts.
//   engineer  keeps the service healthy: sign-in problems, devices, notifications, errors, the site notice, estate/office tools.
//   care      customer care: looks after people: accounts, passes, invites, events, notes, data requests, sign-in help.
//   finance   orders and payments, and can read the rest.
//   auditor   read only, including the audit log.
//
import { HttpError } from './util.js';

// Anything that changes something and is not listed below needs 'account' (owners and customer care): new writes fail closed.

export const TIERS = {
  owner: { label: 'Owner', blurb: 'Everything, including the team and deleting accounts. Set by an engineer.' },
  engineer: { label: 'Engineer', blurb: 'Sign-in problems, devices, notifications, errors, the site notice, and estate and office tools. Cannot suspend or delete people.' },
  care: { label: 'Customer care', blurb: 'People, passes, invites, events, notes and data requests, plus sign-in help. Cannot see errors, change the team or delete accounts.' },
  finance: { label: 'Finance', blurb: 'Orders and payments. Can read the rest, but cannot change people, passes or events.' },
  auditor: { label: 'Auditor', blurb: 'Read only, including the audit log. Cannot change anything.' }
};
export const SUPPORT_TIERS = ['engineer', 'care', 'finance', 'auditor'];   // what an owner can give someone

// capability -> tiers that have it
export const CAPS = {
  account: ['owner', 'care'],                       // suspend, rename, passes, invites, events, data requests
  notes: ['owner', 'care', 'engineer', 'finance'],  // leaving and deleting your own case notes
  signin: ['owner', 'care', 'engineer'],            // sign out, send a link, clear limits, devices, test notifications
  ops: ['owner', 'care', 'engineer'],               // Office and Residence tools
  tech: ['owner', 'engineer'],                      // errors, site notice, system health
  money: ['owner', 'finance'],                      // order actions
  orders: ['owner', 'finance', 'care', 'auditor'],  // reading orders and payments
  export: ['owner', 'care'],                        // downloading everything about a person
  signin_read: ['owner', 'care', 'engineer', 'auditor'], // reading sign-in, device and notification details
  delete: ['owner'],
  team: ['owner']
};
export const can = (tier, cap) => !!CAPS[cap] && CAPS[cap].includes(tier);
export const capsOf = (tier) => Object.fromEntries(Object.keys(CAPS).map((c) => [c, can(tier, c)]));

// Which capability a request needs; null means any signed-in team member. Matched on the method and path.
const RULES = [
  [/^GET \/api\/admin\/users\/[^/]+\/export$/, 'export'],
  [/^POST \/api\/admin\/users\/[^/]+\/delete$/, 'delete'],
  [/^POST \/api\/admin\/users\/[^/]+\/(sign-out|send-link|clear-limits)$/, 'signin'],
  [/^POST \/api\/admin\/invites\/lookup$/, null],                 // a read, sent as a POST
  [/^POST \/api\/admin\/users\/[^/]+\/notes(\/[^/]+\/delete)?$/, 'notes'],
  [/^(POST|PATCH|PUT|DELETE) \/api\/admin\/team(\/|$)/, 'team'],
  [/^(POST|PATCH|PUT|DELETE) \/api\/admin\/(offices|residences)\//, 'ops'],
  [/^GET \/api\/admin\/orders(\/|$)/, 'orders'],
  [/^(POST|PATCH|PUT|DELETE) \/api\/admin\/orders(\/|$)/, 'money'],
  [/^GET \/api\/admin\/(errors|health|readiness)(\/|$)/, 'tech'],
  [/^(POST|PATCH|PUT|DELETE) \/api\/admin\/(notice|errors|health)(\/|$)/, 'tech'],
  [/^(POST) \/api\/admin\/users\/[^/]+\/(notify-test|sessions\/[^/]+\/end)$/, 'signin'],
  [/^GET \/api\/admin\/users\/[^/]+\/(signin|devices|notifications)$/, 'signin_read']
];
export function needsCap(method, path) {
  const key = method + ' ' + path;
  for (const [re, cap] of RULES) if (re.test(key)) return cap;
  return method === 'GET' || method === 'HEAD' ? null : 'account';
}
export function enforceTier(staff, method, path) {
  const cap = needsCap(method, path);
  if (!cap || can(staff.staff_tier, cap)) return;
  const t = TIERS[staff.staff_tier];
  throw new HttpError(403, 'not_allowed_for_tier', `Your tier (${t ? t.label : 'unknown'}) cannot do this. Ask an owner if you need it.`);
}

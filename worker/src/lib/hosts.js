// Three public hostnames, one Worker: the main site (events), Tap In for Business (offices) and Tap In Residence (gated estates).
//
// With MAIN_HOST and BUSINESS_HOST set (see wrangler.jsonc):
//   business host   /                  -> the Business landing page (served in place, URL stays "/")
//                   /business/         -> redirects to /
//                   /organiser/, /play/, /e/  -> redirect to the same page on the main host
//   main host       /business/, /offices/ -> redirect to the business host
// With MAIN_HOST and RESIDENCE_HOST set:
//   residence host  /, /enter/, /start/, /join/ -> the Residence landing page, "Tap to enter" screen, side chooser and the page residents
//                   register from (served in place)
//                   /residence/        -> redirects to /
//                   /organiser/, /play/, /e/ -> the main host;  /business/, /offices/ -> the business host (if set)
//   main and business hosts  /residence/, /resident/, /security/, /manager/ -> redirect to the residence host
// Everything else (the API, /app/, /gate/, /i/, /signin/, /privacy/, /terms/, assets) answers on every host.
// The session cookie is host-only, so people sign in once on each host.
//
// Unset, or on any other host (workers.dev, localhost, tests), nothing here applies and every page answers where it is.

const lower = (v) => String(v || '').trim().toLowerCase();

const BUSINESS_PAGE = /^\/(?:business|offices)(?:\/index\.html)?\/?$/;
const EVENT_PAGE = /^\/(?:organisers?|play|e)(?:\/index\.html)?\/?$/;
const RESIDENCE_PAGE = /^\/(?:residence|resident|security|manager|join)(?:\/|$)/;
const PAGE = (name) => new RegExp('^\\/' + name + '(?:\\/index\\.html)?\\/?$');

function redirect(host, pathname, url) {
  return new Response(null, { status: 301, headers: { Location: `https://${host}${pathname}${url.search}`, 'Cache-Control': 'public, max-age=300' } });
}

// Returns a Response to send straight back, or null to carry on as normal. `assets` is env.ASSETS.
export function routeByHost(request, env, url) {
  const biz = lower(env.BUSINESS_HOST);
  const res = lower(env.RESIDENCE_HOST);
  const main = lower(env.MAIN_HOST);
  if (!main || (!biz && !res) || (request.method !== 'GET' && request.method !== 'HEAD')) return null;
  const host = url.host.toLowerCase();
  const path = url.pathname;
  const mainHosts = [main, main.replace(/^www\./, '')];
  const inPlace = (to) => env.ASSETS.fetch(new Request(new URL(to, url), request));

  if (biz && host === biz) {
    if (path === '/' || path === '/index.html') return inPlace('/business/');
    if (/^\/business(?:\/index\.html)?\/?$/.test(path)) return redirect(biz, '/', url);
    if (EVENT_PAGE.test(path)) return redirect(main, path, url);
    if (res && RESIDENCE_PAGE.test(path)) return redirect(res, path === '/residence/' ? '/' : path, url);
    return null;
  }
  if (res && host === res) {
    if (path === '/' || path === '/index.html') return inPlace('/residence/');
    if (PAGE('enter').test(path)) return inPlace('/residence/enter/');
    if (PAGE('start').test(path)) return inPlace('/residence/start/');
    if (PAGE('join').test(path)) return inPlace('/residence/join/');
    if (PAGE('residence').test(path)) return redirect(res, '/', url);
    if (EVENT_PAGE.test(path)) return redirect(main, path, url);
    if (biz && BUSINESS_PAGE.test(path)) return redirect(biz, path.startsWith('/offices') ? '/offices/' : '/', url);
    return null;
  }
  if (mainHosts.includes(host)) {
    if (biz && BUSINESS_PAGE.test(path)) return redirect(biz, path.startsWith('/offices') ? '/offices/' : '/', url);
    if (res && RESIDENCE_PAGE.test(path)) return redirect(res, PAGE('residence').test(path) ? '/' : path, url);
  }
  return null;
}

// Which product this request belongs to, from the hostname it came in on: "business" (Tap In for Business), "residence" (Tap In for
// Residence), "main" (Tap In for events, venues, campuses) or null where the hostnames are not set up (workers.dev, localhost, tests).
// The products are separate: the main app does not show office or estate access, Business shows only offices, Residence only estates.
export function audience(request, env) {
  const biz = lower(env.BUSINESS_HOST);
  const res = lower(env.RESIDENCE_HOST);
  const main = lower(env.MAIN_HOST);
  if (!main || (!biz && !res)) return null;
  let host = '';
  try { host = new URL(request.url).host.toLowerCase(); } catch { return null; }
  if (biz && host === biz) return 'business';
  if (res && host === res) return 'residence';
  if (host === main || host === main.replace(/^www\./, '')) return 'main';
  return null;
}

// Three public hostnames, one Worker: the main site (events), Tap In Office (offices) and Tap In Residence (gated estates).
//
// With MAIN_HOST and OFFICE_HOST set (see wrangler.jsonc):
//   office host     /                  -> the Tap In Office landing page (served in place, URL stays "/")
//                   /office/, /business/ -> redirect to /
//                   /organiser/, /play/, /e/  -> redirect to the same page on the main host
//   main host       /office/, /business/, /offices/ -> redirect to the office host
//   old host        LEGACY_OFFICE_HOST (business.tap-in.world, the product's old name): every page redirects (301) to the same
//                   path on the office host, so old links, bookmarks and installed copies of the app keep working
// With MAIN_HOST and RESIDENCE_HOST set:
//   residence host  /, /enter/, /start/, /join/ -> the Residence landing page, "Tap to enter" screen, side chooser and the page residents
//                   register from (served in place)
//                   /residence/        -> redirects to /
//                   /organiser/, /play/, /e/ -> the main host;  /office/, /offices/ -> the office host (if set)
//   main and office hosts  /residence/, /resident/, /security/, /manager/ -> redirect to the residence host
// Everything else (the API, /app/, /gate/, /i/, /signin/, /privacy/, /terms/, assets) answers on every host.
// The session cookie is host-only, so people sign in once on each host.
//
// Unset, or on any other host (workers.dev, localhost, tests), nothing here applies and every page answers where it is.

const lower = (v) => String(v || '').trim().toLowerCase();

const OFFICE_PAGE = /^\/(?:business|office|offices)(?:\/index\.html)?\/?$/;   // /business/ is the product's old name
const EVENT_PAGE = /^\/(?:organisers?|play|e)(?:\/index\.html)?\/?$/;
const RESIDENCE_PAGE = /^\/(?:residence|resident|security|manager|join)(?:\/|$)/;
const PAGE = (name) => new RegExp('^\\/' + name + '(?:\\/index\\.html)?\\/?$');

function redirect(host, pathname, url) {
  return new Response(null, { status: 301, headers: { Location: `https://${host}${pathname}${url.search}`, 'Cache-Control': 'public, max-age=300' } });
}

// Returns a Response to send straight back, or null to carry on as normal. `assets` is env.ASSETS.
export function routeByHost(request, env, url) {
  const biz = lower(env.OFFICE_HOST);
  const old = lower(env.LEGACY_OFFICE_HOST);
  const res = lower(env.RESIDENCE_HOST);
  const main = lower(env.MAIN_HOST);
  if (!main || (!biz && !res) || (request.method !== 'GET' && request.method !== 'HEAD')) return null;
  const host = url.host.toLowerCase();
  const path = url.pathname;
  const mainHosts = [main, main.replace(/^www\./, '')];
  const inPlace = (to) => env.ASSETS.fetch(new Request(new URL(to, url), request));

  if (biz && old && host === old) return redirect(biz, /^\/(?:business|office)(?:\/index\.html)?\/?$/.test(path) ? '/' : path, url);
  if (biz && host === biz) {
    if (path === '/' || path === '/index.html') return inPlace('/office/');
    if (/^\/(?:business|office)(?:\/index\.html)?\/?$/.test(path)) return redirect(biz, '/', url);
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
    if (biz && OFFICE_PAGE.test(path)) return redirect(biz, path.startsWith('/offices') ? '/offices/' : '/', url);
    return null;
  }
  if (mainHosts.includes(host)) {
    if (biz && OFFICE_PAGE.test(path)) return redirect(biz, path.startsWith('/offices') ? '/offices/' : '/', url);
    if (res && RESIDENCE_PAGE.test(path)) return redirect(res, PAGE('residence').test(path) ? '/' : path, url);
  }
  return null;
}

// Which product this request belongs to, from the hostname it came in on: "office" (Tap In Office), "residence" (Tap In Residence),
// "main" (Tap In for events, venues, campuses) or null where the hostnames are not set up (workers.dev, localhost, tests).
// The products are separate: the main app does not show office or estate access, Office shows only offices, Residence only estates.
export function audience(request, env) {
  const biz = lower(env.OFFICE_HOST);
  const old = lower(env.LEGACY_OFFICE_HOST);
  const res = lower(env.RESIDENCE_HOST);
  const main = lower(env.MAIN_HOST);
  if (!main || (!biz && !res)) return null;
  let host = '';
  try { host = new URL(request.url).host.toLowerCase(); } catch { return null; }
  if (biz && (host === biz || (old && host === old))) return 'office';
  if (res && host === res) return 'residence';
  if (host === main || host === main.replace(/^www\./, '')) return 'main';
  return null;
}

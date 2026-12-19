// The Android apps are built by GitHub and published there as "latest" files. Visitors should never land on a GitHub address, so the
// website serves them itself: /download/tap-in-office.apk fetches the newest build behind the scenes and passes it on. Nothing to upload
// by hand, and a new build replaces the old one within a few minutes. If GitHub cannot be reached, the copy kept in /public/download
// (where there is one) is served instead.

const REPO = 'fiaglore/tap-in-prototype';
// The file name on this website -> the file GitHub publishes.
export const APKS = {
  'tap-in.apk': 'events-latest/tap-in-events.apk',
  'tap-in-events.apk': 'events-latest/tap-in-events.apk',
  'tap-in-office.apk': 'office-latest/tap-in-office.apk',
  'tap-in-residence.apk': 'residence-latest/tap-in-residence.apk',
  'tap-in-support.apk': 'support-latest/tap-in-support.apk'
};
const FRESH_SECONDS = 300;

export const isApkPath = (pathname) => /^\/download\/[^/]+\.apk$/.test(pathname) && Object.prototype.hasOwnProperty.call(APKS, pathname.slice('/download/'.length));

export async function serveApk(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  const name = new URL(request.url).pathname.slice('/download/'.length);
  const headers = {
    'Content-Type': 'application/vnd.android.package-archive',
    'Content-Disposition': `attachment; filename="${name}"`,
    'Cache-Control': `public, max-age=${FRESH_SECONDS}`,
    'X-Content-Type-Options': 'nosniff'
  };
  try {
    const repo = (env && env.APK_REPO) || REPO;
    const up = await fetch(`https://github.com/${repo}/releases/download/${APKS[name]}`, { redirect: 'follow', cf: { cacheEverything: true, cacheTtl: FRESH_SECONDS } });
    if (up.ok && up.body) {
      const h = new Headers(headers);
      const len = up.headers.get('content-length'); if (len) h.set('Content-Length', len);
      return new Response(request.method === 'HEAD' ? null : up.body, { status: 200, headers: h });
    }
  } catch { /* fall back below */ }
  // GitHub did not answer: the copy that ships with the site, if there is one.
  if (env && env.ASSETS) {
    const kept = await env.ASSETS.fetch(request);
    if (kept && kept.ok) return kept;
  }
  return new Response('The app is not available right now. Please try again in a few minutes.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '120', 'Cache-Control': 'no-store' } });
}

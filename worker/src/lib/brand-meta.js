// What a link looks like when it is shared. WhatsApp, Slack, iMessage and search results read the page's HTML without running its scripts,
// so the preview picture, name, tab icons and browser-bar colour must already be right in the HTML. The pages are shared between the
// products (sign-in, visitor invitations, the scanner, privacy and terms), so this fixes them per hostname as they are served:
// a link on business.tap-in.world previews as Tap In for Business (navy), on residence.tap-in.world as Tap In Residence (burnt orange),
// and www.tap-in.world is left exactly as it is.
import { audience } from './hosts.js';

export const BRAND_META = {
  business: {
    name: 'Tap In for Business', theme: '#071E47', og: '/business/og.png',
    alt: 'Tap In for Business: staff and visitor check-in for offices',
    icons: { favicon: '/business/icons/favicon-32.png', apple: '/business/icons/apple-touch-icon.png', manifest: '/business/site.webmanifest', svg: '/logo/tap-in-business-app-icon.svg' }
  },
  residence: {
    name: 'Tap In Residence', theme: '#2A1208', og: '/residence/og.png',
    alt: 'Tap In Residence: visitor access for gated estates and apartment blocks',
    icons: { favicon: '/residence/icons/favicon-32.png', apple: '/residence/icons/apple-touch-icon.png', manifest: '/residence/site.webmanifest', svg: '/logo/tap-in-residence-app-icon.svg' }
  }
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// Set <meta property|name="key" content="value">, adding it before </head> when the page has none.
function setMeta(html, attr, key, value) {
  const tag = `<meta ${attr}="${key}" content="${esc(value)}">`;
  const re = new RegExp(`<meta\\s+${attr}="${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`, 'i');
  if (re.test(html)) return html.replace(re, tag);
  return html.replace(/<\/head>/i, `${tag}\n</head>`);
}
export function brandHtml(html, brand, origin, path) {
  const b = BRAND_META[brand];
  const abs = (p) => origin + p;
  html = html.replace(/<meta property="og:site_name"[^>]*>/i, `<meta property="og:site_name" content="${esc(b.name)}">`);
  html = setMeta(html, 'property', 'og:image', abs(b.og));
  html = setMeta(html, 'property', 'og:image:width', '1200');
  html = setMeta(html, 'property', 'og:image:height', '630');
  html = setMeta(html, 'property', 'og:image:alt', b.alt);
  html = setMeta(html, 'name', 'twitter:image', abs(b.og));
  html = html.replace(/<meta property="og:url"[^>]*>/i, `<meta property="og:url" content="${esc(abs(path))}">`);
  html = html.replace(/<meta name="theme-color"[^>]*>/i, `<meta name="theme-color" content="${b.theme}">`);
  html = html.replace(/<link rel="apple-touch-icon"[^>]*>/i, `<link rel="apple-touch-icon" href="${b.icons.apple}">`);
  html = html.replace(/<link rel="manifest"[^>]*>/i, `<link rel="manifest" href="${b.icons.manifest}">`);
  html = html.replace(/<link rel="icon" href="[^"]*" type="image\/png"[^>]*>/i, `<link rel="icon" href="${b.icons.favicon}" type="image/png" sizes="32x32">`);
  html = html.replace(/<link rel="icon" href="[^"]*" type="image\/svg\+xml"[^>]*>/i, `<link rel="icon" href="${b.icons.svg}" type="image/svg+xml">`);
  return html;
}

// Wrap a page response. Only HTML pages on a product's own hostname are touched; everything else comes back unchanged.
export async function withBrandMeta(request, env, response) {
  try {
    const brand = audience(request, env);
    if (!BRAND_META[brand] || request.method !== 'GET' || response.status !== 200) return response;
    if (!/^text\/html/i.test(response.headers.get('content-type') || '')) return response;
    const url = new URL(request.url);
    const html = brandHtml(await response.text(), brand, url.origin, url.pathname);
    const headers = new Headers(response.headers);
    headers.delete('content-length'); headers.delete('etag');
    return new Response(html, { status: response.status, headers });
  } catch { return response; }
}

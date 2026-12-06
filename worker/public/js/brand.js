// Tap In Office has its own look: the Tap In wordmark with OFFICE under it, so it is never mistaken for the main Tap In app.
// Used wherever a page draws its wordmark. A page is "Office" on the office hostname and inside the Tap In Office phone app.
export const isOfficeContext = () => {
  try { return /^office\./i.test(location.hostname) || localStorage.getItem('tapin.officeapp') === '1' || localStorage.getItem('tapin.bizapp') === '1'; } catch { return false; }
};

// Tap In Residence (gated estates and apartment blocks) has its own: the same wordmark with RESIDENCE under it. The lettering
// is outlined by scripts/make-residence-lettering.py. A page is "Residence" on the residence hostname and inside the Residence phone app.
export const isResidenceContext = () => {
  try { return /^residence\./i.test(location.hostname) || localStorage.getItem('tapin.residenceapp') === '1' || /^\/(residence|resident|security|manager)(\/|$)/.test(location.pathname); } catch { return false; }
};

export const RESIDENCE_WORDMARK = `<svg class="wm wm-biz wm-res" viewBox="0 0 604 224.7" role="img" aria-label="Tap In Residence"><polygon points="0,0 76,0 76,151 45,151 45,26 0,26"/><polygon points="80,0 120,0 120,26 93,26"/><polygon points="149,0 181,0 244,151 212,151 201,124 131,124 120,151 88,151"/><polygon points="143,97 189,97 166,42" class="wm-cut"/><polygon points="164,44 193,21 198,27 169,50" class="wm-cut"/><rect x="251" y="0" width="29" height="151"/><path d="M280,0 H320 A53,53 0 0 1 320,106 H301 L285,76 H318 A25,25 0 0 0 318,26 H280 Z"/><g class="wm-n" transform="translate(426,0)"><polygon points="0,0 31,0 31,26 0,38"/><rect x="0" y="44" width="31" height="107"/><polygon points="45,0 77,0 174,139 174,151 142,151 77,58 77,151 45,151"/><polygon points="142,0 174,0 174,113 142,90"/></g><path class="wm-res-text" transform="translate(-4.57,224.15) scale(2.0348)" d="M2.25 0H8.09V-10.18H12.68L18.12 0H24.59L18.52 -11.12C21.77 -12.52 23.57 -15.33 23.57 -19.24C23.57 -24.85 19.86 -28.53 13.37 -28.53H2.25ZM8.09 -14.91V-23.7H12.28C15.86 -23.7 17.54 -22.11 17.54 -19.24C17.54 -16.39 15.86 -14.91 12.3 -14.91Z M37.99 0H57.12V-4.84H43.83V-12.02H56.08V-16.79H43.83V-23.68H57.08V-28.53H37.99Z M82.25 0.42C89.18 0.42 93.26 -2.93 93.26 -8.12C93.26 -12.9 89.55 -15.35 84.74 -16.46L82.16 -17.1C79.74 -17.67 77.6 -18.57 77.6 -20.7C77.6 -22.61 79.28 -23.99 82.27 -23.99C85.2 -23.99 87.02 -22.67 87.23 -20.39H92.88C92.78 -25.4 88.65 -28.91 82.33 -28.91C76.13 -28.91 71.61 -25.46 71.61 -20.31C71.61 -16.16 74.5 -13.73 79.32 -12.56L82.46 -11.77C85.56 -11.01 87.38 -10.11 87.38 -8.16C87.38 -5.99 85.32 -4.52 82.19 -4.52C79.04 -4.52 76.72 -5.95 76.53 -8.84H70.84C71.01 -2.78 75.4 0.42 82.25 0.42Z M113.3 -28.53H107.47V0H113.3Z M138.5 0C147.17 0 152.4 -5.36 152.4 -14.28C152.4 -23.16 147.17 -28.53 138.59 -28.53H128.47V0ZM134.31 -5.03V-23.49H138.25C143.71 -23.49 146.58 -20.66 146.58 -14.28C146.58 -7.87 143.71 -5.03 138.21 -5.03Z M166.78 0H185.9V-4.84H172.61V-12.02H184.87V-16.79H172.61V-23.68H185.86V-28.53H166.78Z M200.58 0H206.56V-13.11C206.56 -14.8 206.39 -17.86 206.17 -21.31C207.94 -17.75 208.99 -15.66 210.58 -13.09L218.77 0H225.3V-28.53H219.33V-14.84C219.33 -12.96 219.48 -9.9 219.69 -7.1C218.45 -10.07 217.24 -12.23 216.11 -14.09L207.09 -28.53H200.58Z M252.93 0.38C260.12 0.38 264.57 -4.46 265.22 -9.76H259.3C258.73 -6.66 256.28 -4.81 253.02 -4.81C248.62 -4.81 245.61 -8.06 245.61 -14.24C245.61 -20.29 248.58 -23.72 253.04 -23.72C256.29 -23.72 258.75 -21.88 259.28 -18.78H265.2C264.35 -25.19 259.42 -28.91 252.93 -28.91C245.4 -28.91 239.68 -23.57 239.68 -14.24C239.68 -4.98 245.33 0.38 252.93 0.38Z M279.46 0H298.58V-4.84H285.3V-12.02H297.55V-16.79H285.3V-23.68H298.55V-28.53H279.46Z"/></svg>`;

// The Tap In team's support console (/admin/) is Tap In Support: the same wordmark with SUPPORT under it, in the main Tap In colours.
// The lettering is Inter Bold outlined and spread to the logo's width, like the RESIDENCE lockup.
export const isSupportContext = () => { try { return /^\/admin(\/|$)/.test(location.pathname); } catch { return false; } };
export const SUPPORT_WORDMARK = `<svg class="wm wm-biz wm-res wm-sup" viewBox="0 0 604 224.7" role="img" aria-label="Tap In Support"><polygon points="0,0 76,0 76,151 45,151 45,26 0,26"/><polygon points="80,0 120,0 120,26 93,26"/><polygon points="149,0 181,0 244,151 212,151 201,124 131,124 120,151 88,151"/><polygon points="143,97 189,97 166,42" class="wm-cut"/><polygon points="164,44 193,21 198,27 169,50" class="wm-cut"/><rect x="251" y="0" width="29" height="151"/><path d="M280,0 H320 A53,53 0 0 1 320,106 H301 L285,76 H318 A25,25 0 0 0 318,26 H280 Z"/><g class="wm-n" transform="translate(426,0)"><polygon points="0,0 31,0 31,26 0,38"/><rect x="0" y="44" width="31" height="107"/><polygon points="45,0 77,0 174,139 174,151 142,151 77,58 77,151 45,151"/><polygon points="142,0 174,0 174,113 142,90"/></g><path class="wm-res-text" transform="translate(0,224.15) scale(2.0348)" d="M11.41 0.42C18.34 0.42 22.42 -2.93 22.42 -8.12C22.42 -12.91 18.71 -15.36 13.9 -16.47L11.32 -17.1C8.9 -17.67 6.76 -18.57 6.76 -20.7C6.76 -22.61 8.44 -23.99 11.43 -23.99C14.36 -23.99 16.18 -22.67 16.39 -20.39H22.04C21.94 -25.41 17.81 -28.91 11.49 -28.91C5.28 -28.91 0.77 -25.47 0.77 -20.32C0.77 -16.16 3.66 -13.73 8.48 -12.56L11.62 -11.78C14.72 -11.01 16.54 -10.11 16.54 -8.16C16.54 -5.99 14.48 -4.52 11.35 -4.52C8.2 -4.52 5.88 -5.95 5.69 -8.85H0C0.17 -2.78 4.56 0.42 11.41 0.42ZM56.85 0.4C63.89 0.4 68.62 -3.77 68.62 -10.01V-28.53H62.76V-10.49C62.76 -7.16 60.43 -4.77 56.85 -4.77C53.27 -4.77 50.91 -7.16 50.91 -10.49V-28.53H45.07V-10.01C45.07 -3.77 49.74 0.4 56.85 0.4ZM91.27 0H97.11V-9.32H102.27C108.83 -9.32 112.6 -13.25 112.6 -18.9C112.6 -24.51 108.89 -28.53 102.4 -28.53H91.27ZM97.11 -14.04V-23.7H101.31C104.89 -23.7 106.57 -21.77 106.57 -18.9C106.57 -16.03 104.89 -14.04 101.33 -14.04ZM135.26 0H141.1V-9.32H146.25C152.81 -9.32 156.59 -13.25 156.59 -18.9C156.59 -24.51 152.87 -28.53 146.38 -28.53H135.26ZM141.1 -14.04V-23.7H145.29C148.87 -23.7 150.55 -21.77 150.55 -18.9C150.55 -16.03 148.87 -14.04 145.31 -14.04ZM192.54 0.38C200.11 0.38 205.85 -4.96 205.85 -14.25C205.85 -23.57 200.11 -28.91 192.54 -28.91C184.98 -28.91 179.24 -23.57 179.24 -14.25C179.24 -4.98 184.98 0.38 192.54 0.38ZM192.54 -4.81C188.12 -4.81 185.17 -8.14 185.17 -14.25C185.17 -20.37 188.12 -23.72 192.54 -23.72C196.97 -23.72 199.92 -20.39 199.92 -14.25C199.92 -8.14 196.97 -4.81 192.54 -4.81ZM228.5 0H234.34V-10.19H238.94L244.38 0H250.85L244.78 -11.12C248.03 -12.52 249.83 -15.34 249.83 -19.24C249.83 -24.85 246.12 -28.53 239.63 -28.53H228.5ZM234.34 -14.92V-23.7H238.53C242.12 -23.7 243.8 -22.12 243.8 -19.24C243.8 -16.39 242.12 -14.92 238.55 -14.92ZM273.5 -23.69H282.23V0H288.09V-23.69H296.8V-28.53H273.5Z"/></svg>`;
export function supportWordmark() {
  const s = document.createElement('span');
  s.innerHTML = SUPPORT_WORDMARK;
  return s.firstChild;
}

export function residenceWordmark() {
  const s = document.createElement('span');
  s.innerHTML = RESIDENCE_WORDMARK;
  return s.firstChild;
}

export const OFFICE_WORDMARK = `<svg class="wm wm-biz" viewBox="0 0 604 224.7" role="img" aria-label="Tap In Office"><polygon points="0,0 76,0 76,151 45,151 45,26 0,26"/><polygon points="80,0 120,0 120,26 93,26"/><polygon points="149,0 181,0 244,151 212,151 201,124 131,124 120,151 88,151"/><polygon points="143,97 189,97 166,42" class="wm-cut"/><polygon points="164,44 193,21 198,27 169,50" class="wm-cut"/><rect x="251" y="0" width="29" height="151"/><path d="M280,0 H320 A53,53 0 0 1 320,106 H301 L285,76 H318 A25,25 0 0 0 318,26 H280 Z"/><g class="wm-n" transform="translate(426,0)"><polygon points="0,0 31,0 31,26 0,38"/><rect x="0" y="44" width="31" height="107"/><polygon points="45,0 77,0 174,139 174,151 142,151 77,58 77,151 45,151"/><polygon points="142,0 174,0 174,113 142,90"/></g><path class="wm-biz-text" transform="translate(-4.57,224.15) scale(2.0348)" d="M55.26 0.43C63.81 0.43 70.3 -5.61 70.3 -16.1C70.3 -26.64 63.81 -32.68 55.26 -32.68C46.71 -32.68 40.22 -26.64 40.22 -16.1C40.22 -5.63 46.71 0.43 55.26 0.43ZM55.26 -5.43C50.26 -5.43 46.93 -9.2 46.93 -16.1C46.93 -23.03 50.26 -26.81 55.26 -26.81C60.26 -26.81 63.59 -23.05 63.59 -16.1C63.59 -9.2 60.26 -5.43 55.26 -5.43Z M88.55 0H95.15V-12.38H108.33V-17.77H95.15V-26.77H109.76V-32.25H88.55Z M127.86 0H134.46V-12.38H147.64V-17.77H134.46V-26.77H149.07V-32.25H127.86Z M173.77 -32.25H167.17V0H173.77Z M207 0.43C215.14 0.43 220.16 -5.04 220.89 -11.04H214.21C213.56 -7.53 210.79 -5.43 207.11 -5.43C202.13 -5.43 198.73 -9.11 198.73 -16.1C198.73 -22.94 202.09 -26.81 207.13 -26.81C210.81 -26.81 213.58 -24.74 214.19 -21.23H220.87C219.92 -28.48 214.34 -32.68 207 -32.68C198.49 -32.68 192.02 -26.64 192.02 -16.1C192.02 -5.63 198.41 0.43 207 0.43Z M238.99 0H260.61V-5.48H245.6V-13.59H259.45V-18.98H245.6V-26.77H260.57V-32.25H238.99Z"/></svg>`;

export function officeWordmark() {
  const s = document.createElement('span');
  s.innerHTML = OFFICE_WORDMARK;
  return s.firstChild;
}

// Pages whose header is plain HTML: swap the wordmark (and the tab icon) for the Office or Residence ones. A link marked data-brand="office"
// or "residence" always gets it; others get it only in that context (the shared sign-in and scanner pages, for one).
function brandStaticPage() {
  const res = isResidenceContext();
  const biz = !res && isOfficeContext();
  for (const a of document.querySelectorAll('a.wordmark')) {
    const svg = a.querySelector('svg.wm');
    if (!svg || svg.classList.contains('wm-biz')) continue;
    if (a.dataset.brand === 'residence' || res) { svg.replaceWith(residenceWordmark()); a.setAttribute('aria-label', 'Tap In Residence'); }
    else if (a.dataset.brand === 'office' || biz) { svg.replaceWith(officeWordmark()); a.setAttribute('aria-label', 'Tap In Office'); }
  }
  // Shared pages (the scanner) say Tap In Office or Residence in the tab title too.
  if (res && /^Tap In(?! Residence)/.test(document.title)) document.title = document.title.replace(/^Tap In( Office)?/, 'Tap In Residence');
  else if (biz && /^Tap In(?! Office)/.test(document.title)) document.title = document.title.replace(/^Tap In/, 'Tap In Office');
  // The tab icon, the home-screen icon and the web-app manifest carry the product's own colour, not Tap In's purple.
  const own = res || document.querySelector('a.wordmark[data-brand="residence"]') ? 'residence' : (biz || document.querySelector('a.wordmark[data-brand="office"]')) ? 'office' : null;
  if (own) {
    for (const l of document.querySelectorAll('link[rel="icon"][type="image/svg+xml"]')) l.setAttribute('href', `/logo/tap-in-${own}-app-icon.svg`);
    for (const l of document.querySelectorAll('link[rel="icon"][type="image/png"]')) l.setAttribute('href', `/${own}/icons/favicon-32.png`);
    for (const l of document.querySelectorAll('link[rel="apple-touch-icon"]')) l.setAttribute('href', `/${own}/icons/apple-touch-icon.png`);
    for (const l of document.querySelectorAll('link[rel="manifest"]')) l.setAttribute('href', `/${own}/site.webmanifest`);
  }
}
if (typeof document !== 'undefined' && document.querySelector) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', brandStaticPage); else brandStaticPage();
}

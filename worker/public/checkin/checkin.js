// Office self check-in, opened from the QR on the screen at the office (the code is in the address after the #).
// Steps: confirm location, then (only if asked) a live selfie, then the receipt.
import { h, mount, when } from '/js/dom.js';
import { post } from '/js/api.js';
import { selfieModal } from '/js/selfie.js';

const root = document.getElementById('root');
let token = decodeURIComponent(location.hash.slice(1));

// Back returns to the person's pass in the app. It never goes through the Staff / Admin choice.
const BACK = '/app/#passes';
const back = () => h('a', { class: 'btn ghost small', href: BACK, style: 'margin-bottom:10px', onclick: (e) => { e.preventDefault(); stopScanner(); location.replace(BACK); } }, '\u2190 Back');
let stopScanner = () => {};
const head = (title, sub) => [back(), h('div', { class: 'inv-head' }, h('p', { class: 'eyebrow' }, 'Tap In for Business'), h('h1', {}, title), sub && h('p', { class: 'muted' }, sub))];
const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const fail = (title, msg, retry) => mount(root, ...head(title), h('div', { class: 'card' }, h('p', {}, msg), retry && h('button', { class: 'btn primary block', style: 'margin-top:14px', type: 'button', onclick: retry }, 'Try again')));

// The phone's position, with its accuracy. Resolves { lat, lng, accuracy } or throws a message to show.
function where() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('This browser cannot share its location.'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => reject(new Error(e.code === 1
        ? (isNative() ? 'Tap In Business does not have permission to use your location. Open your phone Settings, then Apps, Tap In Business, Permissions, Location, and choose "Allow only while using the app". Then come back and try again.' : 'Location is switched off for this page. Allow it in your browser settings, then try again.')
        : (isNative() ? 'Your phone could not find your location. Make sure Location (GPS) is switched on in your phone settings, then try again near a window.' : 'Your location could not be found. Try again near a window.'))),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
}

function receipt(r) {
  document.title = 'Attendance recorded · Tap In';
  mount(root, ...head('Attendance recorded', r.office),
    h('div', { class: 'card', style: 'text-align:center' },
      r.selfie && h('img', { src: r.selfie, alt: 'Your check-in selfie', width: '120', height: '120', style: 'border-radius:50%;object-fit:cover;margin-bottom:10px' }),
      h('h2', {}, r.name || 'You'),
      h('p', { class: 'muted' }, [r.employee_ref, r.department].filter(Boolean).join(' · ')),
      h('p', { style: 'margin-top:10px' }, when(r.at, { dateStyle: 'medium', timeStyle: 'medium' })),
      r.already && h('p', { class: 'hint', style: 'margin-top:8px' }, 'You had already checked in today.'),
      h('p', { class: 'hint', style: 'margin-top:8px' }, 'Your location and selfie are used only to confirm this check-in. The selfie is deleted after the office\'s keep period (shown in the notice you agreed to).'),
      h('button', { class: 'btn ghost small', type: 'button', style: 'margin-top:8px', onclick: () => withdraw(r) }, 'Withdraw my consent and delete my selfies and locations')),
    h('a', { class: 'btn primary block', style: 'margin-top:14px', href: BACK, onclick: (e) => { e.preventDefault(); location.replace(BACK); } }, 'Done'),
    h('button', { class: 'btn ghost block', type: 'button', style: 'margin-top:8px', onclick: leaving }, 'Leaving the office? Check out'));
}

// Leaving: scan the screen at the office again, from the office.
let leavingMode = false;
function leaving() { leavingMode = true; token = ''; try { history.replaceState(null, '', location.pathname); } catch { /* fine */ } scan(); }
async function runOut() {
  mount(root, ...head('Checking you out', 'Confirming where you are…'));
  try {
    const pos = await where();
    const r = await post('/checkin/out', { token, ...pos });
    document.title = 'Checked out · Tap In';
    mount(root, ...head('Checked out', r.office), h('div', { class: 'card', style: 'text-align:center' }, h('p', {}, when(r.at, { dateStyle: 'medium', timeStyle: 'medium' })), h('p', { class: 'hint', style: 'margin-top:8px' }, 'Your location was used only to confirm you were at the office. It was not stored.')), h('a', { class: 'btn primary block', style: 'margin-top:14px', href: BACK }, 'Done'));
  } catch (ex) { fail(ex.code === 'not_checked_in' ? 'Nothing to check out of' : 'Could not check out', ex.message, ex.code === 'stale_code' || ex.code === 'not_checked_in' ? null : runOut); }
}

let selfie = null;
const noticeCard = (r) => new Promise((resolve) => {
  mount(root, ...head('Before you check in', r.office),
    h('div', { class: 'card' },
      h('h3', {}, 'How your check-in data is used'),
      h('ul', { style: 'margin:10px 0 0 18px;display:grid;gap:8px' }, r.notice.points.map((t) => h('li', {}, t))),
      h('button', { class: 'btn primary block', style: 'margin-top:14px', onclick: () => resolve(true) }, 'I agree, check me in'),
      h('p', { class: 'hint', style: 'margin-top:8px' }, 'If you do not agree, close this page. Nothing has been recorded. Ask your office admin how else your attendance can be recorded.')));
});
async function withdraw(r) {
  if (!confirm('Delete your stored selfies and locations for this office? Your attendance times stay on record and you will be asked to agree again before your next check-in.')) return;
  try { await post('/checkin/consent/withdraw', { event_id: String(token).split('.')[0] }); mount(root, ...head('Consent withdrawn', r.office), h('div', { class: 'card' }, h('p', {}, 'Your selfies and locations for this office were deleted.'))); }
  catch (ex) { fail('Could not withdraw', ex.message, null); }
}
async function run() {
  mount(root, ...head('Checking you in', 'Confirming where you are…'));
  let pos;
  try { pos = await where(); } catch (ex) { return fail('Location needed', ex.message, run); }
  try {
    let r = await post('/checkin', { token, ...pos, ...(selfie ? { selfie } : {}) });
    if (r.needs_consent) {
      await noticeCard(r);
      await post('/checkin/consent', { token, notice_id: r.notice.id });
      r = await post('/checkin', { token, ...pos });
    }
    if (r.needs_selfie) {
      // Asked now and then, at random. The selfie is taken live (no photo library) and only used for this check-in.
      selfie = await selfieModal({ title: 'Quick selfie', liveOnly: true, note: 'A live selfie is needed to finish checking in today. Photos from your gallery are not accepted.', consent: 'This selfie is used only to confirm this check-in. Your office admin can see it, nobody else can, and it is deleted after the period in the notice you agreed to. It is not used for automatic face recognition. ' });
      if (!selfie) return fail('Selfie needed', 'This check-in needs a selfie. Nothing has been recorded yet.', run);
      r = await post('/checkin', { token, ...pos, selfie, challenge: r.challenge });
    }
    receipt(r);
  } catch (ex) {
    if (ex.status === 401) return mount(root, ...head('Sign in first'), h('div', { class: 'card' }, h('p', {}, 'Sign in to the Tap In app, then scan the screen at the office again.'), h('a', { class: 'btn primary block', style: 'margin-top:14px', href: '/app/' }, 'Open Tap In')));
    selfie = null;
    // A stale code cannot be retried from here: the person needs to scan the screen again.
    fail(ex.code === 'stale_code' ? 'Code expired' : ex.code === 'outside_location' ? 'Not at the office' : 'Could not check in', ex.message, ex.code === 'stale_code' ? null : run);
  }
}

// Opened without a code (from the app's Check in tab): scan the QR on the screen at the office with the phone's camera.
const CODE = /^[0-9A-Z]{6,24}\.\d+\.[0-9A-Z]{12}$/i;
const codeFrom = (raw) => {
  const text = String(raw || '').trim();
  try { const u = new URL(text); if (u.origin === location.origin && u.pathname.startsWith('/checkin/') && CODE.test(decodeURIComponent(u.hash.slice(1)))) return decodeURIComponent(u.hash.slice(1)); } catch { /* not a link */ }
  return CODE.test(text) ? text : null;
};
async function scan() {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return fail('Scan the code at the office', 'Open your phone camera and scan the QR code on the screen at your office.');
  }
  let stream = null, stopped = false;
  const video = h('video', { playsinline: true, muted: true, autoplay: true, 'aria-label': 'Camera view', style: 'width:100%;border-radius:18px;background:#000;aspect-ratio:1;object-fit:cover' });
  const msg = h('p', { class: 'hint', role: 'status', style: 'margin-top:10px;text-align:center' }, 'Point the camera at the QR code on the screen at your office.');
  mount(root, ...head('Check in', 'Scan the code at the office'), h('div', { class: 'card' }, video, msg));
  const stop = () => { stopped = true; if (stream) stream.getTracks().forEach((t) => t.stop()); };
  stopScanner = stop;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    video.srcObject = stream; await video.play().catch(() => {});
  } catch { stop(); return fail('Camera needed', 'Allow camera access for Tap In to scan the code, or scan it with your phone camera app.', scan); }
  const det = new BarcodeDetector({ formats: ['qr_code'] });
  const tick = async () => {
    if (stopped) return;
    try {
      const found = video.readyState >= 2 ? await det.detect(video) : [];
      const hit = found.map((f) => codeFrom(f.rawValue)).find(Boolean);
      if (hit) { stop(); token = hit; try { history.replaceState(null, '', '#' + hit); } catch { /* fine */ } return leavingMode ? runOut() : run(); }
      if (found.length) msg.textContent = 'That is not a Tap In check-in code. Try the one on the office screen.';
    } catch { /* keep trying */ }
    setTimeout(tick, 250);
  };
  tick();
  addEventListener('pagehide', stop, { once: true });
}

if (!token) scan();
else run();

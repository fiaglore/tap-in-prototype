// Cloudflare Turnstile, when the site has it turned on (/api/config gives the site key). Resolves a one-time token to send with a request,
// or '' when Turnstile is off. Most people never see anything: the check runs by itself and only shows a box if it needs one.
let cfg = null, loading = null;

function load() {
  if (window.turnstile) return Promise.resolve();
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; s.async = true;
    s.onload = () => resolve(); s.onerror = () => { loading = null; reject(new Error('The quick check could not load. Check your connection and try again.')); };
    document.head.appendChild(s);
  });
  return loading;
}

export async function turnstileToken() {
  if (!cfg) { try { cfg = await (await fetch('/api/config', { credentials: 'same-origin' })).json(); } catch { cfg = {}; } }
  if (!cfg.turnstile_site_key) return '';
  await load();
  return new Promise((resolve, reject) => {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:9999';
    document.body.appendChild(box);
    const done = (fn, v) => { try { window.turnstile.remove(box.dataset.wid); } catch { /* already gone */ } box.remove(); fn(v); };
    box.dataset.wid = window.turnstile.render(box, {
      sitekey: cfg.turnstile_site_key, appearance: 'interaction-only',
      callback: (t) => done(resolve, t),
      'error-callback': () => done(reject, new Error('The quick check did not pass. Reload the page and try again.')),
      'timeout-callback': () => done(reject, new Error('The quick check timed out. Try again.'))
    });
  });
}

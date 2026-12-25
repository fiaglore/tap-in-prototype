// Classic script loaded in <head> so the right colours apply before first paint.
(function () {
  document.documentElement.classList.add('js'); // lets pages hide things for scroll reveals only when scripts run
  // Inside the phone apps, mark the page before first paint (native.js, loaded later, does the rest), so the website-only
  // splash on /app/ never flashes up while the page loads.
  try { var C = window.Capacitor; if (C && typeof C.isNativePlatform === 'function' && C.isNativePlatform()) document.documentElement.classList.add('is-native'); } catch (e) {}
  // Each Tap In product has its own colours (css/tapin.css, data-brand): Tap In Office is white and navy. The office hostname, the Office
  // phone app (it opens with ?source=officeapp and remembers it) and anything marked data-brand already on the page.
  try {
    var brand = document.documentElement.getAttribute('data-brand');
    if (!brand && (/^office\./i.test(location.hostname) || /[?&]source=(?:office|biz)app\b/.test(location.search) || localStorage.getItem('tapin.officeapp') === '1' || localStorage.getItem('tapin.bizapp') === '1')) brand = 'office';   // bizapp: the app's old name, still recognised
    // Tap In Residence: its hostname, its phone app (?source=residenceapp, remembered), and its own pages wherever they are served.
    if (!brand && (/^residence\./i.test(location.hostname) || /[?&]source=residenceapp\b/.test(location.search) || localStorage.getItem('tapin.residenceapp') === '1' || /^\/(residence|resident|security|manager)(\/|$)/.test(location.pathname))) brand = 'residence';
    if (brand) document.documentElement.setAttribute('data-brand', brand);
  } catch (e) {}
  // The home page (and the phone app's /enter/ front door) opens with a short "tap to enter" intro, once per visit. It is skipped for reduced motion,
  // deep links (#...), ?intro=0, and a repeat visit in the same tab; ?intro=1 plays it again.
  try {
    var path = location.pathname.replace(/^\/residence\/enter\/$/, '/enter/'), q = location.search;   // Tap In Residence's front door is /enter/ on its own host and /residence/enter/ everywhere else
    if ((path === '/' || path === '/index.html' || path === '/enter/' || path === '/office/' || path === '/residence/') && !location.hash && !/[?&]intro=0/.test(q)) {
      var rm = path !== '/enter/' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;   // the app's front door always shows: Android's "remove animations" setting must not hide it
      var seen = false;
      try { seen = !!sessionStorage.getItem('tapin-intro'); } catch (e) {}
      if (!rm && (!seen || /[?&]intro=1/.test(q))) {
        document.documentElement.classList.add('intro-lock');
        // If intro.js never loads, do not trap the visitor behind it.
        setTimeout(function () { if (!window.__tapinIntro) document.documentElement.classList.remove('intro-lock'); }, 5000);
      }
    }
  } catch (e) {}
  var KEY = 'tapin-mode';
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  function saved() { try { var v = localStorage.getItem(KEY); return v === 'light' || v === 'dark' ? v : null; } catch (e) { return null; } }
  function current() { return saved() || (mq && mq.matches ? 'light' : 'dark'); }
  function apply() {
    var m = current();
    document.documentElement.setAttribute('data-mode', m);
    var meta = document.querySelector('meta[name="theme-color"]');
    var brand = document.documentElement.getAttribute('data-brand');
    var bar = { office: ['#FFFFFF', '#071E47'], residence: ['#FFF9F4', '#2A1208'], support: ['#EAF6E4', '#0F2E1D'] }[brand] || ['#F7F2F8', '#2B1B2D'];
    if (meta) meta.setAttribute('content', m === 'light' ? bar[0] : bar[1]);
  }
  apply();
  if (mq && mq.addEventListener) mq.addEventListener('change', apply);
  window.TapTheme = {
    toggle: function () {
      var next = current() === 'light' ? 'dark' : 'light';
      try { localStorage.setItem(KEY, next); } catch (e) {}
      apply();
      return next;
    },
    current: current,
    refresh: apply,   // re-read data-brand (the support console changes it per tab)
    button: function () {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'theme-btn';
      function paint() { b.textContent = current() === 'light' ? '☾' : '☀'; b.setAttribute('aria-label', 'Switch to ' + (current() === 'light' ? 'dark' : 'light') + ' mode'); }
      b.addEventListener('click', function () { window.TapTheme.toggle(); paint(); });
      paint();
      return b;
    }
  };
})();

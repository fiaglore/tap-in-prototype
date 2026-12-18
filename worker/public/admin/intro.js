// Tap In Support: the app's first screen, "Tap to enter", in the console's lime-on-meadow colours. Phone app only (?source=supportapp),
// once per visit; Skip and Escape go straight in. The console behind it loads as normal.
(function () {
  'use strict';
  var q = location.search, app = /[?&]source=supportapp\b/.test(q);
  try { if (app) localStorage.setItem('tapin.supportapp', '1'); else if (localStorage.getItem('tapin.supportapp') === '1') app = true; } catch (e) {}
  if (!app || /[?&]intro=0/.test(q)) return;
  try { if (sessionStorage.getItem('tapin-intro') && !/[?&]intro=1/.test(q)) return; sessionStorage.setItem('tapin-intro', String(Date.now())); } catch (e) {}
  var css = document.createElement('style');
  css.textContent = [
    '.sup-intro{position:fixed;inset:0;z-index:1000;display:grid;place-content:center;justify-items:center;gap:18px;padding:24px;text-align:center;color:#fff;',
    'background:radial-gradient(80% 50% at 25% 12%,rgba(79,158,31,.55),transparent 70%),radial-gradient(70% 45% at 85% 70%,rgba(79,158,31,.3),transparent 70%),linear-gradient(170deg,#164028,#0A2316);transition:opacity .5s}',
    '.sup-intro.out{opacity:0;pointer-events:none}',
    '.sup-intro.go .sup-c{opacity:0;transform:scale(1.5);transition:opacity .6s ease,transform .8s cubic-bezier(.4,0,.2,1)}',
    '.sup-logo{margin:0;width:min(80vw,420px);line-height:0;font-size:0;color:#fff;filter:drop-shadow(0 0 30px rgba(154,219,85,.35))}',
    '.sup-logo svg{width:100%;height:auto;display:block;overflow:visible}.sup-logo .in{color:#9ADB55}',
    '.sup-prod{margin:-4px -.42em 0 0;font:800 clamp(22px,7.4vw,40px)/1 Inter,system-ui,sans-serif;letter-spacing:.42em;color:#9ADB55}',
    '.sup-tag{margin:6px 0 0;font:500 12px "JetBrains Mono",ui-monospace,monospace;letter-spacing:.3em;text-transform:uppercase;color:#C9EBA6}',
    '.sup-tap{position:relative;margin-top:40px;display:grid;justify-items:center;gap:22px;background:none;border:0;color:#fff;cursor:pointer;padding:10px 16px}',
    '.sup-dot{position:relative;width:84px;height:84px;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff,#9ADB55 55%,#4F9E1F);box-shadow:0 0 0 1px rgba(154,219,85,.6),0 0 50px 6px rgba(154,219,85,.45);transition:transform .2s}',
    '.sup-tap:active .sup-dot{transform:scale(.94)}',
    '.sup-rings{position:absolute;left:50%;top:10px;width:84px;height:84px;margin-left:-42px;pointer-events:none}',
    '.sup-rings i{position:absolute;inset:0;border-radius:50%;border:2px solid #9ADB55;opacity:0;animation:supring 2.8s ease-out infinite}',
    '.sup-rings i:nth-child(2){animation-delay:.9s}.sup-rings i:nth-child(3){animation-delay:1.8s}',
    '@keyframes supring{0%{transform:scale(1);opacity:.7}100%{transform:scale(3.4);opacity:0}}',
    '.sup-lbl{display:block;width:clamp(210px,60vw,280px);line-height:0;animation:supfade 2.4s ease-in-out infinite}.sup-lbl svg{width:100%;height:auto;display:block;overflow:visible}',
    '@keyframes supfade{0%,100%{opacity:1}50%{opacity:.18}}',
    '.sup-skip{position:absolute;right:max(18px,env(safe-area-inset-right));bottom:max(18px,env(safe-area-inset-bottom));background:none;border:1px solid rgba(154,219,85,.5);color:#C9EBA6;border-radius:99px;padding:9px 16px;font:500 12px "JetBrains Mono",ui-monospace,monospace;letter-spacing:.16em;text-transform:uppercase;cursor:pointer}',
    '.sup-tap:focus{outline:none}.sup-tap:focus-visible .sup-dot,.sup-skip:focus-visible{outline:2px solid #9ADB55;outline-offset:4px}',
    '@media(prefers-reduced-motion:reduce){.sup-rings i,.sup-lbl{animation:none}}'
  ].join('');
  document.head.appendChild(css);
  var el = document.createElement('div');
  el.className = 'sup-intro'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Welcome to Tap In Support');
  el.innerHTML = '<div class="sup-c" style="display:grid;justify-items:center;gap:18px">' +
    '<h1 class="sup-logo"><span style="position:absolute;left:-9999px">Tap In</span><svg class="logo-big" viewBox="-3.0 -3.0 609 157" fill="currentColor" focusable="false" aria-hidden="true"><g class="tap"><g transform="translate(0,0)"><polygon points="0,0 76,0 76,151 45,151 45,26 0,26" stroke="currentColor" stroke-width="6" stroke-linejoin="miter"/><polygon points="80,0 120,0 120,26 93,26" stroke="currentColor" stroke-width="6" stroke-linejoin="miter"/></g><mask id="sla" maskUnits="userSpaceOnUse" x="-10" y="-10" width="176" height="171"><polygon points="61,0 93,0 156,151 124,151 113,124 43,124 32,151 0,151" stroke="#fff" stroke-width="6" stroke-linejoin="miter" fill="#fff"/><polygon points="55,97 101,97 78,42" fill="#000"/><polygon points="76,44 105,21 110,27 81,50" fill="#000"/></mask><g transform="translate(88,0)"><g mask="url(#sla)"><rect x="-10" y="-10" width="176" height="171"/></g></g><g transform="translate(254,0)"><rect x="0" y="0" width="29" height="151" stroke="currentColor" stroke-width="6" stroke-linejoin="miter"/><path d="M29,0 H69 A53,53 0 0 1 69,106 H50 L34,76 H67 A25,25 0 0 0 67,26 H29 Z" stroke="currentColor" stroke-width="6" stroke-linejoin="miter"/></g></g><g class="in" transform="translate(429,0)"><polygon points="0,0 31,0 31,26 0,38" stroke="currentColor" stroke-width="6" stroke-linejoin="miter"/><rect x="0" y="44" width="31" height="107" stroke="currentColor" stroke-width="6" stroke-linejoin="miter"/><polygon points="45,0 77,0 174,139 174,151 142,151 77,58 77,151 45,151" stroke="currentColor" stroke-width="6" stroke-linejoin="miter"/><polygon points="142,0 174,0 174,113 142,90" stroke="currentColor" stroke-width="6" stroke-linejoin="miter"/></g></svg></h1><p class="sup-prod">SUPPORT</p><p class="sup-tag">Every fix, a tap-in</p>' +
    '<button class="sup-tap" type="button" aria-label="Tap to enter"><span class="sup-rings" aria-hidden="true"><i></i><i></i><i></i></span><span class="sup-dot" aria-hidden="true"></span><span class="sup-lbl" aria-hidden="true"><svg class="lw" viewBox="-0.0 -0.0 1691 151" fill="currentColor" role="img" aria-hidden="true" focusable="false"><g transform="translate(0,0)"><polygon points="0,0 76,0 76,151 45,151 45,26 0,26"/><polygon points="80,0 120,0 120,26 93,26"/></g><mask id="slb" maskUnits="userSpaceOnUse" x="-10" y="-10" width="176" height="171"><polygon points="61,0 93,0 156,151 124,151 113,124 43,124 32,151 0,151" fill="#fff"/><polygon points="55,97 101,97 78,42" fill="#000"/><polygon points="76,44 105,21 110,27 81,50" fill="#000"/></mask><g transform="translate(120,0)"><g mask="url(#slb)"><rect x="-10" y="-10" width="176" height="171"/></g></g><g transform="translate(310,0)"><rect x="0" y="0" width="29" height="151"/><path d="M29,0 H69 A53,53 0 0 1 69,106 H50 L34,76 H67 A25,25 0 0 0 67,26 H29 Z"/></g><g transform="translate(582,0)"><polygon points="0,0 76,0 76,151 45,151 45,26 0,26"/><polygon points="80,0 120,0 120,26 93,26"/></g><g transform="translate(718,0)"><path d="M53,0 H81 A53,53 0 0 1 81,151 H53 A53,53 0 0 1 53,0 Z M53,26 A25,25 0 0 0 53,125 H81 A25,25 0 0 0 81,26 Z" fill-rule="evenodd"/></g><g transform="translate(1002,0)"><polygon points="0,0 104,0 95,26 32,26 32,62 88,62 82,89 32,89 32,125 97,125 104,151 0,151"/></g><g transform="translate(1136,0)"><polygon points="0,0 32,0 129,139 129,151 97,151 32,58 32,151 0,151"/><polygon points="97,0 129,0 129,113 97,90"/></g><g transform="translate(1295,0)"><polygon points="0,0 76,0 76,151 45,151 45,26 0,26"/><polygon points="80,0 120,0 120,26 93,26"/></g><g transform="translate(1429,0)"><polygon points="0,0 104,0 95,26 32,26 32,62 88,62 82,89 32,89 32,125 97,125 104,151 0,151"/></g><g transform="translate(1563,0)"><rect x="0" y="0" width="29" height="151"/><path d="M29,0 H69 A53,53 0 0 1 69,106 H50 L34,76 H67 A25,25 0 0 0 67,26 H29 Z"/><polygon points="50,100 86,100 128,151 92,151"/></g></svg></span></button></div>' +
    '<button class="sup-skip" type="button">Skip &rarr;</button>';
  var done = false;
  function end(ms) { if (done) return; done = true; setTimeout(function () { el.classList.add('out'); setTimeout(function () { el.remove(); css.remove(); }, 520); }, ms); }
  function ready() {
    document.body.appendChild(el);
    var t = el.querySelector('.sup-tap'); t.focus({ preventScroll: true });
    t.addEventListener('click', function () { el.classList.add('go'); end(650); });
    el.querySelector('.sup-skip').addEventListener('click', function () { end(0); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') end(0); });
  }
  if (document.body) ready(); else document.addEventListener('DOMContentLoaded', ready);
})();

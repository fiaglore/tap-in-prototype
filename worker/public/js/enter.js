// The phone app's front door: the website's "Tap to enter" opening, then the events home. A repeat visit in the same
// session or ?intro=0 go straight through (theme.js decides that by not locking the page for the intro). Reduced motion does not
// skip it here: the screen is the app's front door, and Android's "remove animations" setting would otherwise hide it.
(function () {
  'use strict';
  // The Tap In Residence app opens with ?source=residenceapp (and its site is residence.*): its front door leads to the three sides.
  var res = /[?&]source=residenceapp\b/.test(location.search) || /^residence\./i.test(location.hostname) || /^\/residence\//.test(location.pathname);
  try { if (!res && localStorage.getItem('tapin.residenceapp') === '1') res = true; } catch (e) {}
  var m = /[?&]next=(\/(?:play|app|organiser|gate|start|resident|security|manager)\/)(?:&|$)/.exec(location.search);
  if (res && m && !/^\/(?:resident|security|manager)\/$/.test(m[1])) m = null;
  // The Tap In Office app opens with ?source=officeapp: its front door leads to the Staff / Admin choice, not to events.
  var biz = !res && /[?&]source=(?:office|biz)app\b/.test(location.search);   // bizapp: the first builds' name, still recognised
  try { if (!res && !biz && (localStorage.getItem('tapin.officeapp') === '1' || localStorage.getItem('tapin.bizapp') === '1')) biz = true; } catch (e) {}
  var next = m ? m[1] : (res ? '/residence/start/' : biz ? '/start/' : '/play/');
  window.__tapinNext = next;
  if (biz) {
    document.documentElement.classList.add('is-officeenter');       // shows Staff / Admin in place of the single tap button
    document.addEventListener('DOMContentLoaded', function () { var t = document.querySelector('.intro-tag'); if (t) t.textContent = 'Tap In Office'; });
  }                                   // intro.js carries on here when the opening ends
  if (res) {
    document.documentElement.classList.add('is-officeenter', 'is-resenter');   // shows Resident / Security / Manager in place of the single tap button
    document.addEventListener('DOMContentLoaded', function () { var t = document.querySelector('.intro-tag'); if (t) t.textContent = 'Tap In Residence'; });
  }
  if (!document.documentElement.classList.contains('intro-lock')) { location.replace(next); return; }
  setTimeout(function () { if (!window.__tapinIntro) location.replace(next); }, 5200);   // never trap anyone if the opening cannot run

  // While the logo plays, quietly fetch the home page and the files it needs, so the hand-over is instant, not a blank wait.
  function warm() {
    try {
      fetch(next, { credentials: 'same-origin' }).then(function (r) { return r.text(); }).then(function (html) {
        var seen = {}, re = /(?:href|src)="(\/[^"]+\.(?:css|js)(?:\?[^"]*)?)"/g, mm;
        while ((mm = re.exec(html))) {
          if (seen[mm[1]]) continue; seen[mm[1]] = 1;
          var l = document.createElement('link'); l.rel = 'prefetch'; l.href = mm[1]; document.head.appendChild(l);
        }
      }).catch(function () {});
    } catch (e) {}
  }
  if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 1500 }); else setTimeout(warm, 300);
})();

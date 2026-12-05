// Tap In inside its phone app (the Capacitor shell in /mobile). In a browser this file does nothing.
// It only switches on what a web page cannot do alone: the status bar and splash, a light tap of feedback on buttons,
// the phone's share sheet, and opening links to tap-in.world (sign-in emails, invitations) inside the app.
(function () {
  'use strict';
  var C = window.Capacitor;
  if (!C || typeof C.isNativePlatform !== 'function' || !C.isNativePlatform()) return;
  var root = document.documentElement, P = C.Plugins || {};
  root.classList.add('is-native', 'is-' + (C.getPlatform ? C.getPlatform() : 'native'));
  var call = function (plugin, method, arg) { try { var p = P[plugin]; if (p && p[method]) return p[method](arg); } catch (e) {} };

  // The Tap In Office app (mobile-office/) opens the site with ?source=officeapp. Remember it for this host, so every page
  // after the first (the office console, the scanner) knows it is inside that app and shows the Office tabs.
  try {
    if (/[?&]source=(?:office|biz)app\b/.test(location.search)) localStorage.setItem('tapin.officeapp', '1');   // bizapp: the first builds' name, still recognised
    if (localStorage.getItem('tapin.officeapp') === '1' || localStorage.getItem('tapin.bizapp') === '1') root.classList.add('is-office');
  } catch (e) {}

  // The Tap In Residence app (mobile-residence/) opens the site with ?source=residenceapp: same idea, its own marker.
  try {
    if (/[?&]source=residenceapp\b/.test(location.search)) localStorage.setItem('tapin.residenceapp', '1');
    if (localStorage.getItem('tapin.residenceapp') === '1') root.classList.add('is-res');
  } catch (e) {}

  call('StatusBar', 'setStyle', { style: 'DARK' });                      // light icons on the plum bar
  call('StatusBar', 'setBackgroundColor', { color: (root.getAttribute && root.getAttribute('data-brand') === 'residence') ? '#2A1208' : (root.getAttribute && root.getAttribute('data-brand') === 'office') ? '#0A2A5E' : '#2B1B2D' });
  // The splash goes as soon as the page has drawn its first frame, not after every font and image has arrived. A timer
  // makes sure it can never stay up if a page is slow.
  var hidden = false;
  function hideSplash() { if (hidden) return; hidden = true; call('SplashScreen', 'hide', { fadeOutDuration: 200 }); }
  function firstFrame() { requestAnimationFrame(function () { requestAnimationFrame(hideSplash); }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', firstFrame); else firstFrame();
  setTimeout(hideSplash, 2500);

  // for pages that want the phone's own share sheet or the app's version
  window.TapInNative = {
    share: function (o) {
      var S = P.Share;
      if (!S || !S.share) return Promise.resolve(false);
      return S.share({ title: o.title, text: o.text, url: o.url, dialogTitle: o.title }).then(function () { return true; }, function () { return false; });
    },
    version: function () {
      var A = P.App;
      return A && A.getInfo ? A.getInfo().then(function (i) { return i.version + (i.build ? ' (' + i.build + ')' : ''); }, function () { return ''; }) : Promise.resolve('');
    }
  };

  // a light tap of feedback when a main button is pressed
  document.addEventListener('pointerdown', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('.btn.primary, .tab, .tapbtn') : null;
    if (b) call('Haptics', 'impact', { style: 'LIGHT' });
  }, { passive: true });

  // links to our own site that open the app (App Links on Android, Universal Links on iPhone) stay in the app
  var HOSTS = /^(www\.|office\.|business\.|residence\.)?tap-in\.world$/;
  var app = P.App;
  // Tap In Office on Android: the phone's Back button goes one step up inside the app, never back through the opening or the
  // Staff / Admin choice. Check in goes back to the pass; a side tab goes to the pass; the scanner goes to the office console; and
  // at the top of either side, Back puts the app away like any other app.
  var inBiz = !!(root.classList && root.classList.contains && root.classList.contains('is-office'));
  if (app && app.addListener && inBiz) {
    app.addListener('backButton', function (ev) {
      var p = location.pathname, hash = location.hash;
      if (/^\/checkin\//.test(p)) { location.replace('/app/#passes'); return; }
      if (/^\/app\//.test(p) && hash && hash !== '#passes') { location.hash = '#passes'; return; }
      if (/^\/gate\//.test(p)) { location.replace('/offices/'); return; }
      if (/^\/offices\//.test(p) && hash && hash !== '#/' && ev && ev.canGoBack) { history.back(); return; }
      if (app.minimizeApp) app.minimizeApp(); else if (app.exitApp) app.exitApp();
    });
  }
  // Tap In Residence: Back goes from a tab to the side's first tab, and from there puts the app away. It never goes through
  // the front door or the choice of side.
  var inRes = !!(root.classList && root.classList.contains && root.classList.contains('is-res'));
  if (app && app.addListener && inRes) {
    app.addListener('backButton', function () {
      var p = location.pathname, hash = location.hash;
      var home = /^\/security\//.test(p) ? '#gate' : /^\/manager\//.test(p) ? '#estate' : '#home';
      if (/^\/(resident|security|manager)\//.test(p) && hash && hash !== home) { location.hash = home; return; }
      if (app.minimizeApp) app.minimizeApp(); else if (app.exitApp) app.exitApp();
    });
  }
  if (app && app.addListener) {
    app.addListener('appUrlOpen', function (ev) {
      try {
        var u = new URL(ev.url);
        if (u.protocol === 'https:' && HOSTS.test(u.hostname)) location.href = u.pathname + u.search + u.hash;
      } catch (e) {}
    });
  }
})();

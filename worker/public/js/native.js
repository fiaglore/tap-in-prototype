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

  // Phone notifications (Firebase Cloud Messaging). Nothing happens until the app was built with its google-services.json (see the app's README)
  // and the server has FCM_SERVICE_ACCOUNT; without them the plugin reports an error and the in-app bell carries on as before.
  var Push = P.PushNotifications;
  var has = function (c) { return !!(root.classList && root.classList.contains && root.classList.contains(c)); };
  var APP = has('is-res') ? 'residence' : has('is-office') ? 'business' : 'app';
  var AREA = /^\/(organiser|offices|security|manager)(\/|$)/.test(location.pathname) ? 'console' : 'app';
  var TOKEN_KEY = 'tapin.pushtoken';
  function tellServer(path, token) {
    return fetch('/api' + path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Tap-In-Area': AREA },
      body: JSON.stringify({ token: token, platform: C.getPlatform ? C.getPlatform() : 'android', app: APP }) }).then(function (r) { return r.ok; }, function () { return false; });
  }
  if (Push && Push.addListener) {
    Push.addListener('registration', function (t) {
      if (t && t.value) tellServer('/me/devices', t.value).then(function (ok) { if (ok) try { localStorage.setItem(TOKEN_KEY, t.value); } catch (e) {} });
    });
    Push.addListener('registrationError', function () {});
    // Tapping a notification opens the page it is about (only paths on this site).
    Push.addListener('pushNotificationActionPerformed', function (a) {
      var u = a && a.notification && a.notification.data && a.notification.data.url;
      if (typeof u === 'string' && /^\/(?!\/)[\w\-./?=&#%]*$/.test(u)) location.href = u;
    });
    call('PushNotifications', 'createChannel', { id: 'tapin-alerts', name: 'Gate and visitor alerts', description: 'Someone at the gate, arrivals, check-ins', importance: 5, visibility: 0, vibration: true });
    // Already allowed: quietly refresh this phone's address each time the app opens (it can change).
    if (Push.checkPermissions) Push.checkPermissions().then(function (r) { if (r && r.receive === 'granted') Push.register(); }, function () {});
  }
  window.TapInNative = window.TapInNative || {};
  window.TapInNative.pushState = function () { return Push && Push.checkPermissions ? Push.checkPermissions().then(function (r) { return r.receive; }, function () { return 'unavailable'; }) : Promise.resolve('unavailable'); };
  window.TapInNative.enablePush = function () {
    if (!Push || !Push.requestPermissions) return Promise.resolve(false);
    return Push.requestPermissions().then(function (r) { if (r.receive !== 'granted') return false; Push.register(); return true; }, function () { return false; });
  };
  // Signing out: this phone must stop ringing for the person who just left.
  window.TapInNative.disablePush = function () {
    var token = ''; try { token = localStorage.getItem(TOKEN_KEY) || ''; localStorage.removeItem(TOKEN_KEY); } catch (e) {}
    return token ? tellServer('/me/devices/remove', token) : Promise.resolve(true);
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

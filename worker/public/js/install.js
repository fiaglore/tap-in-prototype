// Install Tap In Residence from the web: remembers the browser's "install" offer so a button can use it, registers the service worker
// browsers want before they offer to install, and tells pages when something changes. Classic script. Does nothing inside the phone app.
(function () {
  'use strict';
  var root = document.documentElement;
  if (root.classList.contains('is-native')) return;
  var deferred = null;
  var standalone = function () { return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true; };
  var ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function changed() {
    var b = document.querySelectorAll('[data-install]');
    for (var i = 0; i < b.length; i++) b[i].hidden = !deferred;
    window.dispatchEvent(new CustomEvent('tapin:install'));
  }
  window.TapInstall = {
    standalone: standalone, ios: ios, canPrompt: function () { return !!deferred; },
    prompt: function () {
      if (!deferred) return Promise.resolve(false);
      var d = deferred; deferred = null;
      d.prompt();
      return d.userChoice.then(function (r) { changed(); return r.outcome === 'accepted'; }, function () { changed(); return false; });
    }
  };
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; changed(); });
  window.addEventListener('appinstalled', function () { deferred = null; changed(); });
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-install]') : null;
    if (t) { e.preventDefault(); window.TapInstall.prompt(); }
  });
  // The same worker also wakes the browser for notifications (js/notify.js), so there is only ever one.
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/notify-sw.js', { scope: '/' }).catch(function () {});
})();

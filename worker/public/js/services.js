// "Our services": one dropdown in the top bar of every page that links the three Tap In products to each other: Tap In (events),
// Tap In for Business (offices) and Tap In Residence (estates). On phones the same links sit in the Menu panel. Inside the phone apps
// it stays out of the way (each app is one product). Classic script, no dependencies.
(function () {
  'use strict';
  if (document.documentElement.classList.contains('is-native')) return;
  var h = location.hostname, p = location.pathname;
  var live = /(^|\.)tap-in\.world$/i.test(h);
  var here = /^business\./i.test(h) ? 'business' : /^residence\./i.test(h) ? 'residence'
    : live ? 'main'
    : /^\/(business|offices|start|checkin)(\/|$)/.test(p) ? 'business' : /^\/(residence|resident|security|manager)(\/|$)/.test(p) ? 'residence' : 'main';
  var PRODUCTS = [
    { id: 'main', name: 'Tap In', note: 'Events, tickets and venues', href: live ? 'https://www.tap-in.world/' : '/' },
    { id: 'business', name: 'Tap In for Business', note: 'Offices: staff and visitor check-in', href: live ? 'https://business.tap-in.world/' : '/business/' },
    { id: 'residence', name: 'Tap In Residence', note: 'Estates and apartment blocks', href: live ? 'https://residence.tap-in.world/' : '/residence/' }
  ];
  var uid = 0;

  function links(cls) {
    return PRODUCTS.map(function (x) {
      var a = document.createElement('a');
      a.href = x.href; a.className = cls;
      var b = document.createElement('b'); b.textContent = x.name;
      var s = document.createElement('span'); s.textContent = x.id === here ? 'You are here' : x.note;
      a.append(b, s);
      if (x.id === here) a.setAttribute('aria-current', 'page');
      return a;
    });
  }

  function build() {
    var id = 'svc-panel-' + (++uid);
    var box = document.createElement('div'); box.className = 'svc';
    var btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'svc-btn'; btn.textContent = 'Our services';
    btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-haspopup', 'true'); btn.setAttribute('aria-controls', id);
    var panel = document.createElement('div'); panel.className = 'svc-panel'; panel.id = id; panel.hidden = true;
    links('svc-link').forEach(function (a) { panel.append(a); });
    var close = function () { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
    btn.addEventListener('click', function (e) { e.stopPropagation(); panel.hidden = !panel.hidden; btn.setAttribute('aria-expanded', String(!panel.hidden)); });
    document.addEventListener('click', function (e) { if (!box.contains(e.target)) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) { close(); btn.focus(); } });
    box.append(btn, panel);
    return box;
  }

  // Put the dropdown beside the theme button in each top bar that has one (static pages, and the bars the apps draw themselves).
  function place() {
    var bars = document.querySelectorAll('.topbar, .head');
    for (var i = 0; i < bars.length; i++) {
      var bar = bars[i];
      if (bar.querySelector('.svc')) continue;
      var anchor = bar.querySelector('.theme-btn') || bar.querySelector('#theme-slot');
      if (!anchor) continue;
      var nav = bar.querySelector('nav[aria-label="Main"]');
      var primary = nav && nav.querySelector('.btn.primary');
      var box = build();
      if (nav) { box.classList.add('svc-in-nav'); nav.insertBefore(box, primary || anchor); }
      else anchor.parentNode.insertBefore(box, anchor);
      // On phones the header links collapse into the Menu button (js/site.js): the services go in its panel too.
      var panel = bar.querySelector('.menu-panel');
      if (panel && !panel.querySelector('.svc-group')) {
        var g = document.createElement('div'); g.className = 'svc-group';
        var t = document.createElement('p'); t.className = 'svc-title'; t.textContent = 'Our services';
        g.append(t); links('btn ghost svc-link').forEach(function (a) { g.append(a); });
        panel.append(g);
      }
    }
  }
  place();
  // The apps draw their own top bars after the page loads (and redraw them): keep an eye out for a short while after each change.
  var timer = 0;
  new MutationObserver(function () { clearTimeout(timer); timer = setTimeout(place, 60); }).observe(document.body, { childList: true, subtree: true });
})();

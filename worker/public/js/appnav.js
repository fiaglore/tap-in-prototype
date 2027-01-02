// The phone app's bottom tabs: Events (the home page), Organiser, Gate, Passes, Account. They appear only inside the app, so the
// website looks exactly as it always did. Each tab is a page; moving between tabs replaces the page, so the Back button
// does not fill up with tab changes. Passes and Account are two views of /app/ and switch without reloading.
(function () {
  'use strict';
  var root = document.documentElement;
  if (!root.classList.contains('is-native')) return;
  var path = location.pathname;
  var biz = root.classList.contains('is-office');                  // the Tap In Office app: office console and scanner only
  var res = root.classList.contains('is-res');                  // the Tap In Residence app: Resident, Security and Manager sides
  var resSide = res ? (/^\/security\//.test(path) ? 'security' : /^\/manager\//.test(path) ? 'manager' : /^\/resident\//.test(path) ? 'resident' : null) : null;
  // Tap In Office has two sides. Admin: the office console and the scanner. Staff: their office pass, check in, and account.
  var staff = biz && /^\/(app|checkin)\//.test(path);
  var area = res ? (resSide ? (location.hash.slice(1) || (resSide === 'security' ? 'gate' : resSide === 'manager' ? 'estate' : 'home')) : null) : biz ? (/^\/offices\/(index\.html)?$/.test(path) ? 'office' : /^\/gate\/(index\.html)?$/.test(path) ? 'gate' : /^\/checkin\//.test(path) ? 'checkin' : /^\/app\/(index\.html)?$/.test(path) ? (/^#(me|custom|delete)$/.test(location.hash) ? 'account' : 'passes') : null)
    : /^\/(play|e)\/(index\.html)?$/.test(path) ? 'events'
    : /^\/organiser\/(index\.html)?$/.test(path) ? 'organiser'
    : /^\/gate\/(index\.html)?$/.test(path) ? 'gate'
    : /^\/app\/(index\.html)?$/.test(path) ? (/^#(me|custom|delete)$/.test(location.hash) ? 'account' : 'passes')
    : null;
  // Tap In's logo takes you to the events home, not the marketing site. Every page, including ones drawn later.
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a') : null;
    if (a && a.getAttribute('href') === '/' && !e.defaultPrevented) { e.preventDefault(); location.replace(res ? '/residence/start/' : biz ? '/start/' : '/play/'); }
  }, true);
  if (!area) return;                                            // the opening screen, scanner, sign-in and invites have no tabs

  var NS = 'http://www.w3.org/2000/svg';
  var TABS = [
    { id: 'events', label: 'Events', href: '/play/', d: 'M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 13h3' },
    { id: 'organiser', label: 'Organiser', href: '/organiser/', d: 'M3 11l14-6v14L3 13zM7 14l1.2 5h3L10 14.5' },
    { id: 'gate', label: 'Gate', href: '/gate/', d: 'M5 20V9a7 7 0 0 1 14 0v11M9 20v-8a3 3 0 0 1 6 0v8M3 20h18' },
    { id: 'passes', label: 'Passes', href: '/app/#passes', d: 'M4 7h16v10H4zM4 11h16' },
    { id: 'account', label: 'Account', href: '/app/#me', d: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0' }
  ];
  var SWITCH = { id: 'switch', label: 'Switch', href: '/start/', d: 'M7 7h11l-3-3M17 17H6l3 3' };
  var RES_SWITCH = { id: 'switch', label: 'Switch', href: '/residence/start/', d: SWITCH.d };
  var ACCOUNT = { id: 'me', label: 'Account', href: '/' + (resSide || 'resident') + '/#me', d: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0' };
  var REPORTS = function (base) { return { id: 'reports', label: 'Reports', href: base + '#reports', d: 'M5 21V4M5 4h11l-2 4 2 4H5' }; };
  var SERVICES = function (base) { return { id: 'services', label: 'Services', href: base + '#services', d: 'M4 10l8-6 8 6v10H4zM9 20v-6h6v6M2 10h20' }; };
  var ESTATE = function (base) { return { id: 'estate', label: 'Estate', href: base + '#estate', d: 'M4 10l8-6 8 6v10H4zM9 20v-6h6v6M2 10h20' }; };
  var NOTICES = function (base) { return { id: 'notices', label: 'Notices', href: base + '#notices', d: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h4' }; };
  // Tap In Residence: each side has its own few tabs. They are views of one page, so they switch without reloading.
  if (res) TABS = resSide === 'security' ? [
    { id: 'gate', label: 'Gate', href: '/security/#gate', d: 'M5 20V9a7 7 0 0 1 14 0v11M9 20v-8a3 3 0 0 1 6 0v8M3 20h18' },
    { id: 'parcels', label: 'Parcels', href: '/security/#parcels', d: 'M4 8l8-4 8 4v9l-8 4-8-4zM4 8l8 4 8-4M12 12v9' },
    { id: 'messages', label: 'Messages', href: '/security/#messages', d: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5' },
    { id: 'log', label: 'Log', href: '/security/#log', d: 'M6 4h12v16H6zM9 9h6M9 13h6M9 17h3' },
    NOTICES('/security/'), ACCOUNT, RES_SWITCH
  ] : resSide === 'manager' ? [
    { id: 'estate', label: 'Estate', href: '/manager/#estate', d: 'M4 20V8l8-4 8 4v12M9 20v-5h6v5M8 11h.01M12 11h.01M16 11h.01' },
    { id: 'people', label: 'People', href: '/manager/#people', d: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19a6 6 0 0 1 12 0M16 6a3 3 0 0 1 0 5M18 19a5 5 0 0 0-3-4.6' },
    SERVICES('/manager/'), REPORTS('/manager/'), NOTICES('/manager/'),
    { id: 'log', label: 'Log', href: '/manager/#log', d: 'M6 4h12v16H6zM9 9h6M9 13h6M9 17h3' },
    ACCOUNT, RES_SWITCH
  ] : [
    { id: 'home', label: 'Home', href: '/resident/#home', d: 'M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6' },
    // New visit stays one tap away on Home (its button at the top of Your visitors); the bar has room for seven tabs.
    { id: 'regulars', label: 'Regulars', href: '/resident/#regulars', d: 'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM3 19a6 6 0 0 1 12 0M17 8v6M14 11h6' },
    { id: 'security', label: 'Security', href: '/resident/#security', d: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5' },
    ESTATE('/resident/'), REPORTS('/resident/'), NOTICES('/resident/'), ACCOUNT, RES_SWITCH
  ];
  else if (biz) TABS = staff ? [
    { id: 'passes', label: 'Pass', href: '/app/#passes', d: 'M4 7h16v10H4zM4 11h16' },
    { id: 'checkin', label: 'Check in', href: '/checkin/', d: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16' },
    { id: 'account', label: 'Account', href: '/app/#me', d: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 20a7 7 0 0 1 14 0' },
    SWITCH
  ] : [
    { id: 'office', label: 'Office', href: '/offices/', d: 'M4 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M14 10h5a1 1 0 0 1 1 1v10M3 21h18M8 8h2M8 12h2M8 16h2' },
    { id: 'gate', label: 'Scan', href: '/gate/', d: 'M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16' },
    SWITCH
  ];
  var nav = document.createElement('nav'), row = document.createElement('div'), links = {};
  nav.className = 'apptabs'; if (biz || res) row.style.gridTemplateColumns = 'repeat(' + TABS.length + ',minmax(0,1fr))';
  nav.setAttribute('data-count', TABS.length); nav.setAttribute('aria-label', 'Main'); nav.appendChild(row);
  TABS.forEach(function (t) {
    var a = document.createElement('a'), svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
    a.href = t.href; a.setAttribute('data-tab', t.id);
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); p.setAttribute('d', t.d); svg.appendChild(p);
    var lbl = document.createElement('span'); lbl.className = 'lbl'; lbl.textContent = t.label;
    a.appendChild(svg); a.appendChild(lbl);
    a.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey) return;
      e.preventDefault();
      if (t.id === area && a.pathname === location.pathname) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }   // the tab you are on: back to the top
      if (a.pathname === location.pathname) { location.hash = a.hash; return; }                                           // Passes <-> Account: the page switches view itself
      location.replace(t.href);
    });
    links[t.id] = a; row.appendChild(a);
  });
  function setActive(id) { area = id; Object.keys(links).forEach(function (k) { if (k === id) links[k].setAttribute('aria-current', 'page'); else links[k].removeAttribute('aria-current'); }); }
  setActive(area);
  window.addEventListener('tapin:tab', function (e) { if (e.detail && links[e.detail.area]) setActive(e.detail.area); });

  // Residence: a dot on the message tab when a conversation is waiting (a reply from the gate, or a resident's message nobody has opened).
  // Looked at again every 30 seconds while the page is on screen, and when the tab changes (opening a conversation clears it).
  var msgTab = resSide === 'resident' ? 'security' : resSide === 'security' ? 'messages' : null;
  if (msgTab && links[msgTab] && typeof fetch === 'function') {
    var badge = document.createElement('span'); badge.className = 'tabdot'; badge.hidden = true; badge.setAttribute('aria-hidden', 'true'); links[msgTab].appendChild(badge);
    var checkUnread = function () {
      fetch('/api/residence/chat/unread', { credentials: 'same-origin', headers: { 'X-Tap-In-Area': resSide === 'resident' ? 'app' : 'console' } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (d) { if (!d) return; var n = resSide === 'resident' ? d.resident : d.security; badge.hidden = !n; links[msgTab].setAttribute('aria-label', msgTab === 'security' ? 'Security' + (n ? ', new message' : '') : 'Messages' + (n ? ', new messages' : '')); })
        .catch(function () { /* offline: leave it as it is */ });
    };
    checkUnread();
    setInterval(function () { if (!document.hidden) checkUnread(); }, 30000);
    window.addEventListener('tapin:tab', function () { setTimeout(checkUnread, 1500); });
  }

  // The on-screen keyboard needs the room: tuck the tabs away while it is open. The keyboard shows up as the page getting
  // clearly shorter at the same width (turning the phone changes the width, so that does not count).
  var tallest = window.innerHeight, width = window.innerWidth;
  function resized() {
    if (window.innerWidth !== width) { width = window.innerWidth; tallest = window.innerHeight; nav.classList.remove('kb'); return; }
    tallest = Math.max(tallest, window.innerHeight);
    nav.classList.toggle('kb', window.innerHeight < tallest * 0.8);
  }
  window.addEventListener('resize', resized);

  document.body.appendChild(nav);
  if (!document.getElementById('app')) document.body.classList.add('has-apptabs');   // /app/ already leaves room at the bottom
})();

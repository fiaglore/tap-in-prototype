// The site notice: a short message from the Tap In team (maintenance, an outage) shown at the top of the page. Classic script, on every page
// and so in the phone apps too. Plain text only, never HTML. If it cannot be fetched, nothing is shown. Dismissing it hides that message for
// this tab; a changed message shows again.
(function () {
  'use strict';
  if (window.__tapinNotice) return;
  window.__tapinNotice = true;
  var LEVEL = { info: ['#EDE6F2', '#2B1B2D', '#B8A6C9'], warn: ['#FFF1CC', '#4A3300', '#E0B84A'], bad: ['#FBE0E0', '#5C0F0F', '#E08A8A'] };
  function show(n) {
    var key = 'tapin-notice-' + n.at;
    try { if (sessionStorage.getItem(key)) return; } catch (e) {}
    var c = LEVEL[n.level] || LEVEL.info;
    var bar = document.createElement('div');
    bar.setAttribute('role', 'status');
    bar.className = 'tapin-notice';
    bar.style.cssText = 'display:flex;gap:12px;align-items:flex-start;justify-content:space-between;padding:10px 14px;font:600 14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;background:' + c[0] + ';color:' + c[1] + ';border-bottom:1px solid ' + c[2] + ';position:relative;z-index:70';
    var text = document.createElement('span');
    text.style.cssText = 'min-width:0;overflow-wrap:anywhere';
    text.textContent = n.message;
    var close = document.createElement('button');
    close.type = 'button'; close.setAttribute('aria-label', 'Dismiss this notice'); close.textContent = '×';
    close.style.cssText = 'flex:none;border:0;background:transparent;color:inherit;font:700 20px/1 system-ui,sans-serif;cursor:pointer;padding:0 4px';
    close.addEventListener('click', function () { try { sessionStorage.setItem(key, '1'); } catch (e) {} bar.remove(); });
    bar.appendChild(text); bar.appendChild(close);
    document.body.insertBefore(bar, document.body.firstChild);
  }
  function go() {
    fetch('/api/notice', { credentials: 'omit' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (d && d.notice && typeof d.notice.message === 'string') show(d.notice);
    }).catch(function () {});
  }
  if (document.body) go(); else document.addEventListener('DOMContentLoaded', go);
})();

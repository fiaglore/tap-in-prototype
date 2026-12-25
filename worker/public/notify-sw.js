// Wakes for browser push. The push itself carries no text: this asks the server what is new and shows it. It does no caching
// and handles no page requests, so it never gets in the way of the app's own service worker.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
// Browsers only offer "install this app" for a site whose service worker listens for requests. This listener never answers one, so every
// page and API call still goes straight to the network exactly as before.
self.addEventListener('fetch', () => {});

self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    let shown = 0;
    // The app and the consoles are separate sign-ins; try both and show whatever each has.
    for (const [area, product] of [['app', 'app'], ['app', 'business'], ['app', 'residence'], ['console', 'app'], ['console', 'business'], ['console', 'residence']]) {
      try {
        const res = await fetch('/api/me/notifications/pending-push', { credentials: 'same-origin', headers: { 'X-Tap-In-Area': area, 'X-Tap-In-Product': product } });
        if (!res.ok) continue;
        const { notifications } = await res.json();
        for (const n of notifications) {
          await self.registration.showNotification(n.title, { body: n.body || '', tag: n.id, icon: '/icon-192.png', badge: '/favicon-32.png', data: { url: n.url || (area === 'console' ? '/offices/' : '/app/') } });
          shown++;
        }
      } catch { /* try the other area */ }
    }
    // Invited guests have no account: their invitation page left its link token in this browser, and that token asks for their messages.
    try {
      const tokens = await new Promise((resolve) => {
        const open = indexedDB.open('tapin-guest', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('kv');
        open.onsuccess = () => { const r = open.result.transaction('kv').objectStore('kv').get('tokens'); r.onsuccess = () => resolve(r.result || []); r.onerror = () => resolve([]); };
        open.onerror = () => resolve([]);
      });
      for (const token of tokens) {
        try {
          const res = await fetch('/api/invitation/pending', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
          if (!res.ok) continue;
          for (const m of (await res.json()).messages) {
            await self.registration.showNotification(m.title, { body: m.body || '', tag: 'guest-' + m.id, icon: '/icon-192.png', badge: '/favicon-32.png', data: { url: '/i/#' + token } });
            shown++;
          }
        } catch { /* next token */ }
      }
    } catch { /* no storage: nothing to show */ }
    if (shown) return;
    // Browsers expect a visible notification for every push, unless a window of ours is already open and in front.
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (wins.some((w) => w.visibilityState === 'visible')) return;
    await self.registration.showNotification('Tap In', { body: 'You have a new notification.', tag: 'tapin-new', icon: '/icon-192.png', badge: '/favicon-32.png', data: { url: '/app/' } });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || '/app/', self.location.origin);
  if (target.origin !== self.location.origin) return;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mine = wins.find((w) => new URL(w.url).origin === target.origin);
    if (mine) { await mine.focus(); if ('navigate' in mine) { try { await mine.navigate(target.href); } catch { /* same page */ } } return; }
    await self.clients.openWindow(target.href);
  })());
});

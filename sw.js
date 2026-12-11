/* White Flo CRM — службовий скрипт застосунку.
   Потрібен, щоб CRM встановлювалась як застосунок на телефон і комп'ютер.
   Завжди бере свіжі файли з мережі; збережена копія використовується лише коли інтернету немає. */
const CACHE = 'crm-shell-v2';
self.addEventListener('install', e => { self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k); await self.clients.claim(); })()); });
self.addEventListener('fetch', e => {
  const r = e.request; const u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;          // дані CRM (Supabase) не кешуються ніколи
  e.respondWith((async () => {
    try {
      const fresh = await fetch(r);
      if (fresh.ok) { const c = await caches.open(CACHE); c.put(r, fresh.clone()); }
      return fresh;
    } catch (err) {
      const c = await caches.open(CACHE);
      return (await c.match(r)) || (r.mode === 'navigate' ? await c.match('./') || await c.match('index.html') : null) || Response.error();
    }
  })());
});

/* ---------- пуш-сповіщення: нове повідомлення клієнта, навіть коли CRM закрита ---------- */
self.addEventListener('push', e => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'White Flo CRM', {
    body: d.body || 'Нове повідомлення',
    tag: d.tag || 'crm', renotify: true,                // нове повідомлення в тій самій розмові знову дзвонить
    icon: 'icon-192.png', badge: 'icon-192.png',
    data: { url: d.url || './#/inbox' }, silent: false,
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data && e.notification.data.url || './#/inbox', self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) if (w.url.startsWith(self.registration.scope)) { await w.focus(); try { await w.navigate(url); } catch (err) { w.postMessage({ open: url }); } return; }
    await self.clients.openWindow(url);
  })());
});

/* White Flo CRM — службовий скрипт застосунку.
   Потрібен, щоб CRM встановлювалась як застосунок на телефон і комп'ютер.
   Завжди бере свіжі файли з мережі; збережена копія використовується лише коли інтернету немає. */
const CACHE = 'crm-shell-v1';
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

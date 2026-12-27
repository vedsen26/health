// Keeps the app shell on the phone so it opens with no signal. Health data is never cached here.
const VERSION = 'v1.1.1';
const CACHE = 'health-' + VERSION;
const SHELL = ['/', '/styles.css', '/app.js', '/logic.js', '/chart.js', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png'];

self.addEventListener('install', (event) => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  for (const url of SHELL) {
    try {
      const res = await fetch(new Request(url, { cache: 'reload', credentials: 'include' }));
      if (res.ok && !res.redirected) await cache.put(url, res);
    } catch (e) { /* offline during install: the next visit fills it in */ }
  }
  await self.skipWaiting();
})()));

self.addEventListener('activate', (event) => event.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('health-') && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (event) => {
  const req = event.request, url = new URL(req.url);
  if (url.origin !== location.origin || req.method !== 'GET') return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/cdn-cgi/') || url.searchParams.has('signin')) return;
  const key = req.mode === 'navigate' ? '/' : url.pathname;
  // Newest version first, the saved copy when there is no signal, a slow one, or a sign-in is needed.
  // This also repairs a phone that saved a mix of old and new files while a deploy was rolling out.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(key);
    const fresh = fetch(req.mode === 'navigate' ? new Request('/', { credentials: 'include', cache: 'no-cache' }) : new Request(req, { cache: 'no-cache' }))
      .then(async (res) => {
        if (!res.ok || res.redirected || res.type !== 'basic') return cached ? null : res;
        if (SHELL.includes(key)) await cache.put(key, res.clone());
        return res;
      })
      .catch(() => null);
    if (cached) event.waitUntil(fresh);
    const first = cached ? await Promise.race([fresh, new Promise((r) => setTimeout(r, 3000, null))]) : await fresh;
    return first || cached || new Response('Offline and not cached yet. Open the app once with a connection.', { status: 503, headers: { 'content-type': 'text/plain' } });
  })());
});

/* Service worker – כרטיס הביקור הדיגיטלי של צוות משאבי אנוש, חטיבת ייצור ואנרגיה */
const CACHE = 'iec-hr-team-v2';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('iec-hr-team-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Media with range requests: let the browser handle directly.
  if (req.headers.has('range')) return;
  event.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res && res.ok && res.status === 200 && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    } catch (err) {
      const cached = await caches.match(req, { ignoreSearch: false });
      if (cached) return cached;
      if (req.mode === 'navigate') {
        const home = await caches.match(new URL('./', self.registration.scope).href);
        if (home) return home;
      }
      throw err;
    }
  })());
});

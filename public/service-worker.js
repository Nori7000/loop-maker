// Stale-while-revalidate for the app's own static files, so it opens fast and works offline.
// API calls, the large ffmpeg files and the recorded loops (audio + manifests) are never cached here: a manifest and its
// loops must always come from the same deploy, and withdrawn audio must disappear. The browser's HTTP cache handles those.
const CACHE = 'loopmaker-v2'; // bumped: v1 may hold loop manifests/files that must not be served any more

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/vendor/ffmpeg/') || url.pathname.startsWith('/audio/loops/')) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(req);
      const network = fetch(req).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => cached);
      return cached || network;
    }),
  );
});

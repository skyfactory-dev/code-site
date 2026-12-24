// Acting Studio — Service Worker v1.1
const CACHE_VERSION = 'acting-v1.1';
const CACHE = `acting-cache-${CACHE_VERSION}`;
const OFFLINE_URL = '/acting/offline.html';
const PRECACHE = [
  '/acting/dashboard.html',
  '/acting/login.html',
  '/acting/download.html',
  '/acting/offline.html',
  '/acting/manifest.json',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(PRECACHE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(
      keys.filter(k => k !== CACHE).map(k => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  // API calls: network only, never cache
  if (url.pathname.startsWith('/api/')) return;
  // Downloads: network only
  if (url.pathname.startsWith('/download/')) return;

  e.respondWith(
    fetch(e.request)
      .then(r => {
        if (r && r.status === 200 && r.type === 'basic') {
          const c = r.clone();
          caches.open(CACHE).then(cache => cache.put(e.request, c));
        }
        return r;
      })
      .catch(() =>
        caches.match(e.request)
          .then(r => r || caches.match(OFFLINE_URL))
      )
  );
});

// Force update: when SW receives a 'SKIP_WAITING' message
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

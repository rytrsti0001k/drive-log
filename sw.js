// Offline support: keep the app files on the phone so it starts without a signal.
const VERSION = 'drive-log-v2';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest',
  'css/app.css', 'css/screens.css',
  'js/app.js', 'js/templates.js', 'js/views.js', 'js/sensors.js', 'js/recorder.js', 'js/store.js', 'js/util.js', 'js/morph.js', 'js/layout.js',
  'fonts/michroma-latin-400-normal.woff2', 'fonts/share-tech-mono-latin-400-normal.woff2',
  'img/car_top.png', 'img/car_side.png', 'img/keepawake.mp4', 'img/icon-180.png', 'img/icon-192.png', 'img/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Google Fonts: use the stored copy when offline.
  if (url.hostname.endsWith('googleapis.com') || url.hostname.endsWith('gstatic.com')) {
    e.respondWith(caches.open(VERSION).then(async (c) => {
      const hit = await c.match(req);
      const net = fetch(req).then((r) => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  // App files: network first so updates arrive, stored copy when offline.
  e.respondWith(fetch(req).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
    return r;
  }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});

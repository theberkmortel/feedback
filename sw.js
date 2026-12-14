// Feedback Friend service worker: keeps the app files on this device so it opens offline.
// It only caches the app's own files. Feedback text and audio are never stored or sent.
const VERSION = 'ff-1.1.2';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'worker.js', 'lib/transformers.js', 'lib/jspdf.js',
  'ort/ort-jsep.js', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-180.png',
  'fonts/manrope-latin-400-normal.woff2', 'fonts/manrope-latin-600-normal.woff2',
  'fonts/manrope-latin-700-normal.woff2', 'fonts/manrope-latin-800-normal.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/models/')) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});

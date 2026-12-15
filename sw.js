// Service worker : l'application fonctionne hors-ligne (cache de l'ensemble des fichiers).
// Incrémenter VERSION à chaque modification des fichiers pour que les téléphones se mettent à jour.
const VERSION = 'ballistique-v1.5.0';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'fonts/fonts.css',
  'fonts/IBMPlexMono-500.woff2', 'fonts/IBMPlexMono-600.woff2',
  'fonts/IBMPlexSans-400.woff2', 'fonts/IBMPlexSans-500.woff2', 'fonts/IBMPlexSans-600.woff2',
  'js/app.js', 'js/ballistics.js', 'js/drag-tables.js', 'js/store.js', 'js/weather.js', 'js/reticle.js', 'js/export.js', 'js/terrain.js', 'js/photos.js', 'js/compass.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return;   // météo en ligne : le navigateur gère, rien en cache
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).catch(() =>
    e.request.mode === 'navigate' ? caches.match('index.html') : Response.error())));
});

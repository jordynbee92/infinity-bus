// Keeps the whole game on the device so it works offline. Raise VERSION to ship an update.
const VERSION = 'infinity-bus-3';
const FILES = [
  'index.html', 'css/style.css', 'js/main.js', 'js/engine.js', 'js/game.js', 'js/render.js', 'js/solver.js', 'js/rng.js',
  'js/love.js', 'js/storage.js', 'js/update.js', 'js/levels.js', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'
];

self.addEventListener('install', e => e.waitUntil(
  caches.open(VERSION).then(c => c.addAll(['./', ...FILES].map(f => new Request(f, {cache: 'reload'})))).then(() => self.skipWaiting())));

self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(names => Promise.all(names.filter(n => n.startsWith('infinity-bus-') && n !== VERSION).map(n => caches.delete(n)))).then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.open(VERSION).then(c => c.match(e.request, {ignoreSearch: true})).then(hit => hit || fetch(e.request)));
});

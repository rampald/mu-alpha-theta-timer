'use strict';
// Mu Alpha Theta Timer service worker. Bump version whenever any cached file changes.
const prefix = 'mat-timer-' + self.registration.scope + ':';
const version = prefix + '5-t56703-t3';
const assets = [
  './index.html', './styles.css', './timer-core.js', './audio.js', './app.js', './famat-logo.png',
  './manifest.webmanifest', './icon-192.png', './icon-512.png'
].map(path => new URL(path, self.registration.scope).href);

self.addEventListener('install', event => event.waitUntil(caches.open(version).then(cache => cache.addAll(assets)).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith(prefix) && key !== version) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.registration.scope)) return;
  const url = new URL(req.url);
  if (req.mode === 'navigate') {
    const scope = new URL(self.registration.scope);
    if (url.pathname !== scope.pathname && url.href !== assets[0] && url.pathname !== new URL(assets[0]).pathname) return;
    event.respondWith(caches.open(version).then(cache => cache.match(assets[0])).then(hit => hit || fetch(req)));
  } else if (assets.includes(req.url.split('?')[0])) {
    event.respondWith(caches.open(version).then(cache => cache.match(req, { ignoreSearch: true })).then(hit => hit || fetch(req)));
  }
});

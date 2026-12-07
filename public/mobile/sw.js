const cacheName = 'garden-mobile-shell-v1';
const files = [
  '/mobile/', '/mobile/app.js', '/mobile/views.js', '/mobile/demo.js',
  '/mobile/styles.css', '/mobile/cover.webp', '/mobile/manifest.webmanifest',
  '/mobile/icon-192.png', '/mobile/icon-512.png', '/companion/accounts-ui.mjs',
];
const shell = new Set(files);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files)));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key =>
    key.startsWith('garden-mobile-shell-') && key !== cacheName,
  ).map(key => caches.delete(key)))));
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !shell.has(url.pathname)) return;
  event.respondWith(fetch(event.request).catch(async () => {
    const cached = await caches.match(url.pathname, { cacheName });
    return cached || Response.error();
  }));
});

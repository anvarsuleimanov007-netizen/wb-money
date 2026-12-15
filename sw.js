'use strict';

// При КАЖДОЙ публикации повышать VERSION. См. локальный BRIEF.md.
const VERSION = '8';
const PREFIX = `wb-money-pwa:${self.registration.scope}:`;
const CACHE = `${PREFIX}v${VERSION}`;
const FILES = [
  './', './index.html',
  ...['style.css', 'app.js', 'wb-import.js', 'finance-report.js', 'workspace.js', 'archive.js', 'storage-transaction.js', 'pwa.js', 'rates.js'].map(name => `./${name}?v=${VERSION}`),
  './manifest.webmanifest', './icons/icon.svg',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
];
const URLS = new Set(FILES.map(path => new URL(path, self.registration.scope).href));
const INDEX = new URL('./index.html', self.registration.scope).href;

self.addEventListener('install', event => {
  // Полный набор одной версии. Если загрузка не удалась, старая версия остаётся.
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(
    [...URLS].map(url => new Request(url, {cache: 'reload'}))
  )));
  // Не вызываем skipWaiting: сначала пользователь закрывает старые окна.
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(PREFIX) && name !== CACHE)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      !url.href.startsWith(self.registration.scope)) return;
  // Номер выпуска является частью ключа: старый JS не подменяет новый.
  url.hash = '';
  const key = url.href;
  if (!URLS.has(key) && request.mode !== 'navigate') return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(URLS.has(key) ? key : INDEX);
    return cached || fetch(request);
  })());
});

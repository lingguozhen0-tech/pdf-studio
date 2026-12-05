'use strict';

// ★ 与 index.html 的 APP_VERSION 严格同步，更新任意资源时只需递增此处版本号
const APP_VERSION = 'v4.2.0';
const CACHE_NAME = `pdf-studio-${APP_VERSION}`;

// 本地零外链预缓存清单（全部同源，无任何第三方 CDN）
const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './vendor/pdf-lib.min.js',
  './vendor/pdf.min.js',
  './vendor/pdf.worker.min.js',
  './vendor/jszip.min.js',
  './vendor/Sortable.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('pdf-studio-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

// 严格同源离线拦截：绝不代理或缓存任何跨域外网请求
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 页面导航请求（兼容 ./?mode=merge 等快捷方式查询参数）
  if (request.mode === 'navigate') {
    event.respondWith(
      caches.match('./index.html')
        .then((cached) => cached || fetch(request))
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // 本地静态资源与 ./vendor/ 依赖：Cache-First 策略，断网秒开
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return response;
      });
    })
  );
});

// 与前端页面版本号同步、跳过等待及强制清缓存通信
self.addEventListener('message', (event) => {
  const data = event.data || {};
  const replyPort = event.ports && event.ports[0];

  if (data.type === 'GET_VERSION') {
    if (replyPort) replyPort.postMessage({ version: APP_VERSION, cacheName: CACHE_NAME });
    return;
  }

  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'CLEAR_CACHE') {
    event.waitUntil(
      caches.keys()
        .then((keys) => Promise.all(
          keys.filter((k) => k.startsWith('pdf-studio-')).map((k) => caches.delete(k))
        ))
        .then(() => {
          if (replyPort) replyPort.postMessage({ cleared: true });
        })
    );
  }
});

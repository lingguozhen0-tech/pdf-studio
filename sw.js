'use strict';

// ★ 与 index.html 的 APP_VERSION 严格同步，更新页面或依赖时只需递增此处版本号
const APP_VERSION = 'v4.2.1';
const CACHE_NAME = `pdf-studio-${APP_VERSION}`;

// 核心必选本地资源
const REQUIRED_LOCAL_ASSETS = [
  './',
  './index.html'
];

// 可选本地资源（若仓库只放了 index.html + sw.js，缺失也不会导致离线缓存安装失败）
const OPTIONAL_LOCAL_ASSETS = [
  './manifest.json',
  './icon.svg'
];

// 严格锁死版本的 5 个 CDN 白名单依赖（与 index.html 一一对应）
const PINNED_CDN_ASSETS = [
  'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js',
  'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
  'https://cdn.jsdelivr.net/npm/sortablejs@1.15.2/Sortable.min.js'
];

const ALLOWED_CDN_SET = new Set(PINNED_CDN_ASSETS);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    // 1. 缓存必选本地入口
    await cache.addAll(REQUIRED_LOCAL_ASSETS);

    // 2. 以 CORS 无凭证模式缓存 5 个锁版本 CDN 依赖（避免不透明响应与 Cookie 泄露）
    await Promise.all(
      PINNED_CDN_ASSETS.map(async (url) => {
        const req = new Request(url, { mode: 'cors', credentials: 'omit' });
        const res = await fetch(req);
        if (!res.ok) throw new Error(`CDN precache failed: ${url} (${res.status})`);
        await cache.put(url, res);
      })
    );

    // 3. 尝试缓存可选 PWA 资源（不存在则静默跳过，不阻断安装）
    await Promise.allSettled(
      OPTIONAL_LOCAL_ASSETS.map(async (path) => {
        const res = await fetch(path);
        if (res.ok) await cache.put(path, res);
      })
    );

    await self.skipWaiting();
  })());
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

// 严格白名单拦截：仅允许同源资源 + 上述 5 个精确 CDN URL，其余跨域请求一律不缓存、不代理
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const isSameOrigin = url.origin === self.location.origin;
  const isAllowedCdn = ALLOWED_CDN_SET.has(request.url);

  if (!isSameOrigin && !isAllowedCdn) return;

  // 页面导航请求（兼容 ./?mode=merge 等快捷方式参数与 GitHub Pages 子路径）
  if (isSameOrigin && request.mode === 'navigate') {
    event.respondWith(
      caches.match('./index.html')
        .then((cached) => cached || fetch(request))
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  // 同源静态资源 & 5 个白名单 CDN 库：Cache-First 策略，断网秒开
  event.respondWith(
    caches.match(isAllowedCdn ? request.url : request, { ignoreSearch: isSameOrigin }).then((cached) => {
      if (cached) return cached;
      const fetchReq = isAllowedCdn ? new Request(request.url, { mode: 'cors', credentials: 'omit' }) : request;
      return fetch(fetchReq).then((response) => {
        if (response && response.ok && (response.type === 'basic' || response.type === 'cors')) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(isAllowedCdn ? request.url : request, clone));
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

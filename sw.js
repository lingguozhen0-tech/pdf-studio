// ★ 每次发布新版本时修改此处版本号即可触发全量缓存更新
const APP_VERSION = 'v4.1.0';
const CACHE_PREFIX = 'pdf-studio-offline-';
const CACHE_NAME = `${CACHE_PREFIX}${APP_VERSION}`;

const LOCAL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg'
];

const CDN_ASSETS = [
  'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js',
  'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
  'https://cdn.jsdelivr.net/npm/sortablejs@1.15.2/Sortable.min.js'
];

// 安装阶段：预缓存本地外壳、manifest、图标与全部 CDN 核心库
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    await Promise.allSettled(
      LOCAL_ASSETS.map(async (url) => {
        try {
          const res = await fetch(new Request(url, { cache: 'reload' }));
          if (res.ok) await cache.put(url, res);
        } catch (err) {
          console.warn('[SW] 本地资源缓存失败:', url, err);
        }
      })
    );

    await Promise.allSettled(
      CDN_ASSETS.map(async (url) => {
        try {
          const res = await fetch(new Request(url, { mode: 'cors', credentials: 'omit' }));
          if (res.ok) await cache.put(url, res);
        } catch (err) {
          console.warn('[SW] CDN 资源缓存失败:', url, err);
        }
      })
    );

    await self.skipWaiting();
  })());
});

// 激活阶段：清理所有旧版本号缓存并立即接管页面
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

// 页面通信：查询 SW 版本号、立即接管、手动清空缓存
self.addEventListener('message', (event) => {
  const data = event.data || {};

  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'GET_VERSION') {
    const reply = { version: APP_VERSION, cacheName: CACHE_NAME };
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage(reply);
    } else if (event.source) {
      event.source.postMessage({ type: 'VERSION_INFO', ...reply });
    }
    return;
  }

  if (data.type === 'CLEAR_CACHE') {
    event.waitUntil((async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX))
          .map((key) => caches.delete(key))
      );
      if (event.ports && event.ports[0]) {
        event.ports[0].postMessage({ cleared: true });
      }
    })());
  }
});

// 请求拦截：CDN 走 Cache-First；同源页面走 Stale-While-Revalidate 并忽略 ?mode= 查询参数
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // 1. 固定版本 CDN 库：缓存优先
  if (url.hostname === 'cdn.jsdelivr.net') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;

      const networkRes = await fetch(new Request(request.url, { mode: 'cors', credentials: 'omit' }));
      if (networkRes && networkRes.ok) {
        cache.put(request, networkRes.clone());
      }
      return networkRes;
    })());
    return;
  }

  // 2. 同源文档、manifest 与图标：忽略 ?mode= 等参数匹配缓存，断网秒开并后台更新
  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request, { ignoreSearch: true });

      const networkPromise = fetch(request)
        .then((res) => {
          if (res && res.ok) {
            const cleanUrl = `${url.origin}${url.pathname}`;
            cache.put(cleanUrl, res.clone());
          }
          return res;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }

      const networkRes = await networkPromise;
      if (networkRes) return networkRes;

      if (request.mode === 'navigate') {
        const fallback = await cache.match('./index.html') || await cache.match('./');
        if (fallback) return fallback;
      }

      return new Response('当前处于离线状态且尚未缓存此资源。', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    })());
  }
});
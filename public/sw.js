// Один service worker со scope "/" для всех трёх кабинетов.
// Правила кеширования:
//  • /api/*                  — никогда не кешируется (приватные и версионные данные);
//  • /assets/* (хешированные) — cache-first; нехешированные (main.js) — stale-while-revalidate;
//  • навигация /field/*      — сеть → кеш обезличенной оболочки → offline.html;
//  • закрытые страницы (/ops, /requests, /catalog приложения) в Cache Storage не кладутся.
// Обновление: новый worker ждёт; активируется только по сообщению SKIP_WAITING от пользователя.
const VERSION = 'v2';
const PRECACHE = `precache-${VERSION}`;
const ASSETS = 'assets-v1';
const SHELL_URLS = ['/offline.html', '/icon.svg', '/manifest.webmanifest', '/field/tasks'];
const HASHED = /\.[0-9a-zA-Z_-]{8,}\.(js|css)$|chunk-[0-9A-Za-z]+\.js$/;

self.addEventListener('install', (e) => {
  // без skipWaiting: пользователь сам решает, когда применить обновление
  e.waitUntil(caches.open(PRECACHE).then((c) => Promise.all(SHELL_URLS.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {})))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== PRECACHE && k !== ASSETS).map((k) => caches.delete(k)))) // удаляем устаревшие кеши
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
  if (e.data === 'VERSION' && e.source) e.source.postMessage({ version: VERSION });
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  if (url.pathname.startsWith('/assets/')) {
    if (HASHED.test(url.pathname)) {
      // cache-first для хешированных ресурсов
      e.respondWith(caches.open(ASSETS).then(async (c) => (await c.match(req)) || fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; })));
    } else {
      e.respondWith(caches.open(ASSETS).then(async (c) => {
        const hit = await c.match(req);
        const net = fetch(req).then((r) => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => hit);
        return hit || net;
      }));
    }
    return;
  }

  if (req.mode === 'navigate') {
    const isField = url.pathname === '/field' || url.pathname.startsWith('/field/');
    e.respondWith(
      fetch(req).catch(async () => {
        if (isField) {
          // закрытые экраны смены без сети: общая обезличенная оболочка (HTML не содержит данных пользователя)
          const shell = await caches.match('/field/tasks');
          if (shell) return shell;
        }
        return (await caches.match('/offline.html')) || Response.error();
      }),
    );
  }
});

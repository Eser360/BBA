/// <reference lib="webworker" />

const sw = self as unknown as ServiceWorkerGlobalScope;

const CACHE_NAME = 'bisiklet-beslenme-v1';
const APP_SHELL_URLS = [
  '/',
  '/inventory/',
  '/hud/',
  '/summary/',
  '/manifest.webmanifest',
  '/icon.svg',
];

sw.addEventListener('install', (event) => {
  // KRİTİK KURAL: skipWaiting() otomatik ÇAĞRILMAZ.
  // Aktif sürüş sırasında arayüzün anında yenilenmesi engellenir.
  // Güncelleme yalnızca kullanıcı onayıyla veya sürüş bitiminde SKIP_WAITING mesajıyla uygulanır.
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        APP_SHELL_URLS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' }))
        )
      );
    })
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => sw.clients.claim())
  );
});

sw.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    void sw.skipWaiting();
  }
});

sw.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== sw.location.origin) return;

  // Cache First stratejisi (çevrimdışı uzun sürüşler için güvenli)
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;

      return fetch(req)
        .then((response) => {
          if (
            response &&
            response.status === 200 &&
            (response.type === 'basic' || response.type === 'default')
          ) {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return response;
        })
        .catch(async () => {
          // Çevrimdışı navigasyon fallback
          if (req.mode === 'navigate') {
            const fallback =
              (await caches.match(req.url, { ignoreSearch: true })) ||
              (await caches.match('/'));
            if (fallback) return fallback;
          }
          return new Response('Çevrimdışı — önbellekte kayıt bulunamadı.', {
            status: 503,
            statusText: 'Offline',
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
        });
    })
  );
});
